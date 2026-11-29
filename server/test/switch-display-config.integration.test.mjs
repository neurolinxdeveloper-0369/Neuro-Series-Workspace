import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';

test('per-switch display settings preserve channels, permissions and broker acceptance semantics', {
  skip: !process.env.NEURO_TEST_DATABASE_URL,
}, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  await authService.ensureTablesExist();
  await homeService.ensureTableExists();
  await deviceService.ensureTablesExist();

  const app = express(); app.use(express.json()); app.use('/devices', deviceRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const suffix = randomBytes(8).toString('hex');
  const userIds = [];
  const defaults = { color_on: '#33B5E5', color_off: '#FFFFFF', brightness: 100 };
  let brokerBehavior = async () => {};
  const published = context.mock.method(emqxService, 'sendSwitchDisplayConfig', async (...args) => brokerBehavior(...args));
  const request = (userId, path, method = 'GET', body) => fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(userId ? { Authorization: 'Bearer ' + authService.generateToken(userId) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const pathFor = (device, channel = 1) => '/devices/' + device + '/switches/' + channel + '/display-config';
  const read = async (userId, device, channel = 1) => {
    const response = await request(userId, pathFor(device, channel));
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json(); assert.equal(result.success, true); assert.equal(result.channel, channel);
    return result.config;
  };
  const patch = async (userId, device, channel, body) => {
    const response = await request(userId, pathFor(device, channel), 'PATCH', body);
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json();
    assert.equal(result.success, true); assert.equal(result.channel, channel);
    assert.equal(result.delivery, 'broker_accepted'); assert.equal(result.hardwareConfirmed, false);
    return result.config;
  };
  const fresh = deviceId => db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE device_id=$1', [deviceId]);
  const stored = async (deviceId, channel) => (await db.query(
    'SELECT display_config FROM device_endpoints WHERE device_id=$1 AND endpoint_index=$2', [deviceId, channel]
  )).rows[0].display_config;
  const addDevice = async (homeId, roomId, tag, model, endpointTypes) => {
    const row = (await db.query(`INSERT INTO devices(home_id,room_id,device_id,mac_4,model_code,custom_name,wifi_ssid,switches,is_online,last_seen_at)
      VALUES($1,$2,$3,'ABCD',$4,$5,'Test Wi-Fi','{"1":false,"2":true}',true,clock_timestamp()) RETURNING id,device_id`,
    [homeId, roomId, 'display-' + tag + '-' + suffix, model, tag])).rows[0];
    for (const [index, type] of endpointTypes.entries()) await db.query(`INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type,state)
      VALUES($1,$2,$3,$4,'{"status":"OFF"}')`, [row.device_id, index + 1, 'Switch ' + (index + 1), type]);
    return row;
  };
  try {
    userIds.push(...(await db.query(`INSERT INTO users(email,full_name)
      SELECT email,email FROM unnest($1::text[]) email RETURNING id`,
    [['owner', 'viewer', 'device-controller', 'room-controller', 'outsider'].map(name => 'display-' + name + '-' + suffix + '@example.test')])).rows.map(row => row.id));
    const [owner, viewer, controller, roomController, outsider] = userIds;
    const homes = (await db.query(`INSERT INTO homes(owner_id,name,property_type)
      VALUES($1,'Display shared home','House'),($2,'Display other home','House') RETURNING id`, [owner, outsider])).rows;
    const homeId = homes[0].id; const privateHomeId = homes[1].id;
    const rooms = (await db.query("INSERT INTO rooms(home_id,name) VALUES($1,'Office'),($1,'Kitchen') RETURNING id", [homeId])).rows;
    const panel = await addDevice(homeId, rooms[0].id, 'panel', 'TP4', ['RELAY', 'RELAY', 'RELAY', 'RELAY']);
    const secondPanel = await addDevice(homeId, rooms[1].id, 'second-panel', 'TP4', ['RELAY', 'RELAY', 'RELAY', 'RELAY']);
    const privatePanel = await addDevice(privateHomeId, null, 'private-panel', 'TP4', ['RELAY']);
    const meter = await addDevice(homeId, rooms[0].id, 'meter', 'EMS1', ['RELAY']);
    const sensorEndpoint = await addDevice(homeId, rooms[0].id, 'sensor-endpoint', 'TP4', ['SENSOR']);
    const missingEndpoint = await addDevice(homeId, rooms[0].id, 'missing-endpoint', 'TP4', ['RELAY']);
    await db.query(`INSERT INTO home_members(home_id,user_id,role,room_ids,device_ids)
      VALUES($1,$2,'view',NULL,NULL),($1,$3,'control','{}',$5),($1,$4,'control',$6,'{}')`,
    [homeId, viewer, controller, roomController, [panel.id], [rooms[0].id]]);

    await context.test('defaults and partial saves are isolated by physical switch and device', async () => {
      assert.deepEqual(await read(owner, panel.id, 1), defaults);
      assert.deepEqual(await read(owner, panel.device_id, 2), defaults);
      assert.equal(published.mock.calls.length, 0);
      await fresh(panel.device_id);
      assert.deepEqual(await patch(owner, panel.id, 1, { brightness: 0 }), { ...defaults, brightness: 0 });
      assert.deepEqual(published.mock.calls.at(-1).arguments, [panel.device_id, 1, { brightness: 0 }]);
      const firstConfig = { ...defaults, brightness: 0, color_on: '#123456' };
      assert.deepEqual(await patch(owner, panel.device_id, 1, { color_on: '#123456' }), firstConfig);
      assert.deepEqual(published.mock.calls.at(-1).arguments, [panel.device_id, 1, { color_on: '#123456' }]);
      assert.deepEqual(await stored(panel.device_id, 1), firstConfig);
      const secondConfig = { color_on: '#ABCDEF', color_off: '#654321', brightness: 100 };
      assert.deepEqual(await patch(owner, panel.device_id, 2, secondConfig), secondConfig);
      assert.deepEqual(await read(owner, panel.device_id, 1), firstConfig);
      assert.deepEqual(await read(owner, panel.device_id, 2), secondConfig);
      assert.deepEqual(await read(owner, secondPanel.device_id, 1), defaults);
      const device = (await db.query('SELECT switches,switch_configs FROM devices WHERE id=$1', [panel.id])).rows[0];
      assert.deepEqual(device.switches, { '1': false, '2': true });
      assert.deepEqual(device.switch_configs, []);
    });

    await context.test('only valid supported relay channels and exact display fields are accepted', async () => {
      const before = published.mock.calls.length;
      const previous = await read(owner, panel.device_id, 1);
      for (const body of [null, [], {}, { color_on: 'red' }, { color_on: '#123' }, { color_off: '#12345678' },
        { color_off: '#GG0000' }, { color_on: 123 }, { color_off: null }, { brightness: -1 }, { brightness: 101 },
        { brightness: 12.5 }, { brightness: '50' }, { brightness: null }, { brightness: true },
        { color_on: '#112233', channel: 2 }, { color_on: '#112233', unexpected: true }, { colorOn: '#112233' }]) {
        assert.equal((await request(owner, pathFor(panel.device_id), 'PATCH', body)).status, 400, JSON.stringify(body));
      }
      for (const channel of [0, -1, 13, '1.5', 'abc']) {
        assert.equal((await request(owner, pathFor(panel.device_id, channel))).status, 400, String(channel));
        assert.equal((await request(owner, pathFor(panel.device_id, channel), 'PATCH', { brightness: 50 })).status, 400, String(channel));
      }
      for (const [device, channel] of [[panel, 5], [meter, 1], [sensorEndpoint, 1], [missingEndpoint, 2]]) {
        assert.equal((await request(owner, pathFor(device.device_id, channel))).status, 404, device.device_id);
        assert.equal((await request(owner, pathFor(device.device_id, channel), 'PATCH', { brightness: 50 })).status, 404, device.device_id);
      }
      assert.equal(published.mock.calls.length, before);
      assert.deepEqual(await read(owner, panel.device_id, 1), previous);
    });

    await context.test('each supported panel model accepts its last switch and rejects a channel beyond it', async () => {
      for (const [model, channels] of [['TP6', 6], ['TP8', 8], ['TP12', 12], ['SN', 2], ['PN', 1]]) {
        const device = await addDevice(homeId, rooms[0].id, 'model-' + model, model, Array(channels).fill('RELAY'));
        assert.deepEqual(await read(owner, device.device_id, channels), defaults);
        const config = await patch(owner, device.device_id, channels, { color_on: '#aabbcc', brightness: 100 });
        assert.deepEqual(config, { ...defaults, color_on: '#AABBCC' });
        assert.deepEqual(published.mock.calls.at(-1).arguments, [device.device_id, channels, { color_on: '#AABBCC', brightness: 100 }]);
        const before = published.mock.calls.length;
        const expectedStatus = channels === 12 ? 400 : 404;
        assert.equal((await request(owner, pathFor(device.device_id, channels + 1))).status, expectedStatus);
        assert.equal((await request(owner, pathFor(device.device_id, channels + 1), 'PATCH', { brightness: 50 })).status, expectedStatus);
        assert.equal(published.mock.calls.length, before);
      }
    });

    await context.test('view-only access reads settings while control remains within the member device or room scope', async () => {
      const before = published.mock.calls.length;
      assert.deepEqual(await read(viewer, panel.device_id, 1), await read(owner, panel.device_id, 1));
      assert.equal((await request(viewer, pathFor(panel.device_id), 'PATCH', { brightness: 25 })).status, 404);
      for (const userId of [owner, viewer, controller, roomController]) {
        assert.equal((await request(userId, pathFor(privatePanel.device_id))).status, 404);
        assert.equal((await request(userId, pathFor(privatePanel.device_id), 'PATCH', { brightness: 25 })).status, 404);
      }
      assert.equal((await request(outsider, pathFor(panel.device_id))).status, 404);
      assert.equal((await request(outsider, pathFor(panel.device_id), 'PATCH', { brightness: 25 })).status, 404);
      assert.equal((await request(null, pathFor(panel.device_id))).status, 401);
      assert.equal((await request(null, pathFor(panel.device_id), 'PATCH', { brightness: 25 })).status, 401);
      for (const userId of [controller, roomController]) {
        assert.equal((await request(userId, pathFor(secondPanel.device_id))).status, 404);
        assert.equal((await request(userId, pathFor(secondPanel.device_id), 'PATCH', { brightness: 25 })).status, 404);
      }
      assert.equal(published.mock.calls.length, before);
      await fresh(panel.device_id);
      assert.equal((await patch(controller, panel.device_id, 1, { brightness: 25 })).brightness, 25);
      assert.equal((await patch(roomController, panel.device_id, 2, { brightness: 35 })).brightness, 35);
      assert.equal(published.mock.calls.length, before + 2);
    });

    await context.test('offline devices and broker failures do not persist an unaccepted change', async () => {
      const previous = await read(owner, panel.device_id, 1);
      const before = published.mock.calls.length;
      for (const [online, seenAt] of [[false, new Date()], [true, new Date(Date.now() - 30000)], [true, null]]) {
        await db.query('UPDATE devices SET is_online=$2,last_seen_at=$3 WHERE device_id=$1', [panel.device_id, online, seenAt]);
        assert.equal((await request(owner, pathFor(panel.device_id), 'PATCH', { brightness: 77 })).status, 409);
        assert.deepEqual(await read(owner, panel.device_id, 1), previous);
      }
      assert.equal(published.mock.calls.length, before);
      await fresh(panel.device_id);
      for (const message of ['MQTT broker offline', 'Display configuration publish timed out']) {
        brokerBehavior = async () => { throw new Error(message); };
        assert.equal((await request(owner, pathFor(panel.device_id), 'PATCH', { brightness: 77 })).status, 503);
        assert.deepEqual(await stored(panel.device_id, 1), previous);
      }
      brokerBehavior = async () => {};
      assert.equal((await patch(owner, panel.device_id, 1, { brightness: 75 })).brightness, 75);
    });

    await context.test('overlapping partial saves retain both fields and keep other switches unchanged', async () => {
      const first = await read(owner, panel.device_id, 1);
      const second = await read(owner, panel.device_id, 2);
      await fresh(panel.device_id);
      brokerBehavior = async () => new Promise(resolve => setTimeout(resolve, 40));
      const outcomes = await Promise.all([
        patch(owner, panel.device_id, 3, { color_on: '#224466' }),
        patch(owner, panel.device_id, 3, { brightness: 17 }),
      ]);
      assert.equal(outcomes.length, 2);
      assert.deepEqual(await read(owner, panel.device_id, 3), { ...defaults, color_on: '#224466', brightness: 17 });
      assert.deepEqual(await stored(panel.device_id, 3), { ...defaults, color_on: '#224466', brightness: 17 });
      assert.deepEqual(await read(owner, panel.device_id, 1), first);
      assert.deepEqual(await read(owner, panel.device_id, 2), second);
      brokerBehavior = async () => {};
    });
  } finally {
    brokerBehavior = async () => {};
    await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]);
    await new Promise(resolve => server.close(resolve));
    await db.end();
  }
});

