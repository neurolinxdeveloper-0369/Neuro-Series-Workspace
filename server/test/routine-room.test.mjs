import assert from 'node:assert/strict';
import {test} from 'node:test';
import {routineHomeId,routineRoomReference,canonicalRoutineRoom,lockRoutineHome} from '../dist/modules/routines/routine-room.js';

const home='12345678-1234-1234-1234-123456789abc',room='22345678-1234-1234-1234-123456789abc';
test('routine room inputs preserve All rooms and reject malformed values or IDs without interpolation',()=>{
  assert.equal(routineHomeId(home.toUpperCase()),home);for(const value of [undefined,null,''])assert.equal(routineHomeId(value),null);
  for(const value of [[],{},true,'bad',home+'\n'])assert.throws(()=>routineHomeId(value),error=>error.status===400);
  assert.equal(routineRoomReference(undefined),'all');assert.equal(routineRoomReference(' Bedroom '),'Bedroom');
  for(const value of [null,[],{},false,'',' ','Bedroom\n','x'.repeat(101)])assert.throws(()=>routineRoomReference(value),error=>error.status===400&&error.code==='INVALID_ROOM');
});
test('canonical room references are bound, scoped, bounded and resolved to stable UUIDs',async()=>{
  const calls=[];let rows=[{id:room}];const client={query:async(...args)=>{calls.push(args);return{rowCount:rows.length,rows};}};
  assert.equal(await canonicalRoutineRoom(client,null,undefined),'all');assert.equal(calls.length,0);
  await assert.rejects(canonicalRoutineRoom(client,null,'Bedroom'),error=>error.status===400);
  assert.equal(await canonicalRoutineRoom(client,home,room.toUpperCase()),room);assert.deepEqual(calls.at(-1)[1],[home,room]);
  assert.match(calls.at(-1)[0],/home_id=\$1 AND id=\$2::uuid.*LIMIT 2 FOR KEY SHARE/);
  const name="Room ' OR true --";assert.equal(await canonicalRoutineRoom(client,home,name),room);assert.deepEqual(calls.at(-1)[1],[home,name]);assert.equal(calls.at(-1)[0].includes(name),false);
  rows=[];await assert.rejects(canonicalRoutineRoom(client,home,'Retired'),error=>error.status===404&&error.code==='ROOM_NOT_FOUND');
  rows=[{id:room},{id:home}];await assert.rejects(canonicalRoutineRoom(client,home,'Duplicate'),error=>error.status===409&&error.code==='AMBIGUOUS_ROOM');
  rows=[];await assert.rejects(lockRoutineHome(client,home,room),error=>error.status===404);assert.match(calls.at(-1)[0],/FROM homes.*FOR UPDATE/);
});
