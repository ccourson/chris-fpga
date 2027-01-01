import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Signal } from '../../src/core/signal.js';
import { SimulationEngine,SimulationError } from '../../src/core/simulation-engine.js';

const {LOW,HIGH,X,Z} = Signal;
const le = (lut,inputs,options={}) => ({
    logic:{lut,outputMode:'combinational',clockEdge:'rising',resetValue:LOW,...options.logic},
    inputs:[...inputs,...Array(4-inputs.length).fill('0')],
    reset:options.reset ?? '0'
});
const reg = (lut,inputs,reset='0',extra={}) =>
    le(lut,inputs,{reset,logic:{outputMode:'registered',...extra}});
const cell = (id,inputs,outputs,elements,clock=null) =>
    ({id,inputs,outputs,clock,config:{inputCount:inputs.length,elements}});
const pin = (id,mode,{data=null,enable=null,read=null,enableMode='always'}={}) =>
    ({id,data,enable,read,config:{mode,enableMode}});
const manual = (id='C',initial=LOW) => ({id,mode:'manual',initial});

// Each fixture net crosses a programmable H-to-V switch, with output
// ports attached to its horizontal segment and inputs to its vertical segment.
function fixture({blocks=[],io=[],nets=[],sources=[],connections=[]}) {
    const segments=[],switches=[],ports=[],routingConnections=[];
    const outputPorts = new Set([
        ...blocks.flatMap(block=>block.outputs),...io.map(block=>block.read)
    ].filter(id=>id!==null));
    if (!nets.length) segments.push({id:'H0',orientation:'horizontal'});
    nets.forEach((ids,i)=>{
        const h='H'+i,v='V'+i;
        segments.push({id:h,orientation:'horizontal'},{id:v,orientation:'vertical'});
        switches.push({id:'S'+i,a:h,b:v});
        for (const id of ids) {
            const direction=outputPorts.has(id)?'output':'input';
            const segment=direction==='output'?h:v;
            ports.push({id,direction,segments:[segment]});
            routingConnections.push({port:id,segment});
        }
    });
    const device={
        routing:{segments,switchBoxes:[{id:'SB',switches}],connectionBoxes:[{id:'CB',ports}]},
        clocks:{sources:sources.map(s=>s.id),sinks:blocks.map(b=>b.clock).filter(id=>id!==null)},
        blocks:blocks.map(({config,...entry})=>entry),
        io:io.map(({config,...entry})=>entry)
    };
    const config={
        routing:{enabledSwitches:switches.map(s=>s.id),connections:routingConnections},
        clocks:{sources,connections},
        blocks:blocks.map(({id,config})=>({id,config})),
        io:io.map(({id,config})=>({id,config}))
    };
    return {device,config};
}
function engine(f,options) {return new SimulationEngine(f.device,f.config,options);}
const bits = n=>Array.from({length:4},(_,i)=>(n>>>i)&1);
const pins = state=>Array.from({length:4},(_,i)=>state.io['Q'+i].pin);

function counterFixture() {
    return JSON.parse(readFileSync(new URL('../../examples/counter4.json',import.meta.url),'utf8'));
}

test('complete virtual FPGA counter resets, counts twice through all states, wraps and holds',()=>{
    const sim=engine(counterFixture());
    assert.deepEqual(pins(sim.getState()),[X,X,X,X]);
    assert.deepEqual(pins(sim.applyStimuli({RESET:HIGH})),[X,X,X,X]);
    assert.deepEqual(pins(sim.step({C:HIGH})),bits(0));
    sim.applyStimuli({RESET:LOW});
    for(let cycle=1;cycle<=32;cycle++) {
        assert.deepEqual(pins(sim.step({C:LOW})),bits((cycle-1)%16));
        assert.deepEqual(pins(sim.step({C:HIGH})),bits(cycle%16));
        assert.deepEqual(pins(sim.step({C:HIGH})),bits(cycle%16));
    }
    sim.step({C:LOW}); sim.step({C:HIGH});
    assert.deepEqual(pins(sim.applyStimuli({RESET:HIGH})),bits(1));
    sim.step({C:LOW});
    assert.deepEqual(pins(sim.step({C:HIGH})),bits(0));
});

function chainFixture() {
    return fixture({
        blocks:[
            cell('A',['a.in'],['a.out'],[le(0x5555,['input:0'])]),
            cell('B',['b.in'],['b.out'],[le(0xaaaa,['input:0'])]),
            cell('C',['c.in'],['c.out'],[le(0xaaaa,['input:0'])])
        ],
        io:[pin('IN','input',{read:'pin.in'}),pin('OUT','output',{data:'pin.out'})],
        nets:[['pin.in','a.in'],['a.out','b.in'],['b.out','c.in'],['c.out','pin.out']]
    });
}

