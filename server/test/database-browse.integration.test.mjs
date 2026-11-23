import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';

test('OTA database browsing scopes owned homes, rooms and devices with safe contact filtering', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { otaRouter } = await import('../dist/modules/ota/ota.controller.js');
  const { issueOtaSession } = await import('../dist/modules/ota/ota.auth.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  const app = express(); app.use(express.json()); app.use('/ota', otaRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/ota/database/browse';
  const suffix = randomBytes(8).toString('hex');
  const userIds = [];
  let token = issueOtaSession();
  const request = path => fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
  const read = async path => {
    const response = await request(path); assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json(); assert.equal(result.success, true);
    assert.equal(/PRIVATE-|wifi|password|avatar|address|latitude|longitude|token|auth_identities/i.test(JSON.stringify(result)), false);
    return result;
  };
  const createDevice = async (home, room, name, online = false, age = 0) => (await db.query(`INSERT INTO devices
    (home_id,room_id,device_id,mac_4,model_code,custom_name,wifi_ssid,firmware_version,is_online,last_seen_at)
    VALUES($1,$2,$3,'ABCD','TP8',$4,'PRIVATE-WIFI-SSID','1.2.4',$5,NOW()-$6::int*INTERVAL '1 second') RETURNING id`,
  [home, room, name + '-' + suffix, name, online, age])).rows[0].id;
  try {
    const created = (await db.query(`INSERT INTO users(full_name,email,phone_number) VALUES
      ($1,$2,$3),($4,$5,NULL),($6,NULL,$7),($8,$9,NULL) RETURNING id`, [
      'Browse owner ' + suffix, 'browse-owner-' + suffix + '@example.test', '+9199' + suffix,
      'Browse email ' + suffix, 'browse-email-' + suffix + '@example.test',
      'Browse phone ' + suffix, '+9188' + suffix,
      'Browse other ' + suffix, 'browse-other-' + suffix + '@example.test',
    ])).rows;
    userIds.push(...created.map(row => row.id)); const [owner, emailOnly, phoneOnly, other] = userIds;
    const homes = (await db.query(`INSERT INTO homes(owner_id,name,property_type,default_wifi_ssid,wifi_password_encrypted,address_line,latitude,longitude)
      VALUES($1,'A home','House','PRIVATE-SSID','PRIVATE-PASSWORD','PRIVATE-ADDRESS',17,78),
      ($1,'B empty home','House',NULL,NULL,NULL,NULL,NULL),($2,'Other home','House',NULL,NULL,NULL,NULL,NULL) RETURNING id`, [owner, other])).rows;
    const [home, emptyHome, otherHome] = homes.map(row => row.id);
    const rooms = (await db.query(`INSERT INTO rooms(home_id,name) VALUES($1,'Bedroom'),($1,'Living room'),($2,'Other room') RETURNING id`, [home, otherHome])).rows;
    const [bedroom, livingRoom, otherRoom] = rooms.map(row => row.id);
    const bedroomDevice = await createDevice(home, bedroom, 'Bedroom panel', true, 0);
    const livingDevice = await createDevice(home, livingRoom, 'Living panel', true, 30);
    const unassignedDevice = await createDevice(home, null, 'Unassigned panel');
    await createDevice(otherHome, otherRoom, 'Other panel', true, 0);
    // Shared homes are deliberately absent from the owner's hierarchy.
    await db.query('INSERT INTO home_members(home_id,user_id) VALUES($1,$2)', [otherHome, owner]);

    token = ''; assert.equal((await request('/users')).status, 401);
    token = authService.generateToken(owner); assert.equal((await request('/users')).status, 401);
    token = issueOtaSession();
    const all = await read('/users?search=' + suffix);
    assert.equal(all.total, 4); assert.equal(all.page, 1); assert.equal(all.pageSize, 50);
    assert.deepEqual(Object.keys(all.users[0]).sort(), ['id', 'full_name', 'email', 'phone_number', 'homes', 'devices'].sort());
    assert.deepEqual(all.users.find(user => user.id === owner), { id: owner, full_name: 'Browse owner ' + suffix, email: 'browse-owner-' + suffix + '@example.test', phone_number: '+9199' + suffix, homes: 2, devices: 3 });
    const emails = await read('/users?search=' + suffix + '&contact=email');
    assert.equal(emails.total, 3); assert.equal(emails.users.some(user => user.id === phoneOnly), false); assert.ok(emails.users.some(user => user.id === emailOnly));
    const phones = await read('/users?search=' + suffix + '&contact=phone');
    assert.equal(phones.total, 2); assert.deepEqual(new Set(phones.users.map(user => user.id)), new Set([owner, phoneOnly]));
    assert.equal((await read('/users?contact=email&search=' + encodeURIComponent('Browse owner ' + suffix))).total, 0);
    assert.equal((await read('/users?contact=phone&search=' + encodeURIComponent('browse-owner-' + suffix))).total, 0);
    assert.equal((await read('/users?search=' + owner)).users[0].id, owner);
    assert.equal((await read('/users?search=' + encodeURIComponent("' OR 1=1--"))).total, 0);
    const first = await read('/users?search=' + suffix + '&page=1&pageSize=2');
    const second = await read('/users?search=' + suffix + '&page=2&pageSize=2');
    assert.equal(first.total, 4); assert.equal(first.users.length, 2); assert.equal(second.users.length, 2);
    assert.equal(new Set([...first.users, ...second.users].map(user => user.id)).size, 4);

    const ownerPath = '/users/' + owner + '/homes';
    const homePath = ownerPath + '/' + home;
    assert.deepEqual((await read(ownerPath)).homes, [
      { id: home, name: 'A home', rooms: 2, devices: 3 }, { id: emptyHome, name: 'B empty home', rooms: 0, devices: 0 },
    ]);
    assert.deepEqual((await read('/users/' + phoneOnly + '/homes')).homes, []);
    assert.deepEqual(await read(homePath + '/rooms'), { success: true, rooms: [{ id: bedroom, name: 'Bedroom', devices: 1 }, { id: livingRoom, name: 'Living room', devices: 1 }], unassignedDevices: 1 });
    const devices = await read(homePath + '/devices');
    assert.equal(devices.total, 3); assert.deepEqual(new Set(devices.devices.map(device => device.id)), new Set([bedroomDevice, livingDevice, unassignedDevice]));
    assert.deepEqual(Object.keys(devices.devices[0]).sort(), ['id', 'device_id', 'custom_name', 'model_code', 'room_id', 'room_name', 'firmware_version', 'is_online', 'created_at'].sort());
    assert.equal(devices.devices.find(device => device.id === bedroomDevice).is_online, true);
    assert.equal(devices.devices.find(device => device.id === livingDevice).is_online, false);
    const unassigned = await read(homePath + '/devices?roomId=unassigned');
    assert.equal(unassigned.total, 1); assert.equal(unassigned.devices[0].id, unassignedDevice); assert.equal(unassigned.devices[0].room_id, null); assert.equal(unassigned.devices[0].room_name, null);
    const bedroomDevices = await read(homePath + '/devices?roomId=' + bedroom.toUpperCase());
    assert.equal(bedroomDevices.total, 1); assert.equal(bedroomDevices.devices[0].id, bedroomDevice);
    const deviceFirst = await read(homePath + '/devices?pageSize=2'); const deviceSecond = await read(homePath + '/devices?pageSize=2&page=2');
    assert.equal(deviceFirst.total, 3); assert.equal(deviceFirst.devices.length, 2); assert.equal(deviceSecond.devices.length, 1);
    assert.equal(new Set([...deviceFirst.devices, ...deviceSecond.devices].map(device => device.id)).size, 3);
    assert.equal((await read(ownerPath + '/' + emptyHome + '/devices')).total, 0);
    assert.deepEqual((await read(ownerPath + '/' + emptyHome + '/rooms')).rooms, []);

    for (const path of ['/users?contact=unknown', '/users?contact=email&contact=phone', '/users?search=' + 'x'.repeat(161), '/users?search=a&search=b', '/users?page=0', '/users?pageSize=51', '/users?pageSize=1&pageSize=2', '/users/not-a-uuid/homes', ownerPath + '/not-a-uuid/rooms', homePath + '/devices?roomId=bad', homePath + '/devices?roomId=all&roomId=unassigned', homePath + '/devices?pageSize=51']) {
      assert.equal((await request(path)).status, 400, path);
    }
    for (const path of ['/users/' + randomUUID() + '/homes', '/users/' + randomUUID() + '/homes/' + home + '/rooms', ownerPath + '/' + otherHome + '/rooms', ownerPath + '/' + otherHome + '/devices', homePath + '/devices?roomId=' + otherRoom, homePath + '/devices?roomId=' + randomUUID()]) {
      assert.equal((await request(path)).status, 404, path);
    }
  } finally {
    await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]);
    await new Promise(resolve => server.close(resolve)); await db.end();
  }
});
