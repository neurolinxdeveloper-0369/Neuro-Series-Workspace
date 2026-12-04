import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { scheduleEditorPayload, scheduleTimeInputValue } from '../src/utils/scheduleEditor.ts';
import { dueScheduleTargets, parseScheduleTime, validateSchedule } from '../server/src/modules/routines/schedule.ts';
import { nextScheduleActionLabel } from '../src/utils/schedulePreview.ts';

const uiSource=(await transformWithOxc(await readFile(new URL('../src/components/ScheduleTimeFields.tsx',import.meta.url),'utf8'),'ScheduleTimeFields.tsx',{jsx:{runtime:'classic',pragma:'jsx'}})).code.replace(/^import [^\n]*\r?\n/gm,'').replace(/^export /gm,'');
const apiSource=stripTypeScriptTypes(await readFile(new URL('../src/services/routine.ts',import.meta.url),'utf8'))
  .replace(/^import [^\n]*\r?\n/gm,'').replace(/^export \{[^\n]*\r?\n/gm,'').replace(/^export /gm,'');

function editor(on,off,disabled=false) {
  let tree; const draft={on:scheduleTimeInputValue(on),off:scheduleTimeInputValue(off),offEnabled:!!scheduleTimeInputValue(off)};
  const context=vm.createContext({useId:()=> 'fixture-time',jsx:(type,props,...children)=>({type,props:{...props,children:children.length===1?children[0]:children}})});
  vm.runInContext(uiSource+'\nglobalThis.Component=ScheduleTimeFields;',context);
  const render=()=>{tree=context.Component({onTime:draft.on,offTime:draft.off,offEnabled:draft.offEnabled,disabled,onOnTimeChange:value=>{draft.on=value;},onOffTimeChange:value=>{draft.off=value;},onOffEnabledChange:value=>{draft.offEnabled=value;if(!value)draft.off='';}});};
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
    const f=editor(stored,stored);const inputs=f.nodes().filter(node=>node.type==='input'&&node.props.type==='time');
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
  assert.equal(f.nodes().find(node=>node.type==='input'&&node.props.id?.endsWith('-off')).props.value,'');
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
  const labels=f.nodes().filter(node=>node.type==='label'&&node.props.htmlFor);assert.deepEqual(labels.map(node=>node.props.htmlFor),['fixture-time-on','fixture-time-off']);
  for(const invalid of ['24:00','13:00 PM','12:00:30'])assert.throws(()=>scheduleEditorPayload('schedule','07:00',invalid),/valid schedule time/);
  assert.deepEqual(scheduleEditorPayload('scene','07:00','22:00'),{scheduleTime:null,scheduleOffTime:null});
});

test('OFF is opt-in: ON-only loads disabled and toggling off clears a previously chosen time',()=>{
  const f=editor('06:30',null),off=()=>f.nodes().find(node=>node.type==='input'&&node.props.type==='time'&&node.props.id?.endsWith('-off'));
  assert.equal(f.draft.offEnabled,false);assert.equal(off().props.disabled,true);assert.equal(off().props.value,'');
  f.nodes().find(node=>node.type==='input'&&node.props.type==='checkbox').props.onChange({target:{checked:true}});f.render();assert.equal(off().props.disabled,false);
  off().props.onChange({target:{value:'22:00'}});f.render();assert.equal(f.draft.off,'22:00');
  f.nodes().find(node=>node.type==='input'&&node.props.type==='checkbox').props.onChange({target:{checked:false}});f.render();
  assert.equal(off().props.disabled,true);assert.deepEqual(scheduleEditorPayload('schedule',f.draft.on,f.draft.off),{scheduleTime:'06:30 AM IST',scheduleOffTime:null});
  const offOnly=editor(null,'10:00 PM IST');assert.equal(offOnly.draft.offEnabled,true);assert.equal(validateSchedule({type:'schedule',...scheduleEditorPayload('schedule',offOnly.draft.on,offOnly.draft.off)}),null);
});

