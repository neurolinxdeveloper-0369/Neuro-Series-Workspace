import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';

if (process.env.NEURO_TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;

test('group LED input validates camelCase partial fields without silently changing omitted settings', async () => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { validateGroupDisplayConfig } = await import('../dist/modules/devices/device.service.js');
  assert.deepEqual(validateGroupDisplayConfig({ deviceIds: ['nt-a4b2-01'], brightness: 0 }), { deviceIds: ['nt-a4b2-01'], patch: { brightness: 0 } });
  assert.deepEqual(validateGroupDisplayConfig({ deviceIds: ['nt-a4b2-01'], colorOn: '#aabbcc', colorOff: '#FFFFFF', brightness: 100 }), {
    deviceIds: ['nt-a4b2-01'], patch: { color_on: '#AABBCC', color_off: '#FFFFFF', brightness: 100 },
  });
  for (const input of [null, [], {}, { deviceIds: [] }, { deviceIds: ['a'] }, { deviceIds: ['a', 'a'], brightness: 10 },
    { deviceIds: Array.from({ length: 21 }, (_, i) => 'a' + i), brightness: 10 }, { deviceIds: ['a/b'], brightness: 10 },
    { deviceIds: ['a'], switch: 1, brightness: 10 }, { deviceIds: ['a'], color_on: '#FFFFFF' },
    { deviceIds: ['a'], colorOn: '#FFF' }, { deviceIds: ['a'], colorOff: '#FFFFFF\n' }, { deviceIds: ['a'], colorOn: null },
    { deviceIds: ['a'], brightness: '10' }, { deviceIds: ['a'], brightness: 10.5 }, { deviceIds: ['a'], brightness: -1 }, { deviceIds: ['a'], brightness: 101 }]) {
    assert.throws(() => validateGroupDisplayConfig(input), error => error.status === 400);
  }
});

test('group LED dispatch leaves database pool capacity and preserves request result order', async context => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const deviceIds = Array.from({ length: 20 }, (_, index) => 'group-cap-' + index);
  context.mock.method(db, 'query', async (_sql, params) => ({ rows: [{ id: params[0], device_id: params[0], model_code: 'TP4',
    endpoints: Array.from({ length: 4 }, (_, index) => ({ endpoint_index: index + 1, endpoint_type: 'RELAY' })) }] }));
  let active = 0, peak = 0;
  context.mock.method(deviceService, 'updateDeviceDisplayConfig', async id => {
    active++; peak = Math.max(active, peak); await new Promise(resolve => setTimeout(resolve, 3)); active--;
    return { scope: 'device', deviceId: id, deviceRecordId: id, config: { color_on: '#33B5E5', color_off: '#FFFFFF', brightness: 50 }, delivery: 'broker_accepted', hardwareConfirmed: false };
  });
  const result = await deviceService.updateHomeDisplayConfig('fixture-home', { deviceIds, brightness: 50 }, 'fixture-user');
  assert.ok(peak > 1 && peak <= 4); assert.equal(active, 0); assert.equal(result.accepted, 20); assert.equal(result.failed, 0);
  assert.deepEqual(result.results.map(item => item.requestedId), deviceIds);
});

