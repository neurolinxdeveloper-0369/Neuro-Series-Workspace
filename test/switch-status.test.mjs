import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SwitchCommandState } from '../server/src/utils/switch-command-state.ts';

function fixture(context){
  context.mock.timers.enable({apis:['Date','setTimeout'],now:10000});let resolve;const promise=new Promise(done=>{resolve=done;}),statuses=[];
  const subject=new SwitchCommandState({'1':false},{send:()=>promise,display(){},fail(){},status:(channel,status)=>statuses.push([channel,status])});
  context.after(()=>subject.dispose());return{subject,statuses,resolve};
}
test('a fresh matching report outruns a late broker receipt without reverting Device reported to Request sent',async context=>{
  const f=fixture(context);f.subject.set(1,true);assert.deepEqual(f.statuses,[[1,'sending']]);
  f.subject.observe(1,true,Date.now()+1);assert.deepEqual(f.statuses,[[1,'sending'],[1,'reported']]);
  f.resolve();await Promise.resolve();assert.deepEqual(f.statuses,[[1,'sending'],[1,'reported']]);context.mock.timers.tick(3000);assert.equal(f.statuses.length,2);
});
test('broker receipt reports Request sent only; no fresh report becomes Unconfirmed at the original deadline',async context=>{
  const f=fixture(context);f.subject.set(1,true);f.resolve();await Promise.resolve();assert.deepEqual(f.statuses,[[1,'sending'],[1,'sent']]);
  f.subject.observe(1,true);assert.equal(f.statuses.length,2);context.mock.timers.tick(3000);assert.deepEqual(f.statuses.at(-1),[1,'unconfirmed']);
});
test('disposal prevents a late receipt from emitting a status or creating another timer',async context=>{
  const f=fixture(context);f.subject.set(1,true);f.subject.dispose();f.resolve();await Promise.resolve();context.mock.timers.tick(4000);assert.deepEqual(f.statuses,[[1,'sending']]);
});