test('actual App create/edit handlers reset OFF opt-in and preserve explicit OFF-only schedules',async()=>{
  const source=await readFile(new URL('../src/App.tsx',import.meta.url),'utf8');
  const start=source.indexOf('  const handleOpenCreateRoutine ='),end=source.indexOf('  const handleSaveRoutine =',start);
  assert.ok(start>0&&end>start);const code=stripTypeScriptTypes(source.slice(start,end));
  const values={};const names=[...code.matchAll(/\b(set[A-Za-z]+)\(/g)].map(match=>match[1]);
  const context=vm.createContext({...Object.fromEntries(names.map(name=>[name,value=>{values[name]=value;}])),scheduleTimeInputValue});
  vm.runInContext(code+'\nglobalThis.create=handleOpenCreateRoutine;globalThis.edit=handleOpenEditRoutine;',context);
  context.create('schedule');assert.equal(values.setRoutineDraftScheduleOffTime,'');assert.equal(values.setRoutineDraftOffEnabled,false);
  context.edit({type:'schedule',name:'ON only',scheduleTime:'07:00',scheduleOffTime:null});assert.equal(values.setRoutineDraftOffEnabled,false);assert.equal(values.setRoutineDraftScheduleOffTime,'');
  context.edit({type:'schedule',name:'OFF only',scheduleTime:null,scheduleOffTime:'22:00'});assert.equal(values.setRoutineDraftOffEnabled,true);assert.equal(values.setRoutineDraftScheduleTime,'');assert.equal(values.setRoutineDraftScheduleOffTime,'22:00');
  context.create('schedule');assert.equal(values.setRoutineDraftOffEnabled,false);assert.equal(values.setRoutineDraftScheduleOffTime,'');
});

test('next planned action uses IST weekdays, midnight, ON-only/OFF-only and overnight previous-day policy',()=>{
  const base={type:'schedule',isActive:true,scheduleTime:'22:00',scheduleOffTime:'06:00',repeatDays:['Fri']};
  assert.match(nextScheduleActionLabel(base,new Date('2026-12-04T16:31:00Z')),/Turn OFF Saturday, 5 Dec at 6:00 AM IST.*previous day/);
  assert.match(nextScheduleActionLabel({...base,scheduleOffTime:null},new Date('2026-12-04T16:31:00Z')),/Turn ON Friday, 11 Dec at 10:00 PM IST/);
  assert.match(nextScheduleActionLabel({...base,scheduleTime:null},new Date('2026-12-04T00:00:00Z')),/Turn OFF Friday, 4 Dec at 6:00 AM IST/);
  assert.match(nextScheduleActionLabel({...base,scheduleTime:'00:00',scheduleOffTime:null,repeatDays:[]},new Date('2026-12-04T18:29:00Z')),/Turn ON Saturday, 5 Dec at 12:00 AM IST/);
  assert.match(nextScheduleActionLabel({...base,isActive:false}),/Paused/);assert.match(nextScheduleActionLabel({...base,scheduleTime:null,scheduleOffTime:null}),/Choose a valid/);
  assert.match(nextScheduleActionLabel({...base,repeatDays:['noday']}),/Choose a valid/);
});

test('the current scheduled minute remains eligible throughout the minute and the preview separates it from the next future action',()=>{
  const schedule={type:'schedule',isActive:true,scheduleTime:'06:30',scheduleOffTime:null,repeatDays:['Fri']};
  for(const stamp of ['2026-12-04T01:00:00.000Z','2026-12-04T01:00:30.000Z','2026-12-04T01:00:59.999Z']){
    const result=nextScheduleActionLabel(schedule,new Date(stamp));
    assert.match(result,/Current scheduled minute: Turn ON may still be requested\. Check Routine history\./);
    assert.match(result,/Next planned: Turn ON Friday, 11 Dec at 6:30 AM IST/);
    assert.doesNotMatch(result,/already sent|Device reported|success/i);
  }
  assert.doesNotMatch(nextScheduleActionLabel(schedule,new Date('2026-12-04T01:01:00.000Z')),/Current scheduled minute/);
  const overnight={...schedule,scheduleTime:'22:00',scheduleOffTime:'06:00'};
  assert.match(nextScheduleActionLabel(overnight,new Date('2026-12-05T00:30:30.000Z')),/Current scheduled minute: Turn OFF may still be requested/);
  assert.doesNotMatch(nextScheduleActionLabel({...schedule,isActive:false},new Date('2026-12-04T01:00:30.000Z')),/may still be requested/);
});

test('actual save validation requires a time after OFF opt-in without inventing a default OFF time',async()=>{
  const source=await readFile(new URL('../src/App.tsx',import.meta.url),'utf8');
  const start=source.indexOf('  const handleSaveRoutine ='),end=source.indexOf('    setIsSavingRoutine(true);',start);
  assert.ok(start>0&&end>start);const code=stripTypeScriptTypes(source.slice(start,end)+'passed();\n};');
  for(const [enabled,off,allowed]of [[true,'',false],[true,'22:00',true],[false,'',true]]){
    const checkpoint={homeId:'fixture',generation:1};let passed=false,error='';const context=vm.createContext({homeScope:{checkpoint:()=>checkpoint},homeCheckpoint:checkpoint,inCurrentHome:value=>value===checkpoint,routineDeleteBusy:{current:null},routineSaveBusy:{current:null},isSavingRoutine:false,canManageLocation:true,routineDraftActions:[{}],routineDraftType:'schedule',routineDraftOffEnabled:enabled,routineDraftScheduleOffTime:off,routineDraftScheduleTime:'06:30',routineDraftRepeatDays:[],validateSchedule,setRoutineEditError:value=>{error=value;},passed:()=>{passed=true;}});
    vm.runInContext(code+'\nglobalThis.save=handleSaveRoutine;',context);await context.save();assert.equal(passed,allowed);if(!allowed)assert.match(error,/Choose an OFF time/);
  }
});
