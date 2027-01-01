import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSimulationEngine,validateConfiguration } from '../../src/core/device-model.js';
import { WorkbenchWorker } from '../../src/ui/worker-core.js';
import { PROJECT_STORAGE_KEY,MAX_PROJECT_BYTES,createProject,validateProject,parseProjectJSON,serializeProjectJSON,newProject,counterProject,projectFilename,readAutosave,writeAutosave } from '../../src/ui/project.js';

const load=relative=>JSON.parse(readFileSync(new URL(relative,import.meta.url),'utf8'));
const device=load('../../devices/cfa-micro-v1.0.0.json');
const config=load('../../examples/counter4-cfa-micro.json');
const counter=()=>counterProject(device,config);
function memoryStorage(){
    const map=new Map();return {getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value)};
}

test('project round-trip preserves normalized programming and metadata, not runtime state',()=>{
    const project=createProject(device,config,{name:' Counter ',author:'Chris',description:'A\nB'});
    const parsed=parseProjectJSON(device,serializeProjectJSON(device,project));
    assert.deepEqual(parsed,project);assert.equal(parsed.metadata.name,'Counter');
    assert.deepEqual(parsed.configuration,validateConfiguration(device,config));
    assert.deepEqual(Object.keys(parsed),['format','schemaVersion','metadata','configuration']);
    assert.ok(Object.isFrozen(parsed)&&Object.isFrozen(parsed.metadata)&&Object.isFrozen(parsed.configuration));
    const withRuntime={...project,tick:7,state:{registers:[1]}};
    assert.deepEqual(validateProject(device,withRuntime),project);
    assert.equal(projectFilename(project),'Counter.cfa.json');
    assert.equal(projectFilename({metadata:{name:'../a / b'}}),'a-b.cfa.json');
    assert.equal(projectFilename({metadata:{name:'😀'}}),'fpga-project.cfa.json');
});

test('unprogrammed device has all required resources but no enabled routing, outputs or clock assignments',()=>{
    const project=newProject(device),c=project.configuration;
    assert.deepEqual(c.routing,{enabledSwitches:[],connections:[]});assert.deepEqual(c.clocks.connections,[]);
    assert.equal(c.blocks.length,device.blocks.length);assert.equal(c.io.length,device.io.length);
    assert.ok(c.io.every(p=>p.config.mode==='input'&&p.config.enableMode==='disabled'));
    assert.ok(c.blocks.every(b=>b.config.elements.every(e=>e.logic.lut===0&&e.logic.outputMode==='combinational'&&e.inputs.every(i=>i==='Z'))));
    const engine=createSimulationEngine(device,c),state=engine.getState();
    assert.ok(state.settled);assert.equal(state.tick,0);
    assert.ok(Object.values(state.io).every(pin=>pin.pin===3&&pin.internalDrive===3));
    assert.ok(Object.values(state.blocks).every(block=>block.outputs.every(v=>v===0)));
});

test('project rejects bad JSON, unsupported schemas, foreign devices, invalid routes and metadata',()=>{
    for(const text of ['','{','null','[]','{}',JSON.stringify({...counter(),schemaVersion:2}),JSON.stringify({...counter(),format:'cfa-configuration'}),' '.repeat(MAX_PROJECT_BYTES+1)])
        assert.throws(()=>parseProjectJSON(device,text));
    assert.throws(()=>parseProjectJSON(device,'é'.repeat(MAX_PROJECT_BYTES/2+1)),/1 MiB/);
    const bad=structuredClone(counter());bad.configuration.deviceVersion='9.0.0';assert.throws(()=>validateProject(device,bad),/different device/);
    const badRoute=structuredClone(counter());badRoute.configuration.blocks[0].config.elements[0].inputs[0]='le:9';assert.throws(()=>validateProject(device,badRoute),/route/);
    for(const metadata of [null,{name:'',author:'',description:''},{name:'a'.repeat(101),author:'',description:''},{name:'ok',author:9,description:''},{name:'ok',author:'',description:'a'.repeat(2001)}])assert.throws(()=>createProject(device,config,metadata));
    assert.deepEqual(parseProjectJSON(device,'\uFEFF'+serializeProjectJSON(device,counter())),counter());
});

test('autosave is optional and invalid stored data is not overwritten by a read',()=>{
    const storage=memoryStorage();assert.deepEqual(readAutosave(device,storage),{project:null,error:null});
    assert.equal(writeAutosave(device,storage,counter()).ok,true);assert.deepEqual(readAutosave(device,storage).project,counter());
    const next=newProject(device);assert.equal(writeAutosave(device,storage,next).ok,true);assert.deepEqual(readAutosave(device,storage).project,next);
    storage.setItem(PROJECT_STORAGE_KEY,'corrupt');assert.match(readAutosave(device,storage).error,/Invalid project JSON/);assert.equal(storage.getItem(PROJECT_STORAGE_KEY),'corrupt');
    const blocked={getItem(){throw new Error('blocked');},setItem(){throw new Error('quota');}};
    assert.deepEqual(readAutosave(device,blocked),{project:null,error:'blocked'});
    assert.deepEqual(writeAutosave(device,blocked,next),{ok:false,error:'quota'});
    assert.equal(storage.getItem(PROJECT_STORAGE_KEY),'corrupt');
});

test('opening a project resets runtime, trace selection and external drivers; invalid open preserves all state',()=>{
    const worker=new WorkbenchWorker();
    const call=(type,extra={})=>{const result=worker.handle({type,...extra});assert.equal(result.ok,true,result.error?.message);return result;};
    call('initialize',{device,config});call('stimulus',{stimuli:{N0:1}});call('pulse',{clock:'CLK0'});call('stimulus',{stimuli:{N0:0}});call('pulse',{clock:'CLK0'});call('trace',{selectors:[]});
    const prior=call('snapshot');assert.equal(prior.state.tick,4);assert.equal(prior.trace.signals.length,0);
    const bad=structuredClone(config);bad.deviceVersion='0.0.0';const rejected=worker.handle({type:'openProject',config:bad});
    assert.equal(rejected.ok,false);assert.deepEqual(rejected.state,prior.state);assert.deepEqual(rejected.trace,prior.trace);
    const blank=call('openProject',{config:newProject(device).configuration});assert.equal(blank.state.tick,0);assert.equal(blank.trace.signals.length,6);assert.equal(blank.trace.samples.length,1);
    assert.ok(Object.values(blank.state.io).every(pin=>pin.pin===3&&pin.externalDrivers.length===0));
    const reopened=call('openProject',{config:counter().configuration});assert.equal(reopened.state.tick,0);assert.deepEqual(reopened.config,counter().configuration);
    const def=load('../../examples/counter4-verification.json');assert.equal(call('verify',{definition:def}).verification.passed,true);
});