test('global routing propagates through several blocks and output pin',()=>{
    const sim=engine(chainFixture());
    for(const [input,expected] of [[LOW,HIGH],[HIGH,LOW],[Z,X],[X,X],[LOW,HIGH]]) {
        const state=sim.applyStimuli({IN:input});
        assert.equal(state.io.OUT.pin,expected);
        assert.equal(state.tick,0);
        assert.equal(state.settled,true);
    }
    const steady=sim.applyStimuli({IN:LOW});
    assert.equal(steady.iterations,1);
});

test('assembly declaration order cannot affect global delta results',()=>{
    const f=chainFixture();
    const a=engine(f);
    f.device.blocks.reverse(); f.device.io.reverse();
    f.config.blocks.reverse(); f.config.io.reverse();
    f.device.routing.segments.reverse(); f.config.routing.connections.reverse();
    const b=engine(f);
    assert.deepEqual(a.getState(),b.getState());
    for(const value of [LOW,HIGH,X,Z,LOW]) {
        assert.deepEqual(a.applyStimuli({IN:value}),b.applyStimuli({IN:value}));
    }
});

test('simultaneous cross-block register updates swap states without ordering effects',()=>{
    const f=fixture({
        blocks:[
            cell('A',['a.in','a.reset'],['a.out'],[reg(0xaaaa,['input:0'],'input:1')],'a.clock'),
            cell('B',['b.in','b.reset'],['b.out'],[reg(0xaaaa,['input:0'],'input:1',{resetValue:HIGH})],'b.clock')
        ],
        io:[pin('RESET','input',{read:'reset.read'})],
        nets:[['a.out','b.in'],['b.out','a.in'],['reset.read','a.reset','b.reset']],
        sources:[manual()],connections:[{sink:'a.clock',source:'C'},{sink:'b.clock',source:'C'}]
    });
    const sim=engine(f);
    sim.applyStimuli({RESET:HIGH});
    let state=sim.step({C:HIGH});
    const output=s=>[s.blocks.A.outputs[0],s.blocks.B.outputs[0]];
    assert.deepEqual(output(state),[LOW,HIGH]);
    sim.applyStimuli({RESET:LOW});
    sim.step({C:LOW});
    assert.deepEqual(output(sim.step({C:HIGH})),[HIGH,LOW]);
    sim.step({C:LOW});
    assert.deepEqual(output(sim.step({C:HIGH})),[LOW,HIGH]);
});

test('independent manual and periodic clock domains advance together',()=>{
    const f=fixture({
        blocks:[
            cell('A',[],[null],[reg(0xffff,[])],'a.clock'),
            cell('B',[],[null],[reg(0,[])],'b.clock'),
            cell('F',[],[null],[reg(0xffff,[],'0',{clockEdge:'falling'})],'f.clock')
        ],
        sources:[manual(),{id:'P',mode:'periodic',lowTicks:2,highTicks:2}],
        connections:[{sink:'a.clock',source:'C'},{sink:'b.clock',source:'P'},{sink:'f.clock',source:'P'}]
    });
    const sim=engine(f);
    const q=s=>[s.blocks.A.outputs[0],s.blocks.B.outputs[0],s.blocks.F.outputs[0]];
    assert.deepEqual(q(sim.step({C:HIGH})),[HIGH,X,X]);
    assert.deepEqual(q(sim.step()),[HIGH,LOW,X]);
    assert.deepEqual(q(sim.run(2)),[HIGH,LOW,HIGH]);
});

function feedbackFixture(postClock=false,local=false) {
    const loopA=local?cell('A',['a.enable'],['a.out'],[le(0x4444,['le:0','input:0'])]):
        cell('A',['a.feedback','a.enable'],['a.out'],[le(0x4444,['input:0','input:1'])]);
    const blocks=[loopA];
    const nets=local?[['a.out']]:[['a.out','b.in'],['b.out','a.feedback']];
    if(!local) blocks.push(cell('B',['b.in'],['b.out'],[le(0xaaaa,['input:0'])]));
    const io=[pin('EN','input',{read:'en.read'})];
    let sources=[],connections=[];
    if(postClock) {
        blocks.push(cell('REG',['reg.in'],['reg.out'],[reg(0xaaaa,['input:0'])],'reg.clock'));
        nets.push(['en.read','reg.in'],['reg.out','a.enable']);
        sources=[manual()];connections=[{sink:'reg.clock',source:'C'}];
    } else nets.push(['en.read','a.enable']);
    return fixture({blocks,io,nets,sources,connections});
}

