import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { test } from 'node:test';
import { ProvisioningFailure } from '../src/services/provisioningFlow.ts';
import { buildConnectionProfile, pairingMatchesEnvironment } from '../src/utils/connectionEnvironment.ts';
import { parseWaterTankConfig } from '../server/src/config/water-tank.ts';

const source = stripTypeScriptTypes(await readFile(new URL('../src/services/device.ts', import.meta.url), 'utf8'))
  .replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, '');
const input = { deviceId: 'ntaa-AB12-TP4', homeId: 'home-a', modelCode: 'TP4', mac4: 'AB12', customName: 'Panel', wifiSsid: 'Router' };
const registration = () => ({ success: true, deviceId: input.deviceId, verificationFrom: new Date().toISOString(),
  device: { id: 'registration-a', device_id: input.deviceId, home_id: input.homeId, model_code: 'TP4' }, endpoints: [] });
function fixture(reply, native = true) {
  let calls = 0; const requests = [];
  const context = vm.createContext({ ProvisioningFailure, pairingMatchesEnvironment, parseWaterTankConfig, CLIENT_CONNECTIONS: buildConnectionProfile({}), Capacitor: { isNativePlatform: () => native },
    api: { get: async () => { calls++; return reply; }, post: async (path, input) => { calls++; requests.push({ path, input }); return reply; } } });
  vm.runInContext(source + '\nglobalThis.subject = deviceApi;', context);
  return { api: context.subject, calls: () => calls, requests };
}

test('malformed pairing configuration is rejected before it can be passed to hardware', async () => {
  const valid = { mqttHost: 'api.neurolinx.in', mqttPort: 1887, mqttUsername: 'fixture', mqttPassword: 'fixture-only' };
  for (const bad of [null, {}, { ...valid, mqttPort: 0 }, { ...valid, mqttPort: 65536 }, { ...valid, mqttUsername: '' }, { ...valid, mqttPassword: null }]) {
    const f = fixture(bad);
    await assert.rejects(f.api.getPairingConfig(input.homeId), error => error instanceof ProvisioningFailure && error.kind === 'setup-not-configured');
  }
  assert.equal(await fixture(valid).api.getPairingConfig(input.homeId), valid);
});

test('registration must confirm this exact device, home, model, endpoints and verification baseline', async () => {
  const patches = [value => ({ ...value, success: 'yes' }), value => ({ ...value, deviceId: 'other-panel' }),
    value => ({ ...value, device: { ...value.device, home_id: 'other-home' } }),
    value => ({ ...value, device: { ...value.device, model_code: 'TP8' } }),
    value => ({ ...value, device: { ...value.device, device_id: 'other-panel' } }),
    value => ({ ...value, endpoints: null }), value => ({ ...value, verificationFrom: 'invalid' })];
  for (const patch of patches) await assert.rejects(fixture(patch(registration())).api.provisionDevice(input),
    error => error instanceof ProvisioningFailure && error.kind === 'invalid-response');
  const valid = registration(); assert.equal(await fixture(valid).api.provisionDevice(input), valid);
});

test('ordinary web sessions cannot submit a device registration', async () => {
  const f = fixture(registration(), false);
  await assert.rejects(f.api.provisionDevice(input), /installed Neuro Touch app/);
  assert.equal(f.calls(), 0);
});

const tankConfig = { version: 1, vessels: [{ id: 'tank_1', kind: 'tank', name: 'Roof tank', height_cm: 200 }] };

test('TNK registration requires the server to echo the exact validated configuration and rejects tank details for other models', async () => {
  const request = { ...input, modelCode: 'TNK', waterTankConfig: tankConfig };
  const valid = { ...registration(), device: { ...registration().device, model_code: 'TNK', water_tank_config: tankConfig } };
  assert.equal(await fixture(valid).api.provisionDevice(request), valid);
  for (const water_tank_config of [undefined, { ...tankConfig, vessels: [{ ...tankConfig.vessels[0], height_cm: 250 }] }]) {
    await assert.rejects(fixture({ ...valid, device: { ...valid.device, water_tank_config } }).api.provisionDevice(request), error => error instanceof ProvisioningFailure && error.kind === 'invalid-response');
  }
  const wrongModel = fixture(valid); await assert.rejects(wrongModel.api.provisionDevice({ ...input, waterTankConfig: tankConfig }), /valid TNK/); assert.equal(wrongModel.calls(), 0);
});

test('tank configuration and level requests validate command receipts and keep broker acceptance distinct from hardware confirmation', async () => {
  const receipt = { success: true, deviceId: 'hardware-TNK', deviceRecordId: 'registration-TNK', delivery: 'broker_accepted', hardwareConfirmed: false, config: tankConfig };
  const f = fixture(receipt); await f.api.updateWaterTankConfig('registration-TNK', tankConfig);
  assert.equal(f.requests[0].path, '/devices/registration-TNK/water-tank-config'); assert.equal(JSON.stringify(f.requests[0].input), JSON.stringify({ config: tankConfig }));
  await f.api.requestWaterLevels('hardware-TNK'); assert.equal(f.requests[1].path, '/devices/hardware-TNK/water-levels/request'); assert.equal(JSON.stringify(f.requests[1].input), '{}');
  for (const bad of [{ ...receipt, hardwareConfirmed: true }, { ...receipt, deviceId: 'another-device', deviceRecordId: 'another-record' }, { ...receipt, delivery: 'unconfirmed' }]) {
    await assert.rejects(fixture(bad).api.requestWaterLevels('hardware-TNK'));
  }
  const invalid = fixture(receipt); await assert.rejects(invalid.api.updateWaterTankConfig('hardware-TNK', { version: 1, vessels: [] })); assert.equal(invalid.calls(), 0);
});
