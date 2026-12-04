import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('OTA diagnostics are administrator-only, exact-device, bounded, redacted and read-only', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL; process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js'); const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js'); const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { initializeNotifications } = await import('../dist/modules/notifications/notification.controller.js'); const { initializeHistory } = await import('../dist/modules/history/history.service.js');
  const { otaRouter } = await import('../dist/modules/ota/ota.controller.js'); const { issueOtaSession } = await import('../dist/modules/ota/ota.auth.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js'); const { ENV } = await import('../dist/config/env.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist(); await initializeNotifications(); await initializeHistory();
  const app = express(); app.use(express.json()); app.use('/ota', otaRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(6).toString('hex'), users = [], token = issueOtaSession();
  let brokerConnected = true, activePulse = false, cleanupPending = false;
  const sends = [];
  for (const method of ['sendSwitchCommand','sendDeviceDisplayConfig','sendEnergyResetCommand','sendOtaCommand','createGatePulsePublisher']) context.mock.method(emqxService, method, () => { sends.push(method); throw new Error('Diagnostics cannot send commands'); });
  context.mock.method(deviceService, 'getGatePulseDiagnostics', () => ({ activePulse, cleanupPending }));
  context.mock.method(emqxService, 'getDiagnostics', () => ({ connected: brokerConnected, lastConnectedAt: null, reconnectCount: 0, subscriptionReady: true, lastIngress: [] }));
  const request = (id, auth = token) => fetch(base + '/ota/devices/' + encodeURIComponent(id) + '/diagnostics', { headers: auth ? { Authorization: 'Bearer ' + auth } : {} });
  const read = async id => { const response = await request(id); assert.equal(response.status, 200, await response.clone().text()); assert.equal(response.headers.get('cache-control'), 'no-store'); return response.json(); };
  const snapshot = async id => (await db.query('SELECT to_jsonb(d) AS device,(SELECT jsonb_agg(to_jsonb(e) ORDER BY endpoint_index) FROM device_endpoints e WHERE e.device_id=d.device_id) AS endpoints,(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM device_activity a WHERE a.device_id=d.id) AS activity FROM devices d WHERE id=$1', [id])).rows[0];
  try {
    users.push(...(await db.query("INSERT INTO users(email,full_name) VALUES($1,'Diagnostic owner'),($2,'Other owner') RETURNING id", ['diag-' + suffix + '@example.test', 'diag-other-' + suffix + '@example.test'])).rows.map(row => row.id));
    const homes = (await db.query("INSERT INTO homes(owner_id,name,property_type,wifi_password_encrypted) VALUES($1,'Diagnostic','House','PRIVATE-WIFI-PASSWORD'),($2,'Other','House',NULL) RETURNING id", users)).rows;
    const devices = (await db.query(`INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at,rssi,uptime_sec,switches,energy_data)
      VALUES($1,$3,'ABCD','GATE','Gate','PRIVATE-WIFI-SSID',true,clock_timestamp(),-51,80,'{"1":false,"token":"PRIVATE-DEVICE-TOKEN"}','{"password":"PRIVATE-ENERGY-DATA"}'),
      ($2,$4,'ABCD','TP4','Other','Fixture',true,clock_timestamp(),-50,20,'{"1":true}','{}') RETURNING id,device_id`, [homes[0].id, homes[1].id, 'diag-gate-' + suffix, 'diag-other-' + suffix])).rows;
    const [gate, other] = devices;
    await db.query(`INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type,state,display_config) VALUES
      ($1,1,'Gate Trigger','RELAY','{"status":"OFF","power":false,"password":"PRIVATE-ENDPOINT-PASSWORD"}','{"brightness":50,"token":"PRIVATE-CONFIG-TOKEN"}'),
      ($2,1,'Other endpoint','RELAY','{"status":"ON"}','{}')`, [gate.device_id, other.device_id]);
    for (let index = 0; index < 25; index++) await db.query("INSERT INTO device_activity(device_id,channel,target,status,failure) VALUES($1,1,$2,'failed',$3)", [gate.id, index % 2 === 0, index === 24 ? 'Broker confirmation unavailable' : 'PRIVATE-BROKER-PASSWORD']);
    await db.query("INSERT INTO device_activity(device_id,channel,target,status,failure) VALUES($1,2,true,'sent','OTHER DEVICE ACTIVITY')", [other.id]);

    await context.test('missing or ordinary account credentials cannot reach diagnostics', async () => {
      assert.equal((await request(gate.device_id, '')).status, 401);
      assert.equal((await request(gate.device_id, authService.generateToken(users[0]))).status, 401);
      assert.equal((await request(gate.device_id, 'invalid-token')).status, 401); assert.equal(sends.length, 0);
    });
    await context.test('hardware and UUID identifiers read only their exact records with safe projections and twenty activities', async () => {
      const view = await read(gate.device_id), byUuid = await read(gate.id.toUpperCase());
      assert.equal(view.device.id, gate.id); assert.equal(byUuid.device.device_id, gate.device_id); assert.equal(view.device.model_code, 'GATE');
      assert.ok(Date.parse(view.serverTime)); assert.ok(Date.parse(view.databaseTime)); assert.deepEqual(view.device.switches, { 1: false });
      assert.equal(view.endpoints.length, 1); assert.deepEqual(view.endpoints[0].state, { status: 'OFF', power: false }); assert.deepEqual(view.endpoints[0].display_config, { brightness: 50 });
      assert.equal(view.activity.length, 20); assert.ok(view.activity.every(item => item.channel === 1)); assert.equal(view.activity[0].failure, 'Broker confirmation unavailable');
      assert.equal(JSON.stringify(view).includes('PRIVATE-'), false); assert.equal(JSON.stringify(view).includes(other.id), false); assert.equal(JSON.stringify(view).includes('OTHER DEVICE ACTIVITY'), false);
      assert.equal(view.operations.supportsGatePulse, true); assert.equal(view.operations.supportsOnOff, false); assert.equal(view.operations.onlineGuardPassed, true); assert.equal(view.operations.pulseEligible, true);
      assert.equal(view.command.previewOnly, true); assert.equal(view.command.gatePulse.pulseMs, 1500); assert.deepEqual(view.command.gatePulse.onEnvelope.payload, { 1: true }); assert.deepEqual(view.command.gatePulse.offEnvelope.payload, { 1: false });
      assert.equal(view.broker.connected, true); assert.equal((await read(other.id)).device.id, other.id);
    });
    await context.test('activity IDs remain numerically newest-first across a digit boundary', async () => {
      const maximum = BigInt((await db.query('SELECT COALESCE(MAX(id),0)::text AS maximum FROM device_activity')).rows[0].maximum);
      let boundary = 10n ** BigInt(maximum.toString().length);
      if (boundary - 1n <= maximum) boundary *= 10n;
      const ids = [(boundary - 1n).toString(), boundary.toString()];
      await db.query("INSERT INTO device_activity(id,device_id,channel,target,status) OVERRIDING SYSTEM VALUE VALUES($1,$3,1,true,'sent'),($2,$3,1,false,'sent')", [...ids, gate.id]);
      try {
        const view = await read(gate.id);
        assert.equal(view.activity.length, 20);
        assert.deepEqual(view.activity.slice(0,2).map(item => item.id), [ids[1],ids[0]]);
        assert.ok(view.activity.every((item,index,rows) => index === 0 || BigInt(rows[index - 1].id) > BigInt(item.id)));
      } finally { await db.query('DELETE FROM device_activity WHERE device_id=$1 AND id=ANY($2::bigint[])', [gate.id,ids]); }
    });
    await context.test('runtime pulse and cleanup flags and stale/future guard blocks are explicit without mutation', async () => {
      activePulse = true; let view = await read(gate.id); assert.equal(view.operations.activePulse, true); assert.equal(view.operations.pulseEligible, false);
      activePulse = false; cleanupPending = true; view = await read(gate.id); assert.ok(view.operations.blockingReasons.includes('OFF_CLEANUP_PENDING'));
      cleanupPending = false; brokerConnected = false; assert.ok((await read(gate.id)).operations.blockingReasons.includes('BROKER_DISCONNECTED')); brokerConnected = true;
      for (const seen of ['2000-01-01T00:00:00Z','2099-01-01T00:00:00Z']) { await db.query('UPDATE devices SET last_seen_at=$2 WHERE id=$1', [gate.id, seen]); view = await read(gate.id); assert.equal(view.operations.onlineGuardPassed, false); assert.equal(view.operations.pulseEligible, false); }
      await db.query('UPDATE devices SET last_seen_at=clock_timestamp() WHERE id=$1', [gate.id]);
    });
    await context.test('the route executes only a read-only transaction and all persisted records remain unchanged', async child => {
      const before = await snapshot(gate.id), client = await db.connect(), query = client.query.bind(client), statements = [];
      const connection = child.mock.method(db, 'connect', async () => ({ query: (sql, ...args) => { statements.push(sql); assert.equal(/^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|COPY|CALL|DO)\b/i.test(sql), false); return query(sql, ...args); }, release: () => client.release() }));
      try { await read(gate.id); } finally { connection.mock.restore(); }
      assert.ok(statements[0].includes('READ ONLY')); assert.ok(statements.some(sql => sql.includes('LIMIT 20'))); assert.deepEqual(await snapshot(gate.id), before); assert.equal(sends.length, 0);
    });
    await context.test('oversized endpoint sets are explicitly incomplete and never imply pulse eligibility', async () => {
      await db.query("INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) SELECT $1,n,'Extra endpoint','RELAY' FROM generate_series(2,66) n", [gate.device_id]);
      const view = await read(gate.id); assert.equal(view.endpoints.length, 64); assert.equal(view.endpointsTruncated, true); assert.equal(view.operations.pulseEligible, false); assert.ok(view.operations.blockingReasons.includes('ENDPOINTS_TRUNCATED'));
      await db.query('DELETE FROM device_endpoints WHERE device_id=$1 AND endpoint_index>1', [gate.device_id]);
    });
    await context.test('unknown or malformed identifiers and database failures expose no data or SQL detail', async child => {
      assert.equal((await request('missing-' + suffix)).status, 404);
      for (const input of ['x'.repeat(65), 'bad/+/id', gate.device_id + '\n', 'x%SELECT']) assert.equal((await request(input)).status, 400);
      const original = ENV.MQTT_USE_LEGACY_COMMAND_TOPICS; ENV.MQTT_USE_LEGACY_COMMAND_TOPICS = true;
      try { const view = await read(gate.id); assert.equal(view.command.legacyTopic, true); assert.equal(view.command.topic, ENV.MQTT_TOPIC_PREFIX + '/' + gate.device_id + '/set'); }
      finally { ENV.MQTT_USE_LEGACY_COMMAND_TOPICS = original; }
      const client = await db.connect(), connection = child.mock.method(db, 'connect', async () => ({ query: async sql => { if (sql === 'ROLLBACK') return { rows: [] }; throw new Error('PRIVATE SQL PASSWORD DETAIL'); }, release: () => client.release() }));
      try { const response = await request(gate.id); assert.equal(response.status, 503); assert.equal((await response.text()).includes('PRIVATE'), false); }
      finally { connection.mock.restore(); }
    });
    assert.equal(sends.length, 0);
  } finally { if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]); await new Promise(resolve => server.close(resolve)); await db.end(); }
});
