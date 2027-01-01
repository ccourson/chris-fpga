#include "cfa_engine.hpp"

namespace cfa {
using namespace profile;

bool valid(Signal v){return v<=kZ;}
Signal logicNot(Signal a){return a<2?Signal(1-a):kX;}
Signal logicAnd(Signal a,Signal b){return a==kLow||b==kLow?kLow:a==kHigh&&b==kHigh?kHigh:kX;}
Signal logicOr(Signal a,Signal b){return a==kHigh||b==kHigh?kHigh:a==kLow&&b==kLow?kLow:kX;}
Signal logicXor(Signal a,Signal b){return a<2&&b<2?Signal(a^b):kX;}
Signal logicNand(Signal a,Signal b){return logicNot(logicAnd(a,b));}
Signal logicNor(Signal a,Signal b){return logicNot(logicOr(a,b));}
Signal logicXnor(Signal a,Signal b){return logicNot(logicXor(a,b));}
Signal mux(Signal s,Signal a,Signal b){return s==kLow?a:s==kHigh?b:a==b?a:kX;}
Signal triState(Signal value,Signal enable){return enable==kLow?kZ:enable==kHigh?value:value==kZ?kZ:kX;}
Signal resolve(Signal a,Signal b){return a==kZ?b:b==kZ||a==b?a:kX;}
bool rising(Signal prev,Signal value){return prev==kLow&&value==kHigh;}
bool falling(Signal prev,Signal value){return prev==kHigh&&value==kLow;}
Signal evaluateLUT(uint16_t lut,const Signal (&inputs)[4]){
    uint8_t known=0,address=0;
    for(uint8_t i=0;i<4;++i)if(inputs[i]<2){known|=uint8_t(1u<<i);address|=uint8_t(inputs[i]<<i);}
    const uint8_t unknown=uint8_t(15u^known);
    const Signal first=Signal((lut>>address)&1u);
    for(uint8_t sub=unknown;sub;sub=uint8_t((sub-1u)&unknown))if(((lut>>(address|sub))&1u)!=first)return kX;
    return first;
}
uint32_t crc32(const uint8_t* bytes,size_t length){
    uint32_t crc=UINT32_C(0xffffffff);
    for(size_t i=0;i<length;++i){crc^=bytes[i];for(uint8_t bit=0;bit<8;++bit)crc=(crc>>1)^((crc&1u)?UINT32_C(0xedb88320):0u);}
    return crc^UINT32_C(0xffffffff);
}
namespace {
uint64_t readLE(const uint8_t* p,uint8_t count){uint64_t n=0;for(uint8_t i=0;i<count;++i)n|=uint64_t(p[i])<<(8u*i);return n;}
bool legalRoute(uint8_t r){return r==0||r==1||r==3||(r>=0x10&&r<0x10+BLOCK_INPUTS)||(r>=0x20&&r<0x20+ELEMENTS);}
bool sameSignals(const Signal* a,const Signal* b,uint8_t n){for(uint8_t i=0;i<n;++i)if(a[i]!=b[i])return false;return true;}
uint8_t root(const uint8_t* roots,uint8_t n){while(roots[n]!=n)n=roots[n];return n;}
}
Status decodeProgram(const uint8_t* bytes,size_t length,Program& output){
    if(!bytes||length!=kProgramBytes||bytes[0]!=0x43||bytes[1]!=0x46||bytes[2]!=0x41||bytes[3]!=0x50||bytes[4]!=1||
       readLE(bytes+5,4)!=FINGERPRINT||readLE(bytes+length-4,4)!=crc32(bytes,length-4))return Status::InvalidProgram;
    Program candidate={};size_t at=9;
    for(auto& value:candidate.switches)value=bytes[at++];
    // The fixed profile has exactly 88 switch bits; no padding bits.
    for(uint8_t p=0;p<PORTS;++p){
        const uint8_t s=bytes[at++];
        if(s!=kDisconnected&&(s>=SEGMENTS||!(PORT_ALLOWED[p]&(UINT64_C(1)<<s))))return Status::InvalidProgram;
        candidate.ports[p]=s;
    }
    for(auto& block:candidate.elements)for(auto& e:block){
        e.lut=uint16_t(readLE(bytes+at,2));at+=2;e.flags=bytes[at++];if(e.flags>7)return Status::InvalidProgram;
        for(auto& r:e.inputs){r=bytes[at++];if(!legalRoute(r))return Status::InvalidProgram;}
        e.reset=bytes[at++];if(!legalRoute(e.reset))return Status::InvalidProgram;
    }
    for(auto& pin:candidate.pins){pin=bytes[at++];if(pin>10||(pin&3u)>2u||(pin>>2)>2u)return Status::InvalidProgram;}
    for(auto& clock:candidate.clocks){
        clock.mode=bytes[at++];clock.initial=bytes[at++];
        clock.lowTicks=readLE(bytes+at,8);at+=8;clock.highTicks=readLE(bytes+at,8);at+=8;
        if(clock.mode==0){if(!valid(clock.initial)||clock.lowTicks||clock.highTicks)return Status::InvalidProgram;}
        else if(clock.mode==1){if(clock.initial||!clock.lowTicks||!clock.highTicks||clock.lowTicks>kMaxTick||clock.highTicks>kMaxTick-clock.lowTicks)return Status::InvalidProgram;}
        else return Status::InvalidProgram;
    }
    for(auto& clock:candidate.blockClocks){clock=bytes[at++];if(clock!=kDisconnected&&clock>=CLOCKS)return Status::InvalidProgram;}
    if(at!=length-4)return Status::InvalidProgram;
    output=candidate;return Status::Ok;
}
Engine::Engine():program_{},state_{},roots_{},loaded_(false){}
Status Engine::load(const uint8_t* bytes,size_t length){
    Engine candidate;Status status=decodeProgram(bytes,length,candidate.program_);if(status!=Status::Ok)return status;
    candidate.loaded_=true;candidate.buildNets();status=candidate.reset();if(status!=Status::Ok)return status;
    *this=candidate;return Status::Ok;
}
void Engine::buildNets(){
    for(uint8_t i=0;i<SEGMENTS;++i)roots_[i]=i;
    for(uint8_t i=0;i<SWITCHES;++i)if(program_.switches[i>>3]&(1u<<(i&7u))){
        const uint8_t a=root(roots_,SWITCH_ENDPOINTS[i][0]),b=root(roots_,SWITCH_ENDPOINTS[i][1]);
        if(a!=b){if(a<b)roots_[b]=a;else roots_[a]=b;}
    }
    for(uint8_t i=0;i<SEGMENTS;++i)roots_[i]=root(roots_,i);
}
Signal Engine::selectedOutput(uint8_t block,uint8_t element) const{
    const ElementState& e=state_.blocks[block].elements[element];
    return (program_.elements[block][element].flags&1u)?e.reg:e.lutOutput;
}
void Engine::route(RoutingState& routed) const{
    Signal nets[SEGMENTS];for(uint8_t i=0;i<SEGMENTS;++i){nets[i]=kZ;routed.roots[i]=roots_[i];}
    for(uint8_t b=0;b<BLOCKS;++b)for(uint8_t e=0;e<ELEMENTS;++e){
        const uint8_t segment=program_.ports[BLOCK_OUTPUT_PORTS[b][e]];
        if(segment!=kDisconnected){auto& n=nets[roots_[segment]];n=resolve(n,selectedOutput(b,e));}
    }
    for(uint8_t p=0;p<PINS;++p){const uint8_t segment=program_.ports[PIN_PORTS[p][2]];
        if(segment!=kDisconnected){auto& n=nets[roots_[segment]];n=resolve(n,state_.pins[p].fabricInput);}}
    for(uint8_t i=0;i<SEGMENTS;++i)routed.segments[i]=nets[roots_[i]];
    for(uint8_t p=0;p<PORTS;++p){const uint8_t s=program_.ports[p];routed.inputs[p]=PORT_IS_OUTPUT[p]||s==kDisconnected?kZ:routed.segments[s];}
}
RoutingState Engine::routing() const{RoutingState value={};if(loaded_)route(value);return value;}
ClockState Engine::sinkClock(uint8_t block) const{
    if(!loaded_||block>=BLOCKS||program_.blockClocks[block]==kDisconnected)return ClockState{kZ,kZ};
    return state_.clocks[program_.blockClocks[block]];
}
void Engine::evaluatePin(uint8_t p,Signal data,Signal enable,const Drivers& external){
    PinState result={};result.fabricData=data;result.outputEnable=enable;result.external=external;
    const uint8_t mode=program_.pins[p]&3u,em=program_.pins[p]>>2;
    result.effectiveEnable=mode==0||em==1?kLow:em==0?kHigh:enable;
    result.internalDrive=triState(data,result.effectiveEnable);result.externalDrive=kZ;
    bool low=result.internalDrive==kLow,high=result.internalDrive==kHigh;
    for(uint8_t i=0;i<external.count;++i){const Signal v=external.values[i];result.externalDrive=resolve(result.externalDrive,v);low|=v==kLow;high|=v==kHigh;}
    result.pin=resolve(result.internalDrive,result.externalDrive);result.fabricInput=mode==1?kZ:result.pin;result.contention=low&&high;
    state_.pins[p]=result;
}
Signal Engine::readRoute(uint8_t r,const BlockState& block,const Signal* outputs) const{
    if(r<4)return r;
    if(r<0x20)return block.inputs[r-0x10];
    return outputs[r-0x20];
}
bool Engine::settleBlock(uint8_t b,const Signal* inputs){
    auto& block=state_.blocks[b];block.settled=false;block.iterations=0;
    for(uint8_t i=0;i<BLOCK_INPUTS;++i)block.inputs[i]=inputs[i];
    for(uint16_t iteration=1;iteration<=kMaxDeltas;++iteration){
        Signal before[ELEMENTS];for(uint8_t e=0;e<ELEMENTS;++e)before[e]=selectedOutput(b,e);
        bool changed=false;
        for(uint8_t e=0;e<ELEMENTS;++e){
            const auto& config=program_.elements[b][e];auto& element=block.elements[e];Signal in[4];
            for(uint8_t i=0;i<4;++i)in[i]=readRoute(config.inputs[i],block,before);
            element.lutOutput=evaluateLUT(config.lut,in);element.output=selectedOutput(b,e);changed|=element.output!=before[e];
        }
        block.iterations=iteration;if(!changed){block.settled=true;return true;}
    }
    return false;
}
Status Engine::fail(int8_t block,uint16_t local){state_.nonConvergence=true;state_.errorBlock=block;state_.localIterations=local;state_.settled=false;return Status::NonConvergence;}
Status Engine::settle(Phase phase){
    state_.phase=phase;state_.settled=false;state_.nonConvergence=false;state_.errorBlock=-1;state_.localIterations=0;state_.iterations=0;
    for(uint16_t iteration=1;iteration<=kMaxDeltas;++iteration){
        state_.iterations=iteration;RoutingState routed;route(routed);bool changed=false;
        for(uint8_t b=0;b<BLOCKS;++b){
            auto& block=state_.blocks[b];Signal inputs[BLOCK_INPUTS];
            for(uint8_t i=0;i<BLOCK_INPUTS;++i)inputs[i]=routed.inputs[BLOCK_INPUT_PORTS[b][i]];
            if(block.settled&&sameSignals(block.inputs,inputs,BLOCK_INPUTS))continue;
            Signal before[ELEMENTS];for(uint8_t e=0;e<ELEMENTS;++e)before[e]=selectedOutput(b,e);
            if(!settleBlock(b,inputs))return fail(int8_t(b),block.iterations);
            for(uint8_t e=0;e<ELEMENTS;++e)changed|=before[e]!=selectedOutput(b,e);
        }
        for(uint8_t p=0;p<PINS;++p){
            const auto& before=state_.pins[p];const Signal data=routed.inputs[PIN_PORTS[p][0]],enable=routed.inputs[PIN_PORTS[p][1]];
            if(before.fabricData==data&&before.outputEnable==enable)continue;
            const Signal prev=before.fabricInput;evaluatePin(p,data,enable,before.external);changed|=prev!=state_.pins[p].fabricInput;
        }
        if(!changed){state_.settled=true;return Status::Ok;}
    }
    return fail();
}
Status Engine::sampleCommit(const RoutingState& routed){
    Signal pending[BLOCKS][ELEMENTS],clockValues[BLOCKS];
    // Sample every block against the same routing and previous-register snapshot.
    for(uint8_t b=0;b<BLOCKS;++b){
        Signal inputs[BLOCK_INPUTS];for(uint8_t i=0;i<BLOCK_INPUTS;++i)inputs[i]=routed.inputs[BLOCK_INPUT_PORTS[b][i]];
        if(!settleBlock(b,inputs))return fail(int8_t(b),state_.blocks[b].iterations);
        auto& block=state_.blocks[b];Signal outputs[ELEMENTS];for(uint8_t e=0;e<ELEMENTS;++e)outputs[e]=selectedOutput(b,e);
        const Signal clock=sinkClock(b).value;clockValues[b]=clock;
        for(uint8_t e=0;e<ELEMENTS;++e){
            const auto& config=program_.elements[b][e];auto& element=block.elements[e];Signal in[4];
            for(uint8_t i=0;i<4;++i)in[i]=readRoute(config.inputs[i],block,outputs);
            const Signal result=evaluateLUT(config.lut,in);element.lutOutput=result;
            const bool edge=(config.flags&2u)?falling(element.clock,clock):rising(element.clock,clock);
            pending[b][e]=edge?mux(readRoute(config.reset,block,outputs),result,Signal((config.flags>>2)&1u)):element.reg;
        }
    }
    for(uint8_t b=0;b<BLOCKS;++b){auto& block=state_.blocks[b];
        for(uint8_t e=0;e<ELEMENTS;++e){auto& el=block.elements[e];el.reg=pending[b][e];el.clock=clockValues[b];el.output=selectedOutput(b,e);}
        block.settled=false;block.iterations=0;
    }
    return Status::Ok;
}
Status Engine::reset(){
    if(!loaded_)return Status::NotLoaded;
    state_=RuntimeState{};
    for(uint8_t c=0;c<CLOCKS;++c){const Signal value=program_.clocks[c].mode?kLow:program_.clocks[c].initial;state_.clocks[c]={value,value};}
    const Signal unknown[4]={kX,kX,kX,kX};
    for(uint8_t b=0;b<BLOCKS;++b){auto& block=state_.blocks[b];for(auto& i:block.inputs)i=kX;
        for(uint8_t e=0;e<ELEMENTS;++e){auto& element=block.elements[e];element.reg=kX;element.clock=kX;element.lutOutput=evaluateLUT(program_.elements[b][e].lut,unknown);element.output=selectedOutput(b,e);}}
    const Drivers external={};for(uint8_t p=0;p<PINS;++p)evaluatePin(p,kZ,kZ,external);
    Status status=settle(Phase::Initialize);if(status!=Status::Ok)return status;
    const RoutingState routed=routing();status=sampleCommit(routed);if(status!=Status::Ok)return status;
    return settle(Phase::Initialize);
}
Status Engine::applyStimuli(const Stimulus* updates,size_t count){
    if(!loaded_)return Status::NotLoaded;
    if(count>PINS||(count&&!updates))return Status::InvalidStimulus;
    bool seen[PINS]={};for(size_t i=0;i<count;++i){const auto& u=updates[i];if(u.pin>=PINS||seen[u.pin]||u.drivers.count>kMaxDrivers)return Status::InvalidStimulus;
        seen[u.pin]=true;for(uint8_t j=0;j<u.drivers.count;++j)if(!valid(u.drivers.values[j]))return Status::InvalidStimulus;}
    for(size_t i=0;i<count;++i){const auto& u=updates[i];const auto& previous=state_.pins[u.pin];evaluatePin(u.pin,previous.fabricData,previous.outputEnable,u.drivers);}
    return settle(Phase::Stimulus);
}
Status Engine::advance(const ClockUpdate* updates,size_t count){
    Status status=settle(Phase::PreClock);if(status!=Status::Ok)return status;
    const RoutingState routed=routing();if(state_.tick==kMaxTick)return Status::TickLimit;++state_.tick;
    for(uint8_t c=0;c<CLOCKS;++c){auto& clock=state_.clocks[c];const auto& config=program_.clocks[c];clock.previous=clock.value;
        if(config.mode)clock.value=state_.tick%(config.lowTicks+config.highTicks)<config.lowTicks?kLow:kHigh;}
    for(size_t i=0;i<count;++i)state_.clocks[updates[i].clock].value=updates[i].value;
    status=sampleCommit(routed);if(status!=Status::Ok)return status;return settle(Phase::PostClock);
}
Status Engine::step(const ClockUpdate* updates,size_t count){
    if(!loaded_)return Status::NotLoaded;
    if(count>CLOCKS||(count&&!updates))return Status::InvalidClock;
    bool seen[CLOCKS]={};for(size_t i=0;i<count;++i){const auto& u=updates[i];if(u.clock>=CLOCKS||seen[u.clock]||program_.clocks[u.clock].mode||!valid(u.value))return Status::InvalidClock;seen[u.clock]=true;}
    return advance(updates,count);
}
Status Engine::run(uint16_t ticks){
    if(!loaded_)return Status::NotLoaded;
    if(ticks>kMaxBatch)return Status::InvalidBatch;
    if(ticks>kMaxTick-state_.tick)return Status::TickLimit;
    for(uint16_t i=0;i<ticks;++i){const Status status=advance(nullptr,0);if(status!=Status::Ok)return status;}return Status::Ok;
}
}
