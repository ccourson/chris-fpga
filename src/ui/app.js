import { RunLoop } from './run-loop.js';
import { renderFabric,renderWaveform,signalText,selectorLabel } from './renderers.js';
import { defaultTrace } from './trace-defaults.js';
import { createLUTEditor } from './lut-editor.js';
import { createProject,newProject,counterProject,parseProjectJSON,serializeProjectJSON,projectFilename,readAutosave,writeAutosave,MAX_PROJECT_BYTES } from './project.js';

const $=id=>document.getElementById(id);
const clone=value=>structuredClone(value);
const choice=(value,label=value)=>({value:String(value),label:String(label)});
const signalChoices=[choice(0,'0 — LOW'),choice(1,'1 — HIGH'),choice(2,'X — Unknown'),choice(3,'Z — High impedance')];
let device,activeConfig,draft,state,diagnostics,trace,definition,lutEditor;
let ready=false,busy=false,dirty=false,fatal=false,pending=null,requestID=0;
let project,counterConfig,projectLoading=false,projectBackedUp=false;
// Access localStorage only inside the persistence helpers' try/catch boundaries.
const storage={getItem:key=>window.localStorage.getItem(key),setItem:(key,value)=>window.localStorage.setItem(key,value)};
const COMMAND_TIMEOUT_MS=15000;
let selection={type:'le',id:'LB0',index:0};
const worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});

function notice(message='',kind='info'){
    const el=$('notice');el.textContent=message;el.hidden=!message;el.dataset.kind=kind;
}
function send(type,data={}){
    if(pending)return Promise.reject(new Error('A worker command is already pending'));
    return new Promise((resolve,reject)=>{
        const requestId=++requestID;
        const timer=setTimeout(()=>workerFailure(new Error('Simulation command timed out; reload to restart.')),COMMAND_TIMEOUT_MS);
        pending={requestId,resolve,reject,timer};
        try{worker.postMessage({requestId,type,...data});}
        catch(error){clearTimeout(timer);pending=null;reject(error);}
    });
}
worker.addEventListener('message',event=>{
    if(pending&&event.data.requestId===pending.requestId){const {resolve,timer}=pending;clearTimeout(timer);pending=null;resolve(event.data);}
});
function workerFailure(error){
    fatal=true;const current=pending;pending=null;if(current){clearTimeout(current.timer);current.reject(error);}worker.terminate();
    loop.stop();notice('Simulation worker failed. Reload the page to restart it. '+error.message,'error');updateControls();
}
worker.addEventListener('error',event=>workerFailure(new Error(event.message||'Worker error')));
worker.addEventListener('messageerror',()=>workerFailure(new Error('Worker message could not be decoded')));

const loop=new RunLoop({tick:()=>command('runTick',{clock:$('clock-select').value}),
    delay:()=>1000/Number($('speed').value),onChange:updateControls,onError:()=>updateControls()});

