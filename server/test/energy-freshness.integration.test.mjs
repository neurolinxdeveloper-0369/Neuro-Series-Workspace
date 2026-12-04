import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('energy, history and alerts reject replay evidence and retain truthful report times', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  const target = new URL(process.env.NEURO_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname), 'Only a local fixture database is allowed');
  process.env.DATABASE_URL = target.href; process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { routineService } = await import('../dist/modules/routines/routine.service.js');
  const { initializeNotifications, notificationRouter } = await import('../dist/modules/notifications/notification.controller.js');
  const { initializeHistory } = await import('../dist/modules/history/history.service.js');
  const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { socketManager } = await import('../dist/modules/websocket/socket.server.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  await routineService.ensureTableExists(); await initializeNotifications(); await initializeHistory();
  const broadcasts = context.mock.method(socketManager, 'broadcastDeviceUpdate', () => {});
  const app = express(); app.use(express.json()); app.use('/devices', deviceRouter); app.use('/notifications', notificationRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(5).toString('hex');
  const owner = (await db.query("INSERT INTO users(email,full_name) VALUES($1,'Energy fixture') RETURNING id", ['energy-' + suffix + '@example.test'])).rows[0].id;
  const home = (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Energy fixture','House') RETURNING id", [owner])).rows[0].id;
  let count = 0;
  const device = async () => (await db.query("INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid) VALUES($1,$2,'ABCD','EMS1','Fixture meter','Fixture') RETURNING *", [home, 'energy-' + suffix + '-' + ++count])).rows[0];
  const stored = async d => (await db.query('SELECT * FROM devices WHERE id=$1', [d.id])).rows[0];
  const total = async d => Number((await db.query('SELECT COALESCE(SUM(kwh),0) AS kwh FROM energy_usage WHERE device_id=$1', [d.id])).rows[0].kwh);
  const reports = async d => Number((await db.query('SELECT COUNT(*) AS count FROM device_activity WHERE device_id=$1', [d.id])).rows[0].count);
  const alerts = async d => Number((await db.query('SELECT COUNT(*) AS count FROM device_notifications WHERE device_id=$1', [d.id])).rows[0].count);
  const request = (path, method = 'GET', body) => fetch(base + path, { method, headers: { Authorization: 'Bearer ' + authService.generateToken(owner), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    await context.test('retained, DUP, stale/future and malformed frames have no liveness/history/alert effects', async () => {
      const d = await device(), before = await stored(d), notifications = await alerts(d), broadcastCount = broadcasts.mock.callCount();
      for (const [data, metadata] of [
        [{ energy_kwh: 200, relay: true, online: true }, { retained: true }],
        [{ energy_kwh: 200, relay: true }, { duplicate: true }],
        [{ energy_kwh: 200, ts: new Date(Date.now() - 30000).toISOString() }, {}],
        [{ energy_kwh: 200, ts: new Date(Date.now() + 60000).toISOString() }, {}],
        [{ energy_kwh: 200, ts: 'invalid' }, {}], [{ online: 'true' }, {}],
        [{ power: NaN, energy_kwh: Infinity }, {}], [{ password: 'must-not-be-persisted' }, {}],
      ]) await deviceService.handleTelemetryUpdate(d.device_id, data, metadata);
      await deviceService.handleHeartbeat(d.device_id, { online: true }, { retained: true });
      assert.deepEqual(await stored(d), before); assert.equal(await reports(d), 0); assert.equal(await total(d), 0);
      assert.equal(await alerts(d), notifications); assert.equal(broadcasts.mock.callCount(), broadcastCount);
    });
    await context.test('bounded durable message IDs suppress an earlier frame after newer readings', async () => {
      const d = await device();
      await deviceService.handleTelemetryUpdate(d.device_id, { msgId: 'first', energy_kwh: 10, relay: false });
      await deviceService.handleTelemetryUpdate(d.device_id, { msgId: 'second', energy_kwh: 11, relay: true });
      const before = await stored(d), history = await reports(d), notifications = await alerts(d);
      await deviceService.handleTelemetryUpdate(d.device_id, { msgId: 'first', energy_kwh: 10, relay: false });
      assert.deepEqual(await stored(d), before); assert.equal(await reports(d), history); assert.equal(await alerts(d), notifications); assert.equal(await total(d), 1);
      assert.deepEqual(before.telemetry_recent_ids, ['telemetry:first', 'telemetry:second']);
    });
    await context.test('timestamp ordering survives concurrent reports and never acknowledges an earlier command event', async () => {
      const d = await device(), older = new Date(Date.now() - 4000).toISOString(), newer = new Date(Date.now() - 1000).toISOString();
      await deviceService.handleTelemetryUpdate(d.device_id, { ts: older, energy_kwh: 10, relay: false });
      await deviceService.handleTelemetryUpdate(d.device_id, { ts: newer, energy_kwh: 11, relay: true });
      const before = await stored(d), oldHistory = await reports(d);
      await Promise.all([deviceService.handleTelemetryUpdate(d.device_id, { ts: older, energy_kwh: 10, relay: false }), deviceService.handleTelemetryUpdate(d.device_id, { ts: newer, energy_kwh: 11, relay: true })]);
      assert.deepEqual(await stored(d), before); assert.equal(await reports(d), oldHistory); assert.equal(await total(d), 1);
      const command = (await db.query("INSERT INTO device_activity(device_id,channel,target,status) VALUES($1,1,true,'sent') RETURNING id", [d.id])).rows[0];
      const event = new Date(Date.now() - 500).toISOString();
      await deviceService.handleTelemetryUpdate(d.device_id, { ts: event, relay: true });
      assert.equal((await db.query('SELECT observed_at FROM device_activity WHERE id=$1', [command.id])).rows[0].observed_at, null);
    });
    await context.test('legacy counter rollback and replayed rise cannot double count; newer timestamped reset can establish a baseline', async () => {
      const d = await device();
      for (const value of [10, 11, 2, 10, 11, 12]) await deviceService.handleTelemetryUpdate(d.device_id, { energy_kwh: value });
      assert.equal(await total(d), 2); assert.equal(Number((await stored(d)).energy_counter_baseline), 12);
      await deviceService.handleTelemetryUpdate(d.device_id, { ts: new Date(Date.now() + 100).toISOString(), energy_kwh: 0 });
      await deviceService.handleTelemetryUpdate(d.device_id, { ts: new Date(Date.now() + 200).toISOString(), energy_kwh: 0.5 });
      assert.equal(await total(d), 2.5); assert.equal((await stored(d)).energy_time_verified, true);
    });
    await context.test('a pre-command frame with a slightly future device clock cannot acknowledge a later command', async () => {
      const d = await device();
      const lock = await db.connect(); await lock.query('BEGIN'); await lock.query('SELECT id FROM devices WHERE id=$1 FOR NO KEY UPDATE', [d.id]);
      const receivedAt = new Date(Date.now() - 10).toISOString();
      const ingest = deviceService.handleTelemetryUpdate(d.device_id, { relay: true, ts: new Date(Date.now() + 4000).toISOString() }, { receivedAt });
      const command = (await db.query("INSERT INTO device_activity(device_id,channel,target,status) VALUES($1,1,true,'sent') RETURNING id", [d.id])).rows[0];
      await lock.query('COMMIT'); lock.release(); await ingest;
      assert.equal((await db.query('SELECT observed_at FROM device_activity WHERE id=$1', [command.id])).rows[0].observed_at, null);
      assert.ok(Date.parse((await stored(d)).switch_reported_at['1']) <= Date.parse(receivedAt));
    });
    await context.test('Wh-only finite readings contribute kWh and arbitrary payloads are never persisted', async () => {
      const d = await device();
      await deviceService.handleTelemetryUpdate(d.device_id, { energy_wh: 10000, password: 'not-stored' });
      await deviceService.handleTelemetryUpdate(d.device_id, { energy_wh: 10250, power: 150 });
      assert.equal(await total(d), 0.25); assert.doesNotMatch(JSON.stringify((await stored(d)).energy_data), /password|not-stored/);
      const row = await stored(d); assert.equal(row.energy_time_verified, false); assert.ok(row.energy_reported_at);
    });
    await context.test('distinct legacy messages in the same millisecond retain every counter delta', async () => {
      const d = await device(), metadata = { receivedAt: new Date().toISOString() };
      for (const value of [10, 11, 12]) await deviceService.handleTelemetryUpdate(d.device_id, { energy_kwh: value, msgId: 'same-ms-' + value }, metadata);
      assert.equal(await total(d), 2);
      assert.equal(Number((await db.query('SELECT SUM(samples) AS samples FROM energy_usage WHERE device_id=$1', [d.id])).rows[0].samples), 3);
    });
    await context.test('live heartbeat does not refresh energy samples and the API distinguishes last report from fetch time', async () => {
      const d = await device(); await deviceService.handleTelemetryUpdate(d.device_id, { energy_kwh: 20 });
      const reportAt = (await stored(d)).energy_reported_at;
      await deviceService.handleHeartbeat(d.device_id, { online: true, rssi: -40 });
      assert.deepEqual((await stored(d)).energy_reported_at, reportAt);
      const response = await request('/devices/' + d.device_id + '/energy?period=month'); assert.equal(response.status, 200); const result = await response.json();
      assert.equal(result.lastReportedAt, reportAt.toISOString()); assert.equal(result.sourceTimeVerified, false); assert.ok(result.refreshedAt);
      assert.equal(result.periods.length, 1); assert.equal(result.periods[0].samples, 1); assert.equal(result.periods[0].timestampedSamples, 0);
    });
    await context.test('a newer heartbeat does not discard valid second-precision meter samples or lend them fresh command evidence', async () => {
      const d = await device(), earlier = Math.floor(Date.now() / 1000) - 3;
      await deviceService.handleTelemetryUpdate(d.device_id, { energy_kwh: 10, ts: earlier, relay: false });
      await deviceService.handleHeartbeat(d.device_id, { online: false, rssi: -40 });
      const heartbeat = await stored(d);
      const command = (await db.query("INSERT INTO device_activity(device_id,channel,target,status) VALUES($1,1,true,'sent') RETURNING id", [d.id])).rows[0];
      await deviceService.handleTelemetryUpdate(d.device_id, { energy_kwh: 11, relay: true, ts: Math.floor(Date.now() / 1000) - 1 });
      const after = await stored(d); assert.equal(await total(d), 1); assert.equal(after.is_online, false);
      assert.deepEqual(after.last_seen_at, heartbeat.last_seen_at); assert.equal(Number(after.energy_kwh), 11);
      assert.equal((await db.query('SELECT observed_at FROM device_activity WHERE id=$1', [command.id])).rows[0].observed_at, null);
    });
    await context.test('source-time energy day boundaries use IST, not insertion day', async () => {
      const d = await device();
      await db.query("UPDATE devices SET energy_kwh=1,energy_counter_baseline=1,energy_reported_at='2026-01-01T18:29:59Z',energy_time_verified=true WHERE id=$1", [d.id]);
      await db.query("UPDATE devices SET energy_kwh=2,energy_counter_baseline=2,energy_reported_at='2026-01-01T18:30:01Z' WHERE id=$1", [d.id]);
      const rows = (await db.query("SELECT day::text,kwh::float FROM energy_usage WHERE device_id=$1 ORDER BY day", [d.id])).rows;
      assert.deepEqual(rows, [{ day: '2026-01-01', kwh: 0 }, { day: '2026-01-02', kwh: 1 }]);
    });
    await context.test('19-digit BIGINT notification IDs can be read without unsafe number conversion', async () => {
      const d = await device(), id = '9000000000000000001';
      await db.query("INSERT INTO device_notifications(id,home_id,device_id,device_name,kind) VALUES($1,$2,$3,'Large ID fixture','alert')", [id, home, d.id]);
      const response = await request('/notifications/read', 'POST', { ids: [id] }); assert.equal(response.status, 200);
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE user_id=$1 AND notification_id=$2', [owner, id])).rowCount, 1);
      assert.equal((await request('/notifications/read', 'POST', { ids: ['9223372036854775808'] })).status, 400);
    });
  } finally { await db.query('DELETE FROM users WHERE id=$1', [owner]); await new Promise(resolve => server.close(resolve)); await db.end(); }
});
