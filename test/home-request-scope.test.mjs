import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HomeRequestScope } from '../src/utils/homeRequestScope.ts';

test('A→B→A rejects every request and mutation checkpoint from the first visit toA', () => {
  const scope = new HomeRequestScope(); scope.select('a');
  const checkpoint = scope.checkpoint();
  const old = ['rooms', 'devices', 'routines'].map(resource => scope.begin(resource, 'a'));
  scope.select('b'); const b = scope.begin('devices', 'b');
  scope.select('a');
  assert.equal(scope.matches(checkpoint), false);
  for (const request of [...old, b]) assert.equal(scope.accepts(request), false);
  assert.equal(scope.accepts(scope.begin('devices', 'a')), true);
});

test('a later request for the same resource wins even when the older same-home response arrives last', async () => {
  const scope = new HomeRequestScope(); scope.select('a');
  let finishOld; const rendered = [];
  const old = scope.begin('rooms', 'a');
  const pending = new Promise(resolve => { finishOld = resolve; }).then(value => { if (scope.accepts(old)) rendered.push(value); });
  const latest = scope.begin('rooms', 'a');
  if (scope.accepts(latest)) rendered.push('new room name');
  finishOld('stale room name'); await pending;
  assert.deepEqual(rendered, ['new room name']);
});

test('successful mutation invalidation prevents a late GET from undoing rename, move or delete', async () => {
  for (const mutation of ['rename', 'move', 'delete']) {
    const scope = new HomeRequestScope(); scope.select('a');
    let finishGet; let shown = [{ id: 'panel', name: 'Old name', room: 'old-room' }];
    const read = scope.begin('devices', 'a');
    const pending = new Promise(resolve => { finishGet = resolve; }).then(value => { if (scope.accepts(read)) shown = value; });
    scope.invalidate('devices');
    shown = mutation === 'delete' ? [] : [{ id: 'panel', name: mutation === 'rename' ? 'Saved name' : 'Old name', room: mutation === 'move' ? 'new-room' : 'old-room' }];
    const saved = structuredClone(shown);
    finishGet([{ id: 'panel', name: 'Old name', room: 'old-room' }]); await pending;
    assert.deepEqual(shown, saved, mutation);
    assert.equal(scope.accepts(scope.begin('devices', 'a')), true);
  }
});

test('rooms, devices and routines have independent latest-request and invalidation sequences', () => {
  const scope = new HomeRequestScope(); scope.select('a');
  const rooms = scope.begin('rooms', 'a'), devices = scope.begin('devices', 'a'), routines = scope.begin('routines', 'a');
  const laterRooms = scope.begin('rooms', 'a');
  assert.equal(scope.accepts(rooms), false); assert.equal(scope.accepts(laterRooms), true);
  assert.equal(scope.accepts(devices), true); assert.equal(scope.accepts(routines), true);
  scope.invalidate('devices');
  assert.equal(scope.accepts(devices), false); assert.equal(scope.accepts(laterRooms), true); assert.equal(scope.accepts(routines), true);
});

test('permission loss clears the home scope and permanently invalidates its reads and mutation checkpoints', () => {
  const scope = new HomeRequestScope(); scope.select('private-home');
  const checkpoint = scope.checkpoint();
  const requests = ['rooms', 'devices', 'routines'].map(resource => scope.begin(resource, 'private-home'));
  scope.select(null);
  assert.equal(scope.matches(checkpoint), false); assert.equal(scope.begin('devices', 'private-home'), null);
  for (const request of requests) assert.equal(scope.accepts(request), false);
  scope.select('private-home');
  assert.equal(scope.matches(checkpoint), false);
  for (const request of requests) assert.equal(scope.accepts(request), false);
});

test('reselecting the current home is a no-op and mismatched-home requests cannot disturb current work', () => {
  const scope = new HomeRequestScope(); assert.equal(scope.select('a'), true);
  const checkpoint = scope.checkpoint(), request = scope.begin('devices', 'a');
  assert.equal(scope.select('a'), false); assert.equal(scope.matches(checkpoint), true);
  assert.equal(scope.begin('devices', 'b'), null); assert.equal(scope.accepts(request), true);
});
