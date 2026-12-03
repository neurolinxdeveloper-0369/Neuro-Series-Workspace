import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('provisioning retries retain one registration and require fresh connectivity without guessing Wi-Fi failure', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { initializeNotifications } = await import('../dist/modules/notifications/notification.controller.js');
  const { initializeHistory } = await import('../dist/modules/history/history.service.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  await initializeNotifications(); await initializeHistory();
  let sends = 0;
  for (const name of ['sendSwitchCommand', 'sendOtaCommand', 'sendSwitchDisplayConfig', 'sendDeviceDisplayConfig', 'createGatePulsePublisher']) context.mock.method(emqxService, name, () => { sends++; throw new Error('No hardware/provider calls in provisioning tests'); });
  const app = express(); app.use(express.json()); app.use('/devices', deviceRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(6).toString('hex'), users = [];
  let serial = 0;
  const request = (user, path, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + authService.generateToken(user) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const home = async owner => (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Provisioning fixture','House') RETURNING id", [owner])).rows[0].id;
  const room = async h => (await db.query("INSERT INTO rooms(home_id,name) VALUES($1,'Bedroom') RETURNING id", [h])).rows[0].id;
  const input = (h, extra = {}) => ({ homeId: h, deviceId: 'retry-' + suffix + '-' + ++serial, modelCode: 'TP4', mac4: 'ABCD', customName: 'Retry panel', wifiSsid: 'Fixture Wi-Fi', ...extra });
  const register = async (user, body) => { const response = await request(user, '/devices/provision', body); assert.equal(response.status, 201, await response.clone().text()); return response.json(); };
  const status = async (user, result) => request(user, '/devices/' + result.deviceId + '/pairing-status?after=' + encodeURIComponent(result.verificationFrom));
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [['owner', 'member', 'other'].map(role => 'provision-' + role + '-' + suffix + '@example.test')])).rows.map(row => row.id));
    const [owner, member, other] = users;

    await context.test('retry after an offline attempt changes no endpoint settings and never treats registration as Wi-Fi success', async () => {
      const h = await home(owner), r = await room(h), body = input(h, { roomId: r, wifiPassword: 'WrongPasswordFixture' });
      const first = await register(owner, body);
      assert.equal(first.device.is_online, false); assert.equal(first.device.last_seen_at, null); assert.equal(first.endpoints.length, 4);
      let response = await status(owner, first); assert.deepEqual(await response.json(), { online: false, lastSeenAt: null });
      const retry = await register(owner, { ...body, wifiPassword: 'CorrectedFixturePassword' });
      assert.equal(retry.device.id, first.device.id); assert.deepEqual(retry.endpoints.map(endpoint => endpoint.id), first.endpoints.map(endpoint => endpoint.id));
      assert.equal((await db.query('SELECT 1 FROM devices WHERE device_id=$1', [first.deviceId])).rowCount, 1);
      assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=$1', [h])).rowCount, 1);
      response = await status(owner, retry); const pending = await response.json(); assert.deepEqual(pending, { online: false, lastSeenAt: null });
      assert.equal(JSON.stringify([first, retry, pending]).includes('Password'), false); assert.equal(JSON.stringify(pending).toLowerCase().includes('wrong'), false);

      await db.query(`UPDATE device_endpoints SET name='Reading light',icon='custom-icon.png',is_favorite=true,
        state='{"status":"ON"}'::jsonb,display_config='{"color_on":"#123456","color_off":"#ABCDEF","brightness":31}'::jsonb WHERE id=$1`, [first.endpoints[0].id]);
      await db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp(),switches=$2::jsonb WHERE id=$1', [first.device.id, JSON.stringify({ 1: true })]);
      const saved = (await db.query('SELECT last_seen_at FROM devices WHERE id=$1', [first.device.id])).rows[0].last_seen_at;
      const again = await register(owner, { ...body, wifiPassword: 'CorrectedFixturePassword' });
      const endpoint = again.endpoints[0]; assert.equal(endpoint.name, 'Reading light'); assert.equal(endpoint.icon, 'custom-icon.png'); assert.equal(endpoint.is_favorite, true);
      assert.deepEqual(endpoint.state, { status: 'ON' }); assert.deepEqual(endpoint.display_config, { color_on: '#123456', color_off: '#ABCDEF', brightness: 31 });
      assert.equal(again.device.is_online, true); assert.equal(again.device.last_seen_at, saved.toISOString()); assert.deepEqual(again.device.switches, { 1: true });
      assert.equal((await (await status(owner, again)).json()).online, false);
      await db.query("UPDATE devices SET last_seen_at=$2::timestamptz+INTERVAL '1 millisecond' WHERE id=$1", [first.device.id, again.verificationFrom]);
      const online = await status(owner, again); assert.equal(online.headers.get('cache-control'), 'no-store'); assert.equal((await online.json()).online, true);
      await db.query('UPDATE devices SET room_id=NULL WHERE id=$1', [first.device.id]);
      const unassigned = await register(owner, { ...body, roomId: null });
      assert.equal(unassigned.device.room_id, null);
      assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=$1', [h])).rowCount, 1, 'an existing unassigned registration must not create a default room on retry');
    });

    await context.test('simultaneous retries and new devices share one default room and retain one row per device ID', async () => {
      const h = await home(owner), body = input(h);
      const results = await Promise.all(Array.from({ length: 5 }, () => register(owner, body)));
      assert.equal(new Set(results.map(result => result.device.id)).size, 1);
      assert.equal(new Set(results.flatMap(result => result.endpoints.map(endpoint => endpoint.id))).size, 4);
      await Promise.all([register(owner, input(h)), register(owner, input(h))]);
      assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=$1', [h])).rowCount, 1);
      assert.equal((await db.query('SELECT 1 FROM devices WHERE home_id=$1', [h])).rowCount, 3);
    });

    await context.test('model and location conflicts preserve the original registration and roll back new default rooms', async () => {
      const h = await home(owner), another = await home(owner), foreign = await home(other), body = input(h), registered = await register(owner, body);
      for (const [user, change, code] of [[owner, { modelCode: 'TP8' }, 'DEVICE_MODEL_CONFLICT'], [owner, { homeId: another }, 'DEVICE_REGISTRATION_CONFLICT'], [other, { homeId: foreign }, 'DEVICE_REGISTRATION_CONFLICT']]) {
        const response = await request(user, '/devices/provision', { ...body, ...change }); assert.equal(response.status, 409); assert.equal((await response.json()).code, code);
      }
      const current = (await db.query('SELECT id,home_id,model_code FROM devices WHERE device_id=$1', [registered.deviceId])).rows[0];
      assert.deepEqual(current, { id: registered.device.id, home_id: h, model_code: 'TP4' });
      assert.equal((await db.query('SELECT 1 FROM device_endpoints WHERE device_id=$1', [registered.deviceId])).rowCount, 4);
      assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=ANY($1::uuid[])', [[another, foreign]])).rowCount, 0);
    });

    await context.test('strict typed inputs and owner/room scope reject invalid requests before registration', async () => {
      const h = await home(owner), foreign = await home(other), foreignRoom = await room(foreign), body = input(h);
      await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'control')", [h, member]);
      for (const patch of [{ deviceId: { id: 'wrong' } }, { deviceId: 'bad/id' }, { deviceId: 'valid-id\n' }, { deviceId: 'a'.repeat(65) }, { customName: [] }, { customName: ' ' }, { customName: 'bad\nname' }, { homeId: h + '\n' }, { roomId: {} }, { modelCode: 'UNKNOWN' }, { modelCode: ['TP4'] }, { mac4: 1234 }, { mac4: 'TOOLONG' }, { wifiSsid: [] }, { wifiSsid: 'x'.repeat(33) }, { wifiPassword: ['password'] }, { ipAddress: 'not-an-address' }, { extra: true }]) {
        const response = await request(owner, '/devices/provision', { ...body, ...patch }); assert.equal(response.status, 400, JSON.stringify(patch)); assert.equal((await response.json()).code, 'INVALID_PROVISIONING_INPUT');
      }
      for (const user of [member, other]) { const response = await request(user, '/devices/provision', body); assert.equal(response.status, 404); assert.equal((await response.json()).code, 'LOCATION_NOT_FOUND'); }
      const response = await request(owner, '/devices/provision', { ...body, roomId: foreignRoom }); assert.equal(response.status, 404); assert.equal((await response.json()).code, 'ROOM_NOT_FOUND');
      assert.equal((await db.query('SELECT 1 FROM devices WHERE home_id=$1', [h])).rowCount, 0); assert.equal((await db.query('SELECT 1 FROM rooms WHERE home_id=$1', [h])).rowCount, 0);
    });

    await context.test('verification cutoff follows the registration lock wait and rejects earlier fresh telemetry', async () => {
      const h = await home(owner), body = input(h), first = await register(owner, body), client = await db.connect();
      let pending;
      try {
        await db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE id=$1', [first.device.id]);
        await client.query('BEGIN'); await client.query('SELECT id FROM homes WHERE id=$1 FOR UPDATE', [h]);
        pending = register(owner, body);
        const deadline = Date.now() + 2000; let waiting = false;
        while (!waiting && Date.now() < deadline) {
          waiting = Boolean((await db.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT id FROM homes WHERE id=%' LIMIT 1")).rowCount);
          if (!waiting) await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.equal(waiting, true, 'registration must actually wait for the held home lock');
        await db.query({ text: 'UPDATE devices SET last_seen_at=clock_timestamp() WHERE id=$1', values: [first.device.id], query_timeout: 2000 });
        await client.query('COMMIT');
        const retry = await pending; assert.equal((await (await status(owner, retry)).json()).online, false);
        assert.equal((await db.query('SELECT is_online FROM devices WHERE id=$1', [first.device.id])).rows[0].is_online, true);
      } finally { await client.query('ROLLBACK'); client.release(); if (pending) await pending; }
    });

    await context.test('database failures stay recoverable without SQL details or false offline results', async child => {
      const h = await home(owner), body = input(h), registered = await register(owner, body), originalConnect = db.connect.bind(db), client = await originalConnect();
      let released = false;
      const connection = child.mock.method(db, 'connect', async () => ({ query: async sql => {
        if (sql === 'ROLLBACK') return { rows: [] }; throw new Error('PRIVATE DB HOST AND SQL');
      }, release: () => { released = true; client.release(); } }));
      try { await assert.rejects(deviceService.provisionDevice(body, owner), error => error.status === 503 && error.code === 'PROVISIONING_UNAVAILABLE' && !error.message.includes('PRIVATE')); }
      finally { connection.mock.restore(); if (!released) client.release(); }
      const query = db.query;
      child.mock.method(db, 'query', function (sql, ...args) {
        if (typeof sql === 'string' && sql.includes('AS online, last_seen_at')) throw new Error('PRIVATE DB HOST AND SQL');
        return query.call(db, sql, ...args);
      });
      const response = await status(owner, registered); assert.equal(response.status, 503); const data = await response.json();
      assert.equal(data.code, 'PAIRING_STATUS_UNAVAILABLE'); assert.equal(data.online, undefined); assert.equal(JSON.stringify(data).includes('PRIVATE'), false);
    });
    assert.equal(sends, 0);
  } finally {
    if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await new Promise(resolve => server.close(resolve)); await db.end();
  }
});
