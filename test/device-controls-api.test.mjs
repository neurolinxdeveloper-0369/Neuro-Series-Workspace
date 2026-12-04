import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { DEVICE_MODELS, getDeviceModel, getControllableRelayChannels, getRelayControl, registeredEndpointProfile } from '../server/src/config/device-models.ts';

const source = stripTypeScriptTypes(await readFile(new URL('../src/services/device.ts', import.meta.url), 'utf8')).replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, '');
const config = { color_on: '#33B5E5', color_off: '#FFFFFF', brightness: 100 };
const response = () => ({ success: true, scope: 'device', deviceId: 'nt-AB12-TP8', deviceRecordId: 'record-id', config: { ...config }, delivery: 'broker_accepted', hardwareConfirmed: false });
function fixture() {
  const calls = []; let result = response();
  const context = vm.createContext({ api: Object.fromEntries(['get', 'post', 'patch'].map(method => [method, async (...args) => { calls.push({ method, args }); return result; }])) });
  vm.runInContext(source + '\nglobalThis.subject = deviceApi', context);
  return { api: context.subject, calls, respond: value => { result = value; } };
}
const json = value => JSON.parse(JSON.stringify(value));

test('catalog declares retrofit counts and separates meter endpoint indexes from firmware channels', () => {
  assert.equal(getDeviceModel('sn').switchCount, 2); assert.equal(getDeviceModel('PN').switchCount, 1);
  for (const [code, endpointIndex] of [['EMS1', 2], ['EMS3', 4]]) {
    const endpoints = DEVICE_MODELS[code].endpoints.map((endpoint, i) => ({ endpoint_index: i + 1, endpoint_type: endpoint.type }));
    assert.deepEqual(getControllableRelayChannels(code, endpoints), [{ channel: 1, endpointIndex }]);
    assert.equal(getRelayControl(code, endpointIndex, endpoints), undefined);
  }
});

test('unsafe placeholders and unknown models never become generic relay commands', () => {
  for (const code of ['IR1', 'IRP', 'MTR', 'AQUA', 'CRT', 'CRTT', 'TNK', 'TNKP', 'HUB', 'SHA', 'CONS', 'CUST', 'SHUB', 'MSEN', 'EM1', 'EM3', 'GATE', 'unknown', '__proto__', 'constructor']) {
    assert.deepEqual(getControllableRelayChannels(code, [1, 2, 3, 4].map(endpoint_index => ({ endpoint_index, endpoint_type: 'RELAY' }))), [], code);
  }
  assert.equal(getDeviceModel('unknown'), undefined); assert.equal(getDeviceModel('__proto__'), undefined);
  assert.equal(getDeviceModel('GATE').gatePulse, true);
});

test('each switch requires the expected unique registered RELAY endpoint', () => {
  const rows = [{ endpoint_index: 1, endpoint_type: 'RELAY' }, { endpoint_index: 2, endpoint_type: 'SENSOR' }, { endpoint_index: 3, endpoint_type: 'RELAY' }, { endpoint_index: 3, endpoint_type: 'RELAY' }, { endpoint_index: 12, endpoint_type: 'RELAY' }];
  assert.deepEqual(getControllableRelayChannels('TP4', rows), [{ channel: 1, endpointIndex: 1 }]);
  assert.deepEqual(getControllableRelayChannels('TP8', null), []);
  for (const channel of [0, 1.5, NaN, 13, '1']) assert.equal(getRelayControl('TP4', channel, rows), undefined);
});

test('SN and PN require complete catalog-consistent endpoint profiles rather than inferred partial counts', () => {
  const rows = count => Array.from({ length: count }, (_, index) => ({ endpoint_index: index + 1, endpoint_type: 'RELAY' }));
  assert.equal(registeredEndpointProfile('SN', rows(2)).consistent, true);
  assert.equal(registeredEndpointProfile('PN', rows(1)).consistent, true);
  assert.deepEqual(getControllableRelayChannels('SN', rows(2)), [{ channel: 1, endpointIndex: 1 }, { channel: 2, endpointIndex: 2 }]);
  assert.deepEqual(getControllableRelayChannels('PN', rows(1)), [{ channel: 1, endpointIndex: 1 }]);
  for (const [code, endpoints] of [['SN',rows(1)],['SN',rows(3)],['PN',rows(2)],['PN',[]],['SN',[...rows(1),{ endpoint_index: 2, endpoint_type: 'SENSOR' }]],['SN',[...rows(1),...rows(1)]]]) {
    assert.equal(registeredEndpointProfile(code,endpoints).consistent,false);
    assert.deepEqual(getControllableRelayChannels(code,endpoints),[]);
    assert.equal(getRelayControl(code,1,endpoints),undefined);
  }
  assert.equal(registeredEndpointProfile('UNKNOWN',[]).consistent,false);
});

