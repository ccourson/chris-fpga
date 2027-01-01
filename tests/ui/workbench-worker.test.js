import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { WorkbenchWorker } from '../../src/ui/worker-core.js';

const load=relative=>JSON.parse(readFileSync(new URL(relative,import.meta.url),'utf8'));
const device=()=>load('../../devices/cfa-micro-v1.0.0.json');
const config=()=>load('../../examples/counter4-cfa-micro.json');
const definition=()=>load('../../examples/counter4-verification.json');
const bits=state=>['N1','W0','W1','S0'].map(id=>state.io[id].pin);
function initialized(){
    const worker=new WorkbenchWorker();
    const result=worker.handle({type:'initialize',device:device(),config:config()});
    assert.equal(result.ok,true);
    return {worker,result};
}

test('worker initializes formal device stopped at tick zero with default traces',()=>{
    const {worker,result}=initialized();
    assert.equal(result.state.tick,0);
    assert.deepEqual(bits(result.state),[2,2,2,2]);
    assert.equal(result.trace.signals.length,6);
    assert.equal(result.trace.samples.length,1);
    assert.equal(worker.handle({type:'snapshot'}).state.tick,0);
});

test('virtual pin reset, manual pulse, step and runTick drive the real counter',()=>{
    const {worker}=initialized();
    const call=(type,extra={})=>{
        const result=worker.handle({type,...extra});
        assert.equal(result.ok,true,result.error?.message);return result;
    };
    call('stimulus',{stimuli:{N0:1}});
    assert.deepEqual(bits(call('pulse',{clock:'CLK0'}).state),[0,0,0,0]);
    call('stimulus',{stimuli:{N0:0}});
    assert.deepEqual(bits(call('pulse',{clock:'CLK0'}).state),[1,0,0,0]);
    const hold=call('step');assert.equal(hold.state.tick,5);assert.deepEqual(bits(hold.state),[1,0,0,0]);
    const low=call('runTick',{clock:'CLK0'});assert.equal(low.state.clocks.sources.CLK0.value,0);
    const high=call('runTick',{clock:'CLK0'});assert.deepEqual(bits(high.state),[0,1,0,0]);
    assert.equal(high.state.tick,7);
});

test('invalid draft is rejected transactionally and active simulation stays intact',()=>{
    const {worker}=initialized();
    worker.handle({type:'stimulus',stimuli:{N0:1}});
    const before=worker.handle({type:'pulse',clock:'CLK0'});
    const draft=config();draft.blocks[0].config.elements[0].logic.lut='invalid';
    const failed=worker.handle({type:'apply',config:draft});
    assert.equal(failed.ok,false);
    assert.match(failed.error.message,/LUT/);
    assert.deepEqual(failed.state,before.state);
    assert.deepEqual(failed.trace,before.trace);
    assert.equal(worker.handle({type:'snapshot'}).state.tick,2);
});

test('valid draft activates a fresh engine and periodic clock runs without manual toggling',()=>{
    const {worker}=initialized();
    worker.handle({type:'pulse',clock:'CLK0'});
    const draft=config();draft.clocks.sources[0]={id:'CLK0',mode:'periodic',lowTicks:1,highTicks:1};
    const applied=worker.handle({type:'apply',config:draft});
    assert.equal(applied.ok,true);
    assert.equal(applied.state.tick,0);
    assert.equal(applied.config.clocks.sources[0].mode,'periodic');
    assert.equal(worker.handle({type:'pulse',clock:'CLK0'}).ok,false);
    const first=worker.handle({type:'runTick',clock:'CLK0'});
    assert.equal(first.state.tick,1);
    assert.equal(first.state.clocks.sources.CLK0.value,1);
    assert.equal(worker.handle({type:'runTick',clock:'CLK0'}).state.clocks.sources.CLK0.value,0);
});

test('verification runs independently and trace selection can be changed or disabled',()=>{
    const {worker}=initialized();
    worker.handle({type:'pulse',clock:'CLK0'});
    const before=worker.handle({type:'snapshot'}).state;
    const verified=worker.handle({type:'verify',definition:definition()});
    assert.equal(verified.ok,true);assert.equal(verified.verification.passed,true);
    assert.equal(verified.verification.assertions.length,136);
    assert.deepEqual(verified.state,before);
    const trace=worker.handle({type:'trace',selectors:[{kind:'pin',id:'N0'}]});
    assert.equal(trace.trace.signals.length,1);
    assert.equal(trace.trace.samples.length,1);
    assert.equal(worker.handle({type:'trace',selectors:[]}).trace.samples.length,0);
    assert.equal(worker.handle({type:'trace',selectors:[{kind:'pin',id:'UNKNOWN'}]}).ok,false);
    assert.equal(worker.handle({type:'snapshot'}).trace.signals.length,0);
});

test('worker initialization failure, unknown commands, runtime errors and reset are explicit',()=>{
    const worker=new WorkbenchWorker();
    assert.equal(worker.handle({type:'step'}).ok,false);
    const bad=config();bad.deviceVersion='other';
    assert.equal(worker.handle({type:'initialize',device:device(),config:bad}).ok,false);
    assert.equal(worker.handle({type:'initialize',device:device(),config:config()}).ok,true);
    assert.equal(worker.handle({type:'unrecognized'}).ok,false);
    const failed=worker.handle({type:'stimulus',stimuli:{N0:4}});
    assert.equal(failed.ok,false);assert.equal(failed.diagnostics.entries.at(-1).code,'INVALID_STIMULUS');
    assert.equal(worker.handle({type:'reset'}).state.tick,0);
});

test('real worker entry exchanges structured messages across an isolated worker thread',async()=>{
    // Adapt the browser's self message API to a real Node worker thread;
    // the actual browser worker entry and structured-clone protocol are unchanged.
    const entry=new URL('../../src/ui/worker.js',import.meta.url).href;
    const source=`import {parentPort} from 'node:worker_threads';
globalThis.self={addEventListener:(name,fn)=>parentPort.on(name,data=>fn({data})),postMessage:data=>parentPort.postMessage(data)};
await import(${JSON.stringify(entry)});`;
    const worker=new Worker(new URL('data:text/javascript,'+encodeURIComponent(source)));
    let requestId=0;
    const send=(type,data={})=>new Promise((resolve,reject)=>{
        const id=++requestId;
        worker.once('error',reject);
        worker.once('message',reply=>{
            worker.removeListener('error',reject);
            if(reply.requestId!==id)reject(new Error('Incorrect request ID'));else resolve(reply);
        });
        worker.postMessage({requestId:id,type,...data});
    });
    try{
        const initial=await send('initialize',{device:device(),config:config()});
        assert.equal(initial.ok,true);
        await send('stimulus',{stimuli:{N0:1}});
        const pulse=await send('pulse',{clock:'CLK0'});
        assert.deepEqual(bits(pulse.state),[0,0,0,0]);
        assert.equal(pulse.state.tick,2);
        assert.equal((await send('snapshot')).state.tick,2);
    }finally{await worker.terminate();}
});
