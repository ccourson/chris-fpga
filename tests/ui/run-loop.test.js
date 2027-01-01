import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RunLoop } from '../../src/ui/run-loop.js';
function harness(tick,onError=()=>{}){
    const tasks=new Map();let id=0;
    const loop=new RunLoop({tick,delay:()=>100,schedule:(fn,ms)=>{tasks.set(++id,{fn,ms});return id;},
        cancel:id=>tasks.delete(id),onError});
    const next=()=>{
        const [key,task]=tasks.entries().next().value;
        tasks.delete(key);
        return task.fn();
    };
    return {loop,tasks,next};
}
test('stop cancels a scheduled tick before execution',()=>{
    let count=0;const {loop,tasks}=harness(async()=>{count++;});
    assert.equal(loop.start(),true);assert.equal(tasks.size,1);
    loop.stop();assert.equal(tasks.size,0);assert.equal(loop.active,false);assert.equal(count,0);
});
test('stop during an in-flight tick prevents rescheduling, even on late completion',async()=>{
    let resolve,count=0;
    const {loop,tasks,next}=harness(()=>{count++;return new Promise(r=>{resolve=r;});});
    loop.start();const execution=next();
    assert.equal(loop.pending,true);assert.equal(tasks.size,0);
    loop.stop();assert.equal(loop.start(),false);
    resolve();await execution;
    assert.equal(count,1);assert.equal(loop.pending,false);assert.equal(tasks.size,0);
    assert.equal(loop.start(),true);loop.stop();
});
test('normal running schedules exactly one next tick after each completion',async()=>{
    let count=0;const {loop,tasks,next}=harness(async()=>{count++;});
    loop.start();assert.equal(loop.start(),false);
    for(let i=0;i<4;i++){assert.equal(tasks.size,1);await next();assert.equal(count,i+1);}
    assert.equal([...tasks.values()][0].ms,100);
    loop.stop();assert.equal(tasks.size,0);
});
test('tick failure stops the loop and calls the error handler once',async()=>{
    const error=new Error('simulation failed'),errors=[];
    const {loop,tasks,next}=harness(async()=>{throw error;},e=>errors.push(e));
    loop.start();await next();
    assert.equal(loop.active,false);assert.equal(loop.pending,false);
    assert.equal(tasks.size,0);assert.deepEqual(errors,[error]);
});