function clockSource(){return activeConfig?.clocks.sources.find(c=>c.id===$('clock-select').value);}
function updateControls(){
    const locked=!ready||fatal||busy||projectLoading||loop.active||loop.pending;
    const unavailable=locked||dirty;
    for(const id of ['run','step','reset','verify','reset-high','reset-low','trace-add','trace-clear','trace-default'])$(id).disabled=unavailable;
    $('pulse').disabled=unavailable||clockSource()?.mode!=='manual';
    $('stop').disabled=!loop.active;
    $('apply-config').disabled=locked||!dirty;
    $('discard-config').disabled=locked||!dirty;
    $('clock-select').disabled=unavailable;
    $('trace-select').disabled=unavailable;
    for(const id of ['project-name','project-author','project-description'])$(id).disabled=unavailable;
    for(const id of ['project-new','project-open','project-save','project-counter','project-file'])$(id).disabled=unavailable;
    $('resource-type').disabled=!ready||fatal;
    $('resource-select').disabled=!ready||fatal;
    for(const el of document.querySelectorAll('[data-config]'))el.disabled=locked||el.dataset.invalid==='true';
    for(const el of document.querySelectorAll('[data-stimulus]'))el.disabled=unavailable;
    $('draft-state').textContent=dirty?'Draft — apply or discard':'Active configuration';
    const status=$('status');
    let mode=fatal||state?.settled===false?'error':loop.active?'running':loop.pending?'stopping':busy||projectLoading?'working':ready?'stopped':'loading';
    if(loop.active&&!fatal)mode='running';
    status.dataset.mode=mode;status.textContent=mode;
}
function populateSelect(select,options,value){
    select.replaceChildren(...options.map(option=>{
        const el=document.createElement('option');el.value=option.value;el.textContent=option.label;return el;
    }));
    if(options.some(o=>o.value===String(value)))select.value=String(value);
}
function populateClocks(){
    const previous=$('clock-select').value||'CLK0';
    populateSelect($('clock-select'),activeConfig.clocks.sources.map(c=>choice(c.id,c.id+' · '+c.mode)),previous);
}
function changed(){
    dirty=true;lutEditor?.refreshTable();notice('Configuration draft changed. Stop and apply it to initialize a new simulation.');updateControls();
}
function renderProject(){
    $('project-name').value=project.metadata.name;
    $('project-author').value=project.metadata.author;
    $('project-description').value=project.metadata.description;
}
function storageStatus(message,error=null){
    const el=$('project-storage');el.textContent=message;el.dataset.kind=error?'error':'success';el.title=error??'';
}
function persistProject(){
    projectBackedUp=false;
    const result=writeAutosave(device,storage,project);projectBackedUp=result.ok;
    storageStatus(result.ok?'Autosaved locally':'Autosave unavailable · save JSON',result.error);
}
function saveMetadata(){
    if(!project||busy||projectLoading||dirty||loop.active||loop.pending||fatal)return;
    try{
        const candidate=createProject(device,project.configuration,{name:$('project-name').value,
            author:$('project-author').value,description:$('project-description').value});
        if(JSON.stringify(candidate.metadata)!==JSON.stringify(project.metadata)){project=candidate;persistProject();}
        renderProject();
    }catch(error){renderProject();notice(error.message,'error');}
}
function clearVerification(){
    const el=$('verification');el.className='verification';
    const text=document.createElement('span');text.className='subtle';text.textContent='Counter verification not run';el.replaceChildren(text);
}
function fulfill(result){
    if(result.state){state=result.state;diagnostics=result.diagnostics;trace=result.trace;}
    if(result.config){
        activeConfig=clone(result.config);draft=clone(result.config);dirty=false;ready=true;clearVerification();
        populateClocks();renderResourceOptions();renderInspector();
    }
    if(result.verification){
        const r=result.verification,passed=r.assertions.filter(a=>a.passed).length,el=$('verification');
        el.className='verification'+(r.passed?'':' fail');el.replaceChildren();
        const heading=document.createElement('strong');heading.textContent=r.passed?'PASS':'FAIL';el.append(heading,
            document.createTextNode(' · '+passed+'/'+r.assertions.length+' assertions · '+r.completedSteps+'/'+r.totalSteps+' steps'));
        if(r.error||!r.passed){
            const detail=document.createElement('div');detail.className='subtle';
            detail.textContent=r.error?.message??'One or more assertions did not match the current configuration.';
            el.append(detail);
        }
    }
    if(state)renderState();
}
async function command(type,data={},options={}){
    if(busy)throw new Error('Workbench is busy');
    busy=true;updateControls();
    try{
        const result=await send(type,data);
        if(result.ok&&result.config){
            project=createProject(device,result.config,(options.projectCandidate??project).metadata);
            renderProject();
            if(options.autosave!==false)persistProject();
        }
        fulfill(result);
        if(!result.ok)throw new Error(result.error.message);
        if(type==='openProject'){
            $('clock-select').value='CLK0';
            notice('Opened '+project.metadata.name+'. Simulation initialized at tick 0.','success');
        }
        if(type==='apply')notice('Configuration validated and activated. Simulation reset to tick 0.','success');
        if(type==='reset')notice('Simulation reset. Registers initialize to X; use the configured hardware reset and clock if needed.');
        if(type==='stimulus')notice('');
        return result;
    }catch(error){notice(error.message,'error');throw error;}
    finally{busy=false;updateControls();}
}
function safe(type,data={}){void command(type,data).catch(()=>{});}