test('global feedback oscillation is bounded, identifies phase and can recover',()=>{
    const sim=engine(feedbackFixture(),{maxDelta:8});
    assert.equal(sim.applyStimuli({EN:LOW}).blocks.A.outputs[0],LOW);
    assert.throws(()=>sim.applyStimuli({EN:HIGH}),e=>e instanceof SimulationError &&
        e.code==='NON_CONVERGENCE'&&e.phase==='stimulus'&&e.tick===0&&e.iterations===8&&e.resource===null);
    const failed=sim.getState();
    assert.equal(failed.settled,false);
    assert.equal(failed.error.code,'NON_CONVERGENCE');
    assert.throws(()=>sim.step(),e=>e.phase==='pre-clock'&&e.tick===0);
    assert.equal(sim.getState().clocks.tick,0);
    assert.equal(sim.applyStimuli({EN:LOW}).blocks.A.outputs[0],LOW);
    assert.equal(sim.getState().error,null);
});

test('local non-convergence is classified by block resource and global tick',()=>{
    const sim=engine(feedbackFixture(false,true),{maxDelta:8});
    sim.applyStimuli({EN:LOW});
    assert.throws(()=>sim.applyStimuli({EN:HIGH}),e=>e instanceof SimulationError &&
        e.phase==='stimulus'&&e.resource==='A'&&e.localIterations===64);
    assert.equal(sim.getState().settled,false);
    assert.equal(sim.applyStimuli({EN:LOW}).blocks.A.outputs[0],LOW);
});

test('post-clock failure retains the advanced tick and committed register state',()=>{
    const sim=engine(feedbackFixture(true),{maxDelta:8});
    sim.applyStimuli({EN:LOW});
    sim.step({C:HIGH});
    assert.equal(sim.getState().blocks.REG.outputs[0],LOW);
    sim.step({C:LOW});
    sim.applyStimuli({EN:HIGH});
    assert.throws(()=>sim.step({C:HIGH}),e=>e.phase==='post-clock'&&e.tick===3);
    const state=sim.getState();
    assert.equal(state.tick,3);
    assert.equal(state.blocks.REG.outputs[0],HIGH);
    assert.equal(state.blocks.REG.pending,false);
    assert.equal(state.error.phase,'post-clock');
    const reset=sim.reset();
    assert.equal(reset.tick,0);
    assert.equal(reset.error,null);
});

test('global routing and pad contention both remain inspectable',()=>{
    const f=fixture({
        blocks:[cell('LOW',[],['lo'],[le(0,[])]),cell('HIGH',[],['hi'],[le(0xffff,[])])],
        io:[pin('OUT','output',{data:'out.data'}),pin('OTHER','output',{data:'other.data'})],
        nets:[['lo','hi','out.data'],['other.data']]
    });
    const sim=engine(f);
    const state=sim.getState();
    assert.equal(state.io.OUT.pin,X);
    assert.equal(state.io.OTHER.pin,Z);
    const net=state.routing.nets.find(n=>n.drivers.length===2);
    assert.equal(net.value,X);
    assert.deepEqual(net.drivers.map(d=>d.value).sort(),[LOW,HIGH]);
    const contested=sim.applyStimuli({OTHER:[LOW,HIGH]});
    assert.equal(contested.io.OTHER.pin,X);
    assert.equal(contested.io.OTHER.contention,true);
});

test('global routing controls a bidirectional IOB data and enable with readback',()=>{
    const f=fixture({
        io:[pin('DATA','input',{read:'data.read'}),pin('EN','input',{read:'en.read'}),
            pin('BIDIR','bidirectional',{data:'bidir.data',enable:'bidir.enable',read:'bidir.read',enableMode:'signal'})],
        blocks:[cell('R',['r.in'],[null],[le(0xaaaa,['input:0'])])],
        nets:[['data.read','bidir.data'],['en.read','bidir.enable'],['bidir.read','r.in']]
    });
    const sim=engine(f);
    let state=sim.applyStimuli({DATA:HIGH,EN:LOW,BIDIR:LOW});
    assert.equal(state.io.BIDIR.internalDrive,Z);
    assert.equal(state.blocks.R.outputs[0],LOW);
    state=sim.applyStimuli({EN:HIGH});
    assert.equal(state.io.BIDIR.contention,true);
    assert.equal(state.blocks.R.outputs[0],X);
    state=sim.applyStimuli({BIDIR:[]});
    assert.equal(state.io.BIDIR.pin,HIGH);
    assert.equal(state.blocks.R.outputs[0],HIGH);
});

