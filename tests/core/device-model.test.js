import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Signal } from '../../src/core/signal.js';
import { SimulationEngine } from '../../src/core/simulation-engine.js';
import { validateDevice,validateConfiguration,parseDeviceJSON,parseConfigurationJSON,
    serializeDeviceJSON,serializeConfigurationJSON,createSimulationEngine } from '../../src/core/device-model.js';

const {LOW,HIGH,X,Z} = Signal;
const deviceText=readFileSync(new URL('../../devices/cfa-micro-v1.0.0.json',import.meta.url),'utf8');
const configText=readFileSync(new URL('../../examples/counter4-cfa-micro.json',import.meta.url),'utf8');
const device=()=>JSON.parse(deviceText);
const config=()=>JSON.parse(configText);
const bits=n=>Array.from({length:4},(_,bit)=>(n>>>bit)&1);
const pins=state=>['N1','W0','W1','S0'].map(id=>state.io[id].pin);

test('canonical CFA-Micro device has approved physical resource counts',()=>{
    const d=validateDevice(device());
    assert.deepEqual(d.architecture,{columns:2,rows:2,tracksPerChannel:4,logicElementsPerBlock:4,
        dataInputsPerBlock:8,lutInputs:4,ioBlocks:8,clockSources:2});
    assert.equal(d.id,'cfa-micro');
    assert.equal(d.version,'1.0.0');
    assert.equal(d.blocks.length,4);
    assert.equal(d.blocks.reduce((n,b)=>n+b.outputs.length,0),16);
    assert.equal(d.io.length,8);
    assert.equal(d.routing.segments.length,48);
    assert.equal(d.routing.switchBoxes.length,9);
    assert.equal(d.routing.switchBoxes.reduce((n,b)=>n+b.switches.length,0),88);
    assert.equal(d.routing.connectionBoxes.length,12);
    assert.equal(d.routing.connectionBoxes.reduce((n,b)=>n+b.ports.length,0),72);
    assert.equal(d.clocks.sources.length,2);
    assert.equal(d.clocks.sinks.length,4);
});

test('device and program JSON parse and round-trip canonically',()=>{
    const d=parseDeviceJSON(deviceText);
    const c=parseConfigurationJSON(d,configText);
    assert.deepEqual(parseDeviceJSON(serializeDeviceJSON(d)),d);
    assert.deepEqual(parseConfigurationJSON(d,serializeConfigurationJSON(d,c)),c);
    assert.equal(c.deviceId,d.id);
    assert.equal(c.deviceVersion,d.version);
    assert.equal(c.blocks[0].config.elements[0].logic.lut,0x5555);
    assert.throws(()=>parseDeviceJSON('{'),SyntaxError);
    assert.throws(()=>parseConfigurationJSON(d,'{'),SyntaxError);
    assert.throws(()=>parseDeviceJSON(null),TypeError);
});

test('versioned device and configuration reject mismatches before creating an engine',()=>{
    for(const change of [
        c=>c.format='other',c=>c.schemaVersion=2,c=>c.deviceId='other',
        c=>c.deviceVersion='2.0.0',c=>delete c.deviceVersion
    ]) {
        const c=config();change(c);
        assert.throws(()=>validateConfiguration(device(),c),TypeError);
        assert.throws(()=>createSimulationEngine(device(),c),TypeError);
    }
    for(const change of [d=>d.format='other',d=>d.schemaVersion='1',d=>d.version='01.0.0',d=>d.id='bad id']) {
        const d=device();change(d);
        assert.throws(()=>validateDevice(d),TypeError);
    }
});

test('low-level M07 constructor cannot silently bypass versioned device validation',()=>{
    assert.throws(()=>new SimulationEngine(device(),config()),/createSimulationEngine/);
    const c=config();c.deviceVersion='9.0.0';
    assert.throws(()=>new SimulationEngine(device(),c),/createSimulationEngine/);
});

test('validated definitions and programs are deeply immutable and detached',()=>{
    const raw=device(),program=config();
    const d=validateDevice(raw),c=validateConfiguration(d,program);
    assert.ok(Object.isFrozen(d.architecture));
    assert.ok(Object.isFrozen(d.blocks[0].inputs));
    assert.ok(Object.isFrozen(d.routing.connectionBoxes[0].ports[0].segments));
    assert.ok(Object.isFrozen(d.routing.switchBoxes[0].switches[0]));
    assert.ok(Object.isFrozen(c.blocks[0].config.elements[0].inputs));
    assert.ok(Object.isFrozen(c.clocks.sources[0]));
    raw.architecture.columns=3;program.blocks[0].config.elements[0].logic.lut=0;
    assert.equal(d.architecture.columns,2);
    assert.equal(c.blocks[0].config.elements[0].logic.lut,0x5555);
});

