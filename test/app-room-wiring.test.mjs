import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';
import { HomeRequestScope } from '../src/utils/homeRequestScope.ts';
import { isDeviceOnline, mergeDeviceSnapshot } from '../src/utils/deviceFreshness.ts';

const source=await readFile(new URL('../src/App.tsx',import.meta.url),'utf8');
function bodyAfter(marker){
  const at=source.indexOf(marker);assert.ok(at>=0,'Actual App handler: '+marker);
  const begin=at+marker.length-1;assert.equal(source[begin],'{');let depth=1,quote;
  for(let index=begin+1;index<source.length;index++){
    const char=source[index];if(quote){if(char==='\\')index++;else if(char===quote)quote=undefined;continue;}
    if(char==='"'||char==="'"||char==='`'){quote=char;continue;}
    if(char==='{')depth++;if(char==='}'&&!--depth)return source.slice(begin+1,index);
  }
  throw new Error('Unclosed App handler '+marker);
}
// Invoke the production handlers with the real request-scope and telemetry merge.
const loaded=bodyAfter('const loadRooms = async (homeId: string) => {');
const changed=bodyAfter('onRoomsChanged={id => {');
const added=bodyAfter('onDeviceAdded={(_roomName, newDevice) => {');
const compiled=(await transformWithOxc(`const loadRooms=async(homeId:string)=>{${loaded}};globalThis.handlers={loadRooms,changed:id=>{${changed}},added:(_roomName,newDevice)=>{${added}}};`,'actual-app-room-handlers.ts',{})).code;
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const room=(id='room-a',homeId='home-a')=>({id,home_id:homeId,name:id});

function fixture(){
  const homeScope=new HomeRequestScope();homeScope.select('home-a');
  const state={homeId:'home-a',identity:'session-a',rooms:[],devices:[],activeRoom:'__initial__',deviceFilter:'all',routineFilter:'all',tab:'home'};
  const refs={currentHomeId:{current:'home-a'},roomSelectionHome:{current:null}};
  const calls=[],writes=[],failures=[],requests={};let reply=Promise.resolve([room()]);
  const setter=key=>value=>{state[key]=typeof value==='function'?value(state[key]):value;writes.push(key);};
  const loadResource=(resource,id)=>{calls.push([resource,id]);requests[resource]=homeScope.begin(resource,id);return Promise.resolve();};
  const render=()=>{
    const identity=state.identity,checkpoint=homeScope.checkpoint();
    const context=vm.createContext({...refs,homeScope,sessionIdentity:identity,homeCheckpoint:checkpoint,activeHome:{id:state.homeId},
      authStorage:{isCurrentSession:expected=>expected===state.identity},inCurrentHome:expected=>identity===state.identity&&homeScope.matches(expected),
      homeApi:{getRooms:id=>{calls.push(['rooms',id]);return reply;}},updateLoadState:(...args)=>writes.push(args),readFailed:(...args)=>failures.push(args),
      loadDevices:id=>loadResource('devices',id),loadRoutines:id=>loadResource('routines',id),
      setRooms:setter('rooms'),setDevices:setter('devices'),setActiveRoomTab:setter('activeRoom'),setDeviceRoomFilter:setter('deviceFilter'),setRoutineRoomFilter:setter('routineFilter'),setActiveTab:setter('tab'),
      mergeDeviceSnapshot,isDeviceOnline,
    });vm.runInContext(compiled,context);return context.handlers;
  };
  return{state,refs,homeScope,calls,writes,failures,requests,render,respond:value=>{reply=Promise.resolve(value);},select:id=>{homeScope.select(id);state.homeId=id;refs.currentHomeId.current=id;refs.roomSelectionHome.current=null;},replaceSession:()=>{state.identity='session-b';}};
}

test('actual room loader starts at All rooms, retains valid room selections and clears every deleted-room filter',async()=>{
  const f=fixture();f.state.activeRoom='room-a';await f.render().loadRooms('home-a');assert.equal(f.state.activeRoom,'all');assert.equal(f.refs.roomSelectionHome.current,'home-a');
  f.state.activeRoom='room-a';f.state.deviceFilter='room-a';f.state.routineFilter='missing';await f.render().loadRooms('home-a');assert.equal(f.state.activeRoom,'room-a');assert.equal(f.state.deviceFilter,'room-a');assert.equal(f.state.routineFilter,'all');
  f.state.routineFilter='room-a';f.respond([]);await f.render().loadRooms('home-a');assert.equal(f.state.activeRoom,'all');assert.equal(f.state.deviceFilter,'all');assert.equal(f.state.routineFilter,'all');assert.equal(f.state.rooms.length,0);
});

