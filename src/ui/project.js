import { validateConfiguration, validateDevice } from '../core/device-model.js';

export const PROJECT_FORMAT='cfa-project';
export const PROJECT_SCHEMA=1;
export const PROJECT_STORAGE_KEY='chris-fpga-studio.project.v1';
export const MAX_PROJECT_BYTES=1024*1024;
export const METADATA_LIMITS=Object.freeze({name:100,author:100,description:2000});

function record(value,label){
    if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))
        throw new TypeError(label+' must be an object');
    return value;
}
export function validateMetadata(metadata){
    record(metadata,'Project metadata');
    const result={};
    for(const [field,max] of Object.entries(METADATA_LIMITS)){
        const value=metadata[field];
        if(typeof value!=='string'||value.length>max)throw new TypeError('Project '+field+' must be text of at most '+max+' characters');
        result[field]=value.trim();
    }
    if(!result.name)throw new TypeError('Project name is required');
    return Object.freeze(result);
}
export function createProject(device,configuration,metadata){
    return Object.freeze({format:PROJECT_FORMAT,schemaVersion:PROJECT_SCHEMA,
        metadata:validateMetadata(metadata),configuration:validateConfiguration(device,configuration)});
}
export function validateProject(device,project){
    record(project,'Project');
    if(project.format!==PROJECT_FORMAT)throw new TypeError('Invalid project format; expected '+PROJECT_FORMAT);
    if(project.schemaVersion!==PROJECT_SCHEMA)throw new TypeError('Unsupported project schema version');
    return createProject(device,project.configuration,project.metadata);
}
export function parseProjectJSON(device,text){
    if(typeof text!=='string')throw new TypeError('Project JSON must be text');
    // Reject oversized input before parsing and enforce the actual UTF-8 size.
    if(text.length>MAX_PROJECT_BYTES||new TextEncoder().encode(text).length>MAX_PROJECT_BYTES)
        throw new TypeError('Project file exceeds the 1 MiB limit');
    let project;
    try{project=JSON.parse(text.replace(/^\uFEFF/,''));}
    catch{throw new SyntaxError('Invalid project JSON');}
    return validateProject(device,project);
}
export function serializeProjectJSON(device,project){
    return JSON.stringify(validateProject(device,project),null,2)+'\n';
}
export function blankConfiguration(device){
    const d=validateDevice(device);
    return validateConfiguration(d,{format:'cfa-configuration',schemaVersion:1,deviceId:d.id,deviceVersion:d.version,
        routing:{enabledSwitches:[],connections:[]},
        clocks:{sources:d.clocks.sources.map(id=>({id,mode:'manual',initial:0})),connections:[]},
        blocks:d.blocks.map(block=>({id:block.id,config:{inputCount:block.inputs.length,
            elements:block.outputs.map(()=>({logic:{lut:0,outputMode:'combinational',clockEdge:'rising',resetValue:0},
                inputs:['Z','Z','Z','Z'],reset:'0'}))}})),
        io:d.io.map(pin=>({id:pin.id,config:{mode:'input',enableMode:'disabled'}}))});
}
export function newProject(device){
    return createProject(device,blankConfiguration(device),{name:'Untitled FPGA project',author:'',description:''});
}
export function counterProject(device,configuration){
    return createProject(device,configuration,{name:'Four-bit counter',author:'',description:'The CFA-Micro counter experiment. N0 resets the counter; N1, W0, W1 and S0 expose Q0–Q3.'});
}
export function projectFilename(project){
    const base=project.metadata.name.normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80);
    return (base||'fpga-project')+'.cfa.json';
}
// Storage is optional. All failures are returned to the UI without altering the active project.
export function readAutosave(device,storage){
    try{
        const text=storage.getItem(PROJECT_STORAGE_KEY);
        return {project:text===null?null:parseProjectJSON(device,text),error:null};
    }catch(error){return {project:null,error:error.message||String(error)};}
}
export function writeAutosave(device,storage,project){
    try{storage.setItem(PROJECT_STORAGE_KEY,serializeProjectJSON(device,project));return {ok:true,error:null};}
    catch(error){return {ok:false,error:error.message||String(error)};}
}
