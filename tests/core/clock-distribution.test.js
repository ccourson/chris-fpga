import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signal } from '../../src/core/signal.js';
import { ClockNetwork, validateClockDevice, validateClockConfig } from '../../src/core/clock-distribution.js';
import { LogicBlock } from '../../src/core/logic-block.js';

const { LOW,HIGH,X,Z } = Signal;
const values = [LOW,HIGH,X,Z];
const device = () => ({sources:['CLK0','CLK1','CLK2'],sinks:['LB0','LB1','LB2','LB3','LB4']});
const config = () => ({
    sources:[
        {id:'CLK0',mode:'manual',initial:LOW},
        {id:'CLK1',mode:'periodic',lowTicks:2,highTicks:3},
        {id:'CLK2',mode:'periodic',lowTicks:1,highTicks:1}
    ],
    connections:[
        {sink:'LB0',source:'CLK0'},
        {sink:'LB1',source:'CLK1'},
        {sink:'LB2',source:'CLK1'},
        {sink:'LB3',source:'CLK2'}
    ]
});
const network = opts => new ClockNetwork(device(),config(),opts);
const info = (previous,value,rising = false,falling = false) => ({previous,value,rising,falling});

test('reset initializes tick zero, low periodic sources, and disconnected sinks Z', () => {
    const n = network();
    const initial = n.getState();
    assert.equal(initial.tick,0);
    for (const source of Object.values(initial.sources)) assert.deepEqual(source,info(LOW,LOW));
    assert.deepEqual(initial.sinks.LB4,info(Z,Z));
    n.step({CLK0:HIGH});
    n.run(5);
    assert.deepEqual(n.reset(),initial);
});

test('all sixteen manual clock transitions obey strict M01 edge semantics', () => {
    for (const previous of values) for (const current of values) {
        const n = new ClockNetwork({sources:['C'],sinks:['S']},{
            sources:[{id:'C',mode:'manual',initial:previous}],
            connections:[{sink:'S',source:'C'}]
        });
        const result = n.step({C:current});
        const expected = info(previous,current,previous === LOW && current === HIGH,
            previous === HIGH && current === LOW);
        assert.deepEqual(result.sources.C,expected);
        assert.deepEqual(result.sinks.S,expected);
    }
});

test('manual clock updates persist across ticks and batches', () => {
    const n = network();
    assert.deepEqual(n.step({CLK0:HIGH}).sources.CLK0,info(LOW,HIGH,true));
    assert.deepEqual(n.step().sources.CLK0,info(HIGH,HIGH));
    for (const snapshot of n.run(5)) assert.deepEqual(snapshot.sources.CLK0,info(HIGH,HIGH));
    assert.deepEqual(n.step({CLK0:LOW}).sources.CLK0,info(HIGH,LOW,false,true));
});

test('periodic clock has exact asymmetric low and high durations', () => {
    const n = network();
    const snapshots = [n.getState(),...n.run(15)];
    assert.deepEqual(snapshots.map(s => s.sources.CLK1.value),
        [0,0,1,1,1,0,0,1,1,1,0,0,1,1,1,0]);
    assert.deepEqual(snapshots.filter(s=>s.sources.CLK1.rising).map(s=>s.tick),[2,7,12]);
    assert.deepEqual(snapshots.filter(s=>s.sources.CLK1.falling).map(s=>s.tick),[5,10,15]);
});

test('multiple independent frequencies and simultaneous edges', () => {
    const n = network();
    const s1 = n.step({CLK0:HIGH});
    assert.deepEqual(s1.sources.CLK0,info(LOW,HIGH,true));
    assert.deepEqual(s1.sources.CLK2,info(LOW,HIGH,true));
    const s2 = n.step({CLK0:LOW});
    assert.deepEqual(s2.sources.CLK0,info(HIGH,LOW,false,true));
    assert.deepEqual(s2.sources.CLK1,info(LOW,HIGH,true));
    assert.deepEqual(s2.sources.CLK2,info(HIGH,LOW,false,true));
    assert.deepEqual(n.run(3).map(s=>s.sources.CLK2.value),[HIGH,LOW,HIGH]);
});

