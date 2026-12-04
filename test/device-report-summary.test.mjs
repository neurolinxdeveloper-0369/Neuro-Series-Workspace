import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deviceReportSummary } from '../src/utils/deviceReportSummary.ts';

const now=Date.parse('2026-12-04T12:00:00Z');
const room={id:'room',name:'Living room'};
const device={custom_name:'Socket',model_code:'SN',room_id:'room',is_online:true,last_seen_at:new Date(now).toISOString(),
  endpoints:[{endpoint_index:1,endpoint_type:'RELAY'},{endpoint_index:2,endpoint_type:'RELAY'}],switches:{1:true},switch_reported_at:{1:new Date(now).toISOString()}};
const summary=(query,devices=[device],rooms=[room])=>deviceReportSummary(query,devices,rooms,'Test home',0,now);

test('reported switch summaries use registered capabilities and distinguish missing from OFF',()=>{
  const result=summary('How many switches are on in living room?');
  assert.match(result,/2 registered switch channel/);assert.match(result,/Switch 1 · Online · Device reported: ON/);
  assert.match(result,/Switch 2 · Online · State unavailable/);assert.doesNotMatch(result,/8 registered|Switch 2.*OFF/);
  assert.match(summary('switch status',[{...device,endpoints:device.endpoints.slice(0,1)}]),/0 registered switch channel/);
  assert.match(summary('switch status',[{...device,model_code:'PN',endpoints:device.endpoints.slice(0,1)}]),/1 registered switch channel/);
});
test('stale and untimed switch snapshots stay last-known and cannot imply current confirmation',()=>{
  const stale={...device,last_seen_at:new Date(now-60000).toISOString(),switches:{1:false},switch_reported_at:{1:new Date(now-60000).toISOString()}};
  const result=summary('switch status',[stale]);assert.match(result,/Offline · Last-known OFF/);assert.doesNotMatch(result,/Device reported: OFF/);
  assert.match(summary('switch status',[{...device,switch_reported_at:{}}]),/Last-known ON \(report time unavailable\)/);
  assert.match(summary('switch status',[{...device,switches:{1:'false'}}]),/State unavailable/);
});
test('device and RSSI summaries never invent readings, online status, rooms or hardware models',()=>{
  const result=summary('Wi-Fi RSSI',[{...device,rssi:null},{...device,custom_name:'Unreported',is_online:true,last_seen_at:null,rssi:-72}]);
  assert.match(result,/Socket · Online · RSSI: Unavailable/);assert.match(result,/Unreported · Offline · RSSI: -72 dBm \(last known\)/);assert.doesNotMatch(result,/-58/);
  assert.match(summary('total devices',[{...device,is_online:true,last_seen_at:null}]),/0 Online · 1 Offline/);
  assert.match(summary('location profile',[],[]),/0 registered device\(s\), 0 room\(s\)/);
  assert.match(summary('switches in kitchen'),/No matching room/);
});

test('room summaries resolve complete names and ask for a specific room when names are ambiguous',()=>{
  const rooms=[{id:'k1',name:'Kitchen'},{id:'k2',name:'Kitchen 2'},{id:'b',name:'Bedroom'}];
  const devices=rooms.map(item=>({...device,room_id:item.id,custom_name:'Panel '+item.id}));
  const result=summary('show switches in Kitchen 2',devices,rooms);
  assert.match(result,/Panel k2/);assert.doesNotMatch(result,/Panel k1|Panel b/);
  assert.match(summary('Kitchen and Kitchen 2 switches',devices,rooms),/More than one room matches/);
  assert.match(summary('Kitchen and Bedroom switches',devices,rooms),/More than one room matches/);
  assert.match(summary('Kitchen switches',devices,[rooms[0],{id:'duplicate',name:'Kitchen'}]),/More than one room matches/);
  assert.doesNotMatch(summary('Kitchenette switches',devices,rooms),/^Kitchen:/);
});
