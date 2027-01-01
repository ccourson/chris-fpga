import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSimulationEngine } from '../../src/core/device-model.js';
import { blankConfiguration,counterProject } from '../../src/ui/project.js';
import { compileProgram,PROGRAM_BYTES } from '../../src/native/program.js';
import { profileIndex,crc32 } from '../../src/native/profile-index.js';
import { validateTestDefinition } from '../../src/core/verification.js';
const root=fileURLToPath(new URL('../../',import.meta.url));
const load=path=>JSON.parse(readFileSync(join(root,path),'utf8'));
const device=load('devices/cfa-micro-v1.0.0.json'),counter=load('examples/counter4-cfa-micro.json'),profile=profileIndex(device);
const compiler=process.env.CXX||'g++';
const index=(list,id)=>list.findIndex(x=>x.id===id);
const pin=id=>index(profile.pins,id),block=id=>index(profile.blocks,id),clock=id=>profile.clocks.indexOf(id),segment=id=>index(profile.segments,id);
let temp,probe,unit,sequence=0;
function command(exe,args,options={}){
    const result=spawnSync(exe,args,{cwd:root,encoding:'utf8',timeout:30000,maxBuffer:16*1024*1024,...options});
    if(result.error)throw new Error(`${exe}: ${result.error.message}. Native M12 tests require a C++11 compiler (g++ or CXX).`);
    assert.equal(result.status,0,`${exe} ${args.join(' ')}\n${result.stderr}\n${result.stdout?.slice(-1000)}`);return result.stdout;
}
before(()=>{
    temp=mkdtempSync(join(tmpdir(),'cfa-native-'));probe=join(temp,'probe');unit=join(temp,'unit');
    const flags=['-std=c++11','-O2','-Wall','-Wextra','-Wpedantic','-Werror','-fno-exceptions','-fno-rtti','src/native/cfa_engine.cpp'];
    command(compiler,[...flags,'tools/native-probe.cpp','-o',probe]);command(compiler,[...flags,'tests/native/engine-unit.cpp','-o',unit]);
});
after(()=>{if(temp)rmSync(temp,{recursive:true,force:true});});
function programFile(config){const path=join(temp,`program-${sequence++}.cfap`);writeFileSync(path,compileProgram(device,config));return path;}
function native(config,commands){return command(probe,[programFile(config)],{input:commands.join('\n')+'\nquit\n'}).trim().split('\n').map(JSON.parse);}
const clockState=c=>[c.previous,c.value,c.rising,c.falling];
function flatten(s,status=0){
    const roots=Array(profile.segments.length);
    for(const net of s.routing.nets)for(const id of net.segments)roots[segment(id)]=segment(net.id);
    return {status,loaded:true,tick:s.tick,settled:s.settled,phase:['initialize','stimulus','pre-clock','post-clock'].indexOf(s.phase),iterations:s.iterations,
        error:s.error?[s.error.resource===null?-1:block(s.error.resource),s.error.localIterations??0]:null,
        clocks:profile.clocks.map(id=>clockState(s.clocks.sources[id])),sinks:profile.blocks.map(b=>clockState(s.clocks.sinks[b.clock])),
        blocks:profile.blocks.map(b=>{const v=s.blocks[b.id];return {inputs:v.inputs,settled:v.settled,iterations:v.iterations,elements:v.elements.map(e=>[e.lutOutput,e.register,e.clock,e.output])};}),
        pins:profile.pins.map(p=>{const v=s.io[p.id];return [v.fabricData,v.outputEnable,v.effectiveEnable,v.externalDrive,v.internalDrive,v.pin,v.fabricInput,v.contention,v.externalDrivers];}),
        segments:profile.segments.map(sg=>s.routing.segments[sg.id]),ports:profile.ports.map(p=>p.direction==='output'?3:s.routing.inputs[p.id]),roots};
}
function encode(action){
    if(action.action==='reset')return 'reset';if(action.action==='assert')return 'snapshot';if(action.action==='run')return 'run '+action.ticks;
    if(action.action==='step'){const entries=Object.entries(action.clockUpdates??{});return 'step '+entries.length+' '+entries.map(([id,value])=>`${clock(id)} ${value}`).join(' ');}
    const entries=Object.entries(action.stimuli).map(([id,value])=>[id,Array.isArray(value)?value:[value]]);
    return 'stimulus '+entries.length+' '+entries.map(([id,values])=>[pin(id),values.length,...values].join(' ')).join(' ');
}
function parity(config,actions){
    const sim=createSimulationEngine(device,config),results=native(config,actions.map(encode));
    assert.equal(results.length,actions.length+1);assert.deepEqual(results[0],flatten(sim.getState()),'initial state');
    actions.forEach((a,i)=>{
        let status=0;
        try{if(a.action==='step')sim.step(a.clockUpdates??{});else if(a.action==='run')sim.run(a.ticks);else if(a.action==='stimulus')sim.applyStimuli(a.stimuli);else if(a.action==='reset')sim.reset();}
        catch(error){if(error.code!=='NON_CONVERGENCE')throw error;status=7;}
        assert.deepEqual(results[i+1],flatten(sim.getState(),status),`state after action ${i+1}: ${JSON.stringify(a)}`);
    });return results;
}
const st=stimuli=>({action:'stimulus',stimuli}),step=(clockUpdates={})=>({action:'step',clockUpdates}),run=ticks=>({action:'run',ticks}),reset={action:'reset'};
const blank=()=>structuredClone(blankConfiguration(device));
const connect=(c,port,segment)=>c.routing.connections.push({port,segment});
const elem=(c,b,index,lut,inputs,options={})=>{c.blocks.find(x=>x.id===b).config.elements[index]={logic:{lut,outputMode:'combinational',clockEdge:'rising',resetValue:0,...options.logic},inputs:[...inputs,...Array(4-inputs.length).fill('0')],reset:options.reset??'0'};};
const setIO=(c,id,mode,enableMode='always')=>{c.io.find(x=>x.id===id).config={mode,enableMode};};

