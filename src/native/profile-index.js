import { validateDevice } from '../core/device-model.js';

// CRC32 is an integrity/version check, not an authentication mechanism.
export function crc32(bytes){
    let crc=0xffffffff;
    for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    return (crc^0xffffffff)>>>0;
}
const sorted=entries=>[...entries].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
export function profileIndex(device){
    const d=validateDevice(device);
    const segments=d.routing.segments, switches=sorted(d.routing.switchBoxes.flatMap(b=>b.switches));
    const ports=sorted(d.routing.connectionBoxes.flatMap(b=>b.ports));
    const fingerprint=crc32(new TextEncoder().encode(JSON.stringify(d)));
    return {device:d,segments,switches,ports,blocks:d.blocks,pins:d.io,clocks:d.clocks.sources,fingerprint};
}