test('device-wide appearance loads by immutable or hardware identifier and sends exact partial fields without switch', async () => {
  const f = fixture();
  assert.deepEqual(json(await f.api.getDeviceDisplayConfig('record-id')), config);
  assert.equal(f.calls[0].args[0], '/devices/record-id/display-config');
  for (const patch of [{ color_on: '#123ABC' }, { color_off: '#112233' }, { brightness: 0 }, { color_on: '#123ABC', color_off: '#112233' }, { color_on: '#123ABC', color_off: '#112233', brightness: 45 }]) {
    f.respond({ ...response(), config: { ...config, ...patch } });
    const result = await f.api.updateDeviceDisplayConfig('nt-AB12-TP8', patch);
    assert.equal(result.hardwareConfirmed, false);
    assert.deepEqual(json(f.calls.at(-1)), { method: 'patch', args: ['/devices/nt-AB12-TP8/display-config', patch] });
  }
});

test('malformed, cross-device, per-channel, and falsely confirmed LED responses are rejected', async () => {
  const f = fixture();
  for (const result of [null, {}, { ...response(), success: 'yes' }, { ...response(), scope: 'switch' }, { ...response(), deviceId: 'another', deviceRecordId: 'other' }, { ...response(), config: { ...config, brightness: 101 } }, { ...response(), config: { ...config, color_on: 'blue' } }, { ...response(), config: { brightness: 10 } }]) {
    f.respond(result); await assert.rejects(f.api.getDeviceDisplayConfig('record-id'));
  }
  for (const patch of [{ hardwareConfirmed: true }, { delivery: 'sent' }, { config: { ...config, brightness: 45 } }]) {
    f.respond({ ...response(), ...patch }); await assert.rejects(f.api.updateDeviceDisplayConfig('record-id', { brightness: 20 }));
  }
});

test('invalid LED fields cannot reach the HTTP transport', async () => {
  const f = fixture();
  for (const patch of [null, {}, { switch: 1 }, { channel: 1, brightness: 50 }, { brightness: -1 }, { brightness: 101 }, { brightness: 0.5 }, { brightness: '50' }, { color_on: '#123' }, { color_off: '#FFFFFF00' }]) await assert.rejects(f.api.updateDeviceDisplayConfig('record-id', patch));
  assert.equal(f.calls.length, 0);
});

test('switch, gate and energy reset validate broker receipts without claiming hardware state', async () => {
  const f = fixture();
  const switchReply = { ...response(), channel: 1, state: true, switches: { 1: false } };
  f.respond(switchReply); const result = await f.api.controlSwitch('record-id', 1, 'on');
  assert.equal(result.hardwareConfirmed, false); assert.equal(result.switches[1], false);
  for (const patch of [{ success: false }, { deviceId: 'other', deviceRecordId: 'other' }, { channel: 2 }, { state: false }, { switches: null }, { hardwareConfirmed: true }, { delivery: 'sent' }]) {
    f.respond({ ...switchReply, ...patch }); await assert.rejects(f.api.controlSwitch('record-id', 1, 'on'));
  }
  f.respond({ ...response(), pulseMs: 1500 }); assert.equal((await f.api.pulseGate('record-id')).hardwareConfirmed, false);
  f.respond({ ...response(), pulseMs: 5000 }); await assert.rejects(f.api.pulseGate('record-id'));
  f.respond(response()); assert.equal((await f.api.resetEnergy('record-id')).hardwareConfirmed, false);
  f.respond({ ...response(), hardwareConfirmed: true }); await assert.rejects(f.api.resetEnergy('record-id'));
});