function resourceOptions(type){
    switch(type){
        case 'le':return device.blocks.flatMap(b=>b.outputs.map((_,index)=>choice(JSON.stringify([b.id,index]),b.id+' / LE'+index)));
        case 'block':return device.blocks.map(b=>choice(b.id));
        case 'switch':return device.routing.switchBoxes.map(b=>choice(b.id));
        case 'connection':return device.routing.connectionBoxes.map(b=>choice(b.id,b.owner+' · '+b.id));
        case 'io':return device.io.map(p=>choice(p.id));
        case 'clock':return device.clocks.sources.map(id=>choice(id));
        default:return [];
    }
}
function renderResourceOptions(){
    $('resource-type').value=selection.type;
    const value=selection.type==='le'?JSON.stringify([selection.id,selection.index]):selection.id;
    populateSelect($('resource-select'),resourceOptions(selection.type),value);
}
function selectResource(next){
    if(!ready)return;
    selection=next;renderResourceOptions();renderInspector();renderState();updateControls();
}
function stateRow(label,value,isSignal=false){
    const row=document.createElement('div');row.className='state-row';
    const name=document.createElement('span');name.textContent=label;
    const output=document.createElement(isSignal?'span':'strong');
    if(isSignal){output.className='value s'+value;output.textContent=signalText(value);}
    else output.textContent=String(value);
    row.append(name,output);return row;
}
function refreshLUTLive(){
    if(!lutEditor||selection.type!=='le'||!state||!activeConfig)return;
    const block=state.blocks[selection.id];
    const active=activeConfig.blocks.find(b=>b.id===selection.id).config.elements[selection.index];
    lutEditor.updateLive(active,block,state.settled&&block.settled);
}
function renderInspectorState(){
    const el=$('inspector-state');el.replaceChildren();if(!state)return;
    const row=(label,value,signal=false)=>el.append(stateRow(label,value,signal));
    switch(selection.type){
        case 'le':{
            const v=state.blocks[selection.id].elements[selection.index];
            row('LUT result',v.lutOutput,true);row('Register Q',v.register,true);row('Selected output',v.output,true);row('Clock',v.clock,true);refreshLUTLive();break;
        }
        case 'block':{
            const b=state.blocks[selection.id];
            row('Outputs',b.outputs.map(signalText).join(' '));row('Inputs',b.inputs.map(signalText).join(' '));
            row('Local settling',b.settled?'Settled':'Unsettled');row('Local iterations',b.iterations);break;
        }
        case 'io':{
            const p=state.io[selection.id];
            row('Resolved pin',p.pin,true);row('Fabric input',p.fabricInput,true);
            row('Fabric data',p.fabricData,true);row('Output enable',p.effectiveEnable,true);
            row('External drive',p.externalDrive,true);row('Contention',p.contention?'YES':'No');break;
        }
        case 'clock':{
            const c=state.clocks.sources[selection.id];row('Value',c.value,true);row('Previous',c.previous,true);
            row('Last edge',c.rising?'Rising':c.falling?'Falling':'None');break;
        }
        case 'switch':{
            const box=device.routing.switchBoxes.find(b=>b.id===selection.id);
            row('Position',box.x+', '+box.y);row('Active switches',box.switches.filter(sw=>activeConfig.routing.enabledSwitches.includes(sw.id)).length+'/'+box.switches.length);break;
        }
        case 'connection':{
            const box=device.routing.connectionBoxes.find(b=>b.id===selection.id);
            row('Owner',box.owner);row('Active connections',box.ports.filter(p=>activeConfig.routing.connections.some(c=>c.port===p.id)).length+'/'+box.ports.length);break;
        }
    }
}
function formHeading(parent,label){const el=document.createElement('h3');el.className='form-heading';el.textContent=label;parent.append(el);}
function formNote(parent,label){const p=document.createElement('p');p.className='form-note';p.textContent=label;parent.append(p);}
let formId=0;
function field(parent,label,control){
    const row=document.createElement('div');row.className='form-row';
    const l=document.createElement('label');l.textContent=label;control.id='field-'+(++formId);l.htmlFor=control.id;
    control.dataset.config='';row.append(l,control);parent.append(row);return control;
}
function selectField(parent,label,value,options,onChange){
    const s=field(parent,label,document.createElement('select'));populateSelect(s,options,value);
    s.addEventListener('change',()=>{onChange(s.value);changed();});return s;
}
function inputField(parent,label,value,type,onChange){
    const input=field(parent,label,document.createElement('input'));input.type=type;input.value=value;
    if(type==='number'){input.min='1';input.step='1';}
    input.addEventListener('input',()=>{onChange(input.value);changed();});return input;
}
function buttonRow(parent,items){
    const row=document.createElement('div');row.className='button-row';
    for(const item of items){const b=document.createElement('button');b.type='button';b.textContent=item.label;
        if(item.className)b.className=item.className;if(item.stimulus)b.dataset.stimulus='';
        b.addEventListener('click',item.action);row.append(b);}
    parent.append(row);
}
function renderInspector(){
    const form=$('inspector-form');form.replaceChildren();formId=0;lutEditor=null;if(!draft)return;
    renderInspectorState();
    const {type,id,index}=selection;
    if(type==='le'){
        const c=draft.blocks.find(b=>b.id===id).config,element=c.elements[index],logic=element.logic;
        formHeading(form,'Logic element configuration');
        const hexInput=inputField(form,'LUT hex / decimal',typeof logic.lut==='number'?'0x'+logic.lut.toString(16).toUpperCase().padStart(4,'0'):logic.lut,'text',value=>{
            logic.lut=/^\d+$/.test(value)?Number(value):value;
        });
        lutEditor=createLUTEditor(form,hexInput,element,changed);refreshLUTLive();
        selectField(form,'Output mode',logic.outputMode,['combinational','registered'].map(v=>choice(v)),v=>logic.outputMode=v);
        selectField(form,'Clock edge',logic.clockEdge,['rising','falling'].map(v=>choice(v)),v=>logic.clockEdge=v);
        selectField(form,'Reset value',logic.resetValue,[choice(0),choice(1)],v=>logic.resetValue=Number(v));
        formHeading(form,'Local interconnect');
        const routes=[...Array.from({length:c.inputCount},(_,i)=>choice('input:'+i,'Block input '+i)),
            ...c.elements.map((_,i)=>choice('le:'+i,'LE'+i+' output')),choice('0','Constant 0'),choice('1','Constant 1'),choice('Z','Disconnected (Z)')];
        element.inputs.forEach((route,i)=>selectField(form,'I'+i,route,routes,v=>element.inputs[i]=v));
        selectField(form,'Reset source',element.reset,routes,v=>element.reset=v);
    }else if(type==='block'){
        const block=device.blocks.find(b=>b.id===id);
        formHeading(form,'Clock assignment');
        const connected=draft.clocks.connections.find(c=>c.sink===block.clock);
        selectField(form,'Clock source',connected?.source??'', [choice('','Disconnected (Z)'),...device.clocks.sources.map(id=>choice(id))],v=>{
            draft.clocks.connections=draft.clocks.connections.filter(c=>c.sink!==block.clock);
            if(v)draft.clocks.connections.push({sink:block.clock,source:v});
        });
        formHeading(form,'Logic elements');
        buttonRow(form,block.outputs.map((_,index)=>({label:'LE'+index,action:()=>selectResource({type:'le',id,index})})));
        const cb=device.routing.connectionBoxes.find(b=>b.owner===id);
        buttonRow(form,[{label:'Inspect connection box',action:()=>selectResource({type:'connection',id:cb.id})}]);
    }else if(type==='switch'){
        const box=device.routing.switchBoxes.find(b=>b.id===id);
        formHeading(form,'Bidirectional switches');
        for(const sw of box.switches){
            const label=document.createElement('label');label.className='check-row';
            const input=document.createElement('input');input.type='checkbox';input.checked=draft.routing.enabledSwitches.includes(sw.id);input.dataset.config='';
            input.addEventListener('change',()=>{
                draft.routing.enabledSwitches=draft.routing.enabledSwitches.filter(id=>id!==sw.id);
                if(input.checked)draft.routing.enabledSwitches.push(sw.id);changed();
            });
            label.append(input,document.createTextNode(sw.a+' ↔ '+sw.b));form.append(label);
        }
    }else if(type==='connection'){
        const box=device.routing.connectionBoxes.find(b=>b.id===id);
        formHeading(form,'Port-to-segment connections');
        for(const port of box.ports){
            const connection=draft.routing.connections.find(c=>c.port===port.id);
            selectField(form,port.id,connection?.segment??'', [choice('','Disconnected'),...port.segments.map(s=>choice(s))],v=>{
                draft.routing.connections=draft.routing.connections.filter(c=>c.port!==port.id);
                if(v)draft.routing.connections.push({port:port.id,segment:v});
            });
        }
    }else if(type==='io'){
        const c=draft.io.find(p=>p.id===id).config;
        formHeading(form,'External drive');
        buttonRow(form,signalChoices.map((s,i)=>({label:signalText(i),className:'s'+i,stimulus:true,
            action:()=>safe('stimulus',{stimuli:{[id]:i===3?[]:i}})})));
        formHeading(form,'I/O configuration');
        selectField(form,'Mode',c.mode,['input','output','bidirectional'].map(v=>choice(v)),v=>c.mode=v);
        selectField(form,'Output enable',c.enableMode,['always','disabled','signal'].map(v=>choice(v)),v=>c.enableMode=v);
        const cb=device.routing.connectionBoxes.find(b=>b.owner===id);
        buttonRow(form,[{label:'Inspect connection box',action:()=>selectResource({type:'connection',id:cb.id})}]);
        formNote(form,'External drivers may also be applied to output pins to test contention.');
    }else if(type==='clock'){
        let c=draft.clocks.sources.find(s=>s.id===id);
        formHeading(form,'Clock configuration');
        selectField(form,'Mode',c.mode,['manual','periodic'].map(v=>choice(v)),v=>{
            if(c.mode!==v){
                const replacement=v==='manual'?{id,mode:v,initial:0}:{id,mode:v,lowTicks:1,highTicks:1};
                draft.clocks.sources[draft.clocks.sources.indexOf(c)]=replacement;renderInspector();updateControls();
            }
        });
        if(c.mode==='manual')selectField(form,'Initial value',c.initial,signalChoices,v=>c.initial=Number(v));
        else{
            inputField(form,'Low ticks',c.lowTicks,'number',v=>c.lowTicks=Number(v));
            inputField(form,'High ticks',c.highTicks,'number',v=>c.highTicks=Number(v));
        }
        formNote(form,'Run toggles the selected manual clock or advances the periodic clock normally.');
    }
    updateControls();
}
function allTraceSelectors(){
    return [...device.clocks.sources.map(id=>({kind:'clockSource',id})),
        ...device.clocks.sinks.map(id=>({kind:'clockSink',id})),
        ...device.io.map(p=>({kind:'pin',id:p.id})),
        ...device.blocks.flatMap(b=>b.outputs.flatMap((_,index)=>[{kind:'blockOutput',id:b.id,index},{kind:'register',id:b.id,index}])),
        ...device.routing.segments.map(s=>({kind:'segment',id:s.id}))];
}
function renderPins(){
    const grid=$('pins'),focus=grid.contains(document.activeElement)?document.activeElement.dataset.pin:null;
    grid.replaceChildren(...device.io.map(pin=>{
        const mode=activeConfig.io.find(p=>p.id===pin.id).config.mode;
        const el=document.createElement('button');el.className='pin-card'+(selection.type==='io'&&selection.id===pin.id?' selected':'');
        el.dataset.pin=pin.id;el.setAttribute('aria-label',pin.id+' '+mode+' pin '+signalText(state.io[pin.id].pin));
        const label=document.createElement('span');label.className='pin-label';label.textContent=pin.id;
        const value=document.createElement('span');value.className='value s'+state.io[pin.id].pin;value.textContent=signalText(state.io[pin.id].pin);
        const info=document.createElement('span');info.className='pin-mode';info.textContent=mode;
        el.append(label,value,info);el.addEventListener('click',()=>selectResource({type:'io',id:pin.id}));return el;
    }));
    if(focus)[...grid.children].find(el=>el.dataset.pin===focus)?.focus({preventScroll:true});
}
function renderDiagnostics(){
    const el=$('diagnostics');el.replaceChildren();
    const entries=diagnostics.entries;
    $('diagnostic-count').textContent=entries.length+' messages'+(diagnostics.dropped?' · '+diagnostics.dropped+' dropped':'');
    for(const diag of [...entries].reverse()){
        const row=document.createElement('div');row.className='diag '+diag.severity;
        const sev=document.createElement('span');sev.className='sev';sev.textContent=diag.severity;
        const body=document.createElement('div'),msg=document.createElement('p'),meta=document.createElement('small');
        msg.textContent=diag.message;meta.textContent=diag.code+' · tick '+(diag.tick??'—')+(diag.resource?' · '+diag.resource:'');
        body.append(msg,meta);row.append(sev,body);el.append(row);
    }
}
function renderState(){
    $('tick').textContent=state.tick;
    renderFabric($('fabric'),device,activeConfig,state,selection,selectResource);
    renderPins();renderInspectorState();renderWaveform($('waveform'),trace);
    $('trace-info').textContent=trace.samples.length+' samples'+(trace.dropped?' · '+trace.dropped+' dropped':'')+
        (trace.samples.length>48?' · latest 48 shown':'');
    renderDiagnostics();updateControls();
}
function canReplaceProject(){return ready&&!busy&&!dirty&&!fatal&&!projectLoading&&!loop.active&&!loop.pending;}
function confirmReplace(){
    return window.confirm('Replace the current project? Browser autosave retains only one project. Save JSON first if you want to keep a separate copy.');
}
async function activateProject(candidate){
    await command('openProject',{config:candidate.configuration},{projectCandidate:candidate});
}
function replaceProject(candidate){
    if(!canReplaceProject()||!confirmReplace())return;
    void activateProject(candidate).catch(()=>{});
}
$('project-new').addEventListener('click',()=>{if(canReplaceProject())replaceProject(newProject(device));});
$('project-counter').addEventListener('click',()=>{if(canReplaceProject())replaceProject(counterProject(device,counterConfig));});
$('project-open').addEventListener('click',()=>{if(canReplaceProject())$('project-file').click();});
$('project-file').addEventListener('change',async()=>{
    const input=$('project-file'),file=input.files?.[0];input.value='';
    if(!file||!canReplaceProject())return;
    projectLoading=true;updateControls();
    try{
        if(file.size>MAX_PROJECT_BYTES)throw new Error('Project file exceeds the 1 MiB limit');
        const candidate=parseProjectJSON(device,await file.text());
        if(fatal||!confirmReplace())return;
        await activateProject(candidate);
    }catch(error){notice('Cannot open project: '+error.message,'error');}
    finally{projectLoading=false;updateControls();}
});
$('project-save').addEventListener('click',()=>{
    if(!canReplaceProject())return;
    try{
        const text=serializeProjectJSON(device,project),url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
        const link=document.createElement('a');link.href=url;link.download=projectFilename(project);
        document.body.append(link);
        try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
        // A browser download request is not a guarantee that the file was kept.
        notice('Project JSON download requested. Confirm the file was saved.','success');
    }catch(error){notice('Cannot export project: '+error.message,'error');}
});
for(const id of ['project-name','project-author','project-description'])$(id).addEventListener('change',saveMetadata);
window.addEventListener('beforeunload',event=>{
    const metadataEditing=project&&['name','author','description'].some(field=>$('project-'+field).value.trim()!==project.metadata[field]);
    if(dirty||metadataEditing||(project&&!projectBackedUp)){event.preventDefault();event.returnValue='';}
});
$('run').addEventListener('click',()=>{notice('');loop.start();});
$('stop').addEventListener('click',()=>loop.stop());
$('step').addEventListener('click',()=>safe('step'));
$('pulse').addEventListener('click',()=>safe('pulse',{clock:$('clock-select').value}));
$('reset').addEventListener('click',()=>safe('reset'));
$('reset-high').addEventListener('click',()=>safe('stimulus',{stimuli:{N0:1}}));
$('reset-low').addEventListener('click',()=>safe('stimulus',{stimuli:{N0:0}}));
$('apply-config').addEventListener('click',()=>safe('apply',{config:clone(draft)}));
$('discard-config').addEventListener('click',()=>{draft=clone(activeConfig);dirty=false;renderInspector();notice('Draft discarded.');updateControls();});
$('verify').addEventListener('click',()=>safe('verify',{definition}));
$('clock-select').addEventListener('change',updateControls);
$('resource-type').addEventListener('change',()=>{
    const type=$('resource-type').value,first=resourceOptions(type)[0];
    if(type==='le'){const [id,index]=JSON.parse(first.value);selectResource({type,id,index});}
    else selectResource({type,id:first.value});
});
$('resource-select').addEventListener('change',()=>{
    const type=$('resource-type').value,value=$('resource-select').value;
    if(type==='le'){const [id,index]=JSON.parse(value);selectResource({type,id,index});}
    else selectResource({type,id:value});
});
$('trace-add').addEventListener('click',()=>{
    const selector=JSON.parse($('trace-select').value);
    if(trace.signals.some(s=>JSON.stringify(s)===JSON.stringify(selector))){notice('This signal is already traced.');return;}
    if(trace.signals.length>=16){notice('The workbench displays up to 16 selected trace signals. Clear or restore defaults first.');return;}
    safe('trace',{selectors:[...trace.signals,selector]});
});
$('trace-clear').addEventListener('click',()=>safe('trace',{selectors:[]}));
$('trace-default').addEventListener('click',()=>safe('trace',{selectors:defaultTrace(device)}));

