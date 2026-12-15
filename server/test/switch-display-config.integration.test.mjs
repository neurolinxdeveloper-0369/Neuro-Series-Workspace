import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';

test('device-wide LED preferences merge once and synchronize every legacy switch without changing relay state', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL; process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { DEVICE_MODELS } = await import('../dist/config/device-models.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  const app = express(); app.use(express.json()); app.use('/devices', deviceRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(6).toString('hex'), users = []; let serial = 0;
  const defaults = { color_on: '#33B5E5', color_off: '#FFFFFF', brightness: 100 };
  let behavior = async () => {};
  const published = context.mock.method(emqxService, 'sendDeviceDisplayConfig', async (...args) => behavior(...args));
  const request = (user, path, method = 'GET', body) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer ' + authService.generateToken(user) } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const path = d => '/devices/' + d + '/display-config';
  const read = async (user, d) => { const response = await request(user, path(d)); assert.equal(response.status, 200, await response.clone().text()); const result = await response.json(); assert.equal(result.scope, 'device'); return result; };
  const patch = async (user, d, body) => { const response = await request(user, path(d), 'PATCH', body); assert.equal(response.status, 200, await response.clone().text()); const result = await response.json(); assert.equal(result.scope, 'device'); assert.equal(result.delivery, 'broker_accepted'); assert.equal(result.hardwareConfirmed, false); return result; };
  const fresh = d => db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE device_id=$1', [d]);
  const device = async (home, room, model = 'TP4', endpoints = DEVICE_MODELS[model].endpoints) => {
    const d = (await db.query(`INSERT INTO devices(home_id,room_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at,switches)
      VALUES($1,$2,$3,'ABCD',$4,'LED fixture','Fixture',true,clock_timestamp(),'{"1":false,"2":true}') RETURNING id,device_id`, [home, room, 'led-' + suffix + '-' + ++serial, model])).rows[0];
    for (const [index, endpoint] of endpoints.entries()) await db.query("INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) VALUES($1,$2,$3,$4)", [d.device_id, index + 1, endpoint.name, endpoint.type]);
    return d;
  };
  const allStored = async d => (await db.query('SELECT display_config FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index', [d])).rows.map(row => row.display_config);
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [['owner', 'viewer', 'controller', 'room-controller', 'outsider'].map(role => 'led-' + role + '-' + suffix + '@example.test')])).rows.map(row => row.id));
    const [owner, viewer, controller, roomController, outsider] = users;
    const homes = (await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Shared LED home','House'),($2,'Private LED home','House') RETURNING id", [owner, outsider])).rows;
    const home = homes[0].id, privateHome = homes[1].id;
    const rooms = (await db.query("INSERT INTO rooms(home_id,name) VALUES($1,'Office'),($1,'Kitchen') RETURNING id", [home])).rows;
    const panel = await device(home, rooms[0].id), other = await device(home, rooms[1].id), privatePanel = await device(privateHome, null);
    await db.query("INSERT INTO home_members(home_id,user_id,role,room_ids,device_ids) VALUES($1,$2,'view',NULL,NULL),($1,$3,'control','{}',$5),($1,$4,'control',$6,'{}')", [home, viewer, controller, roomController, [panel.id], [rooms[0].id]]);

    await context.test('one canonical device value is returned through every channel and partial payloads affect no relay state', async () => {
      assert.deepEqual((await read(owner, panel.id)).config, defaults);
      const first = await patch(owner, panel.id, { brightness: 0 }); assert.equal(first.deviceId, panel.device_id); assert.equal(first.deviceRecordId, panel.id);
      assert.deepEqual(published.mock.calls.at(-1).arguments, [panel.device_id, { brightness: 0 }]);
      const config = { ...defaults, brightness: 0, color_on: '#AABBCC' };
      assert.deepEqual((await patch(owner, panel.device_id, { color_on: '#aabbcc' })).config, config);
      assert.deepEqual(published.mock.calls.at(-1).arguments, [panel.device_id, { color_on: '#AABBCC' }]);
      assert.deepEqual(await allStored(panel.device_id), Array(4).fill(config));
      assert.deepEqual((await db.query('SELECT display_config,switches,switch_configs FROM devices WHERE id=$1', [panel.id])).rows[0], { display_config: config, switches: { 1: false, 2: true }, switch_configs: [] });
      const legacy = await request(owner, '/devices/' + panel.id + '/switches/2/display-config', 'PATCH', { color_off: '#112233' });
      assert.equal(legacy.status, 200); const changed = await legacy.json(); assert.equal(changed.scope, 'device'); assert.equal(changed.channel, 2);
      assert.deepEqual(published.mock.calls.at(-1).arguments, [panel.device_id, { color_off: '#112233' }]);
      for (const channel of [1, 2, 3, 4]) { const response = await request(owner, '/devices/' + panel.id + '/switches/' + channel + '/display-config'); assert.deepEqual((await response.json()).config, changed.config); }
      assert.deepEqual(await allStored(panel.device_id), Array(4).fill(changed.config)); assert.deepEqual((await read(owner, other.id)).config, defaults);
    });

    await context.test('legacy migration adopts valid channel-one preferences once and publishes nothing', async () => {
      const legacy = await device(home, null, 'SN'); const before = published.mock.calls.length;
      await db.query('ALTER TABLE devices ALTER COLUMN display_config DROP NOT NULL');
      try {
        await db.query('UPDATE devices SET display_config=NULL WHERE id=$1', [legacy.id]);
        await db.query("UPDATE device_endpoints SET display_config=CASE WHEN endpoint_index=1 THEN '{\"color_on\":\"#a1b2c3\",\"color_off\":\"invalid\",\"brightness\":0}'::jsonb ELSE '{\"brightness\":84}'::jsonb END WHERE device_id=$1", [legacy.device_id]);
        await deviceService.ensureTablesExist();
      } finally { await db.query('ALTER TABLE devices ALTER COLUMN display_config SET NOT NULL'); }
      const adopted = { color_on: '#A1B2C3', color_off: '#FFFFFF', brightness: 0 };
      assert.deepEqual((await read(owner, legacy.id)).config, adopted); assert.deepEqual(await allStored(legacy.device_id), [adopted, adopted]);
      await db.query("UPDATE device_endpoints SET display_config='{\"brightness\":91}'::jsonb WHERE device_id=$1", [legacy.device_id]);
      await deviceService.ensureTablesExist(); assert.deepEqual((await read(owner, legacy.id)).config, adopted); assert.deepEqual(await allStored(legacy.device_id), [adopted, adopted]); assert.equal(published.mock.calls.length, before);
    });

    await context.test('only established LED models and registered relay channels are accepted', async () => {
      for (const [code, model] of Object.entries(DEVICE_MODELS)) {
        const d = await device(home, null, code);
        if (model.supportsDisplayConfig) { assert.deepEqual((await read(owner, d.id)).config, defaults); await fresh(d.device_id); assert.equal((await patch(owner, d.id, { brightness: 23 })).config.brightness, 23); }
        else { const before = published.mock.calls.length; assert.equal((await request(owner, path(d.id))).status, 404); assert.equal((await request(owner, path(d.id), 'PATCH', { brightness: 23 })).status, 404); assert.equal(published.mock.calls.length, before); }
      }
      const sensorOnly = await device(home, null, 'TP4', [{ name: 'Bad sensor', type: 'SENSOR' }]); assert.equal((await request(owner, path(sensorOnly.id))).status, 404);
      assert.equal((await request(owner, '/devices/' + panel.id + '/switches/5/display-config')).status, 404);
      for (const channel of [0, 13, '1.5']) assert.equal((await request(owner, '/devices/' + panel.id + '/switches/' + channel + '/display-config')).status, 400);
    });

    await context.test('viewers read and scoped controllers change only their authorized devices', async () => {
      assert.equal((await read(viewer, panel.id)).deviceRecordId, panel.id);
      for (const user of [viewer, outsider, null]) assert.ok([401, 404].includes((await request(user, path(panel.id), 'PATCH', { brightness: 2 })).status));
      for (const user of [controller, roomController]) { await fresh(panel.device_id); assert.equal((await patch(user, panel.id, { brightness: 2 })).config.brightness, 2); assert.equal((await request(user, path(other.id), 'PATCH', { brightness: 2 })).status, 404); }
      for (const user of [owner, viewer, controller, roomController]) assert.equal((await request(user, path(privatePanel.id))).status, 404);
    });

    await context.test('invalid fields and offline/future/broker failures never persist new preferences', async () => {
      const before = published.mock.calls.length, previous = (await read(owner, panel.id)).config;
      for (const body of [[], {}, { switch: 1 }, { channel: 1, brightness: 1 }, { brightness: -1 }, { brightness: 101 }, { brightness: 1.5 }, { brightness: '50' }, { color_on: '#FFF' }, { color_off: '#123456\n' }, { color_on: null }]) assert.equal((await request(owner, path(panel.id), 'PATCH', body)).status, 400);
      assert.equal(published.mock.calls.length, before);
      for (const timestamp of [null, '2000-01-01T00:00:00Z', '2099-01-01T00:00:00Z']) { await db.query('UPDATE devices SET last_seen_at=$2 WHERE id=$1', [panel.id, timestamp]); assert.equal((await request(owner, path(panel.id), 'PATCH', { brightness: 70 })).status, 409); }
      await fresh(panel.device_id); behavior = async () => { throw new Error('PRIVATE broker credential detail'); };
      const response = await request(owner, path(panel.id), 'PATCH', { brightness: 70 }); assert.equal(response.status, 503); assert.equal((await response.text()).includes('PRIVATE'), false); behavior = async () => {};
      assert.deepEqual((await read(owner, panel.id)).config, previous); assert.deepEqual(await allStored(panel.device_id), Array(4).fill(previous));
    });

    await context.test('concurrent device-wide partial changes merge under one device lock', async () => {
      await fresh(panel.device_id); const previous = (await read(owner, panel.id)).config;
      behavior = async () => new Promise(resolve => setTimeout(resolve, 30));
      await Promise.all([patch(owner, panel.id, { color_on: '#224466' }), patch(owner, panel.id, { brightness: 17 })]); behavior = async () => {};
      const expected = { ...previous, color_on: '#224466', brightness: 17 }; assert.deepEqual((await read(owner, panel.id)).config, expected); assert.deepEqual(await allStored(panel.device_id), Array(4).fill(expected));
    });
  } finally { behavior = async () => {}; if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]); await new Promise(resolve => server.close(resolve)); await db.end(); }
});