test('actual room loader rejects slower same-home results and A→B→A or session-replacement completions',async()=>{
  const f=fixture(),first=deferred(),second=deferred();f.respond(first.promise);const old=f.render().loadRooms('home-a');f.respond(second.promise);const fresh=f.render().loadRooms('home-a');second.resolve([room('new')]);await fresh;first.resolve([room('old')]);await old;assert.equal(f.state.rooms[0].id,'new');
  for(const exit of ['home-return','session']){
    const h=fixture(),pending=deferred();h.respond(pending.promise);const work=h.render().loadRooms('home-a');if(exit==='session')h.replaceSession();else{h.select('home-b');h.select('home-a');}
    const count=h.writes.length;pending.resolve([room('obsolete')]);await work;assert.equal(h.writes.length,count,exit);assert.equal(h.state.rooms.length,0);assert.equal(h.failures.length,0);
  }
});

test('actual room mutation callback invalidates and reloads all current-home resources while ignoring foreign or obsolete scope',async()=>{
  const f=fixture(),pending=deferred();f.respond(pending.promise);const old=f.render().loadRooms('home-a');
  const devices=f.homeScope.begin('devices','home-a'),routines=f.homeScope.begin('routines','home-a');f.respond([room('updated')]);const callback=f.render();callback.changed('home-a');await settle();
  assert.equal(f.homeScope.accepts(devices),false);assert.equal(f.homeScope.accepts(routines),false);assert.equal(f.calls.filter(([kind])=>kind==='rooms').length,2);assert.equal(f.calls.filter(([kind])=>kind==='devices').length,1);assert.equal(f.calls.filter(([kind])=>kind==='routines').length,1);
  pending.resolve([room('old')]);await old;assert.equal(f.state.rooms[0].id,'updated');
  const count=f.calls.length;callback.changed('home-b');f.select('home-b');f.select('home-a');callback.changed('home-a');assert.equal(f.calls.length,count);
});

test('actual room loader rejects foreign-home records without presenting a fabricated empty success',async()=>{
  const f=fixture();f.state.rooms=[room('previous')];f.respond([room('foreign','home-b')]);await f.render().loadRooms('home-a');assert.equal(f.state.rooms[0].id,'previous');assert.equal(f.failures.length,1);assert.equal(f.failures[0][0],'rooms');
});

test('actual device-added upsert preserves fresher telemetry while accepting canonical metadata and never crosses a stale home scope',()=>{
  const f=fixture(),now=Date.now();const previous={id:'device-a',home_id:'home-a',device_id:'panel-a',mac_4:'ABCD',model_code:'TP8',room_id:'old-room',custom_name:'Old name',can_control:false,is_online:true,last_seen_at:new Date(now-1000).toISOString(),switches:{1:true},switch_reported_at:{1:new Date(now-1000).toISOString()},power:120};
  f.state.devices=[previous];const incoming={...previous,custom_name:'Canonical name',room_id:'new-room',can_control:true,last_seen_at:new Date(now-7000).toISOString(),switches:{1:false},switch_reported_at:{1:new Date(now-7000).toISOString()},power:10};
  const callback=f.render();callback.added('ignored room label',incoming);const saved=f.state.devices[0];assert.equal(f.state.devices.length,1);assert.equal(saved.custom_name,'Canonical name');assert.equal(saved.room_id,'new-room');assert.equal(saved.can_control,true);assert.equal(saved.switches[1],true);assert.equal(saved.power,120);assert.equal(saved.last_seen_at,previous.last_seen_at);assert.equal(f.state.activeRoom,'new-room');assert.equal(f.state.deviceFilter,'new-room');assert.equal(f.state.tab,'devices');
  const count=f.writes.length,calls=f.calls.length;callback.added('foreign',{...incoming,home_id:'home-b'});assert.equal(f.writes.length,count);assert.equal(f.calls.length,calls);
  f.select('home-b');f.select('home-a');callback.added('obsolete',incoming);assert.equal(f.writes.length,count);assert.equal(f.calls.length,calls);
});
