// One in-flight command at most. Stop cancels future work; a command already
// executing is allowed to complete and must never restart a stopped loop.
export class RunLoop {
    #active=false;
    #pending=false;
    #timer=null;
    #generation=0;
    #tick;
    #schedule;
    #cancel;
    #delay;
    #change;
    #error;
    constructor({tick,delay=()=>250,schedule=(fn,ms)=>setTimeout(fn,ms),
        cancel=id=>clearTimeout(id),onChange=()=>{},onError=()=>{}}) {
        this.#tick=tick;this.#delay=delay;this.#schedule=schedule;this.#cancel=cancel;
        this.#change=onChange;this.#error=onError;
    }
    get active(){return this.#active;}
    get pending(){return this.#pending;}
    start(){
        if(this.#active||this.#pending)return false;
        this.#active=true;const generation=++this.#generation;
        this.#change();this.#queue(generation,0);return true;
    }
    stop(){
        this.#active=false;++this.#generation;
        if(this.#timer!==null){this.#cancel(this.#timer);this.#timer=null;}
        this.#change();
    }
    #queue(generation,delay){
        this.#timer=this.#schedule(async()=>{
            this.#timer=null;
            if(!this.#active||generation!==this.#generation)return;
            this.#pending=true;this.#change();
            try{await this.#tick();}
            catch(error){this.stop();this.#error(error);}
            finally{
                this.#pending=false;this.#change();
                if(this.#active&&generation===this.#generation)this.#queue(generation,this.#delay());
            }
        },delay);
    }
}
