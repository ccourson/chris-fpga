import { readFileSync } from 'node:fs';
import { parseDeviceJSON,parseConfigurationJSON } from '../src/core/device-model.js';
import { parseTestJSON,runVerification,serializeResultJSON } from '../src/core/verification.js';

const read=relative=>readFileSync(new URL(relative,import.meta.url),'utf8');
const device=parseDeviceJSON(read('../devices/cfa-micro-v1.0.0.json'));
const config=parseConfigurationJSON(device,read('./counter4-cfa-micro.json'));
const definition=parseTestJSON(read('./counter4-verification.json'));
const result=runVerification(device,config,definition);
if(process.argv.includes('--json')) {
    process.stdout.write(serializeResultJSON(result));
} else {
    const passed=result.assertions.filter(assertion=>assertion.passed).length;
    console.log(definition.name);
    console.log('Steps:',result.completedSteps+'/'+result.totalSteps);
    console.log('Assertions:',passed+'/'+result.assertions.length);
    console.log(result.passed?'PASS':'FAIL');
    if(result.error) console.error(result.error.message);
    for(const assertion of result.assertions.filter(a=>!a.passed)) console.error(assertion);
}
if(!result.passed) process.exitCode=1;
