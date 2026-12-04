import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('manual scenes report per-switch broker outcomes and deduplicate durable requests without changing schedules', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL; process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { routineService } = await import('../dist/modules/routines/routine.service.js');
  const { routineRouter } = await import('../dist/modules/routines/routine.controller.js');
  const { initializeNotifications } = await import('../dist/modules/notifications/notification.controller.js');
  const { initializeHistory, markObserved } = await import('../dist/modules/history/history.service.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  await routineService.ensureTableExists(); await initializeNotifications(); await initializeHistory();
  assert.ok((await db.query("SELECT to_regclass('routine_manual_runs') AS name")).rows[0].name, 'startup migration creates durable manual-run storage');
  const app = express(); app.use(express.json()); app.use('/routines', routineRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, users = [], suffix = randomBytes(6).toString('hex'); let serial = 0;
  const publish = context.mock.method(emqxService, 'sendSwitchCommand', async () => {});
  const request = (user, scene, requestId = randomUUID()) => fetch(base + '/routines/' + scene + '/run', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer ' + authService.generateToken(user) } : {}) }, body: JSON.stringify({ requestId }) });
  const home = async owner => (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Scene fixture','House') RETURNING id", [owner])).rows[0].id;
  const device = async (h, online = true) => {
    const d = (await db.query("INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at) VALUES($1,$2,'ABCD','TP4','Panel','Fixture',$3,clock_timestamp()) RETURNING *", [h, 'scene-' + suffix + '-' + ++serial, online])).rows[0];
    await db.query("INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) VALUES($1,1,'Switch 1','RELAY'),($1,2,'Switch 2','RELAY')", [d.device_id]); return d;
  };
  const action = (id, channel = 1, targetState = true) => ({ deviceId: id, deviceName: 'Panel', channel, switchName: 'Light', targetState });
  const scene = async (user, h, actions, extra = {}) => (await db.query("INSERT INTO routines(user_id,home_id,name,type,is_active,actions) VALUES($1,$2,'Scene fixture',$3,$4,$5::jsonb) RETURNING *", [user, h, extra.type ?? 'scene', extra.active ?? true, JSON.stringify(actions)])).rows[0];
  const result = async response => { assert.equal(response.status, 200, await response.clone().text()); return response.json(); };
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [['owner', 'viewer', 'controller', 'other'].map(role => 'scene-' + role + '-' + suffix + '@example.test')])).rows.map(row => row.id));
    const [owner, viewer, controller, other] = users;
    const h = await home(owner), otherHome = await home(other);
    await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'view'),($1,$3,'control')", [h, viewer, controller]);

    await context.test('a paused single-device scene reports the requested switch without claiming physical acknowledgement', async () => {
      const d = await device(h), s = await scene(owner, h, [action(d.device_id, 2, false)], { active: false }), requestId = randomUUID();
      const run = await result(await request(owner, s.id, requestId));
      assert.equal(run.success, true); assert.equal(run.outcome, 'sent'); assert.equal(run.executedActions, 1); assert.equal(run.failedActions, 0); assert.equal(run.requestId, requestId);
      assert.equal(run.hardwareConfirmed, false); assert.equal(run.historySaved, true); assert.equal(run.results.length, 1);
      assert.deepEqual(run.results[0], { index: 0, deviceId: d.device_id, device: 'Panel', channel: 2, switchName: 'Light', target: 'off', sent: true, delivery: 'broker_accepted', hardwareConfirmed: false });
      const history = (await db.query('SELECT results FROM routine_history WHERE id=$1', [run.runId])).rows[0]; assert.deepEqual(history.results, run.results);
      assert.equal((await db.query('SELECT observed_at FROM device_activity WHERE run_id=$1', [run.runId])).rows[0].observed_at, null);
    });

    await context.test('mixed online/offline and inaccessible actions retain their individual targets and safe outcomes', async () => {
      const a = await device(h), b = await device(h, false), foreign = await device(otherHome);
      const s = await scene(owner, h, [action(a.id), action(b.device_id, 2, false), action(foreign.id)]);
      const before = publish.mock.calls.length, run = await result(await request(owner, s.id));
      assert.equal(run.outcome, 'partial'); assert.equal(run.success, false); assert.equal(run.executedActions, 1); assert.equal(run.failedActions, 2);
      assert.deepEqual(run.results.map(row => row.delivery), ['broker_accepted', 'not_sent', 'not_sent']);
      assert.deepEqual(run.results.map(row => row.target), ['on', 'off', 'on']);
      assert.deepEqual(run.results.slice(1).map(row => row.code), ['DEVICE_OFFLINE', 'DEVICE_UNAVAILABLE']);
      assert.equal(publish.mock.calls.length - before, 1); assert.equal(JSON.stringify(run).includes('database'), false);
    });

    await context.test('owner boundaries, schedules and malformed or duplicate legacy scenes send no commands', async () => {
      const d = await device(h), s = await scene(owner, h, [action(d.id)]), scheduled = await scene(owner, h, [action(d.id)], { type: 'schedule' });
      const before = publish.mock.calls.length;
      assert.equal((await request(null, s.id)).status, 401);
      for (const user of [viewer, controller, other]) { const response = await request(user, s.id); assert.equal(response.status, 404); assert.equal((await response.json()).code, 'ROUTINE_NOT_FOUND'); }
      let response = await request(owner, scheduled.id); assert.equal(response.status, 400); assert.equal((await response.json()).code, 'MANUAL_SCHEDULE_NOT_ALLOWED');
      for (const actions of [[], [null], [action('', 1)], [action(d.id, 0)], [action(d.id, 1), action(d.device_id, 1, false)]]) {
        const invalid = await scene(owner, h, actions); response = await request(owner, invalid.id); assert.equal(response.status, 400); assert.equal((await response.json()).code, 'INVALID_ACTION');
        assert.equal((await db.query('SELECT 1 FROM routine_manual_runs WHERE routine_id=$1', [invalid.id])).rowCount, 0);
      }
      assert.equal((await request(owner, s.id, 'bad-request-id')).status, 400); assert.equal(publish.mock.calls.length, before);
    });

    await context.test('concurrent taps are excluded and completed or unresolved durable keys never publish twice', async child => {
      const d = await device(h), s = await scene(owner, h, [action(d.id)]), requestId = randomUUID(); let release, entered;
      const ready = new Promise(resolve => { entered = resolve; });
      const send = child.mock.method(emqxService, 'sendSwitchCommand', () => { entered(); return new Promise(resolve => { release = resolve; }); });
      const pending = request(owner, s.id, requestId);
      try {
        await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(new Error('Local scene did not start')), 3000))]);
        for (const id of [requestId, randomUUID()]) { const response = await request(owner, s.id, id); assert.equal(response.status, 409); assert.equal((await response.json()).code, 'SCENE_RUNNING'); }
        release(); const first = await result(await pending); const replay = await result(await request(owner, s.id, requestId));
        assert.equal(replay.runId, first.runId); assert.equal(replay.replayed, true); assert.equal(send.mock.calls.length, 1);
        const unresolved = randomUUID(); await db.query('INSERT INTO routine_manual_runs(id,routine_id,user_id,request_id) VALUES($1,$2,$3,$4)', [randomUUID(), s.id, owner, unresolved]);
        const response = await request(owner, s.id, unresolved); assert.equal(response.status, 409); assert.equal((await response.json()).code, 'SCENE_RUN_UNCONFIRMED'); assert.equal(send.mock.calls.length, 1);
      } finally { release?.(); await pending; }
    });

    await context.test('broker uncertainty stays unconfirmed and can later be matched to firmware telemetry', async child => {
      const d = await device(h), s = await scene(owner, h, [action(d.id)]);
      child.mock.method(emqxService, 'sendSwitchCommand', async () => { throw new Error('PRIVATE broker password and host details'); });
      const run = await result(await request(owner, s.id)); assert.equal(run.outcome, 'failed'); assert.equal(run.results[0].delivery, 'unconfirmed'); assert.equal(run.results[0].code, 'COMMAND_UNCONFIRMED');
      assert.equal(JSON.stringify(run).includes('PRIVATE'), false);
      let activity = (await db.query('SELECT status,observed_at FROM device_activity WHERE run_id=$1', [run.runId])).rows[0]; assert.equal(activity.status, 'unconfirmed'); assert.equal(activity.observed_at, null);
      // PostgreSQL stores command microseconds while JS Date truncates to ms.
      // Use an actual later DB clock point to model this later report unambiguously.
      const reportedAt = (await db.query('SELECT clock_timestamp()::text AS reported_at')).rows[0].reported_at;
      await markObserved(d.device_id, { 1: true }, reportedAt);
      activity = (await db.query(`SELECT observed_at,status,target,created_at::text,
        created_at <= $2::timestamptz AS report_after_command,
        created_at > NOW()-INTERVAL '30 seconds' AS command_recent,
        $2::timestamptz >= clock_timestamp()-INTERVAL '12 seconds' AS report_recent,
        $2::timestamptz <= clock_timestamp()+INTERVAL '5 seconds' AS report_not_future
        FROM device_activity WHERE run_id=$1`, [run.runId,reportedAt])).rows[0];
      assert.ok(activity.observed_at, JSON.stringify({ reportedAt,activity }));
    });

    await context.test('a report earlier than the command within the same millisecond cannot acknowledge it', async () => {
      const d = await device(h), before = publish.mock.calls.length;
      const reportedAt = (await db.query("SELECT date_trunc('milliseconds',clock_timestamp())::text AS reported_at")).rows[0].reported_at;
      const command = (await db.query("INSERT INTO device_activity(device_id,channel,target,status,created_at) VALUES($1,1,true,'sent',$2::timestamptz+INTERVAL '500 microseconds') RETURNING id", [d.id,reportedAt])).rows[0];
      await markObserved(d.device_id, { 1: true }, reportedAt);
      assert.equal((await db.query('SELECT observed_at FROM device_activity WHERE id=$1', [command.id])).rows[0].observed_at,null);
      assert.equal(publish.mock.calls.length,before);
    });

    await context.test('accepted commands remain accepted when activity or final history persistence fails', async child => {
      const d = await device(h), s = await scene(owner, h, [action(d.id)]), query = db.query;
      child.mock.method(db, 'query', function (sql, ...args) {
        if (typeof sql === 'string' && (sql.startsWith("UPDATE device_activity SET status = 'sent'") || sql.startsWith('UPDATE routine_history SET results'))) throw new Error('PRIVATE audit SQL unavailable');
        return query.call(db, sql, ...args);
      });
      const run = await result(await request(owner, s.id)); assert.equal(run.success, true); assert.equal(run.results[0].delivery, 'broker_accepted'); assert.equal(run.results[0].code, 'HISTORY_UNAVAILABLE'); assert.equal(run.historySaved, false); assert.equal(JSON.stringify(run).includes('PRIVATE'), false);
      const before = publish.mock.calls.length; assert.equal((await result(await request(owner, s.id, run.requestId))).replayed, true); assert.equal(publish.mock.calls.length, before);
    });

    await context.test('changed snapshots cannot dispatch and immutable validation cannot target a replacement device', async child => {
      const d = await device(h), s = await scene(owner, h, [action(d.device_id)]), before = publish.mock.calls.length;
      await db.query('UPDATE routines SET is_active=false WHERE id=$1', [s.id]);
      const stale = await routineService.dispatchActions(s); assert.equal(stale.results[0].code, 'ROUTINE_CHANGED'); assert.equal(stale.results[0].delivery, 'not_sent'); assert.equal(publish.mock.calls.length, before);
      await db.query('UPDATE routines SET is_active=true WHERE id=$1', [s.id]);
      const query = db.query; let reads = 0;
      child.mock.method(db, 'query', async function (sql, ...args) {
        const response = await query.call(db, sql, ...args);
        if (typeof sql === 'string' && sql.includes('SELECT d.device_id, d.home_id') && args[0]?.[1] === d.device_id && ++reads === 2) {
          await query.call(db, 'DELETE FROM devices WHERE id=$1', [d.id]);
          await query.call(db, "INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at) VALUES($1,$2,'ABCD','TP4','Replacement','Fixture',true,clock_timestamp())", [otherHome, d.device_id]);
          await query.call(db, "INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) VALUES($1,1,'Replacement','RELAY')", [d.device_id]);
        }
        return response;
      });
      const run = await result(await request(owner, s.id)); assert.equal(run.results[0].delivery, 'not_sent'); assert.equal(run.results[0].code, 'DEVICE_UNAVAILABLE'); assert.equal(publish.mock.calls.length, before);
    });

    await context.test('a failed durable result write is reported and its pending request key is never replayed', async () => {
      const d = await device(h), s = await scene(owner, h, [action(d.id)]), requestId = randomUUID(), trigger = 'scene_cache_failure_' + suffix;
      await db.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'PRIVATE cached response write failed'; END $$`);
      try {
        await db.query(`CREATE TRIGGER ${trigger} BEFORE UPDATE ON routine_manual_runs FOR EACH ROW WHEN (NEW.routine_id='${s.id}'::uuid) EXECUTE FUNCTION ${trigger}()`);
        const before = publish.mock.calls.length, run = await result(await request(owner, s.id, requestId));
        assert.equal(run.results[0].delivery, 'broker_accepted'); assert.equal(run.historySaved, false); assert.equal(JSON.stringify(run).includes('PRIVATE'), false);
        assert.equal(publish.mock.calls.length, before + 1);
        const replay = await request(owner, s.id, requestId); assert.equal(replay.status, 409); assert.equal((await replay.json()).code, 'SCENE_RUN_UNCONFIRMED');
        assert.equal(publish.mock.calls.length, before + 1);
        assert.equal((await db.query('SELECT status FROM routine_manual_runs WHERE id=$1', [run.runId])).rows[0].status, 'running');
      } finally { await db.query(`DROP TRIGGER IF EXISTS ${trigger} ON routine_manual_runs`); await db.query(`DROP FUNCTION ${trigger}()`); }
      assert.equal((await result(await request(owner, s.id))).outcome, 'sent', 'the advisory lock is released even when durable result persistence fails');
    });

    await context.test('far-future liveness is offline and a database lookup failure is recoverable503', async child => {
      const d = await device(h), s = await scene(owner, h, [action(d.id)]), before = publish.mock.calls.length;
      await db.query("UPDATE devices SET last_seen_at=clock_timestamp()+INTERVAL '1 day' WHERE id=$1", [d.id]);
      assert.equal((await result(await request(owner, s.id))).results[0].code, 'DEVICE_OFFLINE'); assert.equal(publish.mock.calls.length, before);
      let intercepted = 0;
      const query = db.query; child.mock.method(db, 'query', function (sql, ...args) { if (typeof sql === 'string' && /\bFROM routines WHERE id::text\s*=\s*\$1\b/i.test(sql)) { intercepted++; throw new Error('PRIVATE DB lookup details'); } return query.call(db, sql, ...args); });
      const response = await request(owner, s.id); assert.equal(response.status, 503); const data = await response.json(); assert.equal(data.code, 'SCENE_UNAVAILABLE'); assert.equal(JSON.stringify(data).includes('PRIVATE'), false);
      assert.equal(intercepted, 1); assert.equal(publish.mock.calls.length, before);
    });
  } finally {
    if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await new Promise(resolve => server.close(resolve)); await db.end();
  }
});
