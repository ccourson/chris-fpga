// Host-only Linux verification adapter. No part of this adapter is required on a microcontroller.
#include "../src/native/cfa_engine.hpp"
#include <iostream>
#include <fstream>
#include <vector>
#include <iterator>
#include <string>

using namespace cfa;
using namespace cfa::profile;
using std::cout;
static void number(uint64_t n){cout<<n;}
static void boolean(bool b){cout<<(b?"true":"false");}
template<typename T,size_t N> static void array(const T (&a)[N]){cout<<'[';for(size_t i=0;i<N;++i){if(i)cout<<',';number(a[i]);}cout<<']';}
static void clock(const ClockState& c){cout<<'[';number(c.previous);cout<<',';number(c.value);cout<<',';boolean(rising(c.previous,c.value));cout<<',';boolean(falling(c.previous,c.value));cout<<']';}
static void emit(Status status,const Engine& engine){
    cout<<"{\"status\":";number(static_cast<uint8_t>(status));cout<<",\"loaded\":";boolean(engine.loaded());
    if(!engine.loaded()){cout<<"}\n";return;}
    const auto& s=engine.state();const auto routing=engine.routing();
    cout<<",\"tick\":";number(s.tick);cout<<",\"settled\":";boolean(s.settled);cout<<",\"phase\":";number(static_cast<uint8_t>(s.phase));
    cout<<",\"iterations\":";number(s.iterations);cout<<",\"error\":";
    if(!s.nonConvergence)cout<<"null";else{cout<<'['<<int(s.errorBlock)<<',';number(s.localIterations);cout<<']';}
    cout<<",\"clocks\":[";for(uint8_t c=0;c<CLOCKS;++c){if(c)cout<<',';clock(s.clocks[c]);}cout<<"],\"sinks\":[";
    for(uint8_t b=0;b<BLOCKS;++b){if(b)cout<<',';clock(engine.sinkClock(b));}cout<<"],\"blocks\":[";
    for(uint8_t b=0;b<BLOCKS;++b){if(b)cout<<',';const auto& block=s.blocks[b];cout<<"{\"inputs\":";array(block.inputs);cout<<",\"settled\":";boolean(block.settled);
        cout<<",\"iterations\":";number(block.iterations);cout<<",\"elements\":[";
        for(uint8_t i=0;i<ELEMENTS;++i){if(i)cout<<',';const auto& e=block.elements[i];cout<<'[';number(e.lutOutput);cout<<',';number(e.reg);cout<<',';number(e.clock);cout<<',';number(e.output);cout<<']';}cout<<"]}";}
    cout<<"],\"pins\":[";
    for(uint8_t p=0;p<PINS;++p){if(p)cout<<',';const auto& i=s.pins[p];cout<<'[';
        number(i.fabricData);cout<<',';number(i.outputEnable);cout<<',';number(i.effectiveEnable);cout<<',';number(i.externalDrive);cout<<',';number(i.internalDrive);cout<<',';number(i.pin);cout<<',';number(i.fabricInput);cout<<',';boolean(i.contention);cout<<",[";
        for(uint8_t j=0;j<i.external.count;++j){if(j)cout<<',';number(i.external.values[j]);}cout<<"]]";}
    cout<<"],\"segments\":";array(routing.segments);cout<<",\"ports\":";array(routing.inputs);cout<<",\"roots\":";array(routing.roots);cout<<"}\n";
}
static Status load(Engine& engine,const std::string& path){
    std::ifstream file(path,std::ios::binary);if(!file)return Status::InvalidProgram;
    std::vector<uint8_t> bytes((std::istreambuf_iterator<char>(file)),{});return engine.load(bytes.data(),bytes.size());
}
static bool readByte(unsigned& n){return bool(std::cin>>n)&&n<=255;}
int main(int argc,char** argv){
    if(argc!=2){std::cerr<<"Usage: native-probe PROGRAM.cfap < commands\n";return 2;}
    Engine engine;emit(load(engine,argv[1]),engine);
    std::string command;while(std::cin>>command){
        Status status=Status::Ok;
        if(command=="quit")break;
        else if(command=="snapshot"){}
        else if(command=="reset")status=engine.reset();
        else if(command=="load"){std::string path;if(!(std::cin>>path))return 2;status=load(engine,path);}
        else if(command=="run"){unsigned count;if(!(std::cin>>count)||count>65535)return 2;status=engine.run(uint16_t(count));}
        else if(command=="step"){
            unsigned count;if(!readByte(count)||count>CLOCKS)return 2;ClockUpdate updates[CLOCKS]={};
            for(unsigned i=0;i<count;++i){unsigned c,v;if(!readByte(c)||!readByte(v))return 2;updates[i]={uint8_t(c),Signal(v)};}
            status=engine.step(updates,count);
        }else if(command=="stimulus"){
            unsigned count;if(!readByte(count)||count>PINS)return 2;Stimulus updates[PINS]={};
            for(unsigned i=0;i<count;++i){unsigned p,n;if(!readByte(p)||!readByte(n)||n>kMaxDrivers)return 2;updates[i].pin=uint8_t(p);updates[i].drivers.count=uint8_t(n);
                for(unsigned j=0;j<n;++j){unsigned v;if(!readByte(v))return 2;updates[i].drivers.values[j]=Signal(v);}}
            status=engine.applyStimuli(updates,count);
        }else return 2;
        emit(status,engine);
    }
    return 0;
}