test('resource declaration order is canonical while indexed port order stays fixed',()=>{
    const d=device(),c=config();
    const expectedDevice=serializeDeviceJSON(d),expectedProgram=serializeConfigurationJSON(d,c);
    d.blocks.reverse();d.io.reverse();d.routing.segments.reverse();
    d.routing.switchBoxes.reverse();d.routing.connectionBoxes.reverse();
    d.clocks.sources.reverse();d.clocks.sinks.reverse();
    for(const box of d.routing.switchBoxes) {
        box.switches.reverse();for(const sw of box.switches) [sw.a,sw.b]=[sw.b,sw.a];
    }
    for(const box of d.routing.connectionBoxes) {box.ports.reverse();for(const p of box.ports) p.segments.reverse();}
    c.blocks.reverse();c.io.reverse();c.routing.enabledSwitches.reverse();c.routing.connections.reverse();
    c.clocks.sources.reverse();
    assert.equal(serializeDeviceJSON(d),expectedDevice);
    assert.equal(serializeConfigurationJSON(d,c),expectedProgram);
});

test('invalid architecture dimensions and incomplete resource counts rejected',()=>{
    for(const change of [
        d=>d.architecture.columns=0,d=>d.architecture.rows=1.5,d=>d.architecture.tracksPerChannel=3,
        d=>d.architecture.lutInputs=6,d=>d.architecture.logicElementsPerBlock=5,
        d=>d.architecture.dataInputsPerBlock=4,d=>d.architecture.ioBlocks=7,
        d=>d.architecture.clockSources=3,d=>d.blocks.pop(),
        d=>d.clocks.sinks.pop(),d=>d.routing.segments.pop(),d=>d.routing.switchBoxes.pop()
    ]) {
        const d=device();change(d);assert.throws(()=>validateDevice(d),TypeError);
    }
});

test('invalid and duplicate geometric positions rejected',()=>{
    for(const change of [
        d=>d.blocks[0].x=2,
        d=>{d.blocks[1].x=d.blocks[0].x;d.blocks[1].y=d.blocks[0].y;},
        d=>d.io[0].side='center',d=>d.io[0].index=2,
        d=>{d.io[1].side=d.io[0].side;d.io[1].index=d.io[0].index;},
        d=>d.routing.segments[0].track=4,d=>d.routing.segments[0].x=2,
        d=>{d.routing.segments[1].track=d.routing.segments[0].track;},
        d=>d.routing.switchBoxes[0].y=3,
        d=>{d.routing.switchBoxes[1].x=d.routing.switchBoxes[0].x;d.routing.switchBoxes[1].y=d.routing.switchBoxes[0].y;}
    ]) {
        const d=device();change(d);assert.throws(()=>validateDevice(d),TypeError);
    }
});

test('switch endpoints must meet at their own vertex, share a track and be distinct',()=>{
    for(const change of [
        d=>d.routing.switchBoxes[0].switches[0].b='V2.1.t0',
        d=>d.routing.switchBoxes[0].switches[0].b='V0.0.t1',
        d=>d.routing.switchBoxes[0].switches[0].b=d.routing.switchBoxes[0].switches[0].a,
        d=>d.routing.switchBoxes[0].switches.push({...d.routing.switchBoxes[0].switches[0],id:'other'})
    ]) {
        const d=device();change(d);assert.throws(()=>validateDevice(d),TypeError);
    }
});

test('assembly ports must be owned correctly, have proper direction and legal geometry',()=>{
    for(const change of [
        d=>d.routing.connectionBoxes[0].owner='LB3',
        d=>d.routing.connectionBoxes[0].ports[0].direction='output',
        d=>d.routing.connectionBoxes[0].ports[0].segments=['H1.2.t0'],
        d=>d.routing.connectionBoxes[0].ports.pop(),
        d=>d.blocks[0].inputs[0]=null,
        d=>d.blocks[0].inputs[1]=d.blocks[0].inputs[0],
        d=>d.blocks[0].clock=d.blocks[1].clock,
        d=>d.io[0].data=d.io[0].read,
        d=>d.routing.connectionBoxes.pop(),
        d=>d.clocks.sources[0]=d.routing.segments[0].id
    ]) {
        const d=device();change(d);assert.throws(()=>validateDevice(d),TypeError);
    }
});

test('program capacity, local routes, LUT values and required resource configs validated',()=>{
    for(const change of [
        c=>c.blocks.pop(),c=>c.blocks.push({...c.blocks[0]}),c=>c.blocks[0].id='unknown',
        c=>c.blocks[0].config.inputCount=7,c=>c.blocks[0].config.elements.pop(),
        c=>c.blocks[0].config.elements[0].logic.lut=65536,
        c=>c.blocks[0].config.elements[0].inputs[0]='le:4',
        c=>c.io.pop(),c=>c.io[0].config.mode='bad',c=>c.io[0].config.enableMode='bad'
    ]) {
        const c=config();change(c);assert.throws(()=>validateConfiguration(device(),c),TypeError);
    }
});