test('generated profile is reproducible and native exhaustive LUT/unit tests pass',()=>{
    command(process.execPath,['tools/generate-native-profile.js','--check']);
    const report=command(unit,[]);assert.match(report,/Native unit tests passed/);console.log(report.trim());
});

test('portable compiler produces deterministic versioned program from formal config and saved project',()=>{
    const bytes=compileProgram(device,counter);assert.equal(bytes.length,272);assert.equal(bytes.length,PROGRAM_BYTES);
    assert.deepEqual(bytes,compileProgram(device,structuredClone(counterProject(device,counter).configuration)));
    assert.equal(new DataView(bytes.buffer).getUint32(bytes.length-4,true),crc32(bytes.subarray(0,-4)));
    const wrong=structuredClone(counter);wrong.deviceVersion='9.0.0';assert.throws(()=>compileProgram(device,wrong),/different device/);
    const changed=structuredClone(device);changed.version='9.0.0';assert.throws(()=>compileProgram(changed,counter),/formal CFA-Micro/);
    const projectPath=join(temp,'project.json'),out=join(temp,'project.cfap');writeFileSync(projectPath,JSON.stringify(counterProject(device,counter)));
    command(process.execPath,['tools/compile-native-program.js',projectPath,out]);assert.deepEqual(new Uint8Array(readFileSync(out)),bytes);
});

test('native engine passes all 136 formal counter assertions plus full-state parity at all 35 actions',()=>{
    const definition=validateTestDefinition(load('examples/counter4-verification.json'));
    const results=parity(counter,definition.steps);let assertions=0;
    for(let i=0;i<definition.steps.length;i++)for(const a of definition.steps[i].assertions){
        const state=results[i+1],s=a.signal;let value;
        if(s.kind==='pin')value=state.pins[pin(s.id)][5];else if(s.kind==='register')value=state.blocks[block(s.id)].elements[s.index][1];
        else if(s.kind==='blockOutput')value=state.blocks[block(s.id)].elements[s.index][3];else if(s.kind==='segment')value=state.segments[segment(s.id)];
        else if(s.kind==='clockSource')value=state.clocks[clock(s.id)][1];else value=state.sinks[profile.blocks.findIndex(b=>b.clock===s.id)][1];
        assert.equal(value,a.expected,`formal step ${i} ${s.kind} ${s.id}`);assertions++;
    }
    assert.equal(assertions,136);assert.equal(definition.steps.length,35);
});

