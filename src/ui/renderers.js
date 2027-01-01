const NS='http://www.w3.org/2000/svg';
const symbols=['0','1','X','Z'];
export const signalText=value=>symbols[value]??'—';
const colors=['#637d96','#64e9b7','#f3bc68','#657187'];
const svg=(tag,attrs={},text)=>{
    const el=document.createElementNS(NS,tag);
    for(const [key,val] of Object.entries(attrs))el.setAttribute(key,String(val));
    if(text!==undefined)el.textContent=text;
    return el;
};
const selected=(selection,type,id,index)=>selection?.type===type&&selection.id===id&&
    (index===undefined||selection.index===index);
function pick(parent,{type,id,index,selection,onPick,label}){
    const key=JSON.stringify([type,id,index??null]);
    const group=svg('g',{class:'pick'+(selected(selection,type,id,index)?' selected':''),tabindex:0,
        role:'button','aria-label':label,'data-key':key});
    group.append(svg('title',{},label));
    const activate=event=>{event.stopPropagation();onPick({type,id,index});};
    group.addEventListener('click',activate);
    group.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();activate(event);}});
    parent.append(group);return group;
}
function text(parent,x,y,value,attrs={}){
    parent.append(svg('text',{x,y,fill:'#c7d4e2','font-size':11,'font-family':'ui-monospace, monospace','text-anchor':'middle',...attrs},value));
}