test('programmed routing and clock assignments validated against physical resources',()=>{
    for(const change of [
        c=>c.routing.enabledSwitches.push('no-switch'),
        c=>c.routing.connections[0].segment='H1.2.t0',
        c=>c.routing.connections.push({...c.routing.connections[0]}),
        c=>c.clocks.connections[0].source='unknown',
        c=>c.clocks.connections.push({...c.clocks.connections[0]}),
        c=>c.clocks.sources.pop(),
        c=>c.clocks.sources[0]={id:'CLK0',mode:'periodic',lowTicks:0,highTicks:1}
    ]) {
        const c=config();change(c);assert.throws(()=>validateConfiguration(device(),c),TypeError);
    }
});

test('failed validation does not mutate a previously running engine or source documents',()=>{
    const d=device(),c=config(),sim=createSimulationEngine(d,c);
    sim.applyStimuli({N0:HIGH});sim.step({CLK0:HIGH});
    const before=sim.getState();
    const bad=config();bad.deviceVersion='2.0.0';
    assert.throws(()=>createSimulationEngine(d,bad),TypeError);
    assert.deepEqual(sim.getState(),before);
    assert.deepEqual(d,device());assert.deepEqual(c,config());
});

test('formal CFA-Micro counter routes reset and all four output bits across real device',()=>{
    const sim=createSimulationEngine(device(),config());
    assert.deepEqual(pins(sim.getState()),[X,X,X,X]);
    sim.applyStimuli({N0:HIGH});
    assert.deepEqual(pins(sim.step({CLK0:HIGH})),bits(0));
    sim.applyStimuli({N0:LOW});
    for(let cycle=1;cycle<=32;cycle++) {
        assert.deepEqual(pins(sim.step({CLK0:LOW})),bits((cycle-1)%16));
        assert.deepEqual(pins(sim.step({CLK0:HIGH})),bits(cycle%16));
    }
    const state=sim.getState();
    assert.equal(state.routing.nets.length,44); // 48 segments minus four enabled independent links
    assert.equal(state.blocks.LB1.outputs[0],LOW);
    assert.equal(state.io.E0.pin,Z);
});

test('portable export excludes runtime state and can initialize an equivalent device',()=>{
    const d=device(),c=config();
    const original=createSimulationEngine(d,c);
    const initial=original.getState();
    original.applyStimuli({N0:HIGH});original.step({CLK0:HIGH});
    const exported=serializeConfigurationJSON(d,c);
    assert.equal(JSON.parse(exported).tick,undefined);
    assert.equal(JSON.parse(exported).runtime,undefined);
    const clone=createSimulationEngine(parseDeviceJSON(serializeDeviceJSON(d)),
        parseConfigurationJSON(d,exported));
    assert.deepEqual(clone.getState(),initial);
});

test('schema supports differently sized uniform-grid device families',()=>{
    const d={
        format:'cfa-device',schemaVersion:1,id:'tiny-test',version:'1.0.0',
        architecture:{columns:1,rows:1,tracksPerChannel:1,logicElementsPerBlock:1,
            dataInputsPerBlock:0,lutInputs:4,ioBlocks:0,clockSources:0},
        routing:{
            segments:[
                {id:'H0',orientation:'horizontal',x:0,y:0,track:0},
                {id:'H1',orientation:'horizontal',x:0,y:1,track:0},
                {id:'V0',orientation:'vertical',x:0,y:0,track:0},
                {id:'V1',orientation:'vertical',x:1,y:0,track:0}
            ],
            switchBoxes:[
                {id:'SB00',x:0,y:0,switches:[]},{id:'SB01',x:0,y:1,switches:[]},
                {id:'SB10',x:1,y:0,switches:[]},{id:'SB11',x:1,y:1,switches:[]}
            ],
            connectionBoxes:[{id:'CB',owner:'LB0',ports:[{id:'OUT',direction:'output',segments:['H0']}]}]
        },
        clocks:{sources:[],sinks:['LB0.clock']},
        blocks:[{id:'LB0',x:0,y:0,inputs:[],outputs:['OUT'],clock:'LB0.clock'}],io:[]
    };
    const c={
        format:'cfa-configuration',schemaVersion:1,deviceId:'tiny-test',deviceVersion:'1.0.0',
        routing:{enabledSwitches:[],connections:[{port:'OUT',segment:'H0'}]},
        clocks:{sources:[],connections:[]},io:[],
        blocks:[{id:'LB0',config:{inputCount:0,elements:[{
            logic:{lut:0xffff,outputMode:'combinational',clockEdge:'rising',resetValue:0},
            inputs:['0','0','0','0'],reset:'0'
        }]}}]
    };
    const sim=createSimulationEngine(d,c);
    assert.equal(sim.getState().routing.segments.H0,HIGH);
    assert.equal(sim.getState().blocks.LB0.outputs[0],HIGH);
});

test('opening a programmed routing switch breaks the actual counter signal path',()=>{
    const c=config();
    // Q3 must traverse both vertical segments and turn onto the south H channel.
    c.routing.enabledSwitches.pop();
    const sim=createSimulationEngine(device(),c);
    sim.applyStimuli({N0:HIGH});sim.step({CLK0:HIGH});
    assert.equal(sim.getState().blocks.LB0.outputs[3],LOW);
    assert.equal(sim.getState().io.S0.pin,Z);
});
