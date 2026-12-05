import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const source = await readFile(new URL('../src/services/device.ts', import.meta.url), 'utf8');
const defaults = { color_on: '#33B5E5', color_off: '#FFFFFF', brightness: 100 };
const item = (id, patch = {}) => ({ requestedId: id, deviceId: id, deviceRecordId: 'record-' + id,
  success: true, config: { ...defaults, ...patch }, delivery: 'broker_accepted', hardwareConfirmed: false });
function fixture() {
  const calls = []; let response;
  const context = vm.createContext({ api: { post: async (...args) => { calls.push(args); return response; } } });
  vm.runInContext(stripTypeScriptTypes(source).replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, '') + '\nglobalThis.client = deviceApi;', context);
  return { api: context.client, calls, respond(results, overrides = {}) { response = { success: true, scope: 'home', homeId: 'home', results,
    accepted: results.filter(x => x.success).length, failed: results.filter(x => !x.success).length, ...overrides }; } };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('home LED API uses the requested route and camelCase fields, preserving omitted settings and zero brightness', async () => {
  const f = fixture(); f.respond([item('panel', { brightness: 0 })]);
  const result = await f.api.updateHomeDisplayConfig('home', { deviceIds: ['panel'], brightness: 0 });
  assert.equal(f.calls[0][0], '/v1/homes/home/devices/config');
  assert.deepEqual(plain(f.calls[0][1]), { deviceIds: ['panel'], brightness: 0 });
  assert.equal(result.results[0].config.color_on, defaults.color_on);
  f.respond([item('panel', { color_on: '#123456', color_off: '#AABBCC', brightness: 50 })]);
  await f.api.updateHomeDisplayConfig('home', { deviceIds: ['panel'], colorOn: '#123456', colorOff: '#aabbcc', brightness: 50 });
  assert.deepEqual(plain(f.calls[1][1]), { deviceIds: ['panel'], colorOn: '#123456', colorOff: '#aabbcc', brightness: 50 });
});

test('home LED API retains per-device offline and unconfirmed outcomes without inventing hardware success', async () => {
  const f = fixture();
  const failure = { requestedId: 'panel-b', deviceId: 'panel-b', deviceRecordId: 'record-b', success: false, delivery: 'unconfirmed', hardwareConfirmed: false, error: 'Broker acknowledgement unavailable.' };
  f.respond([item('panel-a', { color_on: '#ABCDEF' }), failure]);
  const result = await f.api.updateHomeDisplayConfig('home', { deviceIds: ['panel-a', 'panel-b'], colorOn: '#abcdef' });
  assert.equal(result.accepted, 1); assert.equal(result.failed, 1); assert.equal(result.results[1].delivery, 'unconfirmed');
  assert.equal(result.results.every(x => x.hardwareConfirmed === false), true);
});

test('invalid or oversized LED batches never call transport', async () => {
  const f = fixture();
  for (const body of [null, {}, { deviceIds: [] }, { deviceIds: ['p'] }, { deviceIds: ['p', 'p'], brightness: 1 },
    { deviceIds: ['p'], brightness: -1 }, { deviceIds: ['p'], brightness: 101 }, { deviceIds: ['p'], brightness: 1.5 },
    { deviceIds: ['p'], colorOn: '#FFF' }, { deviceIds: ['p'], colorOff: '#123456\n' }, { deviceIds: ['p'], colorOn: undefined },
    { deviceIds: [' p'], brightness: 1 }, { deviceIds: Array.from({ length: 21 }, (_, i) => 'p' + i), brightness: 1 },
    { deviceIds: ['p'], switch: 1, brightness: 1 }]) await assert.rejects(f.api.updateHomeDisplayConfig('home', body));
  assert.equal(f.calls.length, 0);
});

test('malformed, wrong-home, incomplete and contradictory LED receipts require reload before retry', async () => {
  const f = fixture();
  const good = item('panel', { brightness: 25 });
  for (const [results, overrides] of [
    [[good], { homeId: 'other' }], [[good], { accepted: 0, failed: 1 }], [[], {}], [[{ ...good, hardwareConfirmed: true }], {}],
    [[{ ...good, deviceId: 'other', deviceRecordId: 'other' }], {}], [[{ ...good, config: defaults }], {}],
    [[{ ...good, success: false, delivery: 'broker_accepted', error: 'Failed' }], {}], [[{ ...good, requestedId: 'other' }], {}]
  ]) { f.respond(results, overrides); await assert.rejects(f.api.updateHomeDisplayConfig('home', { deviceIds: ['panel'], brightness: 25 }), /Reload saved/); }
  f.respond([good, good]); await assert.rejects(f.api.updateHomeDisplayConfig('home', { deviceIds: ['panel', 'panel-b'], brightness: 25 }), /Reload saved/);
});