test('clock fan-out distributes identical transitions and disconnected sinks stay Z', () => {
    const n = network();
    for (const state of n.run(20)) {
        assert.deepEqual(state.sinks.LB1,state.sources.CLK1);
        assert.deepEqual(state.sinks.LB2,state.sources.CLK1);
        assert.deepEqual(state.sinks.LB3,state.sources.CLK2);
        assert.deepEqual(state.sinks.LB4,info(Z,Z));
    }
});

test('bounded execution returns every tick; rejects invalid batches before mutation', () => {
    const n = network({maxBatch:3});
    assert.deepEqual(n.run(0),[]);
    const before = n.getState();
    for (const bad of [-1,1.5,4,Infinity,NaN,'2']) {
        assert.throws(()=>n.run(bad),RangeError);
        assert.deepEqual(n.getState(),before);
    }
    assert.deepEqual(n.run(3).map(s=>s.tick),[1,2,3]);
    assert.equal(n.getState().tick,3);
});

test('default batch limit is 1024 and snapshots remain independent', () => {
    const n = network();
    assert.throws(()=>n.run(1025),RangeError);
    assert.equal(n.getState().tick,0);
    const snapshots = n.run(1024);
    assert.equal(snapshots.length,1024);
    assert.equal(snapshots[0].tick,1);
    assert.equal(snapshots[1023].tick,1024);
    snapshots[0].sources.CLK1.value = X;
    assert.equal(n.getState().sources.CLK1.value,HIGH);
    assert.equal(snapshots[1].sources.CLK1.value,HIGH);
});

test('invalid manual updates are atomic across sources and tick', () => {
    const n = network();
    const before = n.getState();
    for (const bad of [null,[],{CLK1:HIGH},{unknown:LOW},{CLK0:4},{CLK0:'1'},
        {CLK0:HIGH,CLK2:LOW}]) {
        assert.throws(()=>n.step(bad),TypeError);
        assert.deepEqual(n.getState(),before);
    }
});

test('clock definition validation rejects duplicate and invalid resource IDs', () => {
    for (const bad of [null,[],{}, {sources:[''],sinks:[]}, {sources:['bad id'],sinks:[]},
        {sources:['C','C'],sinks:[]},{sources:['C'],sinks:['C']},
        {sources:Array(1),sinks:[]},{sources:[],sinks:[42]}]) {
        assert.throws(()=>validateClockDevice(bad),TypeError);
    }
});

test('clock configuration validation rejects invalid sources, timing and wiring', () => {
    for (const alter of [
        c=>c.sources.length=0,
        c=>c.sources.push({...c.sources[0]}),
        c=>c.sources[0].id='unknown',
        c=>c.sources[0].mode='bad',
        c=>c.sources[0].initial=4,
        c=>c.sources[1].lowTicks=0,
        c=>c.sources[1].highTicks=1.5,
        c=>c.sources[1].lowTicks=Number.MAX_SAFE_INTEGER,
        c=>c.connections[0].source='unknown',
        c=>c.connections[0].sink='unknown',
        c=>c.connections.push({...c.connections[0]}),
        c=>c.connections.push(undefined),
        c=>c.sources.push(undefined)
    ]) {
        const c = config();
        alter(c);
        assert.throws(()=>validateClockConfig(device(),c),TypeError);
        assert.throws(()=>new ClockNetwork(device(),c),TypeError);
    }
    for (const maxBatch of [0,-1,1.5,Infinity,1025]) {
        assert.throws(()=>network({maxBatch}),TypeError);
    }
});

