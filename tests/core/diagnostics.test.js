import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Signal } from '../../src/core/signal.js';
import { createSimulationEngine } from '../../src/core/device-model.js';
import { SimulationMonitor,DiagnosticError,createMonitoredSimulation,readSignal,normalizeSignalSelector } from '../../src/core/diagnostics.js';

const {LOW,HIGH,X,Z}=Signal;
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const device=()=>read('../../devices/cfa-micro-v1.0.0.json');
const config=()=>read('../../examples/counter4-cfa-micro.json');
const monitored=opts=>createMonitoredSimulation(device(),config(),opts);
const pin=id=>({kind:'pin',id});
const clk=id=>({kind:'clockSource',id});
const reg=(id,index)=>({kind:'register',id,index});

test('signal selections cover pins, clocks, block outputs, registers and segments',()=>{
    const m=monitored();
    m.applyStimuli({N0:HIGH});
    const state=m.step({CLK0:HIGH});
    for(const [selector,expected] of [[pin('N0'),HIGH],[pin('N1'),LOW],[clk('CLK0'),HIGH],
        [{kind:'clockSink',id:'LB0.clock'},HIGH],[{kind:'blockOutput',id:'LB0',index:0},LOW],
        [reg('LB0',3),LOW],[{kind:'segment',id:'H0.0.t0'},HIGH]]) {
        assert.equal(readSignal(state,selector),expected);
    }
    for(const selector of [null,{},pin('unknown'),pin('__proto__'),reg('LB0',4),reg('LB0',-1),
        {kind:'pin',id:'N0',index:0},{kind:'bad',id:'N0'}]) {
        assert.throws(()=>readSignal(state,selector),TypeError);
    }
    assert.deepEqual(normalizeSignalSelector(reg('LB0',0)),reg('LB0',0));
});

test('trace defaults disabled; enabled trace captures same-tick actions and four-state values',()=>{
    const m=monitored();
    assert.deepEqual(m.getTrace(),{signals:[],samples:[],dropped:0});
    m.setTrace([pin('N0'),pin('N1'),clk('CLK0'),reg('LB0',0)]);
    m.applyStimuli({N0:HIGH});
    m.step({CLK0:HIGH});
    const trace=m.getTrace();
    assert.deepEqual(trace.samples.map(s=>[s.sequence,s.tick,s.action,s.values]),[
        [0,0,'trace-start',[Z,X,LOW,X]],
        [1,0,'stimulus',[HIGH,X,LOW,X]],
        [2,1,'step',[HIGH,LOW,HIGH,LOW]]
    ]);
    m.setTrace([]);
    m.step({CLK0:LOW});
    assert.equal(m.getTrace().samples.length,0);
});

test('bounded trace evicts oldest samples, retains chronological sequence through reset',()=>{
    const m=monitored({trace:[clk('CLK0')],traceLimit:3});
    m.step({CLK0:HIGH});m.step({CLK0:LOW});m.step({CLK0:HIGH});
    let t=m.getTrace();
    assert.equal(t.dropped,1);
    assert.deepEqual(t.samples.map(s=>s.tick),[1,2,3]);
    m.reset();
    t=m.getTrace();
    assert.equal(t.dropped,2);
    assert.deepEqual(t.samples.map(s=>s.tick),[2,3,0]);
    assert.deepEqual(t.samples.map(s=>s.sequence),[2,3,4]);
    assert.equal(t.samples.at(-1).action,'reset');
});

test('trace configuration validates signal IDs and limits without changing existing trace',()=>{
    const m=monitored({trace:[pin('N0')]});
    const before=m.getTrace();
    for(const bad of [[pin('unknown')],[pin('N0'),pin('N0')],null,Array(257).fill(pin('N0'))]) {
        assert.throws(()=>m.setTrace(bad),TypeError);
        assert.deepEqual(m.getTrace(),before);
    }
    for(const opts of [{traceLimit:0},{traceLimit:4097},{diagnosticLimit:0},{maxBatch:1025}]) {
        assert.throws(()=>monitored(opts),TypeError);
    }
});

test('diagnostics report definite I/O contention once per active condition',()=>{
    const m=monitored();
    m.applyStimuli({N0:HIGH});m.step({CLK0:HIGH});
    m.applyStimuli({N1:HIGH});m.applyStimuli({N1:[HIGH,Z]});
    let warnings=m.getDiagnostics().entries.filter(d=>d.code==='IO_CONTENTION');
    assert.equal(warnings.length,1);
    assert.equal(warnings[0].severity,'warning');assert.equal(warnings[0].resource,'N1');
    assert.equal(warnings[0].tick,1);
    m.applyStimuli({N1:[]});m.applyStimuli({N1:HIGH});
    warnings=m.getDiagnostics().entries.filter(d=>d.code==='IO_CONTENTION');
    assert.equal(warnings.length,2);
});

test('ordinary X and unknown-enabled drivers are not automatically contention',()=>{
    const m=monitored();
    assert.equal(m.getState().io.N1.pin,X);
    m.applyStimuli({N0:X,N1:LOW});
    assert.equal(m.getDiagnostics().entries.some(d=>d.severity==='warning'),false);
});