async function json(url){const response=await fetch(url);if(!response.ok)throw new Error('Unable to load '+url);return response.json();}
async function initialize(){
    try{
        [device,counterConfig,definition]=await Promise.all([json('./devices/cfa-micro-v1.0.0.json'),json('./examples/counter4-cfa-micro.json'),json('./examples/counter4-verification.json')]);
        $('device-name').textContent='CFA-Micro v'+device.version;
        $('resource-count').textContent=device.blocks.length+' logic blocks · '+device.blocks.reduce((n,b)=>n+b.outputs.length,0)+' LEs · '+device.routing.segments.length+' segments';
        populateSelect($('trace-select'),allTraceSelectors().map(s=>choice(JSON.stringify(s),selectorLabel(s))));
        const restored=readAutosave(device,storage);
        const candidate=restored.project??counterProject(device,counterConfig);
        if(restored.project){projectBackedUp=true;}
        await command('initialize',{device,config:candidate.configuration},{projectCandidate:candidate,autosave:!restored.project&&!restored.error});
        if(restored.error){
            storageStatus('Autosave not restored · save JSON',restored.error);
            notice('Could not restore browser autosave. The counter was loaded instead; existing stored data was not overwritten. '+restored.error,'error');
        }else if(restored.project){
            storageStatus('Restored from browser autosave');
            notice('Restored '+project.metadata.name+'. Simulation initialized at tick 0.','success');
        }else notice('Counter ready, stopped at tick 0. Set N0 to 1, Pulse, then N0 to 0 to release reset.');
    }catch(error){fatal=true;notice('Unable to start: '+error.message+'. Serve the repository over HTTP and reload.','error');updateControls();}
}
initialize();