test('normalization is immutable, detached and independent of declaration order', () => {
    const d = device();
    const c = config();
    const a = new ClockNetwork(d,c);
    const b = new ClockNetwork({sources:[...d.sources].reverse(),sinks:[...d.sinks].reverse()},
        {sources:[...c.sources].reverse(),connections:[...c.connections].reverse()});
    assert.deepEqual(a.getTopology(),b.getTopology());
    assert.ok(Object.isFrozen(a.getTopology().device.sources));
    assert.ok(Object.isFrozen(a.getTopology().config.sources[0]));
    d.sources.pop();
    c.sources[0].initial=HIGH;
    c.connections.length=0;
    assert.deepEqual(a.step({CLK0:HIGH}),b.step({CLK0:HIGH}));
    assert.deepEqual(a.run(10),b.run(10));
});

test('reset and replay produce identical clock snapshots', () => {
    const n = network();
    const replay = () => [n.step({CLK0:HIGH}),...n.run(4),n.step({CLK0:Z}),n.step({CLK0:LOW})];
    const first = replay();
    n.reset();
    assert.deepEqual(replay(),first);
});

test('device can contain no sources or sinks', () => {
    const n = new ClockNetwork({sources:[],sinks:['LB0']},{sources:[],connections:[]});
    assert.deepEqual(n.step(),{tick:1,sources:{},sinks:{LB0:info(Z,Z)}});
    const empty = new ClockNetwork({sources:[],sinks:[]},{sources:[],connections:[]});
    assert.deepEqual(empty.getState(),{tick:0,sources:{},sinks:{}});
});

test('resource IDs matching object prototype properties remain ordinary IDs', () => {
    const n = new ClockNetwork({sources:['__proto__'],sinks:['constructor']},{
        sources:[{id:'__proto__',mode:'manual'}],
        connections:[{sink:'constructor',source:'__proto__'}]
    });
    const result = n.step(Object.fromEntries([['__proto__',HIGH]]));
    assert.deepEqual(result.sources['__proto__'],info(LOW,HIGH,true));
    assert.deepEqual(result.sinks.constructor,info(LOW,HIGH,true));
});

test('distributed periodic clock drives a real M03 register on the configured edge', () => {
    const n = network();
    const makeBlock = clockEdge => new LogicBlock({inputCount:1,elements:[{
        logic:{lut:0xaaaa,outputMode:'registered',clockEdge,resetValue:LOW},
        inputs:['input:0','0','0','0'],reset:'0'
    }]});
    const rising = makeBlock('rising');
    const falling = makeBlock('falling');
    function feed(state,data) {
        const a = rising.step([data],state.sinks.LB1.value)[0];
        const b = falling.step([data],state.sinks.LB2.value)[0];
        return [a,b];
    }
    assert.deepEqual(feed(n.getState(),LOW),[X,X]);
    assert.deepEqual(feed(n.step(),LOW),[X,X]);
    assert.deepEqual(feed(n.step(),HIGH),[HIGH,X]); // tick 2 rises
    assert.deepEqual(feed(n.step(),LOW),[HIGH,X]);
    assert.deepEqual(feed(n.step(),LOW),[HIGH,X]);
    assert.deepEqual(feed(n.step(),LOW),[HIGH,LOW]); // tick 5 falls
});

test('independent manual source initial states and simultaneous updates', () => {
    const n = new ClockNetwork({sources:['A','B'],sinks:['S0','S1']},{
        sources:[{id:'A',mode:'manual',initial:X},{id:'B',mode:'manual',initial:HIGH}],
        connections:[{sink:'S0',source:'A'},{sink:'S1',source:'B'}]
    });
    assert.deepEqual(n.getState().sources,{A:info(X,X),B:info(HIGH,HIGH)});
    const s = n.step({A:LOW,B:LOW});
    assert.deepEqual(s.sources.A,info(X,LOW));
    assert.deepEqual(s.sources.B,info(HIGH,LOW,false,true));
    assert.deepEqual(n.step({A:HIGH,B:HIGH}).sinks,{S0:info(LOW,HIGH,true),S1:info(LOW,HIGH,true)});
});