test('confirmed opposing routing drivers produce a structured net diagnostic',()=>{
    const c=config();
    c.io.find(p=>p.id==='N1').config={mode:'input',enableMode:'disabled'};
    const s=device().routing.switchBoxes.flatMap(b=>b.switches)
        .find(s=>[s.a,s.b].includes('H0.0.t0')&&[s.a,s.b].includes('H1.0.t0'));
    c.routing={enabledSwitches:[s.id],connections:[
        {port:'N0.read',segment:'H0.0.t0'},{port:'N1.read',segment:'H1.0.t0'}
    ]};
    const m=createMonitoredSimulation(device(),c);
    m.applyStimuli({N0:LOW,N1:HIGH});
    const warning=m.getDiagnostics().entries.find(d=>d.code==='ROUTING_CONTENTION');
    assert.equal(warning.resource,'H0.0.t0');
    assert.equal(warning.tick,0);
    assert.equal(warning.action,'stimulus');
    assert.equal(m.getState().routing.segments['H1.0.t0'],X);
    m.applyStimuli({N1:LOW});
    m.applyStimuli({N1:HIGH});
    assert.equal(m.getDiagnostics().entries.filter(d=>d.code==='ROUTING_CONTENTION').length,2);
});

test('non-convergence error captures tick, phase and block, without false successful trace',()=>{
    const c=config();
    c.blocks.find(b=>b.id==='LB0').config.elements[0]={
        logic:{lut:0x4444,outputMode:'combinational',clockEdge:'rising',resetValue:LOW},
        inputs:['le:0','input:0','0','0'],reset:'0'
    };
    const m=createMonitoredSimulation(device(),c,{trace:[pin('N0')]});
    m.applyStimuli({N0:LOW});
    const before=m.getTrace();
    assert.throws(()=>m.applyStimuli({N0:HIGH}),/Non-converging/);
    const error=m.getDiagnostics().entries.at(-1);
    assert.equal(error.code,'NON_CONVERGENCE');
    assert.equal(error.tick,0);
    assert.equal(error.phase,'stimulus');
    assert.equal(error.resource,'LB0');
    assert.equal(error.severity,'error');
    assert.deepEqual(m.getTrace(),before);
    m.applyStimuli({N0:LOW});
    assert.equal(m.getState().settled,true);
    assert.equal(m.getTrace().samples.length,before.samples.length+1);
});

test('invalid configuration is reported before installing a monitor',()=>{
    const c=config();c.deviceVersion='0.0.0';
    assert.throws(()=>createMonitoredSimulation(device(),c),e=>e instanceof DiagnosticError&&
        e.diagnostic.code==='INVALID_CONFIGURATION'&&e.diagnostic.tick===null&&e.diagnostic.resource===null);
});

test('invalid stimulus and clock actions record errors without successful samples',()=>{
    const m=monitored({trace:[pin('N0')]});
    const initial=m.getState();
    assert.throws(()=>m.applyStimuli({N0:4}),TypeError);
    assert.throws(()=>m.step({CLK0:'1'}),TypeError);
    assert.deepEqual(m.getState(),initial);
    assert.deepEqual(m.getDiagnostics().entries.map(d=>d.code),
        ['MONITOR_INITIALIZED','INVALID_STIMULUS','INVALID_CLOCK_UPDATE']);
    assert.equal(m.getTrace().samples.length,1);
});

test('diagnostic buffer evicts oldest, tracks dropped and clears independently of trace',()=>{
    const m=monitored({diagnosticLimit:2,trace:[pin('N0')]});
    for(let i=0;i<4;i++) assert.throws(()=>m.applyStimuli({N0:4}),TypeError);
    let d=m.getDiagnostics();
    assert.equal(d.dropped,3);
    assert.deepEqual(d.entries.map(e=>e.sequence),[3,4]);
    m.clearDiagnostics();
    assert.deepEqual(m.getDiagnostics(),{entries:[],dropped:0});
    assert.equal(m.getTrace().samples.length,1);
});

test('monitored run traces each tick, rejects excessive batches, and respects engine cap',()=>{
    const m=monitored({trace:[clk('CLK0')],engineOptions:{maxBatch:3}});
    assert.throws(()=>m.run(4),RangeError);
    assert.equal(m.getState().tick,0);
    assert.equal(m.getDiagnostics().entries.at(-1).code,'INVALID_BATCH');
    assert.equal(m.run(3).tick,3);
    assert.deepEqual(m.getTrace().samples.map(s=>s.tick),[0,1,2,3]);
    assert.equal(m.run(0).tick,3);
    assert.throws(()=>monitored({engineOptions:{maxBatch:2},maxBatch:3}),TypeError);
});

test('monitor can attach to an existing engine; returned history is detached',()=>{
    const engine=createSimulationEngine(device(),config());
    const m=new SimulationMonitor(engine,{trace:[pin('N0')]});
    m.applyStimuli({N0:HIGH});
    assert.equal(engine.getState().io.N0.pin,HIGH);
    const trace=m.getTrace();trace.signals[0].id='bad';trace.samples[0].values[0]=LOW;
    const diag=m.getDiagnostics();diag.entries[0].code='bad';
    assert.equal(m.getTrace().signals[0].id,'N0');
    assert.equal(m.getTrace().samples[0].values[0],Z);
    assert.equal(m.getDiagnostics().entries[0].code,'MONITOR_INITIALIZED');
});
