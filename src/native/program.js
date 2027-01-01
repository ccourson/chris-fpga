import { validateConfiguration } from '../core/device-model.js';
import { profileIndex,crc32 } from './profile-index.js';
import { PROFILE_FINGERPRINT,PROFILE_COUNTS as C } from './profile.js';

export const PROGRAM_VERSION=1;
export const PROGRAM_BYTES=9+Math.ceil(C.SWITCHES/8)+C.PORTS+C.BLOCKS*C.ELEMENTS*8+C.PINS+C.CLOCKS*18+C.BLOCKS+4;
export const DISCONNECTED=255;
function routeCode(route){
    if(route==='0')return 0;if(route==='1')return 1;if(route==='Z')return 3;
    const [type,i]=route.split(':');return (type==='input'?0x10:0x20)+Number(i);
}
export function compileProgram(device,configuration){
    const p=profileIndex(device);
    if(p.device.id!=='cfa-micro'||p.device.version!=='1.0.0'||p.fingerprint!==PROFILE_FINGERPRINT)
        throw new TypeError('Native target requires the formal CFA-Micro v1.0.0 topology');
    const c=validateConfiguration(p.device,configuration),bytes=new Uint8Array(PROGRAM_BYTES),v=new DataView(bytes.buffer);
    bytes.set([0x43,0x46,0x41,0x50,PROGRAM_VERSION]);v.setUint32(5,PROFILE_FINGERPRINT,true);
    let offset=9;
    const enabled=new Set(c.routing.enabledSwitches);
    p.switches.forEach((s,i)=>{if(enabled.has(s.id))bytes[offset+(i>>3)]|=1<<(i&7);});
    offset+=Math.ceil(C.SWITCHES/8);
    const connections=new Map(c.routing.connections.map(x=>[x.port,x.segment]));
    p.ports.forEach(port=>{const segment=connections.get(port.id);bytes[offset++]=segment===undefined?DISCONNECTED:p.segments.findIndex(s=>s.id===segment);});
    for(const b of c.blocks)for(const e of b.config.elements){
        v.setUint16(offset,e.logic.lut,true);offset+=2;
        bytes[offset++]=(e.logic.outputMode==='registered'?1:0)|(e.logic.clockEdge==='falling'?2:0)|(e.logic.resetValue<<2);
        for(const r of e.inputs)bytes[offset++]=routeCode(r);
        bytes[offset++]=routeCode(e.reset);
    }
    for(const pin of c.io)bytes[offset++]=['input','output','bidirectional'].indexOf(pin.config.mode)|(['always','disabled','signal'].indexOf(pin.config.enableMode)<<2);
    for(const clock of c.clocks.sources){
        bytes[offset++]=clock.mode==='periodic'?1:0;bytes[offset++]=clock.initial??0;
        v.setBigUint64(offset,BigInt(clock.lowTicks??0),true);offset+=8;
        v.setBigUint64(offset,BigInt(clock.highTicks??0),true);offset+=8;
    }
    const clockConnections=new Map(c.clocks.connections.map(x=>[x.sink,x.source]));
    for(const block of p.blocks){const source=clockConnections.get(block.clock);bytes[offset++]=source===undefined?DISCONNECTED:p.clocks.indexOf(source);}
    if(offset!==PROGRAM_BYTES-4)throw new Error('Native program length mismatch');
    v.setUint32(offset,crc32(bytes.subarray(0,offset)),true);
    return bytes;
}