test('device LED MQTT wraps partial backlight fields in the firmware envelope with QoS1, retainfalse and a bounded broker acknowledgement', async context => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js'); const { ENV } = await import('../dist/config/env.js');
  const original = emqxService.client, legacy = ENV.MQTT_USE_LEGACY_COMMAND_TOPICS, calls = [];
  const client = { connected: true, publish: (topic, payload, options, callback) => { calls.push({ topic, payload: JSON.parse(payload), options }); callback(); } };
  emqxService.client = client; ENV.MQTT_USE_LEGACY_COMMAND_TOPICS = true;
  try {
    const startedAt = Date.now();
    await emqxService.sendDeviceDisplayConfig('led-fixture', { brightness: 0 }); await emqxService.sendDeviceDisplayConfig('led-fixture', { brightness: 100, color_on: '#FF5500', color_off: '#002244' });
    await emqxService.sendSwitchDisplayConfig('led-fixture', 2, { color_off: '#445566' });
    const finishedAt = Date.now();
    assert.deepEqual(calls.map(call => call.payload.payload), [
      { backlight: { brightness: 0 } },
      { backlight: { brightness: 100, color_on: '#FF5500', color_off: '#002244' } },
      { backlight: { color_off: '#445566' } },
    ]);
    for (const { payload } of calls) {
      assert.deepEqual(Object.keys(payload).sort(), ['msgId', 'payload', 'ts', 'v']);
      assert.equal(payload.v, 1);
      assert.equal(new Date(payload.ts).toISOString(), payload.ts);
      assert.ok(Date.parse(payload.ts) >= startedAt && Date.parse(payload.ts) <= finishedAt);
      assert.match(payload.msgId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    }
    assert.equal(new Set(calls.map(call => call.payload.msgId)).size, calls.length);
    assert.ok(calls.every(call => call.topic === 'devices/led-fixture/config' && call.options.qos === 1 && call.options.retain === false));
    const before = calls.length;
    for (const body of [null, [], {}, { brightness: 2, switch: 1 }, { channel: 2 }, { brightness: -1 }, { brightness: 101 }, { brightness: 0.5 }, { brightness: '0' }, { color_on: '#123456\n' }, { color_off: '#FFF' }]) await assert.rejects(emqxService.sendDeviceDisplayConfig('led-fixture', body));
    await assert.rejects(emqxService.sendDeviceDisplayConfig('bad/+/id', { brightness: 2 })); assert.equal(calls.length, before);
    client.connected = false; await assert.rejects(emqxService.sendDeviceDisplayConfig('led-fixture', { brightness: 2 })); client.connected = true;
    client.publish = (_topic, _payload, _options, callback) => callback(new Error('Broker unavailable'));
    await assert.rejects(emqxService.sendDeviceDisplayConfig('led-fixture', { brightness: 2 }), /Broker unavailable/);
    client.publish = (_topic, _payload, _options, callback) => callback(null, { reasonCode: 128 });
    await assert.rejects(emqxService.sendDeviceDisplayConfig('led-fixture', { brightness: 2 }), /publish rejected/);
    client.publish = () => { throw new Error('Publish failed'); };
    await assert.rejects(emqxService.sendDeviceDisplayConfig('led-fixture', { brightness: 2 }), /Publish failed/);
    context.mock.timers.enable({ apis: ['setTimeout'] }); let attempts = 0; client.publish = () => { attempts++; };
    const rejected = assert.rejects(emqxService.sendDeviceDisplayConfig('led-fixture', { brightness: 2 }), /timed out/i); context.mock.timers.tick(8001); await rejected; assert.equal(attempts, 1);
  } finally { context.mock.timers.reset(); emqxService.client = original; ENV.MQTT_USE_LEGACY_COMMAND_TOPICS = legacy; }
});