test('periodic clocks, strict falling edges, X/Z clocks, reset and bounded runs match reference',()=>{
    const c=structuredClone(counter);c.clocks.sources[0]={id:'CLK0',mode:'periodic',lowTicks:2,highTicks:3};
    c.clocks.sources[1]={id:'CLK1',mode:'periodic',lowTicks:1,highTicks:2};c.clocks.connections.push({sink:'LB3.clock',source:'CLK1'});
    elem(c,'LB3',0,0x5555,['le:0'],{logic:{outputMode:'registered',clockEdge:'falling',resetValue:1},reset:'1'});
    parity(c,[st({N0:1}),run(5),st({N0:0}),run(41),run(0),reset,st({N0:1}),run(1024)]);
    parity(counter,[st({N0:1}),step({CLK0:2}),step({CLK0:1}),step({CLK0:3}),step({CLK0:0}),step({CLK0:1}),st({N0:2}),step({CLK0:0}),step({CLK0:1}),reset]);
    const large=blank();large.clocks.sources[0]={id:'CLK0',mode:'periodic',lowTicks:2**40,highTicks:2**40+1};parity(large,[run(4)]);
});

test('two blocks sample before either commits, including cross-block registered feedback',()=>{
    const c=blank();elem(c,'LB0',0,0xaaaa,['input:0'],{logic:{outputMode:'registered'},reset:'input:1'});
    elem(c,'LB1',0,0xaaaa,['input:0'],{logic:{outputMode:'registered',resetValue:1},reset:'input:1'});
    for(const [p,s] of [['LB0.out0','V1.0.t0'],['LB1.in0','V1.0.t0'],['LB1.out0','V1.0.t1'],['LB0.in0','V1.0.t1'],['N0.read','H0.0.t0'],['LB0.in1','H0.0.t0'],['N1.read','H1.0.t0'],['LB1.in1','H1.0.t0']])connect(c,p,s);
    c.clocks.connections.push({sink:'LB0.clock',source:'CLK0'},{sink:'LB1.clock',source:'CLK0'});
    const results=parity(c,[st({N0:1,N1:1}),step({CLK0:1}),st({N0:0,N1:0}),step({CLK0:0}),step({CLK0:1}),step({CLK0:0}),step({CLK0:1})]);
    assert.deepEqual([results[2].blocks[0].elements[0][1],results[2].blocks[1].elements[0][1]],[0,1]);
    assert.deepEqual([results[5].blocks[0].elements[0][1],results[5].blocks[1].elements[0][1]],[1,0]);
});

test('global net contention and bidirectional IOB enable/readback match reference',()=>{
    const c=blank();elem(c,'LB0',0,0xffff,[]);elem(c,'LB0',1,0xaaaa,['input:0']);
    setIO(c,'N0','bidirectional','signal');
    for(const [p,s] of [['LB0.out0','H0.0.t0'],['N0.data','H0.0.t0'],['W0.read','V0.0.t1'],['N0.enable','H0.0.t1'],['N0.read','H0.0.t2'],['LB0.in0','H0.0.t2']])connect(c,p,s);
    const sw=profile.switches.find(s=>[s.a,s.b].includes('H0.0.t1')&&[s.a,s.b].includes('V0.0.t1'));assert.ok(sw);c.routing.enabledSwitches.push(sw.id);
    parity(c,[st({W0:0,N0:0}),st({W0:1}),st({N0:[]}),st({W0:2}),st({N0:[0,1]}),st({N0:[3,2,0]}),reset]);
    const contention=blank();elem(contention,'LB0',0,0xffff,[]);elem(contention,'LB1',0,0,[]);
    for(const [p,s] of [['LB0.out0','V1.0.t0'],['LB1.out0','V1.0.t0'],['LB0.in0','V1.0.t0']])connect(contention,p,s);
    const state=parity(contention,[st({N0:[0,1]}),st({N0:[]})])[0];assert.equal(state.segments[segment('V1.0.t0')],2);
});