export function renderFabric(container,device,config,state,selection,onPick){
    const focus=container.contains(document.activeElement)?document.activeElement.getAttribute('data-key'):null;
    const {columns,rows,tracksPerChannel}=device.architecture;
    const dx=213,dy=142,mx=102,my=65;
    const x=n=>mx+n*dx,y=n=>my+n*dy;
    const width=mx*2+columns*dx,height=my*2+rows*dy;
    const root=svg('svg',{width,height,viewBox:`0 0 ${width} ${height}`,role:'group','aria-label':'Programmable FPGA fabric'});
    const enabled=new Set(config.routing.enabledSwitches);
    const activeSegments=new Set(config.routing.connections.map(c=>c.segment));
    for(const box of device.routing.switchBoxes)for(const sw of box.switches)if(enabled.has(sw.id)){activeSegments.add(sw.a);activeSegments.add(sw.b);}
    for(const segment of device.routing.segments){
        const value=state.routing.segments[segment.id];
        const offset=(segment.track-(tracksPerChannel-1)/2)*4;
        const h=segment.orientation==='horizontal';
        const line=svg('line',{class:'wire',x1:x(segment.x)+(h?0:offset),y1:y(segment.y)+(h?offset:0),
            x2:x(segment.x)+(h?dx:offset),y2:y(segment.y)+(h?offset:dy),
            stroke:colors[value]??colors[3],'stroke-width':activeSegments.has(segment.id)?2.6:1.5,
            opacity:activeSegments.has(segment.id)||value!==3?0.95:0.36,'stroke-dasharray':value===3?'4 3':'none'});
        line.append(svg('title',{},segment.id+' · '+signalText(value)));
        root.append(line);
    }
    for(const block of device.blocks){
        const bx=x(block.x)+22,by=y(block.y)+19,w=dx-44,h=dy-38;
        const group=pick(root,{type:'block',id:block.id,selection,onPick,label:block.id+' logic block'});
        group.append(svg('rect',{class:'pick-base',x:bx,y:by,width:w,height:h,rx:6,fill:'#213342',stroke:'#526b7d'}));
        text(group,bx+13,by+16,block.id,{'text-anchor':'start','font-size':12,'font-weight':700,fill:'#e0eaf2'});
        text(group,bx+w-10,by+16,block.clock,{'text-anchor':'end','font-size':8,fill:'#92aabd'});
        const count=block.outputs.length,cols=Math.min(4,count),lines=Math.ceil(count/cols);
        const cellW=(w-19-(cols-1)*4)/cols,cellH=Math.min(39,(h-37-(lines-1)*4)/lines);
        for(let i=0;i<count;i++){
            const px=bx+10+(i%cols)*(cellW+4),py=by+24+Math.floor(i/cols)*(cellH+4);
            const value=state.blocks[block.id].outputs[i],mode=config.blocks.find(b=>b.id===block.id).config.elements[i].logic.outputMode;
            const g=pick(group,{type:'le',id:block.id,index:i,selection,onPick,label:block.id+' LE'+i+' output '+signalText(value)});
            g.append(svg('rect',{class:'pick-base',x:px,y:py,width:cellW,height:cellH,rx:4,fill:value===1?'#1f594b':'#162533',stroke:colors[value]}));
            text(g,px+cellW/2,py+12,'LE'+i,{'font-size':9,fill:'#b6c9d6'});
            text(g,px+cellW/2,py+cellH-5,signalText(value)+(mode==='registered'?' R':''),{'font-size':10,fill:colors[value],'font-weight':700});
        }
        const cb=device.routing.connectionBoxes.find(b=>b.owner===block.id);
        if(cb){
            const g=pick(group,{type:'connection',id:cb.id,selection,onPick,label:cb.id+' connection box'});
            g.append(svg('rect',{class:'pick-base',x:bx+w-31,y:by+h-18,width:24,height:12,rx:2,fill:'#2d4354',stroke:'#5f7c90'}));
            text(g,bx+w-19,by+h-9,'CB',{'font-size':8});
        }
    }
    for(const box of device.routing.switchBoxes){
        const cx=x(box.x),cy=y(box.y),on=box.switches.filter(sw=>enabled.has(sw.id)).length;
        const group=pick(root,{type:'switch',id:box.id,selection,onPick,label:box.id+' switch box, '+on+' enabled'});
        group.append(svg('rect',{class:'pick-base',x:cx-10,y:cy-10,width:20,height:20,rx:3,fill:on?'#245b50':'#293e50',stroke:on?'#64e9b7':'#7994a8'}));
        text(group,cx,cy+3,String(on),{'font-size':9,fill:on?'#a2ffdc':'#bdd0e0'});
        text(group,cx,cy-15,box.id,{'font-size':8,fill:'#98afc0'});
    }
    for(const pin of device.io){
        const horizontal=['north','south'].includes(pin.side);
        const cx=horizontal?x(pin.index+.5):pin.side==='west'?x(0)-51:x(columns)+51;
        const cy=horizontal?(pin.side==='north'?y(0)-38:y(rows)+38):y(pin.index+.5);
        const value=state.io[pin.id].pin;
        const mode=config.io.find(p=>p.id===pin.id).config.mode;
        root.append(svg('line',{x1:cx,y1:cy,x2:horizontal?cx:pin.side==='west'?x(0):x(columns),
            y2:horizontal?(pin.side==='north'?y(0):y(rows)):cy,stroke:colors[value],'stroke-width':2,opacity:.6}));
        const group=pick(root,{type:'io',id:pin.id,selection,onPick,label:pin.id+' '+mode+' pin '+signalText(value)});
        group.append(svg('rect',{class:'pick-base',x:cx-30,y:cy-13,width:60,height:26,rx:5,fill:'#1a2a36',stroke:colors[value]}));
        group.append(svg('circle',{cx:cx-19,cy,r:4,fill:colors[value]}));
        text(group,cx-4,cy+4,pin.id,{'font-size':10});
        text(group,cx+19,cy+4,signalText(value),{'font-size':12,fill:colors[value],'font-weight':700});
    }
    container.replaceChildren(root);
    if(focus){const target=[...container.querySelectorAll('[data-key]')].find(el=>el.getAttribute('data-key')===focus);target?.focus({preventScroll:true});}
}
const labels={pin:'Pin',clockSource:'Clock',clockSink:'Sink',blockOutput:'Output',register:'Reg',segment:'Wire'};
export const selectorLabel=s=>`${labels[s.kind]} ${s.id}${s.index===undefined?'':'.'+s.index}`;
export function renderWaveform(container,trace){
    if(!trace.signals.length||!trace.samples.length){
        const empty=document.createElement('div');empty.className='empty';empty.textContent='Select a signal to begin tracing.';
        container.replaceChildren(empty);return;
    }
    const samples=trace.samples.slice(-48),w=780,left=155,right=10,row=25,h=34+trace.signals.length*row;
    const gap=(w-left-right)/samples.length,root=svg('svg',{viewBox:`0 0 ${w} ${h}`,role:'img','aria-label':'Four-state signal traces'});
    root.append(svg('rect',{x:left,y:0,width:w-left-right,height:h,fill:'#121e29'}));
    const stride=Math.max(1,Math.ceil(samples.length/12));
    for(let i=0;i<samples.length;i++){
        if(i%stride===0||i===samples.length-1){
            const px=left+i*gap;
            root.append(svg('line',{x1:px,y1:14,x2:px,y2:h-5,stroke:'#2b3b4a','stroke-width':.8}));
            text(root,px+2,11,String(samples[i].tick),{'font-size':9,'text-anchor':'start',fill:'#9badbf'});
        }
    }
    trace.signals.forEach((selector,index)=>{
        const top=18+index*row;
        text(root,5,top+15,selectorLabel(selector),{'font-size':10,'text-anchor':'start',fill:'#a9bdce'});
        root.append(svg('line',{x1:0,y1:top+row,x2:w,y2:top+row,stroke:'#263643','stroke-width':.7}));
        const ordinate=v=>top+(v===1?4:v===0?19:11);
        samples.forEach((sample,i)=>{
            const value=sample.values[index],start=left+i*gap,end=start+gap,yy=ordinate(value);
            if(i>0){const prev=samples[i-1].values[index];if(prev!==value)root.append(svg('line',{x1:start,y1:ordinate(prev),x2:start,y2:yy,stroke:colors[value],'stroke-width':1.4}));}
            root.append(svg('line',{x1:start,y1:yy,x2:end,y2:yy,stroke:colors[value],'stroke-width':1.8,
                'stroke-dasharray':value===3?'3 3':value===2?'1 2':'none'}));
            if((value===2||value===3)&&gap>13)text(root,start+gap/2,top+8,signalText(value),{'font-size':8,fill:colors[value]});
        });
    });
    container.replaceChildren(root);
}
