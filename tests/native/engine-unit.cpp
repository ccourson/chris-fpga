#include "../../src/native/cfa_engine.hpp"
#include <assert.h>
#include <stdio.h>
using namespace cfa;
int main(){
    for(unsigned lut=0;lut<65536;++lut)for(unsigned address=0;address<16;++address){
        Signal in[4];for(unsigned i=0;i<4;++i)in[i]=Signal((address>>i)&1u);
        assert(evaluateLUT(uint16_t(lut),in)==((lut>>address)&1u));
    }
    const uint16_t luts[]={0,0xffff,0xaaaa,0x5555,0x8888,0xeeee,0x6666,0x7878,0x7f80,0xa213,0xec49};
    for(uint16_t lut:luts)for(unsigned pattern=0;pattern<256;++pattern){
        Signal in[4];for(unsigned i=0;i<4;++i)in[i]=Signal((pattern>>(2*i))&3u);
        bool low=false,high=false;
        for(unsigned address=0;address<16;++address){bool matches=true;for(unsigned i=0;i<4;++i)if(in[i]<2&&in[i]!=((address>>i)&1u))matches=false;
            if(matches){if((lut>>address)&1u)high=true;else low=true;}}
        assert(evaluateLUT(lut,in)==(low&&high?kX:high?kHigh:kLow));
    }
    for(Signal a=0;a<4;++a)for(Signal b=0;b<4;++b){
        assert(resolve(a,b)==resolve(b,a));assert(resolve(a,kZ)==a);
        assert(logicAnd(a,b)==(a==0||b==0?0:a==1&&b==1?1:2));
        assert(logicOr(a,b)==(a==1||b==1?1:a==0&&b==0?0:2));
        assert(logicXor(a,b)==(a<2&&b<2?(a^b):2));
        assert(logicNand(a,b)==logicNot(logicAnd(a,b)));assert(logicNor(a,b)==logicNot(logicOr(a,b)));assert(logicXnor(a,b)==logicNot(logicXor(a,b)));
        assert(rising(a,b)==(a==0&&b==1));assert(falling(a,b)==(a==1&&b==0));
        for(Signal s=0;s<4;++s)assert(mux(s,a,b)==(s==0?a:s==1?b:a==b?a:2));
        assert(triState(a,b)==(b==0?3:b==1?a:a==3?3:2));
        assert(logicNot(a)==(a<2?1-a:2));
    }
    assert(crc32(reinterpret_cast<const uint8_t*>("123456789"),9)==UINT32_C(0xcbf43926));
    Engine engine;Program p={};assert(!engine.loaded());assert(engine.reset()==Status::NotLoaded);assert(engine.step()==Status::NotLoaded);
    assert(engine.run(1)==Status::NotLoaded);assert(engine.applyStimuli(nullptr,0)==Status::NotLoaded);
    assert(decodeProgram(nullptr,0,p)==Status::InvalidProgram);assert(engine.load(nullptr,0)==Status::InvalidProgram);
    printf("Native unit tests passed; Engine=%zu bytes, Program=%zu bytes, image=%zu bytes\n",sizeof(Engine),sizeof(Program),kProgramBytes);
}
