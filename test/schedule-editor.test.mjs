import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { scheduleEditorPayload, scheduleTimeInputValue } from '../src/utils/scheduleEditor.ts';
import { dueScheduleTargets, parseScheduleTime, validateSchedule } from '../server/src/modules/routines/schedule.ts';

const uiSource=(await transformWithOxc(await readFile(new URL('../src/components/ScheduleTimeFields.tsx',import.meta.url),'utf8'),'ScheduleTimeFields.tsx',{jsx:{runtime:'classic',pragma:'jsx'}})).code.replace(/^import [^\n]*\r?\n/gm,'').replace(/^export /gm,'');
const apiSource=stripTypeScriptTypes(await readFile(new URL('../src/services/routine.ts',import.meta.url),'utf8'))
  .replace(/^import [^\n]*\r?\n/gm,'').replace(/^export \{[^\n]*\r?\n/gm,'').replace(/^export /gm,'');

function editor(on,off,disabled=false) {
  let tree; const draft={on:scheduleTimeInputValue(on),off:scheduleTimeInputValue(off)};
  const context=vm.createContext({useId:()=> 'fixture-time',jsx:(type,props,...children)=>({type,props:{...props,children:children.length===1?children[0]:children}})});
  vm.runInContext(uiSource+'\nglobalThis.Component=ScheduleTimeFields;',context);
  const render=()=>{tree=context.Component({onTime:draft.on,offTime:draft.off,disabled,onOnTimeChange:value=>{draft.on=value;},onOffTimeChange:value=>{draft.off=value;}});};
  const nodes=()=>{const result=[];const visit=node=>{if(Array.isArray(node))return node.forEach(visit);if(!node||typeof node!=='object')return;result.push(node);visit(node.props?.children);};visit(tree);return result;};
  render();return{draft,render,nodes};
}
function api() {
  const calls=[];
  const context=vm.createContext({api:{put:async(path,body)=>{
    calls.push(JSON.parse(JSON.stringify({path,body})));
    return{success:true,routine:{id:'schedule',type:'schedule',is_active:true,actions:[],schedule_time:body.scheduleTime,schedule_off_time:body.scheduleOffTime,repeat_days:['Fri']}};
  }}});
  vm.runInContext(apiSource+'\nglobalThis.subject=routineApi;',context);return{calls,subject:context.subject};
}

test('saved 12-hour, 24-hour, PM, noon and midnight values load as valid native time values and save unchanged',()=>{
  for(const [stored,input] of [['10:00 PM IST','22:00'],['01:30 PM IST','13:30'],['12:00 AM IST','00:00'],['12:00 PM IST','12:00'],['23:59:00','23:59'],['07:05','07:05'],['7:05 pm IST','19:05']]) {
    const f=editor(stored,stored);const inputs=f.nodes().filter(node=>node.type==='input');
    assert.deepEqual(inputs.map(node=>node.props.value),[input,input]);
    const onOnly=scheduleEditorPayload('schedule',f.draft.on,'');
    const offOnly=scheduleEditorPayload('schedule','',f.draft.off);
    assert.equal(parseScheduleTime(onOnly.scheduleTime),parseScheduleTime(stored));assert.equal(onOnly.scheduleOffTime,null);
    assert.equal(parseScheduleTime(offOnly.scheduleOffTime),parseScheduleTime(stored));assert.equal(offOnly.scheduleTime,null);
    assert.equal(validateSchedule({type:'schedule',...onOnly}),null);assert.equal(validateSchedule({type:'schedule',...offOnly}),null);
  }
});
test('actual Clear OFF handler serializes null, remains blank after reload and leaves no OFF event to dispatch',async()=>{
  const f=editor('06:30 AM IST','10:00 PM IST'),a=api();
  const clear=f.nodes().find(node=>node.type==='button'&&node.props['aria-label']==='Clear optional OFF time');
  assert.equal(clear.props.type,'button');assert.equal(clear.props.disabled,false);clear.props.onClick();f.render();
  assert.equal(f.nodes().find(node=>node.type==='input'&&node.props.id.endsWith('-off')).props.value,'');
  const payload=scheduleEditorPayload('schedule',f.draft.on,f.draft.off);
  const saved=await a.subject.updateRoutine('schedule',payload);assert.equal(a.calls[0].body.scheduleOffTime,null);
  assert.equal(a.calls[0].body.scheduleTime,'06:30 AM IST');assert.equal(scheduleTimeInputValue(saved.scheduleOffTime),'');
  const reloaded=editor(saved.scheduleTime,saved.scheduleOffTime);
  assert.equal(reloaded.draft.off,'');assert.equal(reloaded.nodes().find(node=>node.type==='button').props.disabled,true);
  const persisted={type:'schedule',is_active:true,schedule_time:a.calls[0].body.scheduleTime,schedule_off_time:a.calls[0].body.scheduleOffTime,repeat_days:['Fri']};
  assert.deepEqual(dueScheduleTargets(persisted,new Date('2026-11-20T16:30:00Z')),[]);
  assert.deepEqual(dueScheduleTargets(persisted,new Date('2026-11-20T01:00:00Z')),[true]);
});
test('untouched PM and midnight edits survive the actual routine API serialization',async()=>{
  for(const [on,off] of [['01:30 PM IST','10:00 PM IST'],['12:00 AM IST','12:00 PM IST']]) {
    const f=editor(on,off),a=api(),payload=scheduleEditorPayload('schedule',f.draft.on,f.draft.off);
    const saved=await a.subject.updateRoutine('schedule',payload);
    assert.equal(parseScheduleTime(saved.scheduleTime),parseScheduleTime(on));assert.equal(parseScheduleTime(saved.scheduleOffTime),parseScheduleTime(off));
    assert.equal(scheduleTimeInputValue(saved.scheduleTime),f.draft.on);assert.equal(scheduleTimeInputValue(saved.scheduleOffTime),f.draft.off);
  }
});
test('missing times stay blank, disabled fields cannot offer clearing and malformed values are not silently shifted',()=>{
  for(const empty of [null,undefined,''])assert.equal(scheduleTimeInputValue(empty),'');
  const f=editor('07:00','22:00',true);assert.ok(f.nodes().filter(node=>['input','button'].includes(node.type)).every(node=>node.props.disabled));
  const labels=f.nodes().filter(node=>node.type==='label');assert.deepEqual(labels.map(node=>node.props.htmlFor),['fixture-time-on','fixture-time-off']);
  for(const invalid of ['24:00','13:00 PM','12:00:30'])assert.throws(()=>scheduleEditorPayload('schedule','07:00',invalid),/valid schedule time/);
  assert.deepEqual(scheduleEditorPayload('scene','07:00','22:00'),{scheduleTime:null,scheduleOffTime:null});
});
