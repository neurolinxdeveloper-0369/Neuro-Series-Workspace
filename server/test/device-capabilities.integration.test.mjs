import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('direct commands, scenes and reset receipts enforce the registered model capability map', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL; process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js'); const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js'); const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { routineService } = await import('../dist/modules/routines/routine.service.js'); const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { routineRouter } = await import('../dist/modules/routines/routine.controller.js'); const { initializeNotifications } = await import('../dist/modules/notifications/notification.controller.js');
  const { initializeHistory } = await import('../dist/modules/history/history.service.js'); const { DEVICE_MODELS } = await import('../dist/config/device-models.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  const { socketManager } = await import('../dist/modules/websocket/socket.server.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist(); await routineService.ensureTableExists(); await initializeNotifications(); await initializeHistory();
  const app = express(); app.use(express.json()); app.use('/devices', deviceRouter); app.use('/routines', routineRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening'); const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(6).toString('hex'), users = [];
  const sends = context.mock.method(emqxService, 'sendSwitchCommand', async () => {}), resets = context.mock.method(emqxService, 'sendEnergyResetCommand', async () => {});
  const pulses = context.mock.method(emqxService, 'createGatePulsePublisher', () => { throw new Error('No gate pulses expected'); });
  const request = (user, path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + authService.generateToken(user) }, body: JSON.stringify(body ?? {}) });
  const devices = new Map();
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [['owner', 'viewer', 'controller'].map(role => 'capability-' + role + '-' + suffix + '@example.test')])).rows.map(row => row.id));
    const [owner, viewer, controller] = users, home = (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Capabilities','House') RETURNING id", [owner])).rows[0].id;
    await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'view'),($1,$3,'control')", [home, viewer, controller]);
    for (const [code, model] of Object.entries(DEVICE_MODELS)) {
      assert.deepEqual(deviceService.getEndpointsForModel(code), model.endpoints);
      const d = (await db.query(`INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at,switches,energy_kwh,energy_wh)
        VALUES($1,$2,'ABCD',$3,$3,'Fixture',true,clock_timestamp(),'{"1":false}',123.45,123450) RETURNING id,device_id`, [home, 'cap-' + code + '-' + suffix, code])).rows[0]; devices.set(code, d);
      for (const [index, endpoint] of model.endpoints.entries()) await db.query('INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) VALUES($1,$2,$3,$4)', [d.device_id, index + 1, endpoint.name, endpoint.type]);
    }
    assert.throws(() => deviceService.getEndpointsForModel('UNKNOWN'), /supported device model/);

    await context.test('only mapped relay channels can publish, including meter public-channel translation', async () => {
      for (const [code, model] of Object.entries(DEVICE_MODELS)) {
        const d = devices.get(code), before = sends.mock.calls.length;
        for (const mapping of model.relayControls) {
          const response = await request(owner, '/devices/' + d.id + '/action', { channel: mapping.channel, action: 'on' }); assert.equal(response.status, 200, code + await response.clone().text());
          const receipt = await response.json(); assert.equal(receipt.deviceId, d.device_id); assert.equal(receipt.deviceRecordId, d.id); assert.equal(receipt.delivery, 'broker_accepted'); assert.equal(receipt.hardwareConfirmed, false);
          assert.deepEqual(receipt.switches, { 1: false }); assert.equal(receipt.state, true); assert.deepEqual(sends.mock.calls.at(-1).arguments, [d.device_id, mapping.channel, true]);
        }
        if (!model.relayControls.length) { assert.equal((await request(owner, '/devices/' + d.id + '/action', { channel: 1, action: 'on' })).status, 400, code); assert.equal(sends.mock.calls.length, before); }
      }
      for (const code of ['EMS1', 'EMS3']) { const d = devices.get(code), index = code === 'EMS1' ? 2 : 4; await db.query("UPDATE device_endpoints SET endpoint_type='SENSOR' WHERE device_id=$1 AND endpoint_index=$2", [d.device_id, index]); const before = sends.mock.calls.length; assert.equal((await request(owner, '/devices/' + d.id + '/action', { channel: 1, action: 'on' })).status, 400); assert.equal(sends.mock.calls.length, before); await db.query("UPDATE device_endpoints SET endpoint_type='RELAY' WHERE device_id=$1 AND endpoint_index=$2", [d.device_id, index]); }
    });

    await context.test('unsupported legacy RELAY models cannot bypass capability checks through saved scenes', async () => {
      const before = sends.mock.calls.length;
      for (const code of ['GATE', 'IR1', 'IRP', 'MTR', 'AQUA', 'CRT', 'CRTT', 'TNK', 'TNKP', 'HUB', 'SHA', 'CONS', 'CUST']) {
        const d = devices.get(code), s = (await db.query("INSERT INTO routines(user_id,home_id,name,type,actions) VALUES($1,$2,$3,'scene',$4::jsonb) RETURNING id", [owner, home, code, JSON.stringify([{ deviceId: d.id, deviceName: code, channel: 1, targetState: true }])])).rows[0].id;
        const response = await request(owner, '/routines/' + s + '/run', { requestId: randomUUID() }); assert.equal(response.status, 200); const run = await response.json(); assert.equal(run.success, false); assert.equal(run.results[0].delivery, 'not_sent'); assert.equal(run.results[0].code, 'DEVICE_UNAVAILABLE');
      }
      assert.equal(sends.mock.calls.length, before); assert.equal(pulses.mock.calls.length, 0);
    });

    await context.test('viewers cannot command, controllers stay allowed for supported power controls and resets remain owner-only', async () => {
      const panel = devices.get('TP4'), meter = devices.get('EM1');
      assert.equal((await request(viewer, '/devices/' + panel.id + '/action', { channel: 1, action: 'off' })).status, 404);
      assert.equal((await request(controller, '/devices/' + panel.id + '/action', { channel: 1, action: 'off' })).status, 200);
      for (const user of [viewer, controller]) assert.equal((await request(user, '/devices/' + meter.id + '/reset-energy')).status, 404);
    });

    await context.test('energy reset acknowledges only broker acceptance and never overwrites reported energy', async () => {
      const d = devices.get('EM1'); const response = await request(owner, '/devices/' + d.id + '/reset-energy'); assert.equal(response.status, 200); const receipt = await response.json();
      assert.deepEqual(receipt, { success: true, deviceId: d.device_id, deviceRecordId: d.id, delivery: 'broker_accepted', hardwareConfirmed: false });
      assert.deepEqual((await db.query('SELECT energy_kwh::float,energy_wh::float FROM devices WHERE id=$1', [d.id])).rows[0], { energy_kwh: 123.45, energy_wh: 123450 });
      assert.equal((await request(owner, '/devices/' + devices.get('TP4').id + '/reset-energy')).status, 404);
      for (const stamp of [null, '2000-01-01T00:00:00Z', '2099-01-01T00:00:00Z']) { await db.query('UPDATE devices SET last_seen_at=$2 WHERE id=$1', [d.id, stamp]); const before = resets.mock.calls.length; assert.equal((await request(owner, '/devices/' + d.id + '/reset-energy')).status, 409); assert.equal(resets.mock.calls.length, before); }
    });

    await context.test('gate pulses reject future timestamps without invoking a publisher', async () => {
      const d = devices.get('GATE'); await db.query("UPDATE devices SET last_seen_at=clock_timestamp()+INTERVAL '1 day' WHERE id=$1", [d.id]);
      assert.equal((await request(owner, '/devices/' + d.id + '/action', { channel: 1, action: 'pulse' })).status, 409); assert.equal(pulses.mock.calls.length, 0);
    });

    await context.test('logical meter switch metadata maps to its relay endpoint and leaves sensor names intact', async () => {
      for (const [code, endpointIndex] of [['EMS1', 2], ['EMS3', 4]]) {
        const d = devices.get(code), before = (await db.query('SELECT name FROM device_endpoints WHERE device_id=$1 AND endpoint_index=1', [d.device_id])).rows[0].name;
        const response = await request(owner, '/devices/' + d.id + '/switches/config', { configs: [{ index: 0, name: 'Meter relay', iconPath: 'fixture-icon.png' }] }); assert.equal(response.status, 200, await response.clone().text());
        const endpoints = (await db.query('SELECT endpoint_index,name,icon FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index', [d.device_id])).rows;
        assert.equal(endpoints[0].name, before); assert.equal(endpoints.find(endpoint => endpoint.endpoint_index === endpointIndex).name, 'Meter relay'); assert.equal(endpoints.find(endpoint => endpoint.endpoint_index === endpointIndex).icon, 'fixture-icon.png');
      }
    });

    await context.test('only actual reported switch channels advance confirmation timestamps; heartbeats and measurements cannot acknowledge old state', async child => {
      const d = devices.get('TP4'), meter = devices.get('EMS1');
      const broadcasts = child.mock.method(socketManager, 'broadcastDeviceUpdate', () => {});
      const stored = async id => (await db.query('SELECT switches,switches_reported_at,switch_reported_at FROM devices WHERE id=$1', [id])).rows[0];
      assert.equal((await stored(d.id)).switches_reported_at, null); assert.deepEqual((await stored(d.id)).switch_reported_at, {});
      await deviceService.handleHeartbeat(d.device_id, { online: true, rssi: -50 });
      assert.equal((await stored(d.id)).switches_reported_at, null); assert.deepEqual((await stored(d.id)).switch_reported_at, {}); assert.equal('switch_reported_at' in broadcasts.mock.calls.at(-1).arguments[1], false);
      await deviceService.handleTelemetryUpdate(d.device_id, { voltage: 230 }); assert.deepEqual((await stored(d.id)).switch_reported_at, {});
      await deviceService.handleTelemetryUpdate(d.device_id, { switches: { 1: true } }); const first = await stored(d.id); assert.ok(first.switch_reported_at['1']); assert.equal(first.switch_reported_at['2'], undefined);
      await deviceService.handleHeartbeat(d.device_id, { online: true }); assert.deepEqual((await stored(d.id)).switch_reported_at, first.switch_reported_at);
      await deviceService.handleTelemetryUpdate(d.device_id, { switches: { 2: false } }); const second = await stored(d.id); assert.equal(second.switch_reported_at['1'], first.switch_reported_at['1']); assert.ok(second.switch_reported_at['2']);
      assert.deepEqual(second.switches, { 1: true, 2: false }); assert.deepEqual(broadcasts.mock.calls.at(-1).arguments[1].switches, { 2: false }); assert.deepEqual(broadcasts.mock.calls.at(-1).arguments[1].switch_reported_at, second.switch_reported_at);
      await deviceService.handleTelemetryUpdate(d.device_id, { switches: { 1: 'ON' }, readings: [{ channel: 1, value: 23 }] }); assert.deepEqual((await stored(d.id)).switch_reported_at, second.switch_reported_at);
      await deviceService.handleTelemetryUpdate(meter.device_id, { relay: true }); assert.ok((await stored(meter.id)).switch_reported_at['1']);
      const endpoints = (await db.query('SELECT endpoint_index,endpoint_type,state FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index', [meter.device_id])).rows;
      assert.equal(endpoints[0].endpoint_type, 'SENSOR'); assert.equal(endpoints[0].state.power, undefined); assert.equal(endpoints[1].state.power, true);
    });
  } finally { if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]); await new Promise(resolve => server.close(resolve)); await db.end(); }
});

test('energy reset publication waits for a bounded non-retained QoS1 acknowledgement', async context => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  const original = emqxService.client, calls = []; emqxService.client = { connected: true, publish: (...args) => calls.push(args) };
  try {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = assert.rejects(emqxService.sendEnergyResetCommand('meter-fixture'), /unconfirmed/i); assert.deepEqual(calls[0][2], { qos: 1, retain: false }); assert.equal(JSON.parse(calls[0][1]).reset_energy, true);
    context.mock.timers.tick(8001); await pending; calls[0][3](null); assert.equal(calls.length, 1);
    emqxService.client = { connected: true, publish: (_topic, _payload, _options, callback) => callback(null, { reasonCode: 135 }) };
    await assert.rejects(emqxService.sendEnergyResetCommand('meter-fixture'), /unconfirmed/i);
  } finally { context.mock.timers.reset(); emqxService.client = original; }
});
