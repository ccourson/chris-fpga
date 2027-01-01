import { validateConfig } from '../core/logic-element.js';
import { signalText } from './renderers.js';

export const LUT_PRESETS=Object.freeze([
    ['Constant 0',0x0000],['Constant 1',0xFFFF],['Pass I0',0xAAAA],
    ['NOT I0',0x5555],['I0 AND I1',0x8888],['I0 OR I1',0xEEEE],['I0 XOR I1',0x6666]
]);

// Use the engine's validator so the editor accepts exactly the same LUT values.
export function parseLUTDraft(value){
    const lut=typeof value==='string'&&/^\d+$/.test(value)?Number(value):value;
    try{return validateConfig({lut,outputMode:'combinational',clockEdge:'rising',resetValue:0}).lut;}
    catch{return null;}
}
export const formatLUT=value=>'0x'+value.toString(16).toUpperCase().padStart(4,'0');
export const toggleLUTBit=(value,address)=>value^(1<<address);
export const addressBits=address=>address.toString(2).padStart(4,'0');

export function compatibleAddresses(inputs){
    return Array.from({length:16},(_,i)=>i).filter(address=>
        inputs.every((value,i)=>value===2||value===3||value===((address>>i)&1)));
}
export function lookupInputs(element,block){
    return element.inputs.map(route=>{
        if(route==='0')return 0;
        if(route==='1')return 1;
        if(route==='Z')return 3;
        const [type,index]=route.split(':');
        return (type==='input'?block.inputs:block.outputs)[Number(index)];
    });
}
function routeLabel(route){
    if(route==='0'||route==='1')return 'Constant '+route;
    if(route==='Z')return 'Disconnected';
    const [type,index]=route.split(':');
    return type==='input'?'Block input '+index:'LE'+index+' output';
}
function node(tag,className,text){
    const el=document.createElement(tag);if(className)el.className=className;
    if(text!==undefined)el.textContent=text;return el;
}

// Only the draft is editable; the latest settled active state supplies the address.
export function createLUTEditor(parent,hexInput,element,onChange){
    const root=node('section','lut-editor');root.setAttribute('aria-label','Graphical LUT truth table');
    const header=node('h3','form-heading','Live LUT inputs');
    const live=node('div','lut-inputs');
    const inputCards=Array.from({length:4},(_,i)=>{
        const card=node('div','lut-input');const name=node('span','lut-input-name','I'+i);
        const value=node('strong','value','—'),source=node('span','lut-input-source');
        card.append(name,value,source);live.append(card);return {value,source};
    });
    const address=node('p','lut-address');
    const tableHeading=node('h3','form-heading','Truth table · I3 I2 I1 I0');
    const help=node('p','form-note','Click a bit to toggle its output. Address 0000 is bit 0.');
    const preset=node('select','lut-preset');preset.dataset.config='';preset.setAttribute('aria-label','LUT function preset');
    const custom=node('option',null,'Choose LUT preset');custom.value='';preset.append(custom);
    for(const [label,value] of LUT_PRESETS){const option=node('option',null,label);option.value=String(value);preset.append(option);}
    const grid=node('div','lut-grid');grid.setAttribute('role','group');grid.setAttribute('aria-label','16 LUT output bits');
    const cells=Array.from({length:16},(_,i)=>{
        const button=node('button','lut-cell');button.type='button';button.dataset.config='';
        const label=node('span','lut-cell-address',addressBits(i)),bit=node('strong','lut-cell-bit','—');
        button.append(label,bit);grid.append(button);
        button.addEventListener('click',()=>{
            const value=parseLUTDraft(element.logic.lut);
            if(value!==null)setValue(toggleLUTBit(value,i));
        });
        return {button,bit};
    });
    const status=node('p','form-note lut-table-status');
    root.append(header,live,address,tableHeading,help,preset,grid,status);parent.append(root);
    let activeElement=null,block=null,settled=false;
    function setValue(value){element.logic.lut=value;hexInput.value=formatLUT(value);refreshTable();onChange();}
    function refreshTable(){
        const value=parseLUTDraft(element.logic.lut);
        const activeValue=activeElement?parseLUTDraft(activeElement.logic.lut):null;
        const inputs=settled&&block&&activeElement?lookupInputs(activeElement,block):null;
        const sameRoutes=activeElement&&activeElement.inputs.every((route,i)=>route===element.inputs[i]);
        const candidates=inputs?compatibleAddresses(inputs):[];
        const highlight=sameRoutes&&value!==null?candidates:[];
        preset.value=value!==null&&LUT_PRESETS.some(([,v])=>v===value)?String(value):'';
        for(let i=0;i<4;i++){
            const card=inputCards[i],signal=inputs?.[i];
            card.value.textContent=signal===undefined?'—':signalText(signal);
            card.value.className='value'+(signal===undefined?'':' s'+signal);
            card.source.textContent=activeElement?routeLabel(activeElement.inputs[i]):'—';
        }
        address.textContent=!inputs?'Live address unavailable until simulation settles.':
            candidates.length===1?'Active address: '+addressBits(candidates[0])+' ('+candidates[0]+')':
            'Active address: '+[...inputs].reverse().map(signalText).join('')+' · '+candidates.length+' possible addresses';
        cells.forEach(({button,bit},i)=>{
            const output=value===null?null:(value>>>i)&1;
            const match=highlight.includes(i);
            button.dataset.value=output===null?'invalid':String(output);
            button.dataset.invalid=String(output===null);
            button.className='lut-cell'+(match?(highlight.length===1?' lut-current':' lut-candidate'):'');
            bit.textContent=output===null?'—':String(output);
            button.setAttribute('aria-pressed',String(output===1));
            button.setAttribute('aria-label','Address '+addressBits(i)+', output '+(output===null?'invalid':output)+(match?(highlight.length===1?', active address':', possible address'):'')+', toggle bit');
        });
        if(value===null)status.textContent='Enter a valid 16-bit decimal or hexadecimal value, or choose a preset.';
        else if(!sameRoutes)status.textContent='Draft input routes differ. Apply to highlight the new address.';
        else if(value!==activeValue)status.textContent='Draft '+formatLUT(value)+' · active '+formatLUT(activeValue)+'. Apply to activate.';
        else if(candidates.length>1)status.textContent='Dashed outlines: possible addresses for X/Z inputs.';
        else if(candidates.length===1)status.textContent='Solid outline: active address.';
        else status.textContent='Address highlighting resumes when the simulation settles.';
    }
    preset.addEventListener('change',()=>{if(preset.value!=='')setValue(Number(preset.value));});
    return {refreshTable,updateLive(active,runtimeBlock,isSettled){
        activeElement=active;block=runtimeBlock;settled=isSettled;refreshTable();
    }};
}
