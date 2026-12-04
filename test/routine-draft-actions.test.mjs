import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesRoutineDraftAction, updateRoutineDraftAction } from '../src/utils/routineDraftActions.ts';

const device={id:'fixture-registered-panel',device_id:'fixture-hardware-panel',custom_name:'Living room panel'};
const action=(deviceId,channel,targetState=true)=>({deviceId,channel,targetState,deviceName:'Old name',switchName:'Old switch'});

test('legacy hardware ID and registration UUID identify the same physical channel, without matching other devices or channels',()=>{
  assert.equal(matchesRoutineDraftAction(action(device.id,1),device,1),true);
  assert.equal(matchesRoutineDraftAction(action(device.device_id,1),device,1),true);
  assert.equal(matchesRoutineDraftAction(action(device.device_id,2),device,1),false);
  assert.equal(matchesRoutineDraftAction(action('another-panel',1),device,1),false);
  assert.equal(matchesRoutineDraftAction(action('',1),{id:device.id,custom_name:device.custom_name},1),false);
});

test('editing a legacy action replaces it with one canonical UUID action and current labels',()=>{
  const source=[action(device.device_id,1,false)];
  const result=updateRoutineDraftAction(source,device,1,'Ceiling light','on');
  assert.deepEqual(result,[{deviceId:device.id,deviceName:device.custom_name,channel:1,switchName:'Ceiling light',targetState:true}]);
  assert.equal(source[0].deviceId,device.device_id);assert.equal(source[0].targetState,false);
  assert.notEqual(result,source);
});

test('editing cleans duplicate UUID/hardware aliases for the selected channel while preserving other channel/device actions unchanged',()=>{
  const otherChannel=action(device.device_id,2,false),otherDevice=action('other-registered-panel',1,true);
  const source=[action(device.device_id,1,true),otherChannel,action(device.id,1,false),otherDevice,action(device.device_id,1,false)];
  const before=structuredClone(source),result=updateRoutineDraftAction(source,device,1,'Fan','off');
  assert.equal(result.length,3);assert.equal(result[0],otherChannel);assert.equal(result[1],otherDevice);
  assert.deepEqual(result[2],{deviceId:device.id,deviceName:device.custom_name,channel:1,switchName:'Fan',targetState:false});
  assert.equal(result.filter(item=>matchesRoutineDraftAction(item,device,1)).length,1);assert.deepEqual(source,before);
});

test('Skip removes every alias of only the selected physical channel and leaves other actions and order intact',()=>{
  const otherChannel=action(device.id,3,true),otherDevice=action('other-hardware-panel',1,false);
  const source=[action(device.device_id,1),otherDevice,action(device.id,1,false),otherChannel];
  const result=updateRoutineDraftAction(source,device,1,'Light','skip');
  assert.deepEqual(result,[otherDevice,otherChannel]);assert.equal(result[0],otherDevice);assert.equal(result[1],otherChannel);
  assert.equal(source.length,4);assert.equal(result.some(item=>matchesRoutineDraftAction(item,device,1)),false);
});

test('adding and then changing one canonical choice never duplicates it or changes unrelated targets',()=>{
  const unrelated=action(device.id,2,false);
  let result=updateRoutineDraftAction([unrelated],device,1,'Light','on');
  result=updateRoutineDraftAction(result,device,1,'Light','off');
  result=updateRoutineDraftAction(result,device,1,'Light','off');
  assert.equal(result.length,2);assert.equal(result[0],unrelated);assert.equal(result[0].targetState,false);
  assert.equal(result[1].deviceId,device.id);assert.equal(result[1].targetState,false);
});
