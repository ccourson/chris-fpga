import { Signal,isValid } from './signal.js';
import { SimulationEngine,SimulationError } from './simulation-engine.js';
import { createSimulationEngine } from './device-model.js';
import { MAX_CLOCK_BATCH } from './clock-distribution.js';

const {LOW,HIGH}=Signal;
export const MAX_HISTORY=4096;
export const MAX_TRACE_SIGNALS=256;
const keyed=(value,key)=>value && Object.hasOwn(value,key)?value[key]:undefined;
const indexedKinds=new Set(['blockOutput','register']);
const kinds=new Set(['pin','clockSource','clockSink','blockOutput','register','segment']);
const clone=value=>structuredClone(value);

export function normalizeSignalSelector(selector) {
    if (!selector || typeof selector!=='object' || Array.isArray(selector) ||
        !kinds.has(selector.kind) || typeof selector.id!=='string' || !selector.id.length) {
        throw new TypeError('Invalid signal selector');
    }
    const {kind,id,index}=selector;
    if(indexedKinds.has(kind)) {
        if(!Number.isSafeInteger(index)||index<0) throw new TypeError('Signal index must be a nonnegative integer');
        return {kind,id,index};
    }
    if(index!==undefined) throw new TypeError('Signal selector does not use an index: '+kind);
    return {kind,id};
}

export function readSignal(state,selector) {
    const {kind,id,index}=normalizeSignalSelector(selector);
    let value;
    switch(kind) {
        case 'pin': value=keyed(state.io,id)?.pin;break;
        case 'clockSource': value=keyed(state.clocks?.sources,id)?.value;break;
        case 'clockSink': value=keyed(state.clocks?.sinks,id)?.value;break;
        case 'blockOutput': value=keyed(state.blocks,id)?.outputs[index];break;
        case 'register': value=keyed(state.blocks,id)?.elements[index]?.register;break;
        case 'segment': value=keyed(state.routing?.segments,id);break;
    }
    if(!isValid(value)) throw new TypeError('Unknown signal resource: '+kind+':'+id+(index===undefined?'':':'+index));
    return value;
}

function capacity(value,name,max=MAX_HISTORY) {
    if(!Number.isSafeInteger(value)||value<1||value>max) {
        throw new TypeError(name+' must be an integer from 1 to '+max);
    }
    return value;
}

