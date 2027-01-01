import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WorkbenchWorker } from '../../src/ui/worker-core.js';
import { PROJECT_STORAGE_KEY } from '../../src/ui/project.js';

// A minimal DOM/Worker adapter exercises app.js events with the actual engine.
// This is not a browser layout or native file-picker test.
class Element {
    constructor(tag='div'){
        this.tagName=tag;this.children=[];this.dataset={};this.attrs={};this.listeners={};this.className='';this.value='';this.textContent='';this.disabled=false;
    }
    append(...nodes){for(const node of nodes){if(node instanceof Element){node.parent=this;this.children.push(node);}else this.children.push(new Element('#text'));}
        if(this.tagName==='select'&&!this.value&&this.children.length)this.value=this.children[0].value;}
    replaceChildren(...nodes){this.children=[];if(this.tagName==='select')this.value='';this.textContent='';this.append(...nodes);}
    setAttribute(key,value){this.attrs[key]=String(value);}
    getAttribute(key){return this.attrs[key]??null;}
    addEventListener(type,listener){(this.listeners[type]??=[]).push(listener);}
    fire(type,event={}){for(const listener of this.listeners[type]??[])listener(event);}
    click(){if(!this.disabled)this.fire('click');}
    remove(){if(this.parent)this.parent.children=this.parent.children.filter(el=>el!==this);}
    contains(el){return this===el||this.children.some(child=>child.contains(el));}
    querySelectorAll(selector){return descendants(this).filter(el=>matches(el,selector));}
    focus(){}
}
const descendants=root=>[root,...root.children.flatMap(descendants)];
function matches(el,selector){
    if(selector==='[data-key]')return Object.hasOwn(el.attrs,'data-key');
    if(selector==='[data-config]')return Object.hasOwn(el.dataset,'config');
    if(selector==='[data-stimulus]')return Object.hasOwn(el.dataset,'stimulus');
    return false;
}
const load=relative=>JSON.parse(readFileSync(new URL(relative,import.meta.url),'utf8'));
function environment(data){
    const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8'),body=new Element('body'),ids=new Map();
    for(const match of html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)){
        const el=new Element(match[1]);el.id=match[2];ids.set(el.id,el);body.append(el);
        if(match[0].includes('data-stimulus'))el.dataset.stimulus='';
    }
    ids.get('speed').value='4';
    const window=new Element('window');window.localStorage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};
    window.confirm=()=>true;
    let downloaded=null,requests=0;
    globalThis.document={body,activeElement:null,getElementById:id=>ids.get(id),createElement:tag=>{
        const el=new Element(tag);if(tag==='a')el.click=()=>{downloaded=el.download;};return el;
    },createElementNS:(_,tag)=>new Element(tag),createTextNode:text=>{const el=new Element('#text');el.textContent=text;return el;},querySelectorAll:s=>body.querySelectorAll(s)};
    globalThis.window=window;
    globalThis.fetch=async url=>({ok:true,json:async()=>load('../../'+url.replace(/^\.\//,''))});
    globalThis.Worker=class {
        constructor(){this.worker=new WorkbenchWorker();this.events={};}
        addEventListener(type,fn){this.events[type]=fn;}
        postMessage(message){requests++;queueMicrotask(()=>{const result=this.worker.handle(message);this.events.message({data:{requestId:message.requestId,...result}});});}
        terminate(){}
    };
    return {$:id=>ids.get(id),window,get download(){return downloaded;},get requests(){return requests;}};
}
const waitFor=async predicate=>{
    for(let i=0;i<200;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}
    assert.fail('Workbench did not become ready: '+globalThis.document.getElementById('notice').textContent);
};
const openFile=(env,text)=>{const file=env.$('project-file');file.files=[{size:Buffer.byteLength(text),text:async()=>text}];file.fire('change');};

test('project controls load, persist applied edits, export, reject invalid files and restore after reload',async()=>{
    const data=new Map(),env=environment(data),$=env.$;
    await import('../../src/ui/app.js?project-smoke=1');
    await waitFor(()=>!$('project-new').disabled&&$('project-name').value==='Four-bit counter');
    assert.match($('project-storage').textContent,/Autosaved/);
    const saved=JSON.parse(data.get(PROJECT_STORAGE_KEY));
    assert.equal(saved.metadata.name,'Four-bit counter');
    $('project-name').value='My counter';$('project-name').fire('change');
    assert.equal(JSON.parse(data.get(PROJECT_STORAGE_KEY)).metadata.name,'My counter');
    const previous=data.get(PROJECT_STORAGE_KEY);
    const input=descendants($('inspector-form')).find(el=>el.tagName==='input'&&el.value==='0x5555');
    assert.ok(input);input.value='0xAAAA';input.fire('input');
    assert.equal($('project-save').disabled,true);assert.equal(data.get(PROJECT_STORAGE_KEY),previous);
    $('apply-config').click();await waitFor(()=>!$('project-save').disabled);
    assert.equal(JSON.parse(data.get(PROJECT_STORAGE_KEY)).configuration.blocks[0].config.elements[0].logic.lut,0xAAAA);
    $('project-save').click();assert.equal(env.download,'My-counter.cfa.json');
    const custom=data.get(PROJECT_STORAGE_KEY);
    env.window.confirm=()=>false;$('project-new').click();assert.equal(data.get(PROJECT_STORAGE_KEY),custom);
    env.window.confirm=()=>true;$('project-new').click();await waitFor(()=>!$('project-new').disabled&&$('project-name').value==='Untitled FPGA project');
    assert.equal($('tick').textContent,0);assert.equal(JSON.parse(data.get(PROJECT_STORAGE_KEY)).configuration.routing.connections.length,0);
    const beforeInvalid=data.get(PROJECT_STORAGE_KEY),requests=env.requests;
    openFile(env,'{broken');await waitFor(()=>!$('project-new').disabled);
    assert.match($('notice').textContent,/Cannot open project/);assert.equal(data.get(PROJECT_STORAGE_KEY),beforeInvalid);assert.equal(env.requests,requests);
    openFile(env,custom);await waitFor(()=>!$('project-new').disabled&&$('project-name').value==='My counter');
    assert.equal(JSON.parse(data.get(PROJECT_STORAGE_KEY)).configuration.blocks[0].config.elements[0].logic.lut,0xAAAA);
    // A reload restores programming/metadata only and initializes the simulation at tick zero.
    const restored=environment(data);await import('../../src/ui/app.js?project-smoke=2');
    await waitFor(()=>!restored.$('project-new').disabled&&restored.$('project-name').value==='My counter');
    assert.equal(restored.$('tick').textContent,0);assert.match(restored.$('project-storage').textContent,/Restored/);
    restored.$('project-counter').click();await waitFor(()=>!restored.$('project-new').disabled&&restored.$('project-name').value==='Four-bit counter');
    assert.deepEqual(JSON.parse(data.get(PROJECT_STORAGE_KEY)).configuration,saved.configuration);
});

test('corrupt autosave is not overwritten on startup and the counter remains usable',async()=>{
    const data=new Map([[PROJECT_STORAGE_KEY,'corrupt']]),env=environment(data);
    await import('../../src/ui/app.js?project-smoke=3');
    await waitFor(()=>!env.$('project-new').disabled&&env.$('project-name').value==='Four-bit counter');
    assert.equal(data.get(PROJECT_STORAGE_KEY),'corrupt');assert.match(env.$('notice').textContent,/not overwritten/);
    env.$('project-counter').click();await waitFor(()=>!env.$('project-new').disabled&&data.get(PROJECT_STORAGE_KEY)!=='corrupt');
    assert.match(env.$('project-storage').textContent,/Autosaved/);
});
