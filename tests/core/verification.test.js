import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Signal } from '../../src/core/signal.js';
import { createSimulationEngine } from '../../src/core/device-model.js';
import { validateTestDefinition,parseTestJSON,serializeTestJSON,runVerification,
    validateVerificationResult,parseResultJSON,serializeResultJSON } from '../../src/core/verification.js';
const {LOW,HIGH,X,Z}=Signal;
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const device=()=>JSON.parse(read('../../devices/cfa-micro-v1.0.0.json'));
const config=()=>JSON.parse(read('../../examples/counter4-cfa-micro.json'));
const definition=()=>JSON.parse(read('../../examples/counter4-verification.json'));
const pin=id=>({kind:'pin',id});
const simple=steps=>({format:'cfa-verification',schemaVersion:1,name:'Test',deviceId:'cfa-micro',deviceVersion:'1.0.0',steps});
const assertion=(id,expected)=>({signal:pin(id),expected});

test('formal counter vectors run all actions and pass all 136 assertions',()=>{
    const result=runVerification(device(),config(),definition());
    assert.equal(result.passed,true);
    assert.equal(result.completedSteps,35);
    assert.equal(result.assertions.length,136);
    assert.ok(result.assertions.every(a=>a.passed));
    assert.equal(result.error,null);
    assert.deepEqual(runVerification(device(),config(),definition()),result);
});

test('verification executes independently of an active simulator',()=>{
    const live=createSimulationEngine(device(),config());
    live.applyStimuli({N0:HIGH});live.step({CLK0:HIGH});
    const before=live.getState();
    assert.equal(runVerification(device(),config(),definition()).passed,true);
    assert.deepEqual(live.getState(),before);
});

test('four-state assertion results distinguish X and Z and continue on mismatch',()=>{
    const vector=simple([
        {action:'assert',assertions:[assertion('N0',Z),assertion('N1',X),assertion('N0',X)]},
        {action:'stimulus',stimuli:{N0:HIGH},assertions:[assertion('N0',HIGH)]}
    ]);
    const result=runVerification(device(),config(),vector);
    assert.equal(result.passed,false);
    assert.equal(result.error,null);
    assert.equal(result.completedSteps,2);
    assert.deepEqual(result.assertions.map(a=>a.passed),[true,true,false,true]);
    assert.equal(result.assertions[2].actual,Z);
});

test('test and result JSON round-trip, including failed assertion result',()=>{
    const parsed=parseTestJSON(read('../../examples/counter4-verification.json'));
    assert.deepEqual(parseTestJSON(serializeTestJSON(parsed)),parsed);
    const result=runVerification(device(),config(),simple([{action:'assert',assertions:[assertion('N1',LOW)]}]));
    assert.deepEqual(parseResultJSON(serializeResultJSON(result)),result);
    const success=runVerification(device(),config(),parsed);
    assert.deepEqual(parseResultJSON(serializeResultJSON(success)),success);
    assert.throws(()=>parseTestJSON('{'),SyntaxError);
    assert.throws(()=>parseResultJSON('{'),SyntaxError);
});

test('malformed and excessive test vectors rejected before simulation',()=>{
    const good=simple([{action:'assert',assertions:[assertion('N0',Z)]}]);
    for(const change of [
        d=>d.schemaVersion=2,d=>d.format='bad',d=>d.steps=[],
        d=>d.steps[0].action='bad',d=>d.steps[0].assertions=[],
        d=>d.steps[0].assertions[0].expected='1',
        d=>d.steps[0].assertions[0].signal={kind:'register',id:'LB0'},
        d=>d.steps.push({action:'stimulus',stimuli:{N0:Array(1)}}),
        d=>d.steps.push({action:'step',clockUpdates:{CLK0:4}}),
        d=>d.steps.push({action:'run',ticks:1025}),
        d=>d.steps.push(...Array(5).fill({action:'run',ticks:1024})),
        d=>d.steps.push(...Array(1024).fill({action:'assert'})),
        d=>d.steps[0].assertions=Array(8193).fill(assertion('N0',Z))
    ]) {
        const copy=structuredClone(good);change(copy);
        assert.throws(()=>validateTestDefinition(copy),TypeError);
    }
});

