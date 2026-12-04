import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

test('schedule update serialization distinguishes clearing a time from leaving it unchanged', async () => {
  const source = stripTypeScriptTypes(await readFile(new URL('../../src/services/routine.ts', import.meta.url), 'utf8'))
    .replace(/^import [^\n]*\r?\n/gm, '').replace(/^export \{[^\n]*\r?\n/gm, '').replace(/^export /gm, '');
  const calls = [];
  const context = vm.createContext({ api: { put: async (path,body) => { calls.push(JSON.parse(JSON.stringify({path,body}))); return { success: true, routine: { id:'schedule',type:'schedule' } }; } } });
  vm.runInContext(source + '\nglobalThis.subject=routineApi;',context);
  for (const value of [null,'',undefined]) {
    await context.subject.updateRoutine('schedule',{scheduleOffTime:value});
    assert.deepEqual(calls.at(-1).body,{scheduleOffTime:null});
  }
  await context.subject.updateRoutine('schedule',{isActive:false});
  assert.deepEqual(calls.at(-1).body,{isActive:false});
  await context.subject.updateRoutine('schedule',{scheduleTime:null,scheduleOffTime:'22:00'});
  assert.deepEqual(calls.at(-1).body,{scheduleTime:null,scheduleOffTime:'22:00'});
  await context.subject.updateRoutine('schedule',{type:'scene'});
  assert.deepEqual(calls.at(-1).body,{type:'scene',scheduleTime:null,scheduleOffTime:null,repeatDays:[]});
});
