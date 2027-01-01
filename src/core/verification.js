import { isValid } from './signal.js';
import { MAX_CLOCK_BATCH } from './clock-distribution.js';
import { createMonitoredSimulation,makeDiagnostic,diagnosticForError,normalizeSignalSelector,readSignal,MAX_HISTORY } from './diagnostics.js';

export const VERIFICATION_FORMAT='cfa-verification';
export const RESULT_FORMAT='cfa-verification-result';
export const VERIFICATION_VERSION=1;
export const MAX_TEST_STEPS=1024;
export const MAX_TEST_TICKS=4096;
export const MAX_TEST_ASSERTIONS=8192;

function require(condition,message) {if(!condition) throw new TypeError(message);}
function record(value,name) {
    require(value && typeof value==='object' && !Array.isArray(value) &&
        [Object.prototype,null].includes(Object.getPrototypeOf(value)),name+' must be a record');
    return value;
}
function integer(value,min,max,name) {
    require(Number.isSafeInteger(value)&&value>=min&&value<=max,'Invalid '+name);
    return value;
}
function string(value,name) {require(typeof value==='string'&&value.length>0,'Invalid '+name);return value;}
function array(value,name,max) {
    require(Array.isArray(value)&&value.length<=max,'Invalid or excessive '+name);
    return Array.from(value);
}
function header(value,format) {
    record(value,format);
    require(value.format===format&&value.schemaVersion===VERIFICATION_VERSION,'Unsupported '+format+' format/version');
    return {format,schemaVersion:VERIFICATION_VERSION,name:string(value.name,'name'),
        deviceId:string(value.deviceId,'device ID'),deviceVersion:string(value.deviceVersion,'device version')};
}
function signal(value,name) {require(isValid(value),'Invalid '+name+' signal');return value;}
function updates(value,external) {
    record(value,external?'stimuli':'clock updates');
    return Object.fromEntries(Object.entries(value).map(([id,value])=>{
        string(id,'resource ID');
        return [id,external&&Array.isArray(value)?Array.from(value,v=>signal(v,'external')):signal(value,external?'external':'clock')];
    }));
}

export function validateTestDefinition(definition) {
    const base=header(definition,VERIFICATION_FORMAT);
    let ticks=0,count=0;
    const steps=array(definition.steps,'verification steps',MAX_TEST_STEPS).map(step=>{
        record(step,'verification step');
        const action=step.action;
        require(['reset','stimulus','step','run','assert'].includes(action),'Unknown verification action');
        const assertions=array(step.assertions??[],'assertions',MAX_TEST_ASSERTIONS).map(assertion=>{
            record(assertion,'assertion');
            return {signal:normalizeSignalSelector(assertion.signal),expected:signal(assertion.expected,'expected')};
        });
        count+=assertions.length;
        require(count<=MAX_TEST_ASSERTIONS,'Too many verification assertions');
        const normalized={action,assertions};
        if(action==='stimulus') normalized.stimuli=updates(step.stimuli,true);
        if(action==='step') {normalized.clockUpdates=updates(step.clockUpdates??{},false);ticks++;}
        if(action==='run') {
            normalized.ticks=integer(step.ticks,0,MAX_CLOCK_BATCH,'run ticks');
            ticks+=normalized.ticks;
        }
        require(ticks<=MAX_TEST_TICKS,'Too many verification clock ticks');
        return normalized;
    });
    require(count>0,'A verification requires at least one assertion');
    return {...base,steps};
}

function parse(text,name) {
    require(typeof text==='string',name+' JSON must be a string');
    try{return JSON.parse(text);}catch(error){throw new SyntaxError('Invalid '+name+' JSON: '+error.message);}
}
export function parseTestJSON(text) {return validateTestDefinition(parse(text,'verification'));}
export function serializeTestJSON(test) {return JSON.stringify(validateTestDefinition(test),null,2)+'\n';}

function normalizeDiagnostic(value) {
    record(value,'diagnostic');
    require(['info','warning','error'].includes(value.severity),'Invalid diagnostic severity');
    return makeDiagnostic({severity:value.severity,code:string(value.code,'diagnostic code'),
        message:string(value.message,'diagnostic message'),
        tick:value.tick===null?null:integer(value.tick,0,Number.MAX_SAFE_INTEGER,'diagnostic tick'),
        resource:value.resource===null?null:string(value.resource,'diagnostic resource'),
        phase:value.phase===null?null:string(value.phase,'diagnostic phase'),
        sequence:integer(value.sequence,0,Number.MAX_SAFE_INTEGER,'diagnostic sequence'),
        action:string(value.action,'diagnostic action')});
}

