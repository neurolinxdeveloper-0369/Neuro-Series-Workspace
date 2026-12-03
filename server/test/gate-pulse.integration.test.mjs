import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';

test('an authorized gate pulse finishes its OFF command after logout without gaining new access', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { authRouter } = await import('../dist/modules/auth/auth.controller.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { initializeHistory } = await import('../dist/modules/history/history.service.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist(); await initializeHistory();
  const app = express(); app.use(express.json()); app.use('/devices', deviceRouter); app.use('/auth', authRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(8).toString('hex');
  const users = []; let home;
  const request = (token, path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
  const states = []; let started;
  const on = new Promise(resolve => { started = resolve; });
  context.mock.method(emqxService, 'createGatePulsePublisher', deviceId => async state => { states.push([deviceId, 1, state]); if (state) started(); });
  context.mock.method(emqxService, 'isGatePulsePending', () => false);
  try {
    users.push(...(await db.query('INSERT INTO users(full_name,email) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [['owner', 'controller', 'viewer', 'outsider'].map(name => 'pulse-' + name + suffix + '@example.test')])).rows.map(row => row.id));
    const [owner, controller, viewer, outsider] = users;
    home = (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Pulse test','House') RETURNING id", [owner])).rows[0].id;
    const addDevice = async model => {
      const row = (await db.query(`INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at)
        VALUES($1,$2,'ABCD',$3,'Pulse fixture','Test',true,clock_timestamp()) RETURNING id,device_id`, [home, model + '-pulse-' + suffix, model])).rows[0];
      await db.query("INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) VALUES($1,1,'Switch 1','RELAY')", [row.device_id]);
      return row;
    };
    const gate = await addDevice('GATE'), panel = await addDevice('TP4');
    await db.query("INSERT INTO home_members(home_id,user_id,role,device_ids) VALUES($1,$2,'control',$4),($1,$3,'view',NULL)", [home, controller, viewer, [gate.id]]);
    const tokens = users.map(id => authService.generateToken(id));
    const action = '/devices/' + gate.device_id + '/action';
    for (const token of [undefined, tokens[2], tokens[3]]) assert.ok([401, 404].includes((await request(token, action, { channel: 1, action: 'pulse' })).status));
    assert.equal(states.length, 0);
    assert.equal((await request(tokens[0], '/devices/' + panel.device_id + '/action', { channel: 1, action: 'pulse' })).status, 400);
    for (const channel of [2, '1x', 1.5]) assert.equal((await request(tokens[0], action, { channel, action: 'pulse' })).status, 400);
    const pending = request(tokens[1], action, { channel: 1, action: 'pulse' });
    let timeout;
    try { await Promise.race([on, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Gate ON was not attempted')), 3000); })]); } finally { clearTimeout(timeout); }
    assert.equal((await request(tokens[0], action, { channel: 1, action: 'pulse' })).status, 409);
    assert.equal((await request(tokens[0], action, { channel: 1, action: 'toggle' })).status, 409);
    assert.equal((await db.query('SELECT 1 FROM device_activity WHERE device_id=$1 AND target=false', [gate.id])).rowCount, 0);
    assert.equal((await request(tokens[1], '/auth/logout', {})).status, 200);
    assert.equal((await request(tokens[1], action, { channel: 1, action: 'on' })).status, 403);
    const completed = await pending; assert.equal(completed.status, 200, await completed.clone().text());
    const result = await completed.json(); assert.equal(result.hardwareConfirmed, false); assert.equal(result.delivery, 'broker_accepted');
    assert.deepEqual(states, [[gate.device_id, 1, true], [gate.device_id, 1, false]]);
    await db.query('UPDATE devices SET is_online=false WHERE id=$1', [gate.id]);
    assert.equal((await request(tokens[0], action, { channel: 1, action: 'pulse' })).status, 409);
    assert.equal(states.length, 2);
  } finally {
    if (home) await db.query('DELETE FROM homes WHERE id=$1', [home]);
    if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await new Promise(resolve => server.close(resolve)); await db.end();
  }
});
