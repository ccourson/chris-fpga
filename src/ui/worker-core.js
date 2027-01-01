import { validateDevice,validateConfiguration } from '../core/device-model.js';
import { createMonitoredSimulation } from '../core/diagnostics.js';
import { runVerification } from '../core/verification.js';
import { Signal } from '../core/signal.js';

import { defaultTrace } from './trace-defaults.js';

export class WorkbenchWorker {
    #device;
    #config;
    #monitor;
    #trace=[];
    #snapshot(){
        if(!this.#monitor)return null;
        return {state:this.#monitor.getState(),diagnostics:this.#monitor.getDiagnostics(),trace:this.#monitor.getTrace()};
    }
    #install(device,config,trace){
        const d=validateDevice(device), c=validateConfiguration(d,config);
        const selectors=trace??defaultTrace(d);
        const monitor=createMonitoredSimulation(d,c,{trace:selectors,traceLimit:256,diagnosticLimit:256});
        // Candidate is fully validated and initialized before replacing the active instance.
        this.#device=d;this.#config=c;this.#trace=selectors;this.#monitor=monitor;
    }
    #clock(id){
        const source=this.#config.clocks.sources.find(source=>source.id===id);
        if(!source)throw new TypeError('Unknown selected clock');
        return source;
    }
    handle(message){
        try{
            const {type}=message;
            let verification;
            if(type==='initialize') this.#install(message.device,message.config);
            else {
                if(!this.#monitor)throw new Error('Workbench is not initialized');
                switch(type){
                    case 'apply':this.#install(this.#device,message.config,this.#trace);break;
                    case 'openProject':this.#install(this.#device,message.config);break;
                    case 'step':this.#monitor.step();break;
                    case 'pulse':{
                        const source=this.#clock(message.clock);
                        if(source.mode!=='manual')throw new Error('Pulse requires a manual clock');
                        this.#monitor.step({[source.id]:Signal.LOW});
                        this.#monitor.step({[source.id]:Signal.HIGH});break;
                    }
                    case 'runTick':{
                        const source=this.#clock(message.clock);
                        if(source.mode==='manual'){
                            const value=this.#monitor.getState().clocks.sources[source.id].value;
                            this.#monitor.step({[source.id]:value===Signal.LOW?Signal.HIGH:Signal.LOW});
                        }else this.#monitor.step();
                        break;
                    }
                    case 'reset':this.#monitor.reset();break;
                    case 'stimulus':this.#monitor.applyStimuli(message.stimuli);break;
                    case 'trace':this.#monitor.setTrace(message.selectors);this.#trace=message.selectors;break;
                    case 'verify':verification=runVerification(this.#device,this.#config,message.definition);break;
                    case 'snapshot':break;
                    default:throw new Error('Unknown worker command: '+type);
                }
            }
            return {ok:true,...this.#snapshot(),verification,
                config:['initialize','apply','openProject'].includes(message.type)?this.#config:undefined};
        }catch(error){
            return {ok:false,error:{message:error.message,code:error.code??error.diagnostic?.code??'WORKBENCH_ERROR',
                diagnostic:error.diagnostic??null},...this.#snapshot()};
        }
    }
}