function feedback(local,postClock=false){
    const c=blank();elem(c,'LB0',0,0x4444,[local?'le:0':'input:0','input:1']);
    if(!local){elem(c,'LB1',0,0xaaaa,['input:0']);for(const [p,s] of [['LB0.out0','V1.0.t0'],['LB1.in0','V1.0.t0'],['LB1.out0','V1.0.t1'],['LB0.in0','V1.0.t1']])connect(c,p,s);}
    if(postClock){
        elem(c,'LB2',0,0xaaaa,['input:0'],{logic:{outputMode:'registered'}});c.clocks.connections.push({sink:'LB2.clock',source:'CLK0'});
        for(const [p,s] of [['S0.read','H0.2.t0'],['LB2.in0','H0.2.t0'],['LB2.out0','H0.1.t0'],['LB0.in1','H0.1.t0']])connect(c,p,s);
    }else{connect(c,'N0.read','H0.0.t0');connect(c,'LB0.in1','H0.0.t0');}
    return c;
}
test('local and global oscillations are bounded, retain failure state and recover like JavaScript',()=>{
    for(const local of [true,false]){
        const result=parity(feedback(local),[st({N0:0}),st({N0:1}),step(),st({N0:0}),reset]);
        assert.equal(result[2].status,7);assert.deepEqual(result[2].error,local?[0,64]:[-1,0]);assert.equal(result[3].tick,0);assert.equal(result[4].status,0);
    }
    const result=parity(feedback(false,true),[st({S0:0}),step({CLK0:1}),step({CLK0:0}),st({S0:1}),step({CLK0:1}),reset]);
    assert.equal(result[5].status,7);assert.equal(result[5].phase,3);assert.equal(result[5].tick,3);assert.equal(result[5].blocks[2].elements[0][1],1);assert.equal(result[6].status,0);
});

test('native decoder rejects truncated, corrupt and structurally invalid images without replacing the active engine',()=>{
    const good=compileProgram(device,counter),paths=[];
    function image(bytes){const path=join(temp,`invalid-${paths.length}.cfap`);writeFileSync(path,bytes);paths.push(path);}
    image(good.subarray(0,-1));const checksum=good.slice();checksum[20]^=1;image(checksum);
    // Recalculate CRC to ensure structural validity is checked separately from integrity.
    for(const [offset,value] of [[4,2],[5,0],[20,47],[94,8],[95,0x28],[220,15],[228,2],[264,3]]){
        const bytes=good.slice();bytes[offset]=value;new DataView(bytes.buffer).setUint32(bytes.length-4,crc32(bytes.subarray(0,-4)),true);image(bytes);
    }
    const result=native(counter,['stimulus 1 '+pin('N0')+' 1 1','step 1 0 1',...paths.map(p=>'load '+p),'step 1 9 0','stimulus 1 9 1 0','run 1025','snapshot']);
    const before=result[2];for(let i=0;i<paths.length;i++)assert.deepEqual(result[3+i],{...before,status:1},`invalid image ${i}`);
    assert.deepEqual(result.at(-4),{...before,status:4});assert.deepEqual(result.at(-3),{...before,status:3});assert.deepEqual(result.at(-2),{...before,status:5});assert.deepEqual(result.at(-1),before);
});

test('all 88 enabled switches, all 72 connected ports and eight-driver pin lists match reference',()=>{
    const c=blank();c.routing.enabledSwitches=profile.switches.map(s=>s.id);
    for(const p of profile.ports)connect(c,p.id,p.segments[(p.id.length+profile.ports.indexOf(p))%p.segments.length]);
    for(const b of c.blocks)for(let i=0;i<4;i++)elem(c,b.id,i,i%2?0xffff:0,[]);
    for(const p of c.io)setIO(c,p.id,p.id==='N0'?'input':'output');
    parity(c,[st({N0:[0,1,2,3,3,3,3,3]}),st({N0:[1,1,1,1,1,1,1,1]}),st({N0:[]}),step({CLK0:1,CLK1:3}),run(3),reset]);
});
