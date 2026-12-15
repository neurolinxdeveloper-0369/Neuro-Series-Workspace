import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('hardware sources are truthful and replay-safe; notification actions remain private and device-scoped', {
  skip: !process.env.NEURO_TEST_DATABASE_URL,
}, async context => {
  const target = new URL(process.env.NEURO_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname), 'Only a disposable local fixture database is allowed');
  process.env.DATABASE_URL = target.href; process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { initializeNotifications, notificationRouter } = await import('../dist/modules/notifications/notification.controller.js');
  const { initializeHistory } = await import('../dist/modules/history/history.service.js');
  const { persistDeviceReport } = await import('../dist/modules/devices/telemetry-ingest.js');
  const { socketManager } = await import('../dist/modules/websocket/socket.server.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  await initializeNotifications(); await initializeHistory();
  context.mock.method(socketManager, 'broadcastDeviceUpdate', () => {});
  const app = express(); app.use(express.json()); app.use('/notifications', notificationRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(5).toString('hex');
  const users = (await db.query("INSERT INTO users(email,full_name) SELECT email,'Notification fixture' FROM unnest($1::text[]) email RETURNING id",
    [['owner', 'member', 'other'].map(role => 'notice-' + role + '-' + suffix + '@example.test')])).rows.map(row => row.id);
  const [owner, member, other] = users;
  const home = (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Source fixture','House') RETURNING id", [owner])).rows[0].id;
  const devices = [];
  const device = async (model = 'TP8') => {
    const row = (await db.query("INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at) VALUES($1,$2,'ABCD',$3,'Fixture panel','Fixture',true,NOW()) RETURNING *",
      [home, 'notice-' + suffix + '-' + devices.length, model])).rows[0]; devices.push(row); return row;
  };
  const stored = async d => (await db.query('SELECT * FROM devices WHERE id=$1', [d.id])).rows[0];
  const notices = async d => (await db.query("SELECT * FROM device_notifications WHERE device_id=$1 AND kind='relay' ORDER BY id", [d.id])).rows;
  const report = (d, state, source, extra = {}, metadata = {}) => persistDeviceReport(d.device_id,
    { switches: { '1': state }, lastEvent: { relay: 1, state, source }, ...extra }, 'telemetry', metadata);
  const request = (user, path = '', method = 'GET', body) => fetch(base + '/notifications' + path, {
    method, headers: { Authorization: 'Bearer ' + authService.generateToken(user), 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    await context.test('all supported source values persist verbatim and APP never claims voice', async () => {
      const d = await device();
      for (const [index, source] of ['TOUCH', 'RELAY_IR', 'TOUCH_IR', 'APP', 'BOOT', 'OTHER'].entries())
        await report(d, index % 2 === 0, source);
      const rows = await notices(d);
      assert.deepEqual(rows.map(row => row.event_source), ['TOUCH', 'RELAY_IR', 'TOUCH_IR', 'APP', 'BOOT', 'OTHER']);
      assert.ok(rows.every(row => row.relay === 1 && typeof row.state === 'boolean'));
      assert.match(rows[3].detail, /App \/ connected service/); assert.doesNotMatch(rows[3].detail, /Alexa|voice/i);
      assert.deepEqual((await stored(d)).last_event, { relay: 1, state: false, source: 'OTHER' });
    });
    await context.test('repeated legacy snapshots, heartbeat, retained/DUP/stale/future packets and invalid sources produce no extra notices', async () => {
      const d = await device(); await report(d, true, 'RELAY_IR');
      for (let index = 0; index < 3; index++) await report(d, true, 'RELAY_IR');
      await persistDeviceReport(d.device_id, { online: true, lastEvent: { relay: 1, state: false, source: 'TOUCH' } }, 'heartbeat');
      for (const metadata of [{ retained: true }, { duplicate: true }]) await report(d, false, 'TOUCH', {}, metadata);
      for (const ts of [new Date(Date.now() - 60000).toISOString(), new Date(Date.now() + 60000).toISOString()]) await report(d, false, 'TOUCH', { ts });
      await report(d, false, 'VOICE');
      await report(d, true, 'TOUCH', { lastEvent: { relay: 1, state: false, source: 'TOUCH' } });
      await report(d, false, 'TOUCH', { lastEvent: { relay: 9, state: false, source: 'TOUCH' }, switches: { '9': false } });
      assert.equal((await notices(d)).length, 1);
      assert.deepEqual((await stored(d)).last_event, { relay: 1, state: true, source: 'RELAY_IR' });
    });
    await context.test('durable message IDs suppress source replay after the bounded transport cache rolls over', async () => {
      const d = await device(); await report(d, true, 'TOUCH', { msgId: 'first-source' });
      await report(d, false, 'APP', { msgId: 'second-source' });
      for (let index = 0; index < 130; index++) await persistDeviceReport(d.device_id, { online: true, msgId: 'filler-' + index }, 'telemetry');
      const before = await stored(d);
      await report(d, true, 'TOUCH', { msgId: 'first-source' });
      assert.equal((await notices(d)).length, 2);
      assert.deepEqual(await stored(d), before);
    });
    await context.test('source timestamp ordering and concurrent snapshots generate one transition', async () => {
      const d = await device(), ts = new Date(Date.now() - 1000).toISOString();
      await Promise.all([report(d, true, 'TOUCH_IR', { ts }), report(d, true, 'TOUCH_IR', { ts })]);
      await report(d, false, 'APP', { ts: new Date(Date.now() - 4000).toISOString() });
      assert.equal((await notices(d)).length, 1); assert.equal((await stored(d)).switches['1'], true);
    });
    await context.test('legacy default and relay opt-in preserve scoped read-all, clear, later events and durable deduplication', async () => {
      const d = await device(), hidden = await device();
      await report(d, true, 'TOUCH', { msgId: 'scope-first' }); await report(hidden, true, 'APP');
      await db.query('INSERT INTO home_members(home_id,user_id,role,device_ids) VALUES($1,$2,\'view\',$3::uuid[])', [home, member, [d.id]]);
      const first = (await notices(d))[0];
      const legacy = (await db.query(`INSERT INTO device_notifications(home_id,device_id,device_name,kind)
        SELECT $1,$2,'Fixture panel',kind FROM unnest($3::text[]) kind RETURNING *`,
        [home, d.id, ['offline', 'online', 'alert']])).rows;
      const hiddenLegacy = (await db.query(`INSERT INTO device_notifications(home_id,device_id,device_name,kind)
        VALUES($1,$2,'Hidden fixture','alert') RETURNING id`, [home, hidden.id])).rows[0];
      const accessibleIds = [first.id, ...legacy.map(row => row.id)];
      const cutoff = accessibleIds.reduce((max, id) => BigInt(id) > BigInt(max) ? id : max);
      const feed = await request(member); assert.equal(feed.headers.get('cache-control'), 'no-store');
      const defaultVisible = (await feed.json()).notifications;
      assert.deepEqual(defaultVisible.map(row => row.id).sort(), legacy.map(row => row.id).sort());
      assert.ok(defaultVisible.every(row => ['offline', 'online', 'alert'].includes(row.kind)));
      assert.ok(defaultVisible.every(row => row.event_source === null && row.relay === null && row.state === null));
      for (const query of ['?include=unknown', '?include=RELAY', '?include=relay&include=other']) {
        assert.deepEqual((await (await request(member, query)).json()).notifications.map(row => row.id).sort(), legacy.map(row => row.id).sort());
      }
      const visible = (await (await request(member, '?include=relay')).json()).notifications;
      assert.deepEqual(visible.map(row => row.id).sort(), accessibleIds.sort());
      const relay = visible.find(row => row.id === first.id);
      assert.equal(relay.kind, 'relay'); assert.equal(relay.event_source, 'TOUCH'); assert.equal(relay.relay, 1); assert.equal(relay.state, true);
      assert.deepEqual((await (await request(other, '?include=relay')).json()).notifications, []);
      for (let attempt = 0; attempt < 2; attempt++) {
        const singleRead = await request(member, '/read', 'POST', { ids: [first.id] });
        assert.equal(singleRead.status, 200); assert.deepEqual(await singleRead.json(), { success: true });
      }
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE user_id=$1 AND notification_id=$2', [member, first.id])).rowCount, 1);
      const afterSingleRead = (await (await request(member, '?include=relay')).json()).notifications;
      assert.equal(afterSingleRead.find(row => row.id === first.id).read, true);
      assert.ok(afterSingleRead.filter(row => row.id !== first.id).every(row => !row.read));
      assert.ok((await (await request(owner, '?include=relay')).json()).notifications.every(row => !row.read));
      const read = await request(member, '/read-all', 'POST'); assert.equal(read.status, 200);
      assert.deepEqual(await read.json(), { success: true, readThroughId: cutoff });
      assert.ok((await (await request(member)).json()).notifications.every(row => row.read));
      assert.ok((await (await request(member, '?include=relay')).json()).notifications.every(row => row.read));
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE user_id=$1 AND notification_id=ANY($2::bigint[])',
        [member, accessibleIds])).rowCount, accessibleIds.length);
      assert.ok((await (await request(owner, '?include=relay')).json()).notifications.every(row => !row.read));
      const cleared = await request(member, '', 'DELETE'); assert.equal(cleared.status, 200);
      assert.deepEqual(await cleared.json(), { success: true, clearedThroughId: cutoff });
      assert.deepEqual((await (await request(member)).json()).notifications, []);
      assert.deepEqual((await (await request(member, '?include=relay')).json()).notifications, []);
      assert.equal((await db.query('SELECT 1 FROM device_notifications WHERE id=$1', [first.id])).rowCount, 1);
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE user_id=$1 AND notification_id=ANY($2::bigint[])',
        [member, [...(await notices(hidden)).map(row => row.id), hiddenLegacy.id]])).rowCount, 0);
      const forbidden = await request(other, '', 'DELETE'); assert.deepEqual(await forbidden.json(), { success: true, clearedThroughId: null });
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE user_id=$1', [other])).rowCount, 0);
      await report(d, false, 'RELAY_IR', { msgId: 'scope-second' });
      assert.deepEqual((await (await request(member)).json()).notifications, []);
      const newer = (await (await request(member, '?include=relay')).json()).notifications;
      assert.equal(newer.length, 1); assert.equal(newer[0].read, false); assert.ok(BigInt(newer[0].id) > BigInt(cutoff));
      await report(d, true, 'TOUCH', { msgId: 'scope-first' }); // clear retains event deduplication
      assert.equal((await notices(d)).length, 2);
      assert.ok((await (await request(owner, '?include=relay')).json()).notifications.some(row => row.id === first.id));
      assert.equal((await request(member, '/read', 'POST', { ids: [(await notices(hidden))[0].id] })).status, 200);
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE user_id=$1 AND notification_id=$2', [member, (await notices(hidden))[0].id])).rowCount, 0);
    });
    await context.test('bulk actions persist beyond the visible page and thirty-day window without changing another account', async () => {
      const d = await device();
      const rows = (await db.query(`INSERT INTO device_notifications(home_id,device_id,device_name,kind,created_at)
        SELECT $1,$2,'Paged fixture','alert',NOW() - CASE WHEN n=1 THEN INTERVAL '40 days' ELSE INTERVAL '0 days' END
        FROM generate_series(1,61) n RETURNING id`, [home, d.id])).rows;
      const ids = rows.map(row => row.id);
      assert.equal((await (await request(owner)).json()).notifications.length, 50);
      const memberBefore = (await (await request(member, '?include=relay')).json()).notifications;
      const marked = await request(owner, '/read-all', 'POST'); assert.equal(marked.status, 200);
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE user_id=$1 AND notification_id=ANY($2::bigint[])', [owner, ids])).rowCount, 61);
      assert.deepEqual((await (await request(member, '?include=relay')).json()).notifications, memberBefore);
      const cleared = await request(owner, '', 'DELETE'); assert.equal(cleared.status, 200);
      assert.deepEqual((await (await request(owner)).json()).notifications, []);
      assert.deepEqual((await (await request(owner, '?include=relay')).json()).notifications, []);
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE user_id=$1 AND dismissed AND notification_id=ANY($2::bigint[])', [owner, ids])).rowCount, 61);
      assert.equal((await db.query('SELECT 1 FROM device_notifications WHERE id=ANY($1::bigint[])', [ids])).rowCount, 61);
      assert.deepEqual((await (await request(member, '?include=relay')).json()).notifications, memberBefore);
      const later = (await db.query(`INSERT INTO device_notifications(home_id,device_id,device_name,kind)
        VALUES($1,$2,'Later fixture','alert') RETURNING id`, [home, d.id])).rows[0];
      const refreshed = (await (await request(owner)).json()).notifications;
      assert.equal(refreshed.length, 1); assert.equal(refreshed[0].id, later.id); assert.equal(refreshed[0].read, false);
      assert.equal((await request(owner, '/read-all', 'POST')).status, 200);
      assert.equal((await (await request(owner)).json()).notifications[0].read, true);
    });
  } finally {
    await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await new Promise(resolve => server.close(resolve)); await db.end();
  }
});
