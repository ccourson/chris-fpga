import { WorkbenchWorker } from './worker-core.js';
const workbench=new WorkbenchWorker();
self.addEventListener('message',event=>{
    const {requestId,...message}=event.data;
    self.postMessage({requestId,...workbench.handle(message)});
});
