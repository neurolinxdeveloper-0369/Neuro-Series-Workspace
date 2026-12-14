import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { validateProvisioningInput } from '../dist/modules/devices/provisioning.policy.js';
import { waterTankConfigId } from '../dist/config/water-tank.js';

const config = { version: 1, vessels: [{ id: 'tank_1', kind: 'tank', name: 'Roof tank', height_cm: 180 }, { id: 'sump_1', kind: 'sump', name: 'Ground sump', height_cm: 120 }] };
const input = { homeId: '00000000-0000-4000-8000-000000000001', modelCode: 'TNK', mac4: 'ABCD', customName: 'Tank fixture', wifiSsid: 'Fixture Wi-Fi' };

test('tank setup is an explicit typed TNK field while legacy registration remains accepted', () => {
  assert.deepEqual(validateProvisioningInput({ ...input, waterTankConfig: config }).waterTankConfig, config);
  assert.equal(validateProvisioningInput(input).waterTankConfig, undefined);
  for (const body of [{ ...input, modelCode: 'TP4', waterTankConfig: config }, { ...input, modelCode: 'TNKP', waterTankConfig: config }, { ...input, waterTankConfig: null }, { ...input, waterTankConfig: { ...config, extra: true } }, { ...input, water_tank_config: config }]) {
    assert.throws(() => validateProvisioningInput(body), error => error.code === 'INVALID_PROVISIONING_INPUT');
  }
});

test('tank MQTT messages use exact non-retained QoS1 config/get topics and never issue a pump command', async context => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  const original = emqxService.client, sent = [], requestId = randomUUID();
  emqxService.client = { connected: true, publish(topic, payload, options, callback) { sent.push({ topic, payload: JSON.parse(payload), options }); callback(null, { reasonCode: 0 }); } };
  try {
    await emqxService.sendWaterTankConfig('fixture-ABCD-TNK', config, requestId);
    await emqxService.requestWaterLevels('fixture-ABCD-TNK', requestId);
    assert.deepEqual(sent, [
      { topic: 'devices/fixture-ABCD-TNK/config', payload: { water_tank_config: config, water_config_id: waterTankConfigId(config), request_id: requestId }, options: { qos: 1, retain: false } },
      { topic: 'devices/fixture-ABCD-TNK/get', payload: { request: 'water_levels', request_id: requestId }, options: { qos: 1, retain: false } },
    ]);
    for (const invoke of [() => emqxService.requestWaterLevels('bad/id', requestId), () => emqxService.requestWaterLevels('fixture-ABCD-TNK', 'not-a-uuid'), () => emqxService.sendWaterTankConfig('fixture-ABCD-TNK', { ...config, version: 2 }, requestId)]) await assert.rejects(invoke);
    assert.equal(sent.length, 2);
    emqxService.client.connected = false;
    await assert.rejects(emqxService.requestWaterLevels('fixture-ABCD-TNK', requestId), error => error.delivery === 'not_sent');
    emqxService.client = { connected: true, publish(_topic, _payload, _options, callback) { callback(null, { reasonCode: 128 }); } };
    await assert.rejects(emqxService.requestWaterLevels('fixture-ABCD-TNK', requestId), error => error.delivery === 'unconfirmed');
    context.mock.timers.enable({ apis: ['setTimeout'] });
    emqxService.client = { connected: true, publish() {} };
    const timed = assert.rejects(emqxService.requestWaterLevels('fixture-ABCD-TNK', requestId), error => error.delivery === 'unconfirmed');
    context.mock.timers.tick(8000); await timed;
  } finally { emqxService.client = original; }
});

test('a failed config commit cannot broadcast or claim persisted settings after broker acceptance', async context => {
  process.env.JWT_SECRET ||= randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  const { socketManager } = await import('../dist/modules/websocket/socket.server.js');
  const { waterTankService } = await import('../dist/modules/devices/water-tank.service.js');
  const queries = [], device = { id: input.homeId, device_id: 'fixture-ABCD-TNK', model_code: 'TNK', is_online: true, last_seen_at: new Date(), water_tank_config: config, water_levels: { tank_1: 35 }, water_level_reported_at: { tank_1: new Date().toISOString() } };
  const client = { query: async sql => { queries.push(sql); if (sql === 'COMMIT') throw Error('synthetic commit failure'); return { rows: sql.startsWith('SELECT d.id') ? [device] : [], rowCount: 1 }; }, release() {} };
  context.mock.method(db, 'connect', async () => client);
  const send = context.mock.method(emqxService, 'sendWaterTankConfig', async () => {});
  const broadcast = context.mock.method(socketManager, 'broadcastDeviceUpdate', () => {});
  await assert.rejects(waterTankService.updateConfig(device.id, { config }, input.homeId), error => error.brokerAccepted && error.delivery === 'unconfirmed' && error.status === 503);
  assert.equal(send.mock.callCount(), 1); assert.equal(broadcast.mock.callCount(), 0); assert.ok(queries.includes('ROLLBACK'));
  send.mock.mockImplementation(async () => { throw Error('synthetic broker rejection'); }); queries.length = 0;
  await assert.rejects(waterTankService.updateConfig(device.id, { config }, input.homeId), error => !error.brokerAccepted && error.delivery === 'unconfirmed');
  assert.equal(queries.some(sql => sql.startsWith('UPDATE devices')), false);
});