test('switch display MQTT uses the exact confirmed payload, never retains it, and bounds broker acknowledgement', async context => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  const { ENV } = await import('../dist/config/env.js');
  const previousClient = emqxService.client;
  const previousLegacy = ENV.MQTT_USE_LEGACY_COMMAND_TOPICS;
  const calls = [];
  const client = {
    connected: true,
    publish(topic, payload, options, callback) {
      calls.push({ topic, payload: JSON.parse(payload), options });
      callback();
    },
  };
  emqxService.client = client;
  ENV.MQTT_USE_LEGACY_COMMAND_TOPICS = true;
  try {
    await emqxService.sendSwitchDisplayConfig('display-panel-TP4', 1, { brightness: 0 });
    await emqxService.sendSwitchDisplayConfig('display-panel-TP4', 2, { color_on: '#112233', color_off: '#AABBCC', brightness: 90 });
    await emqxService.sendSwitchDisplayConfig('display-panel-TP4', 3, { color_on: '#445566', color_off: '#DDEEFF' });
    assert.deepEqual(calls, [
      { topic: 'devices/display-panel-TP4/config', payload: { switch: 1, brightness: 0 }, options: { qos: 1, retain: false } },
      { topic: 'devices/display-panel-TP4/config', payload: { switch: 2, color_on: '#112233', color_off: '#AABBCC', brightness: 90 }, options: { qos: 1, retain: false } },
      { topic: 'devices/display-panel-TP4/config', payload: { switch: 3, color_on: '#445566', color_off: '#DDEEFF' }, options: { qos: 1, retain: false } },
    ]);
    const before = calls.length;
    for (const [id, channel, patch] of [
      ['bad/+/id', 1, { brightness: 50 }], ['display-panel-TP4', 0, { brightness: 50 }],
      ['display-panel-TP4', 1.5, { brightness: 50 }], ['display-panel-TP4', 1, {}],
      ['display-panel-TP4', 1, { brightness: 50, switch: 2 }],
    ]) await assert.rejects(emqxService.sendSwitchDisplayConfig(id, channel, patch));
    assert.equal(calls.length, before);
    client.connected = false;
    await assert.rejects(emqxService.sendSwitchDisplayConfig('display-panel-TP4', 1, { brightness: 50 }));
    assert.equal(calls.length, before);
    client.connected = true;
    client.publish = (_topic, _payload, _options, callback) => callback(new Error('Broker rejected display update'));
    await assert.rejects(emqxService.sendSwitchDisplayConfig('display-panel-TP4', 1, { brightness: 50 }), /Broker rejected/);

    context.mock.timers.enable({ apis: ['setTimeout'] });
    let attempts = 0;
    client.publish = () => { attempts++; };
    const timedOut = assert.rejects(emqxService.sendSwitchDisplayConfig('display-panel-TP4', 1, { color_off: '#FFFFFF' }), /timed out/i);
    context.mock.timers.tick(8001);
    await timedOut;
    assert.equal(attempts, 1);
  } finally {
    context.mock.timers.reset();
    emqxService.client = previousClient;
    ENV.MQTT_USE_LEGACY_COMMAND_TOPICS = previousLegacy;
  }
});
