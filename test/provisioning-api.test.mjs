import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { test } from 'node:test';
import { ProvisioningFailure } from '../src/services/provisioningFlow.ts';
import { buildConnectionProfile, pairingMatchesEnvironment } from '../src/utils/connectionEnvironment.ts';

const source = stripTypeScriptTypes(await readFile(new URL('../src/services/device.ts', import.meta.url), 'utf8'))
  .replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, '');
const input = { deviceId: 'ntaa-AB12-TP4', homeId: 'home-a', modelCode: 'TP4', mac4: 'AB12', customName: 'Panel', wifiSsid: 'Router' };
const registration = () => ({ success: true, deviceId: input.deviceId, verificationFrom: new Date().toISOString(),
  device: { id: 'registration-a', device_id: input.deviceId, home_id: input.homeId, model_code: 'TP4' }, endpoints: [] });
function fixture(reply, native = true) {
  let calls = 0;
  const context = vm.createContext({ ProvisioningFailure, pairingMatchesEnvironment, CLIENT_CONNECTIONS: buildConnectionProfile({}), Capacitor: { isNativePlatform: () => native },
    api: { get: async () => { calls++; return reply; }, post: async () => { calls++; return reply; } } });
  vm.runInContext(source + '\nglobalThis.subject = deviceApi;', context);
  return { api: context.subject, calls: () => calls };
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
