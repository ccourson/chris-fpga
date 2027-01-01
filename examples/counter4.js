import { readFileSync } from 'node:fs';
import { SimulationEngine } from '../src/core/simulation-engine.js';
import { Signal, toString } from '../src/core/signal.js';

const { device, config } = JSON.parse(readFileSync(new URL('./counter4.json',import.meta.url),'utf8'));
const sim = new SimulationEngine(device,config);
function display(state) {
    const binary = [3,2,1,0].map(bit=>toString(state.io['Q'+bit].pin)).join('');
    console.log(String(state.tick).padStart(2), binary, Number.parseInt(binary,2));
}
console.log('Tick Q3Q2Q1Q0 Decimal');
sim.applyStimuli({RESET:Signal.HIGH});
display(sim.step({C:Signal.HIGH}));
sim.applyStimuli({RESET:Signal.LOW});
// Exactly sixteen pulses, then exit. No timers or continuous execution.
for (let i=0;i<16;i++) {
    sim.step({C:Signal.LOW});
    display(sim.step({C:Signal.HIGH}));
}
