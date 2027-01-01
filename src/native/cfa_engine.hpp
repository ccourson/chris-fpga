#ifndef CFA_ENGINE_HPP
#define CFA_ENGINE_HPP
#include <stddef.h>
#include <stdint.h>
#include "cfa_profile.hpp"

namespace cfa {
using Signal=uint8_t;
static constexpr Signal kLow=0,kHigh=1,kX=2,kZ=3;
static constexpr uint8_t kDisconnected=255,kMaxDrivers=8;
static constexpr uint16_t kMaxDeltas=64,kMaxBatch=1024;
static constexpr uint64_t kMaxTick=UINT64_C(9007199254740991);
static constexpr size_t kProgramBytes=9+(profile::SWITCHES+7)/8+profile::PORTS+profile::BLOCKS*profile::ELEMENTS*8+profile::PINS+profile::CLOCKS*18+profile::BLOCKS+4;

enum class Status : uint8_t { Ok, InvalidProgram, NotLoaded, InvalidStimulus, InvalidClock, InvalidBatch, TickLimit, NonConvergence };
enum class Phase : uint8_t { Initialize, Stimulus, PreClock, PostClock };

// All public signal primitives use the CFA four-state encoding.
bool valid(Signal value);
Signal logicNot(Signal a);
Signal logicAnd(Signal a,Signal b);
Signal logicOr(Signal a,Signal b);
Signal logicXor(Signal a,Signal b);
Signal logicNand(Signal a,Signal b);
Signal logicNor(Signal a,Signal b);
Signal logicXnor(Signal a,Signal b);
Signal mux(Signal select,Signal a,Signal b);
Signal triState(Signal value,Signal enable);
Signal resolve(Signal a,Signal b);
bool rising(Signal previous,Signal value);
bool falling(Signal previous,Signal value);
Signal evaluateLUT(uint16_t lut,const Signal (&inputs)[4]);
uint32_t crc32(const uint8_t* bytes,size_t length);

struct ElementConfig { uint16_t lut;uint8_t flags,inputs[4],reset; };
struct ClockConfig { uint64_t lowTicks,highTicks;uint8_t mode;Signal initial; };
struct Program {
    uint8_t switches[(profile::SWITCHES+7)/8],ports[profile::PORTS];
    ElementConfig elements[profile::BLOCKS][profile::ELEMENTS];
    uint8_t pins[profile::PINS];
    ClockConfig clocks[profile::CLOCKS];
    uint8_t blockClocks[profile::BLOCKS];
};
// Decoding is transactional: output is untouched on failure. No ABI-dependent struct serialization.
Status decodeProgram(const uint8_t* bytes,size_t length,Program& output);

struct ElementState { Signal lutOutput,reg,clock,output; };
struct BlockState { Signal inputs[profile::BLOCK_INPUTS];ElementState elements[profile::ELEMENTS];bool settled;uint16_t iterations; };
struct Drivers { uint8_t count;Signal values[kMaxDrivers]; };
struct PinState {
    Signal fabricData,outputEnable,effectiveEnable,externalDrive,internalDrive,pin,fabricInput;
    Drivers external;bool contention;
};
struct ClockState { Signal previous,value; };
struct RoutingState { Signal segments[profile::SEGMENTS],inputs[profile::PORTS];uint8_t roots[profile::SEGMENTS]; };
struct RuntimeState {
    uint64_t tick;bool settled;Phase phase;uint16_t iterations;
    bool nonConvergence;int8_t errorBlock;uint16_t localIterations;
    ClockState clocks[profile::CLOCKS];BlockState blocks[profile::BLOCKS];PinState pins[profile::PINS];
};
struct Stimulus { uint8_t pin;Drivers drivers; };
struct ClockUpdate { uint8_t clock;Signal value; };

// Fixed CFA-Micro profile. No dynamic allocation, exceptions, I/O, threads,
// platform headers, system clock or operating system services in this library.
class Engine {
public:
    Engine();
    Status load(const uint8_t* bytes,size_t length);
    Status reset();
    Status applyStimuli(const Stimulus* updates,size_t count);
    Status step(const ClockUpdate* updates=nullptr,size_t count=0);
    Status run(uint16_t ticks);
    bool loaded() const {return loaded_;}
    const RuntimeState& state() const {return state_;}
    RoutingState routing() const;
    ClockState sinkClock(uint8_t block) const;
private:
    Program program_;
    RuntimeState state_;
    uint8_t roots_[profile::SEGMENTS];
    bool loaded_;
    void buildNets();
    void route(RoutingState& routed) const;
    void evaluatePin(uint8_t pin,Signal data,Signal enable,const Drivers& external);
    bool settleBlock(uint8_t block,const Signal* inputs);
    Status settle(Phase phase);
    Status fail(int8_t block=-1,uint16_t local=0);
    Status sampleCommit(const RoutingState& routed);
    Status advance(const ClockUpdate* updates,size_t count);
    Signal readRoute(uint8_t route,const BlockState& block,const Signal* outputs) const;
    Signal selectedOutput(uint8_t block,uint8_t element) const;
};
}
#endif