test('home-scoped group LED updates authorize every target and report individual delivery without touching relays', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  const { app } = await import('../dist/app.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(6).toString('hex'), users = [];
  const defaults = { color_on: '#33B5E5', color_off: '#FFFFFF', brightness: 100 };
  let behavior = async () => {};
  const sends = context.mock.method(emqxService, 'sendDeviceDisplayConfig', async (...args) => behavior(...args));
  const request = (user, home, body, prefix = '/api/v1/homes') => fetch(base + prefix + '/' + home + '/devices/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer ' + authService.generateToken(user) } : {}) }, body: JSON.stringify(body),
  });
  const read = async device => (await db.query('SELECT display_config,switches FROM devices WHERE id=$1', [device.id])).rows[0];
  const fresh = (...devices) => db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE id=ANY($1::uuid[])', [devices.map(device => device.id)]);
  let serial = 0;
  const device = async (home, room, model = 'TP4') => {
    const row = (await db.query(`INSERT INTO devices(home_id,room_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at,switches)
      VALUES($1,$2,$3,'ABCD',$4,'LED group fixture','Fixture',true,clock_timestamp(),'{"1":false,"2":true}') RETURNING id,device_id`, [home, room, 'led-group-' + suffix + '-' + ++serial, model])).rows[0];
    for (let channel = 1; channel <= 4; channel++) await db.query("INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) VALUES($1,$2,$3,'RELAY')", [row.device_id, channel, 'Switch ' + channel]);
    return row;
  };
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [
      ['owner', 'viewer', 'controller', 'room-controller', 'outsider'].map(role => 'led-group-' + role + '-' + suffix + '@example.test'),
    ])).rows.map(row => row.id));
    const [owner, viewer, controller, roomController, outsider] = users;
    const homes = (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Group LED fixture','House'),($2,'Other fixture','House') RETURNING id", [owner, outsider])).rows;
    const home = homes[0].id, privateHome = homes[1].id;
    const rooms = (await db.query("INSERT INTO rooms(home_id,name) VALUES($1,'Office'),($1,'Kitchen') RETURNING id", [home])).rows;
    const first = await device(home, rooms[0].id), second = await device(home, rooms[0].id), excluded = await device(home, rooms[1].id), foreign = await device(privateHome, null), unsupported = await device(home, null, 'GATE');
    await db.query("INSERT INTO home_members(home_id,user_id,role,room_ids,device_ids) VALUES($1,$2,'view',NULL,NULL),($1,$3,'control','{}',$5),($1,$4,'control',$6,'{}')", [home, viewer, controller, roomController, [first.id, second.id], [rooms[0].id]]);

    await context.test('specified v1 URL accepts the supplied JSON and stores a single hardware-wide preset per device', async () => {
      await fresh(first, second);
      const payload = { deviceIds: [first.device_id, second.id], colorOn: '#112233', colorOff: '#aabbcc', brightness: 39 };
      const response = await request(owner, home, payload); assert.equal(response.status, 200, await response.clone().text());
      const result = await response.json(); assert.equal(result.scope, 'home'); assert.equal(result.homeId, home); assert.equal(result.accepted, 2); assert.equal(result.failed, 0);
      assert.deepEqual(result.results.map(item => item.requestedId), payload.deviceIds);
      for (const [index, row] of [first, second].entries()) {
        const item = result.results[index]; assert.equal(item.deviceRecordId, row.id); assert.equal(item.deviceId, row.device_id); assert.equal(item.success, true); assert.equal(item.persisted, true); assert.equal(item.brokerAccepted, true); assert.equal(item.hardwareConfirmed, false); assert.equal(item.delivery, 'broker_accepted');
        const config = { color_on: '#112233', color_off: '#AABBCC', brightness: 39 }; assert.deepEqual(item.config, config);
        assert.deepEqual(await read(row), { display_config: config, switches: { 1: false, 2: true } });
        assert.deepEqual((await db.query('SELECT display_config FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index', [row.device_id])).rows.map(endpoint => endpoint.display_config), [config, config, config, config]);
      }
      assert.deepEqual((await read(excluded)).display_config, defaults);
      assert.ok(sends.mock.calls.slice(-2).every(call => Object.keys(call.arguments[1]).sort().join() === 'brightness,color_off,color_on'));
    });

    await context.test('single-field requests preserve both stored colors and use partial firmware payloads', async () => {
      const previous = (await read(first)).display_config; await fresh(first);
      const response = await request(owner, home, { deviceIds: [first.id], brightness: 0 }, '/neuro-series/api/v1/homes'); assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).results[0].config, { ...previous, brightness: 0 });
      assert.deepEqual(sends.mock.calls.at(-1).arguments, [first.device_id, { brightness: 0 }]);
    });

    await context.test('mixed unauthorized, cross-home and unsupported target groups publish nothing', async () => {
      for (const [user, targets] of [[viewer, [first]], [outsider, [first]], [null, [first]], [owner, [first, foreign]], [owner, [first, unsupported]], [controller, [first, excluded]], [roomController, [first, excluded]]]) {
        const before = sends.mock.calls.length; const response = await request(user, home, { deviceIds: targets.map(row => row.id), brightness: 21 });
        assert.ok([401, 404].includes(response.status), await response.text()); assert.equal(sends.mock.calls.length, before);
      }
      for (const user of [controller, roomController]) { await fresh(first, second); const response = await request(user, home, { deviceIds: [first.id, second.device_id], brightness: 21 }); assert.equal(response.status, 200); assert.equal((await response.json()).accepted, 2); }
    });

    await context.test('canonical duplicates and malformed inputs cannot trigger any publications', async () => {
      const before = sends.mock.calls.length;
      for (const body of [{ deviceIds: [first.id, first.device_id], brightness: 22 }, { deviceIds: [first.id], channel: 1, brightness: 22 }, { deviceIds: [first.id], colorOn: '#FFF' }]) assert.equal((await request(owner, home, body)).status, 400);
      assert.equal(sends.mock.calls.length, before);
    });

    await context.test('offline and uncertain broker targets have separate failure results while successful members persist', async () => {
      await fresh(first); await db.query('UPDATE devices SET is_online=false WHERE id=$1', [second.id]);
      const previous = (await read(second)).display_config;
      let response = await request(owner, home, { deviceIds: [first.id, second.id], colorOff: '#234567' }); assert.equal(response.status, 200);
      let result = await response.json(); assert.equal(result.accepted, 1); assert.equal(result.failed, 1); assert.equal(result.results[1].delivery, 'not_sent'); assert.equal(result.results[1].persisted, false); assert.equal(result.results[1].hardwareConfirmed, false);
      assert.deepEqual((await read(second)).display_config, previous);
      await fresh(first, second); behavior = async id => { if (id === second.device_id) throw new Error('PRIVATE provider detail'); };
      response = await request(owner, home, { deviceIds: [first.id, second.id], colorOn: '#765432' }); assert.equal(response.status, 200); result = await response.json();
      assert.equal(result.accepted, 1); assert.equal(result.failed, 1); assert.equal(result.results[1].delivery, 'unconfirmed'); assert.equal(result.results[1].brokerAccepted, false); assert.equal(result.results[1].persisted, false); assert.equal(JSON.stringify(result).includes('PRIVATE'), false); assert.deepEqual((await read(second)).display_config, previous); behavior = async () => {};
    });

    await context.test('home and role changes after group preflight are rechecked inside the per-device lock', async () => {
      const original = deviceService.updateDeviceDisplayConfig;
      for (const change of ['home', 'role']) {
        const before = sends.mock.calls.length; await fresh(first);
        const intercepted = context.mock.method(deviceService, 'updateDeviceDisplayConfig', async function (...args) {
          if (change === 'home') await db.query('UPDATE devices SET home_id=$2,room_id=NULL WHERE id=$1', [first.id, privateHome]);
          else await db.query("UPDATE home_members SET role='view' WHERE home_id=$1 AND user_id=$2", [home, controller]);
          return original.apply(this, args);
        });
        try {
          const response = await request(controller, home, { deviceIds: [first.id], brightness: 55 }); assert.equal(response.status, 200);
          const result = await response.json(); assert.equal(result.accepted, 0); assert.equal(result.failed, 1); assert.equal(result.results[0].delivery, 'not_sent'); assert.equal(sends.mock.calls.length, before);
        } finally {
          intercepted.mock.restore();
          await db.query('UPDATE devices SET home_id=$2,room_id=$3 WHERE id=$1', [first.id, home, rooms[0].id]);
          await db.query("UPDATE home_members SET role='control' WHERE home_id=$1 AND user_id=$2", [home, controller]);
        }
      }
    });
  } finally {
    behavior = async () => {};
    if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await new Promise(resolve => server.close(resolve)); await db.end();
  }
});