export function validateVerificationResult(result) {
    const base=header(result,RESULT_FORMAT);
    const totalSteps=integer(result.totalSteps,1,MAX_TEST_STEPS,'total steps');
    const completedSteps=integer(result.completedSteps,0,totalSteps,'completed steps');
    const assertions=array(result.assertions,'assertion results',MAX_TEST_ASSERTIONS).map(entry=>{
        record(entry,'assertion result');
        const expected=signal(entry.expected,'expected'),actual=signal(entry.actual,'actual');
        require(entry.passed===(expected===actual),'Inconsistent assertion status');
        return {step:integer(entry.step,0,completedSteps-1,'assertion step'),
            index:integer(entry.index,0,MAX_TEST_ASSERTIONS-1,'assertion index'),
            tick:integer(entry.tick,0,Number.MAX_SAFE_INTEGER,'assertion tick'),
            signal:normalizeSignalSelector(entry.signal),expected,actual,passed:entry.passed};
    });
    record(result.diagnostics,'diagnostic history');
    const diagnostics={entries:array(result.diagnostics.entries,'diagnostics',MAX_HISTORY).map(normalizeDiagnostic),
        dropped:integer(result.diagnostics.dropped,0,Number.MAX_SAFE_INTEGER,'dropped diagnostics')};
    const error=result.error===null?null:normalizeDiagnostic(result.error);
    if(error) require(error.severity==='error','Result error must have error severity');
    const passed=error===null&&completedSteps===totalSteps&&assertions.length>0&&assertions.every(a=>a.passed);
    require(result.passed===passed,'Inconsistent verification status');
    return {...base,totalSteps,completedSteps,passed,assertions,diagnostics,error};
}
export function parseResultJSON(text) {return validateVerificationResult(parse(text,'result'));}
export function serializeResultJSON(result) {return JSON.stringify(validateVerificationResult(result),null,2)+'\n';}

// Each invocation constructs its own validated device and simulator.
export function runVerification(device,config,definition,options={}) {
    const test=validateTestDefinition(definition);
    const result={format:RESULT_FORMAT,schemaVersion:VERIFICATION_VERSION,name:test.name,
        deviceId:test.deviceId,deviceVersion:test.deviceVersion,totalSteps:test.steps.length,
        completedSteps:0,passed:false,assertions:[],diagnostics:{entries:[],dropped:0},error:null};
    let monitor;
    const fatal=(code,message)=>{
        result.error=makeDiagnostic({severity:'error',code,message,action:'verification'});
        result.diagnostics={entries:[result.error],dropped:0};
        return result;
    };
    if(device?.id!==test.deviceId||device?.version!==test.deviceVersion) {
        return fatal('INVALID_TEST_DEVICE','Verification targets a different device ID or version');
    }
    try{monitor=createMonitoredSimulation(device,config,options);}
    catch(error){
        result.error=diagnosticForError(error);
        result.diagnostics={entries:[result.error],dropped:0};
        return result;
    }
    // Validate all selected assertion resources before executing any step.
    try{
        const initial=monitor.getState();
        for(const step of test.steps) for(const a of step.assertions) readSignal(initial,a.signal);
    }catch(error){return fatal('INVALID_TEST_SIGNAL',error.message);}
    for(let stepIndex=0;stepIndex<test.steps.length;stepIndex++) {
        const step=test.steps[stepIndex];
        let state;
        try {
            switch(step.action) {
                case 'reset':state=monitor.reset();break;
                case 'stimulus':state=monitor.applyStimuli(step.stimuli);break;
                case 'step':state=monitor.step(step.clockUpdates);break;
                case 'run':state=monitor.run(step.ticks);break;
                case 'assert':state=monitor.getState();break;
            }
        } catch(error) {
            result.error=monitor.getDiagnostics().entries.at(-1)??diagnosticForError(error,{action:step.action});
            break;
        }
        result.completedSteps++;
        step.assertions.forEach((assertion,index)=>{
            const actual=readSignal(state,assertion.signal);
            result.assertions.push({step:stepIndex,index,tick:state.tick,signal:assertion.signal,
                expected:assertion.expected,actual,passed:actual===assertion.expected});
        });
    }
    result.diagnostics=monitor.getDiagnostics();
    result.passed=result.error===null&&result.completedSteps===result.totalSteps&&result.assertions.every(a=>a.passed);
    return result;
}
