import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateLUT } from '../../src/core/logic-element.js';
import { WorkbenchWorker } from '../../src/ui/worker-core.js';
import { parseLUTDraft,formatLUT,toggleLUTBit,addressBits,compatibleAddresses,lookupInputs,createLUTEditor,LUT_PRESETS } from '../../src/ui/lut-editor.js';

const load=relative=>JSON.parse(readFileSync(new URL(relative,import.meta.url),'utf8'));

test('LUT editor parsing agrees with core validation and bit placement',()=>{
    for(const [draft,value] of [[0,0],['0',0],['65535',65535],['0xA',10],['0X8888',0x8888]]){
        assert.equal(parseLUTDraft(draft),value);assert.equal(parseLUTDraft(formatLUT(value)),value);
    }
    for(const invalid of ['', '0x', '0x10000', '-1', '65536', '1.5', null, undefined, true])assert.equal(parseLUTDraft(invalid),null);
    for(let i=0;i<16;i++){
        assert.equal(toggleLUTBit(0,i),2**i);assert.equal(toggleLUTBit(2**i,i),0);
        assert.equal(parseInt(addressBits(i),2),i);
    }
    for(const [,lut] of LUT_PRESETS)for(let i=0;i<16;i++){
        const inputs=Array.from({length:4},(_,bit)=>(i>>bit)&1);
        assert.equal(evaluateLUT(lut,inputs),(lut>>i)&1);
    }
});

test('all 256 four-state input patterns highlight only compatible addresses',()=>{
    for(let pattern=0;pattern<256;pattern++){
        const inputs=Array.from({length:4},(_,i)=>(pattern>>(2*i))&3);
        const addresses=compatibleAddresses(inputs);
        assert.equal(addresses.length,2**inputs.filter(v=>v>=2).length);
        for(const address of addresses)for(let i=0;i<4;i++)if(inputs[i]<2)assert.equal((address>>i)&1,inputs[i]);
        for(const [,lut] of LUT_PRESETS){
            const outputs=new Set(addresses.map(i=>(lut>>i)&1));
            assert.equal(evaluateLUT(lut,inputs),outputs.size===1?[...outputs][0]:2);
        }
    }
});

test('live route resolution includes block inputs, LE feedback and constants',()=>{
    const block={inputs:[0,1,2,3],outputs:[3,2,1,0]};
    assert.deepEqual(lookupInputs({inputs:['input:1','le:1','0','Z']},block),[1,2,0,3]);
    assert.deepEqual(lookupInputs({inputs:['1','input:3','le:2','le:3']},block),[1,3,1,0]);
});

test('live counter LUT addresses track the actual worker outputs after each pulse',()=>{
    const worker=new WorkbenchWorker();
    const call=(type,extra={})=>{const result=worker.handle({type,...extra});assert.equal(result.ok,true,result.error?.message);return result;};
    const initialized=call('initialize',{device:load('../../devices/cfa-micro-v1.0.0.json'),config:load('../../examples/counter4-cfa-micro.json')});
    const elements=initialized.config.blocks.find(b=>b.id==='LB0').config.elements;
    assert.equal(compatibleAddresses(lookupInputs(elements[0],initialized.state.blocks.LB0)).length,16);
    call('stimulus',{stimuli:{N0:1}});
    const reset=call('pulse',{clock:'CLK0'});assert.equal(reset.state.settled,true);
    assert.deepEqual(compatibleAddresses(lookupInputs(elements[0],reset.state.blocks.LB0)),[0]);
    call('stimulus',{stimuli:{N0:0}});
    for(let count=1;count<=16;count++){
        const {state}=call('pulse',{clock:'CLK0'}),block=state.blocks.LB0;
        assert.equal(state.settled&&block.settled,true);
        for(let i=0;i<4;i++){
            const inputs=lookupInputs(elements[i],block);
            assert.deepEqual(compatibleAddresses(inputs),[count%16]);
            assert.equal(evaluateLUT(elements[i].logic.lut,inputs),block.elements[i].lutOutput);
        }
    }
});

// Minimal DOM double for editor event wiring. Real visual layout is not simulated.
class Element {
    constructor(tag){this.tagName=tag;this.className='';this.children=[];this.dataset={};this.attrs={};this.listeners={};this.value='';this.textContent='';}
    append(...children){this.children.push(...children);}
    setAttribute(key,value){this.attrs[key]=value;}
    addEventListener(type,listener){this.listeners[type]=listener;}
    fire(type){this.listeners[type]?.();}
}
function descendants(root){return [root,...root.children.flatMap(descendants)];}

test('editor cells, hex field, presets and draft routes stay synchronized',()=>{
    const oldDocument=globalThis.document;globalThis.document={createElement:tag=>new Element(tag)};
    try{
        const parent=new Element('div'),field=new Element('input');field.value='0x5555';
        const active={logic:{lut:0x5555},inputs:['le:0','le:1','le:2','le:3']};
        const draft=structuredClone(active);let changed=0;
        const editor=createLUTEditor(parent,field,draft,()=>changed++);
        const all=descendants(parent),cells=all.filter(el=>el.className==='lut-cell');
        const preset=all.find(el=>el.className==='lut-preset');
        const address=all.find(el=>el.className==='lut-address');
        const status=all.find(el=>el.className.includes('lut-table-status'));
        editor.updateLive(active,{inputs:[],outputs:[1,0,0,0]},true);
        assert.equal(cells.length,16);assert.match(cells[1].className,/lut-current/);assert.match(address.textContent,/0001 \(1\)/);
        cells[1].fire('click');assert.equal(draft.logic.lut,0x5557);assert.equal(field.value,'0x5557');assert.equal(active.logic.lut,0x5555);
        assert.equal(cells[1].attrs['aria-pressed'],'true');assert.match(status.textContent,/Draft 0x5557 · active 0x5555/);
        draft.logic.lut='invalid';editor.refreshTable();assert.equal(cells[1].dataset.invalid,'true');cells[1].fire('click');assert.equal(changed,1);
        preset.value=String(0x8888);preset.fire('change');assert.equal(draft.logic.lut,0x8888);assert.equal(field.value,'0x8888');assert.equal(cells[1].dataset.invalid,'false');
        draft.inputs[0]='0';editor.refreshTable();assert.match(status.textContent,/Draft input routes differ/);assert.ok(cells.every(c=>!c.className.includes('lut-current')));
        draft.inputs[0]='le:0';draft.logic.lut=active.logic.lut;editor.updateLive(active,{inputs:[],outputs:[2,0,3,0]},true);
        assert.deepEqual(cells.map((c,i)=>c.className.includes('lut-candidate')?i:null).filter(i=>i!==null),[0,1,4,5]);
        assert.match(status.textContent,/X\/Z/);
        editor.updateLive(active,{inputs:[],outputs:[0,0,0,0]},false);assert.match(address.textContent,/unavailable/);
        assert.ok(cells.every(c=>c.className==='lut-cell'));
        assert.equal(changed,2);
    }finally{if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;}
});
