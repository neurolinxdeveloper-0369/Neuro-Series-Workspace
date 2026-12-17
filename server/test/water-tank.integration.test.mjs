import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { waterTankConfigId } from '../dist/config/water-tank.js';

const config = { version: 1, vessels: [{ id: 'tank_1', kind: 'tank', name: 'Roof tank', height_cm: 180 }, { id: 'sump_1', kind: 'sump', name: 'Ground sump', height_cm: 120 }] };
const water_config_id = waterTankConfigId(config);

test('TNK setup, live percentages and configuration requests retain scope, chronology and broker-only receipts', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  const target = new URL(process.env.NEURO_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname), 'Tank integration tests require a disposable local database');
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL; process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  const { socketManager } = await import('../dist/modules/websocket/socket.server.js');
  const { initializeNotifications } = await import('../dist/modules/notifications/notification.controller.js');
  const { initializeHistory } = await import('../dist/modules/history/history.service.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist(); await initializeNotifications(); await initializeHistory();
  const configSends = context.mock.method(emqxService, 'sendWaterTankConfig', async () => {});
  const reads = context.mock.method(emqxService, 'requestWaterLevels', async () => {});
  const pumps = context.mock.method(emqxService, 'sendSwitchCommand', async () => { throw Error('Pump commands are not part of the TNK contract'); });
  const broadcasts = context.mock.method(socketManager, 'broadcastDeviceUpdate', () => {});
  const app = express(); app.use(express.json()); app.use('/devices', deviceRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(6).toString('hex'), users = [];
  const request = (user, path, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + authService.generateToken(user) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const readDevice = async id => (await db.query('SELECT * FROM devices WHERE id=$1', [id])).rows[0];
  const fresh = id => db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE id=$1', [id]);
  const configPath = id => '/devices/' + id + '/water-tank-config';
  const levelsPath = id => '/devices/' + id + '/water-levels/request';
  let owner, viewer, controller, outsider, homeId, tank, input;
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [['owner', 'viewer', 'controller', 'outsider'].map(role => 'tank-' + role + '-' + suffix + '@example.test')])).rows.map(row => row.id));
    [owner, viewer, controller, outsider] = users;
    homeId = (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Tank test home','House') RETURNING id", [owner])).rows[0].id;
    await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'view'),($1,$3,'control')", [homeId, viewer, controller]);
    input = { homeId, deviceId: 'tank-' + suffix, modelCode: 'TNK', mac4: 'ABCD', customName: 'Water tank fixture', wifiSsid: 'Fixture Wi-Fi', waterTankConfig: config };

    await context.test('registration keeps the legacy endpoint map and retries cannot silently replace tank heights', async () => {
      let response = await request(owner, '/devices/provision', input); assert.equal(response.status, 201, await response.clone().text());
      tank = await response.json(); assert.deepEqual(tank.device.water_tank_config, config);
      assert.equal(tank.device.room_id, null, 'a tank without a supplied room belongs directly to its home');
      assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=$1', [homeId])).rowCount, 0, 'tank setup must not create a default room');
      assert.deepEqual(tank.endpoints.map(endpoint => [endpoint.endpoint_index, endpoint.endpoint_type]), [[1, 'SENSOR'], [2, 'RELAY']]);
      const ids = tank.endpoints.map(endpoint => endpoint.id);
      response = await request(owner, '/devices/provision', input); assert.equal(response.status, 201); const retry = await response.json();
      assert.equal(retry.device.id, tank.device.id); assert.deepEqual(retry.endpoints.map(endpoint => endpoint.id), ids);
      assert.equal(retry.device.room_id, null);
      assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=$1', [homeId])).rowCount, 0, 'retrying roomless tank setup must not create a default room');
      const omitted = { ...input }; delete omitted.waterTankConfig;
      response = await request(owner, '/devices/provision', omitted); assert.equal(response.status, 201); assert.deepEqual((await response.json()).device.water_tank_config, config);
      const different = { ...config, vessels: config.vessels.map(v => ({ ...v, height_cm: v.height_cm + 10 })) };
      response = await request(owner, '/devices/provision', { ...input, customName: 'Must not replace name', waterTankConfig: different });
      assert.equal(response.status, 409); assert.equal((await response.json()).code, 'DEVICE_WATER_CONFIG_CONFLICT');
      const stored = await readDevice(tank.device.id); assert.equal(stored.custom_name, input.customName); assert.deepEqual(stored.water_tank_config, config);
      assert.equal(configSends.mock.callCount(), 0); assert.equal(reads.mock.callCount(), 0); assert.equal(pumps.mock.callCount(), 0);
    });

    await context.test('tank room assignment is optional, home-scoped and preserved on setup retries', async () => {
      const roomId = (await db.query("INSERT INTO rooms(home_id,name) VALUES($1,'Roof') RETURNING id", [homeId])).rows[0].id;
      const roomlessInput = { ...input, deviceId: 'tank-null-room-' + suffix, roomId: null };
      let response = await request(owner, '/devices/provision', roomlessInput); assert.equal(response.status, 201, await response.clone().text());
      const roomless = await response.json(); assert.equal(roomless.device.room_id, null, 'an explicit null must not choose an existing room');
      response = await request(owner, '/devices/provision', roomlessInput); assert.equal(response.status, 201);
      assert.equal((await response.json()).device.room_id, null);
      assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=$1', [homeId])).rowCount, 1, 'tank setup must not add a Living room even when other rooms exist');

      const assignedInput = { ...input, deviceId: 'tank-roof-room-' + suffix, roomId };
      response = await request(owner, '/devices/provision', assignedInput); assert.equal(response.status, 201, await response.clone().text());
      const assigned = await response.json(); assert.equal(assigned.device.room_id, roomId, 'owners can optionally assign an existing room in this home');
      const omittedRoom = { ...assignedInput }; delete omittedRoom.roomId;
      for (const retryInput of [omittedRoom, { ...assignedInput, roomId: null }]) {
        response = await request(owner, '/devices/provision', retryInput); assert.equal(response.status, 201, await response.clone().text());
        const retried = await response.json(); assert.equal(retried.device.id, assigned.device.id); assert.equal(retried.device.room_id, roomId, 'a setup retry must preserve the existing room association');
      }

      const foreignHomeId = (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Other tank home','House') RETURNING id", [outsider])).rows[0].id;
      const foreignRoomId = (await db.query("INSERT INTO rooms(home_id,name) VALUES($1,'Other roof') RETURNING id", [foreignHomeId])).rows[0].id;
      const rejectedId = 'tank-foreign-room-' + suffix;
      for (const deviceId of [rejectedId, assignedInput.deviceId]) {
        response = await request(owner, '/devices/provision', { ...input, deviceId, roomId: foreignRoomId });
        assert.equal(response.status, 404); assert.equal((await response.json()).code, 'ROOM_NOT_FOUND');
      }
      assert.equal((await db.query('SELECT 1 FROM devices WHERE device_id=$1', [rejectedId])).rowCount, 0);
      assert.equal((await readDevice(assigned.device.id)).room_id, roomId, 'a rejected foreign-room retry leaves the current association intact');
      assert.equal((await readDevice(tank.device.id)).room_id, null, 'adding other tanks must not assign the original home-level device');
      assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=$1', [homeId])).rowCount, 1);
      assert.equal(configSends.mock.callCount(), 0); assert.equal(reads.mock.callCount(), 0); assert.equal(pumps.mock.callCount(), 0);
    });

    await context.test('arbitrary percentages, zero, partial frames and explicit null retain per-vessel chronology', async () => {
      const start = Date.now() - 5000, stamp = delta => new Date(start + delta).toISOString();
      await deviceService.handleTelemetryUpdate(tank.deviceId, { ts: stamp(0), msgId: 'water-first', water_config_id, water_levels: { tank_1: 10, sump_1: 78 } });
      let stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_levels, { tank_1: 10, sump_1: 78 });
      const sumpStamp = stored.water_level_reported_at.sump_1;
      await deviceService.handleTelemetryUpdate(tank.deviceId, { ts: stamp(500), msgId: 'water-zero', water_config_id, water_levels: { tank_1: 0, sump_2: 99 } });
      stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_levels, { tank_1: 0, sump_1: 78 }); assert.equal(stored.water_level_reported_at.sump_1, sumpStamp);
      await deviceService.handleTelemetryUpdate(tank.deviceId, { ts: stamp(1000), msgId: 'water-partial', water_config_id, water_levels: { tank_1: 35 } });
      stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_levels, { tank_1: 35, sump_1: 78 });
      await deviceService.handleTelemetryUpdate(tank.deviceId, { ts: stamp(1500), msgId: 'water-unavailable', water_config_id, water_levels: { tank_1: null } });
      stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_levels, { tank_1: null, sump_1: 78 });
      const readings = stored.water_levels, times = stored.water_level_reported_at;
      await deviceService.handleHeartbeat(tank.deviceId, { ts: stamp(1800), msgId: 'water-heartbeat', online: true, rssi: -55, water_config_id, water_levels: { tank_1: 100 } });
      for (const [payload, metadata] of [
        [{ ts: stamp(1400), msgId: 'water-old', water_config_id, water_levels: { sump_1: 1 } }, {}],
        [{ ts: stamp(1900), msgId: 'water-partial', water_config_id, water_levels: { sump_1: 2 } }, {}],
        [{ ts: stamp(2000), msgId: 'water-retained', water_config_id, water_levels: { sump_1: 3 } }, { retained: true }],
        [{ ts: stamp(2100), msgId: 'water-duplicate', water_config_id, water_levels: { sump_1: 4 } }, { duplicate: true }],
        [{ ts: stamp(2200), msgId: 'water-invalid', water_config_id, water_levels: { tank_1: -1, sump_1: 101, tank_2: 25 } }, {}],
        [{ ts: stamp(2300), msgId: 'water-missing-calibration', water_levels: { tank_1: 25 } }, {}],
        [{ ts: stamp(2400), msgId: 'water-wrong-calibration', water_config_id: 'tnk1:tank_1=250', water_levels: { tank_1: 25 } }, {}],
      ]) await deviceService.handleTelemetryUpdate(tank.deviceId, payload, metadata);
      stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_levels, readings); assert.deepEqual(stored.water_level_reported_at, times);
      assert.ok(broadcasts.mock.calls.some(call => call.arguments[1].water_levels?.tank_1 === 35));
      assert.equal(broadcasts.mock.calls.filter(call => call.arguments[1].water_levels).length, 4);
    });

    await context.test('members can read and request scoped levels but only the owner can change tank settings', async () => {
      await fresh(tank.device.id);
      for (const user of [owner, viewer, controller]) {
        let response = await request(user, configPath(tank.device.id)); assert.equal(response.status, 200); const read = await response.json(); assert.deepEqual(read.config, config); assert.equal(read.water_config_id, water_config_id);
        response = await request(user, levelsPath(tank.device.id), {}); assert.equal(response.status, 200, await response.clone().text());
        const receipt = await response.json(); assert.equal(receipt.hardwareConfirmed, false); assert.equal(receipt.delivery, 'broker_accepted');
      }
      assert.equal(reads.mock.callCount(), 3);
      for (const user of [viewer, controller, outsider]) assert.equal((await request(user, configPath(tank.device.id), { config })).status, 404);
      assert.equal((await request(outsider, configPath(tank.device.id))).status, 404);
      assert.equal((await request(outsider, levelsPath(tank.device.id), {})).status, 404);
      assert.equal((await request(viewer, levelsPath(tank.device.id), { action: 'pump_on' })).status, 400);
      await db.query("UPDATE home_members SET room_ids='{}',device_ids='{}' WHERE home_id=$1 AND user_id=$2", [homeId, viewer]);
      assert.equal((await request(viewer, configPath(tank.device.id))).status, 404);
      assert.equal((await request(viewer, levelsPath(tank.device.id), {})).status, 404);
      assert.equal(reads.mock.callCount(), 3); assert.equal(configSends.mock.callCount(), 0); assert.equal(pumps.mock.callCount(), 0);
    });

    await context.test('accepted settings persist after broker receipt and changed geometry clears old level readings', async () => {
      await fresh(tank.device.id);
      let response = await request(owner, configPath(tank.device.id), { config }); assert.equal(response.status, 200, await response.clone().text());
      let receipt = await response.json(); assert.equal(receipt.hardwareConfirmed, false); assert.equal(receipt.delivery, 'broker_accepted'); assert.deepEqual((await readDevice(tank.device.id)).water_levels, { tank_1: null, sump_1: 78 });
      const beforeRename = await readDevice(tank.device.id), renamed = { ...config, vessels: config.vessels.map(v => ({ ...v, name: 'Renamed ' + v.name })) };
      response = await request(owner, configPath(tank.device.id), { config: renamed }); assert.equal(response.status, 200); assert.equal((await response.json()).water_config_id, water_config_id);
      const afterRename = await readDevice(tank.device.id); assert.deepEqual(afterRename.water_levels, beforeRename.water_levels); assert.deepEqual(afterRename.water_level_reported_at, beforeRename.water_level_reported_at);
      response = await request(owner, configPath(tank.device.id), { config }); assert.equal(response.status, 200);
      const changed = { version: 1, vessels: [{ ...config.vessels[0], height_cm: 250 }] };
      let release; const accepted = new Promise(resolve => { release = resolve; });
      configSends.mock.mockImplementation(async () => accepted);
      const beforeCalls = configSends.mock.callCount(), pending = request(owner, configPath(tank.device.id), { config: changed });
      for (let i = 0; i < 50 && configSends.mock.callCount() === beforeCalls; i++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(configSends.mock.callCount(), beforeCalls + 1);
      assert.deepEqual((await readDevice(tank.device.id)).water_tank_config, config, 'No persistence before broker acceptance');
      release(); response = await pending; assert.equal(response.status, 200); receipt = await response.json(); assert.deepEqual(receipt.config, changed); assert.equal(receipt.water_config_id, waterTankConfigId(changed));
      let stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_tank_config, changed); assert.deepEqual(stored.water_levels, {}); assert.deepEqual(stored.water_level_reported_at, {});
      assert.equal((await db.query('SELECT 1 FROM device_endpoints WHERE device_id=$1', [tank.deviceId])).rowCount, 2);
      const settingsEvent = broadcasts.mock.calls.at(-1).arguments[1]; assert.deepEqual(settingsEvent.water_tank_config, changed); assert.equal(settingsEvent.last_seen_at, undefined); assert.equal(settingsEvent.is_online, undefined);
      const lastSeen = stored.last_seen_at, beforeReports = broadcasts.mock.callCount();
      await deviceService.handleTelemetryUpdate(tank.deviceId, { ts: new Date().toISOString(), msgId: 'water-queued-old-calibration', water_config_id, water_levels: { tank_1: 99 } });
      stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_levels, {}); assert.deepEqual(stored.water_level_reported_at, {}); assert.deepEqual(stored.last_seen_at, lastSeen); assert.equal(broadcasts.mock.callCount(), beforeReports);
      await deviceService.handleTelemetryUpdate(tank.deviceId, { ts: new Date(Date.now() + 1).toISOString(), msgId: 'water-new-calibration', water_config_id: waterTankConfigId(changed), water_levels: { tank_1: 15 } });
      stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_levels, { tank_1: 15 }); assert.equal(broadcasts.mock.calls.at(-1).arguments[1].water_config_id, waterTankConfigId(changed));
      configSends.mock.mockImplementation(async () => { throw Error('Synthetic broker outage'); });
      response = await request(owner, configPath(tank.device.id), { config }); assert.equal(response.status, 503); receipt = await response.json(); assert.equal(receipt.hardwareConfirmed, false); assert.equal(receipt.brokerAccepted, false);
      stored = await readDevice(tank.device.id); assert.deepEqual(stored.water_tank_config, changed);
      const sent = configSends.mock.callCount(), readCount = reads.mock.callCount();
      for (const lastSeen of [null, '2000-01-01T00:00:00Z', '2099-01-01T00:00:00Z']) {
        await db.query('UPDATE devices SET last_seen_at=$2 WHERE id=$1', [tank.device.id, lastSeen]);
        assert.equal((await request(owner, configPath(tank.device.id), { config })).status, 409);
        assert.equal((await request(owner, levelsPath(tank.device.id), {})).status, 409);
      }
      assert.equal(configSends.mock.callCount(), sent); assert.equal(reads.mock.callCount(), readCount); assert.equal(pumps.mock.callCount(), 0);
    });
    await context.test('canonical tank measurement time controls freshness without changing other models', async () => {
      const response = await request(owner, '/devices/provision', { ...input, deviceId: 'tank-time-' + suffix, roomId: null });
      assert.equal(response.status, 201, await response.clone().text()); const timed = await response.json();
      const start = Date.now() - 2000, stamp = delta => new Date(start + delta).toISOString();
      const frame = (measured_at, msgId, extra = {}) => ({ measured_at, msgId, water_config_id, water_levels: { tank_1: 35 }, ...extra });
      await deviceService.handleTelemetryUpdate(timed.deviceId, frame(stamp(0), 'tank-time-valid', { ts: '2000-01-01T00:00:00Z' }));
      let stored = await readDevice(timed.device.id); assert.deepEqual(stored.water_levels, { tank_1: 35 }); assert.equal(Date.parse(stored.water_level_reported_at.tank_1), Date.parse(stamp(0)));
      const lastSeen = stored.last_seen_at, levels = stored.water_levels, times = stored.water_level_reported_at;
      for (const [payload, metadata] of [
        [frame('2000-01-01T00:00:00Z', 'tank-time-stale', { ts: new Date().toISOString() }), {}],
        [frame('2099-01-01T00:00:00Z', 'tank-time-future'), {}],
        [frame(stamp(100).replace(/Z$/, ''), 'tank-time-no-zone'), {}],
        [frame(null, 'tank-time-null'), {}],
        [frame(stamp(-100), 'tank-time-older'), {}],
        [frame(stamp(100), 'tank-time-valid'), {}],
        [frame(stamp(100), 'tank-time-retained'), { retained: true }],
        [frame(stamp(100), 'tank-time-duplicate'), { duplicate: true }],
      ]) await deviceService.handleTelemetryUpdate(timed.deviceId, payload, metadata);
      stored = await readDevice(timed.device.id); assert.deepEqual(stored.water_levels, levels); assert.deepEqual(stored.water_level_reported_at, times); assert.deepEqual(stored.last_seen_at, lastSeen);
      await deviceService.handleTelemetryUpdate(timed.deviceId, { measuredAt: stamp(250), msgId: 'tank-time-alias', water_config_id, water_levels: { tank_1: 78 } });
      stored = await readDevice(timed.device.id); assert.deepEqual(stored.water_levels, { tank_1: 78 }); assert.equal(Date.parse(stored.water_level_reported_at.tank_1), Date.parse(stamp(250)));

      const panelInput = { ...input, modelCode: 'TP4', deviceId: 'panel-time-' + suffix }; delete panelInput.waterTankConfig;
      const panelResponse = await request(owner, '/devices/provision', panelInput); assert.equal(panelResponse.status, 201); const panel = await panelResponse.json();
      await deviceService.handleTelemetryUpdate(panel.deviceId, { measured_at: '2000-01-01T00:00:00Z', switches: { '1': true }, water_config_id, water_levels: { tank_1: 99 } });
      const panelStored = await readDevice(panel.device.id); assert.equal(panelStored.switches['1'], true); assert.deepEqual(panelStored.water_levels, {});
      assert.equal(pumps.mock.callCount(), 0);
    });

    await context.test('the retained pairing route supplies the connection profile required by the new app', async () => {
      const { ENV } = await import('../dist/config/env.js');
      const originalUser = ENV.MQTT_DEVICE_USERNAME, originalPassword = ENV.MQTT_DEVICE_PASSWORD;
      ENV.MQTT_DEVICE_USERNAME = 'fixture-only'; ENV.MQTT_DEVICE_PASSWORD = 'fixture-only';
      try {
        const response = await request(owner, '/devices/home/' + homeId + '/pairing-config'); assert.equal(response.status, 200);
        const profile = await response.json(); assert.equal(profile.environment, process.env.APP_ENV || 'production');
        assert.equal(profile.apiBaseUrl, process.env.API_PUBLIC_BASE_URL || 'https://neurolinx.in/neuro-series/api');
        assert.equal(profile.mqttHost, ENV.MQTT_PUBLIC_HOST); assert.equal(profile.mqttPort, ENV.MQTT_PUBLIC_PORT);
        assert.equal(response.headers.get('cache-control'), 'no-store');
      } finally { ENV.MQTT_DEVICE_USERNAME = originalUser; ENV.MQTT_DEVICE_PASSWORD = originalPassword; }
    });
  } finally {
    server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve));
    if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await db.end();
  }
});