// Bounded ring buffer: overwrites the oldest entry, without shifting arrays.
class History {
    #items;
    #start=0;
    #length=0;
    #dropped=0;
    constructor(limit) {this.#items=new Array(limit);}
    push(value) {
        if(this.#length<this.#items.length) {
            this.#items[(this.#start+this.#length)%this.#items.length]=value;
            this.#length++;
        } else {
            this.#items[this.#start]=value;
            this.#start=(this.#start+1)%this.#items.length;
            this.#dropped++;
        }
    }
    clear() {
        this.#items.fill(undefined);
        this.#start=0;this.#length=0;this.#dropped=0;
    }
    snapshot() {
        return {entries:Array.from({length:this.#length},(_,i)=>
            clone(this.#items[(this.#start+i)%this.#items.length])),dropped:this.#dropped};
    }
}

export function makeDiagnostic({severity,code,message,tick=null,resource=null,phase=null,sequence=0,action}) {
    return {severity,code,message,tick,resource,phase,sequence,action};
}

export class DiagnosticError extends Error {
    constructor(diagnostic,cause) {
        super(diagnostic.message,{cause});
        this.name='DiagnosticError';
        this.diagnostic=clone(diagnostic);
    }
}

export function diagnosticForError(error,{sequence=0,action='initialize',tick=null}={}) {
    if(error instanceof SimulationError) {
        return makeDiagnostic({severity:'error',code:error.code,message:error.message,
            tick:error.tick,resource:error.resource,phase:error.phase,sequence,action});
    }
    if(error instanceof DiagnosticError) return clone(error.diagnostic);
    const code=action==='initialize'?'INVALID_CONFIGURATION':
        action==='stimulus'?'INVALID_STIMULUS':action==='step'?'INVALID_CLOCK_UPDATE':
        action==='run'?'INVALID_BATCH':'SIMULATION_ERROR';
    return makeDiagnostic({severity:'error',code,message:error?.message??String(error),tick,sequence,action});
}

export class SimulationMonitor {
    #engine;
    #diagnostics;
    #history;
    #signals=[];
    #sequence=0;
    #active=new Set();
    #maxBatch;

    constructor(engine,{diagnosticLimit=256,traceLimit=256,trace=[],maxBatch=MAX_CLOCK_BATCH}={}) {
        if(!(engine instanceof SimulationEngine)) throw new TypeError('SimulationMonitor requires a SimulationEngine');
        this.#engine=engine;
        this.#diagnostics=new History(capacity(diagnosticLimit,'diagnosticLimit'));
        this.#history=new History(capacity(traceLimit,'traceLimit'));
        this.#maxBatch=capacity(maxBatch,'maxBatch',MAX_CLOCK_BATCH);
        const state=engine.getState();
        this.#signals=this.#checkTrace(trace,state);
        this.#log({severity:'info',code:'MONITOR_INITIALIZED',message:'Simulation monitoring initialized'},state,'initialize');
        if(state.settled) this.#observe(state,'initialize');
        else if(state.error) this.#log({severity:'error',code:state.error.code,
            message:'Attached to a non-converging simulation',resource:state.error.resource,
            phase:state.error.phase},state,'initialize');
    }

    #checkTrace(selectors,state) {
        if(!Array.isArray(selectors)||selectors.length>MAX_TRACE_SIGNALS) {
            throw new TypeError('Trace requires an array of at most '+MAX_TRACE_SIGNALS+' selectors');
        }
        const seen=new Set();
        return Array.from(selectors,raw=>{
            const selector=normalizeSignalSelector(raw);
            readSignal(state,selector);
            const key=JSON.stringify(selector);
            if(seen.has(key)) throw new TypeError('Duplicate trace signal');
            seen.add(key);
            return selector;
        });
    }

    #log(fields,state,action) {
        this.#diagnostics.push(makeDiagnostic({tick:state.tick,sequence:this.#sequence,action,...fields}));
    }

    #capture(state,action) {
        if(this.#signals.length) this.#history.push({sequence:this.#sequence,tick:state.tick,action,
            values:this.#signals.map(selector=>readSignal(state,selector))});
    }

    #observe(state,action) {
        const next=new Set();
        const contention=(code,id,message)=>{
            const key=JSON.stringify([code,id]);
            next.add(key);
            if(!this.#active.has(key)) this.#log({severity:'warning',code,resource:id,message},state,action);
        };
        for(const net of state.routing.nets) {
            const driven=net.drivers.map(driver=>driver.value);
            if(driven.includes(LOW)&&driven.includes(HIGH)) contention('ROUTING_CONTENTION',net.id,
                'Opposing binary drivers on routing net '+net.id);
        }
        for(const [id,pin] of Object.entries(state.io)) {
            if(pin.contention) contention('IO_CONTENTION',id,'Opposing binary drivers on I/O pin '+id);
        }
        this.#active=next;
        this.#capture(state,action);
    }

    #perform(action,fn) {
        this.#sequence++;
        try {
            const state=fn();
            if(action==='reset') {
                this.#active.clear();
                this.#log({severity:'info',code:'SIMULATION_RESET',message:'Simulation reset'},state,action);
            }
            this.#observe(state,action);
            return state;
        } catch(error) {
            this.#diagnostics.push(diagnosticForError(error,{action,sequence:this.#sequence,tick:this.#engine.getState().tick}));
            throw error;
        }
    }

    getState() {return this.#engine.getState();}
    reset() {return this.#perform('reset',()=>this.#engine.reset());}
    applyStimuli(stimuli={}) {return this.#perform('stimulus',()=>this.#engine.applyStimuli(stimuli));}
    step(updates={}) {return this.#perform('step',()=>this.#engine.step(updates));}
    run(ticks) {
        if(!Number.isSafeInteger(ticks)||ticks<0||ticks>this.#maxBatch ||
            ticks>Number.MAX_SAFE_INTEGER-this.getState().tick) {
            return this.#perform('run',()=>{throw new RangeError('Invalid or excessive monitored tick batch');});
        }
        let state=this.getState();
        for(let i=0;i<ticks;i++) state=this.step();
        return state;
    }
    getDiagnostics() {return this.#diagnostics.snapshot();}
    clearDiagnostics() {this.#diagnostics.clear();}
    setTrace(selectors=[]) {
        const state=this.getState();
        const normalized=this.#checkTrace(selectors,state);
        this.#signals=normalized;
        this.#history.clear();
        if(state.settled) this.#capture(state,'trace-start');
        return this.getTrace();
    }
    getTrace() {
        const {entries,dropped}=this.#history.snapshot();
        return {signals:clone(this.#signals),samples:entries,dropped};
    }
}

export function createMonitoredSimulation(device,config,{engineOptions={},...monitorOptions}={}) {
    let engine;
    try {engine=createSimulationEngine(device,config,engineOptions);}
    catch(error) {throw new DiagnosticError(diagnosticForError(error),error);}
    // The monitor's batch must also honor the underlying engine's configured cap.
    const engineCap=engineOptions.maxBatch??MAX_CLOCK_BATCH;
    const monitorCap=monitorOptions.maxBatch??engineCap;
    if(monitorCap>engineCap) throw new TypeError('Monitor batch exceeds engine batch limit');
    return new SimulationMonitor(engine,{...monitorOptions,maxBatch:monitorCap});
}
