export function defaultTrace(device) {
    const selectors=[];
    const clock=device.clocks.sources.find(id=>id==='CLK0')??device.clocks.sources[0];
    if(clock)selectors.push({kind:'clockSource',id:clock});
    for(const id of ['N0','N1','W0','W1','S0']) if(device.io.some(pin=>pin.id===id))selectors.push({kind:'pin',id});
    return selectors;
}
