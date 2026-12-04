import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { scheduledDispatch, assertScheduledRevision } = await import('../dist/modules/routines/scheduled-dispatch.js');
const { missedScheduleWindows } = await import('../dist/modules/routines/schedule.js');
const { db } = await import('../dist/config/database.js');
const { deviceService, SwitchCommandError } = await import('../dist/modules/devices/device.service.js');
const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
const routine = { id:'00000000-0000-4000-8000-000000000001',user_id:'00000000-0000-4000-8000-000000000002',home_id:null,
  name:'Fixture',type:'schedule',is_active:true,room_id:'all',schedule_time:'07:00',schedule_off_time:'22:00',repeat_days:['Fri'],
  updated_at:'2026-11-19T00:00:00Z',created_at:'2026-11-19T00:00:00Z',schedule_revision:'2026-11-19 00:00:00+00',actions:[{deviceId:'panel',channel:1,targetState:true}] };
const minute = new Date('2026-11-20T01:30:00Z');
const receipt = { delivery:'broker_accepted',hardwareConfirmed:false,historySaved:true };

test('missed windows are bounded, ordered, IST-weekday aware and never include the current minute', () => {
  const values = missedScheduleWindows(routine,new Date('2026-11-01T00:00:00Z'),new Date('2026-11-27T01:30:00Z'));
  assert.deepEqual(values.map(value => [value.minute.toISOString(),value.target]),[['2026-11-20T01:30:00.000Z',true],['2026-11-20T16:30:00.000Z',false]]);
  const overnight = missedScheduleWindows({...routine,schedule_time:'22:00',schedule_off_time:'06:00',repeat_days:['Sun']},new Date('2026-11-22T00:00:00Z'),new Date('2026-11-23T01:00:00Z'));
  assert.deepEqual(overnight.map(value => [value.minute.toISOString(),value.target]),[['2026-11-22T16:30:00.000Z',true],['2026-11-23T00:30:00.000Z',false]]);
});

test('schedule guards distinguish a missed minute from a changed/paused revision with definite non-publication', () => {
  for (const [current,now,code] of [[routine,new Date('2026-11-20T01:31:00Z'),'SCHEDULE_WINDOW_MISSED'],[{...routine,is_active:false},minute,'SCHEDULE_CHANGED'],[{...routine,schedule_revision:'different microsecond'},minute,'SCHEDULE_CHANGED']]) {
    assert.throws(()=>assertScheduledRevision(current,routine,minute,true,now),error=>error instanceof SwitchCommandError&&error.code===code&&error.delivery==='not_sent');
  }
});

test('scheduled publication holds the selected routine revision and uses the same bounded transaction connection',async context=>{
  const calls=[]; let released=false;
  const client={query:async sql=>{calls.push(String(sql));return {rows:String(sql).startsWith('SELECT')?[routine]:[],rowCount:1};},release(){released=true;}};
  context.mock.method(db,'connect',async()=>client);
  const result=await scheduledDispatch(routine,minute,true,()=>minute,async(queryable,guard)=>{assert.equal(queryable,client);guard();assert.equal(released,false);return receipt;});
  assert.equal(result,receipt);assert.ok(calls.some(sql=>sql.includes('FOR SHARE')));assert.ok(calls.some(sql=>sql.includes('lock_timeout')));assert.equal(calls.at(-1),'COMMIT');assert.equal(released,true);
});

test('the actual device service rechecks the minute after delayed audit preparation, immediately before MQTT',async context=>{
  let now=new Date('2026-11-20T01:30:59.900Z');const writes=[];
  const queryable={query:async(sql,values)=>{
    if(sql.includes('SELECT d.id'))return {rows:[{id:'device-row',device_id:'panel',model_code:'PN',is_online:true,last_seen_at:new Date(),switches:{1:false},endpoints:[{endpoint_index:1,endpoint_type:'RELAY'}]}]};
    if(sql.startsWith('INSERT INTO device_activity')){now=new Date('2026-11-20T01:31:00Z');return {rows:[{id:'activity'}]};}
    writes.push({sql,values});return {rows:[],rowCount:1};
  }};
  const publish=context.mock.method(emqxService,'sendSwitchCommand',async()=>{throw Error('Must not contact any hardware');});
  await assert.rejects(deviceService.controlSwitch('panel',1,'on','fixture-run',undefined,()=>assertScheduledRevision(routine,routine,minute,true,now),queryable),error=>error.code==='SCHEDULE_WINDOW_MISSED'&&error.delivery==='not_sent');
  assert.equal(publish.mock.callCount(),0);assert.equal(writes.at(-1).values[2],'failed');assert.match(writes.at(-1).values[1],/minute ended/);
});

test('a commit failure after broker acceptance keeps acceptance truthful and reports missing history',async context=>{
  let released=false;context.mock.method(db,'connect',async()=>({query:async sql=>{if(sql==='COMMIT')throw Error('Synthetic commit loss');return {rows:String(sql).startsWith('SELECT')?[routine]:[]};},release(){released=true;}}));
  const result=await scheduledDispatch(routine,minute,true,()=>minute,async(_client,guard)=>{guard();return receipt;});
  assert.equal(result.delivery,'broker_accepted');assert.equal(result.historySaved,false);assert.equal(released,true);
});
