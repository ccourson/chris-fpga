import { readFileSync,writeFileSync } from 'node:fs';
import { compileProgram } from '../src/native/program.js';
const [input,output]=process.argv.slice(2);
if(!input||!output){console.error('Usage: node tools/compile-native-program.js CONFIG_OR_PROJECT.json OUTPUT.cfap');process.exit(2);}
try{
    const device=JSON.parse(readFileSync(new URL('../devices/cfa-micro-v1.0.0.json',import.meta.url),'utf8'));
    const data=JSON.parse(readFileSync(input,'utf8'));
    const config=data.format==='cfa-project'&&data.schemaVersion===1?data.configuration:data;
    const bytes=compileProgram(device,config);writeFileSync(output,bytes);
    console.log('Compiled CFA-Micro native program: '+bytes.length+' bytes');
}catch(error){console.error(error.message);process.exitCode=1;}
