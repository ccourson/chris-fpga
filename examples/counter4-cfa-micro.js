import { readFileSync } from 'node:fs';
import { parseDeviceJSON,parseConfigurationJSON,createSimulationEngine } from '../src/core/device-model.js';
import { Signal,toString } from '../src/core/signal.js';

const device=parseDeviceJSON(readFileSync(new URL('../devices/cfa-micro-v1.0.0.json',import.meta.url),'utf8'));
const config=parseConfigurationJSON(device,readFileSync(new URL('./counter4-cfa-micro.json',import.meta.url),'utf8'));
const sim=createSimulationEngine(device,config);
const pins=['S0','W1','W0','N1'];
function display(state) {
    const binary=pins.map(pin=>toString(state.io[pin].pin)).join('');
    console.log(String(state.tick).padStart(2),binary,Number.parseInt(binary,2));
}
console.log('CFA-Micro',device.version,'— counter on LB0');
console.log('Tick Q3Q2Q1Q0 Decimal');
sim.applyStimuli({N0:Signal.HIGH});
display(sim.step({CLK0:Signal.HIGH}));
sim.applyStimuli({N0:Signal.LOW});
for(let i=0;i<16;i++) {
    sim.step({CLK0:Signal.LOW});
    display(sim.step({CLK0:Signal.HIGH}));
}