test('device mismatch, invalid configuration and unknown assertion resource yield failed results',()=>{
    let vector=simple([{action:'assert',assertions:[assertion('N0',Z)]}]);
    vector.deviceVersion='0.0.0';
    let result=runVerification(device(),config(),vector);
    assert.equal(result.error.code,'INVALID_TEST_DEVICE');
    assert.equal(result.completedSteps,0);
    assert.deepEqual(parseResultJSON(serializeResultJSON(result)),result);
    vector.deviceVersion='1.0.0';
    const c=config();c.deviceVersion='0.0.0';
    result=runVerification(device(),c,vector);
    assert.equal(result.error.code,'INVALID_CONFIGURATION');
    vector.steps[0].assertions[0].signal.id='unknown';
    result=runVerification(device(),config(),vector);
    assert.equal(result.error.code,'INVALID_TEST_SIGNAL');
    assert.equal(result.completedSteps,0);
});

test('runtime action failure stops runner, captures diagnostic and preserves earlier assertions',()=>{
    const vector=simple([
        {action:'assert',assertions:[assertion('N0',Z)]},
        {action:'stimulus',stimuli:{unknown:HIGH}},
        {action:'assert',assertions:[assertion('N1',X)]}
    ]);
    const result=runVerification(device(),config(),vector);
    assert.equal(result.passed,false);
    assert.equal(result.completedSteps,1);
    assert.equal(result.assertions.length,1);
    assert.equal(result.error.code,'INVALID_STIMULUS');
    assert.equal(result.error.tick,0);
    assert.deepEqual(parseResultJSON(serializeResultJSON(result)),result);
});

test('reset and bounded periodic run work with test assertions',()=>{
    const c=config();
    c.clocks.sources[0]={id:'CLK0',mode:'periodic',lowTicks:1,highTicks:1};
    const vector=simple([
        {action:'stimulus',stimuli:{N0:HIGH}},
        {action:'run',ticks:1,assertions:[assertion('N1',LOW)]},
        {action:'stimulus',stimuli:{N0:LOW}},
        {action:'run',ticks:2,assertions:[assertion('N1',HIGH)]},
        {action:'reset',assertions:[assertion('N1',X)]}
    ]);
    const result=runVerification(device(),c,vector);
    assert.equal(result.passed,true);
    assert.deepEqual(result.assertions.map(a=>a.tick),[1,3,0]);
});

test('imported result rejects inconsistent assertion and overall statuses',()=>{
    const r=runVerification(device(),config(),simple([{action:'assert',assertions:[assertion('N0',Z)]}]));
    for(const change of [
        r=>r.passed=false,r=>r.assertions[0].actual=LOW,r=>r.assertions[0].passed=false,
        r=>r.assertions[0].step=5,r=>r.diagnostics.entries[0].severity='bad',
        r=>r.completedSteps=2,r=>r.schemaVersion=2
    ]) {
        const copy=structuredClone(r);change(copy);
        assert.throws(()=>validateVerificationResult(copy),TypeError);
    }
});

test('non-converging circuit aborts verification with the structured engine diagnostic',()=>{
    const c=config();
    c.blocks.find(b=>b.id==='LB0').config.elements[0]={
        logic:{lut:0x4444,outputMode:'combinational',clockEdge:'rising',resetValue:LOW},
        inputs:['le:0','input:0','0','0'],reset:'0'
    };
    const vector=simple([
        {action:'stimulus',stimuli:{N0:LOW},assertions:[assertion('N1',LOW)]},
        {action:'stimulus',stimuli:{N0:HIGH}},
        {action:'assert',assertions:[assertion('N1',HIGH)]}
    ]);
    const result=runVerification(device(),c,vector);
    assert.equal(result.completedSteps,1);
    assert.equal(result.passed,false);
    assert.equal(result.error.code,'NON_CONVERGENCE');
    assert.equal(result.error.resource,'LB0');
    assert.equal(result.error.phase,'stimulus');
    assert.deepEqual(parseResultJSON(serializeResultJSON(result)),result);
});