test('reset and replay restore complete deterministic machine state',()=>{
    const sim=engine(counterFixture());
    const initial=sim.getState();
    function replay() {
        return [sim.applyStimuli({RESET:HIGH}),sim.step({C:HIGH}),
            sim.applyStimuli({RESET:LOW}),sim.step({C:LOW}),sim.step({C:HIGH})];
    }
    const first=replay();
    assert.deepEqual(sim.reset(),initial);
    assert.deepEqual(replay(),first);
});

test('bounded batch run matches individual steps with a periodic counter',()=>{
    const f=counterFixture();
    f.config.clocks.sources=[{id:'C',mode:'periodic',lowTicks:1,highTicks:1}];
    const a=engine(f,{maxBatch:10}),b=engine(f,{maxBatch:10});
    for(const sim of [a,b]) {sim.applyStimuli({RESET:HIGH});sim.step();sim.applyStimuli({RESET:LOW});}
    const before=a.getState();
    for(const invalid of [-1,1.5,11,Infinity,'3']) {
        assert.throws(()=>a.run(invalid),RangeError);
        assert.deepEqual(a.getState(),before);
    }
    assert.deepEqual(a.run(0),before);
    const batch=a.run(10);
    let single;
    for(let i=0;i<10;i++) single=b.step();
    assert.deepEqual(batch,single);
    assert.deepEqual(pins(batch),bits(5));
});

test('invalid stimuli and manual updates are atomic',()=>{
    const sim=engine(counterFixture());
    const before=sim.getState();
    for(const invalid of [null,[],{unknown:LOW},{RESET:4},{RESET:[LOW,NaN]},
        {RESET:Array(1)},{RESET:LOW,unknown:HIGH}]) {
        assert.throws(()=>sim.applyStimuli(invalid),TypeError);
        assert.deepEqual(sim.getState(),before);
    }
    for(const invalid of [null,[],{C:'1'},{C:HIGH,unknown:LOW},{C:undefined}]) {
        assert.throws(()=>sim.step(invalid),TypeError);
        assert.deepEqual(sim.getState(),before);
    }
});

test('assembly validation rejects missing configs, duplicate IDs and invalid port binding',()=>{
    for(const alter of [
        f=>f.config.blocks.length=0,
        f=>f.config.io.pop(),
        f=>f.config.blocks.push({...f.config.blocks[0]}),
        f=>f.config.io.push({id:'unknown',config:{mode:'input',enableMode:'disabled'}}),
        f=>f.device.io[0].id='counter',
        f=>f.device.blocks[0].inputs=['unknown'],
        f=>f.device.blocks[0].inputs=['counter.out0'],
        f=>f.device.blocks[0].outputs[0]='counter.reset',
        f=>f.device.blocks[0].outputs[1]='counter.out0',
        f=>f.device.blocks[0].outputs.pop(),
        f=>f.device.io[0].read='counter.out0',
        f=>f.device.blocks[0].clock='unknown'
    ]) {
        const f=counterFixture();
        alter(f);
        assert.throws(()=>engine(f),TypeError);
    }
    for(const options of [{maxDelta:0},{maxDelta:1025},{maxBatch:1025},{maxBatch:0}]) {
        assert.throws(()=>engine(counterFixture(),options),TypeError);
    }
});

test('device inputs and returned snapshots are detached from live configuration and state',()=>{
    const f=counterFixture();
    const sim=engine(f);
    f.device.blocks[0].outputs[0]=null;
    f.config.blocks[0].config.elements[0].logic.lut=0;
    const drivers=[HIGH];
    const state=sim.applyStimuli({RESET:drivers});
    drivers[0]=LOW;
    state.io.RESET.externalDrivers[0]=LOW;
    state.blocks.counter.outputs[0]=LOW;
    assert.deepEqual(pins(sim.step({C:HIGH})),bits(0));
    sim.applyStimuli({RESET:LOW});
    sim.step({C:LOW});
    assert.deepEqual(pins(sim.step({C:HIGH})),bits(1));
});

test('empty device and disconnected ports remain valid with Z reading and no clocks',()=>{
    const empty=engine(fixture({}));
    assert.equal(empty.step().tick,1);
    const f=fixture({
        blocks:[cell('A',[null],[null],[reg(0xffff,[])])],
        io:[pin('I','input'),pin('O','output')]
    });
    const sim=engine(f);
    assert.equal(sim.step().blocks.A.outputs[0],X);
    assert.equal(sim.getState().io.O.pin,Z);
    assert.equal(sim.applyStimuli({I:HIGH}).io.I.pin,HIGH);
});
