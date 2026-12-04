import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('owner can invite, grant access to one home, and revoke membership', {
  skip: !process.env.NEURO_TEST_DATABASE_URL,
}, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');

  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { homeRouter } = await import('../dist/modules/homes/home.controller.js');
  const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { notificationRouter, initializeNotifications } = await import('../dist/modules/notifications/notification.controller.js');

  await authService.ensureTablesExist();
  await homeService.ensureTableExists();
  await deviceService.ensureTablesExist();
  await initializeNotifications();
  const { initializeHistory } = await import('../dist/modules/history/history.service.js');
  const { routineRouter } = await import('../dist/modules/routines/routine.controller.js');
  const { routineService } = await import('../dist/modules/routines/routine.service.js');
  await routineService.ensureTableExists();
  await initializeHistory();

  const app = express();
  app.use(express.json());
  app.use('/homes', homeRouter);
  app.use('/devices', deviceRouter);
  app.use('/notifications', notificationRouter);
  app.use('/routines', routineRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const ids = [];
  const addresses = [];
  try {
    const suffix = randomBytes(8).toString('hex');
    addresses.push(...['owner', 'member', 'other', 'viewer', 'controller', 'claimant-one', 'claimant-two', 'expired'].map(role => role + '-' + suffix + '@example.test'));
    const users = await db.query(
      "INSERT INTO users (email, full_name) SELECT email, email FROM unnest($1::text[]) AS email RETURNING id",
      [addresses]
    );
    ids.push(...users.rows.map(user => user.id));
    const [owner, member, other] = ids;
    await db.query("INSERT INTO email_otps (email, otp, expires_at) VALUES ($1, $2, NOW() + INTERVAL '10 minutes')", [addresses[0], '102938']);
    for (let attempt = 0; attempt < 5; attempt++) {
      await assert.rejects(authService.verifyEmailOtp(addresses[0], '493821'), error => error.code === (attempt === 4 ? 'OTP_ATTEMPTS_EXHAUSTED' : 'OTP_INVALID'));
    }
    await assert.rejects(authService.verifyEmailOtp(addresses[0], '102938'), error => error.code === 'OTP_ATTEMPTS_EXHAUSTED');
    await db.query("INSERT INTO email_otps (email, otp, expires_at) VALUES ($1, $2, NOW() + INTERVAL '10 minutes')", [addresses[1], '102938']);
    const verification = await Promise.allSettled([
      authService.verifyEmailOtp(addresses[1], '102938'),
      authService.verifyEmailOtp(addresses[1], '102938'),
    ]);
    assert.equal(verification.filter(result => result.status === 'fulfilled').length, 1);
    const request = (id, path, method = 'GET', body) => fetch(url + path, {
      method,
      headers: { Authorization: 'Bearer ' + authService.generateToken(id), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sharedHome = (await db.query(
      "INSERT INTO homes (owner_id, name, property_type) VALUES ($1, 'Shared test home', 'House') RETURNING id",
      [owner]
    )).rows[0].id;
    const privateHome = (await db.query(
      "INSERT INTO homes (owner_id, name, property_type) VALUES ($1, 'Private test home', 'House') RETURNING id",
      [owner]
    )).rows[0].id;
    const room = await homeService.createRoom(sharedHome, 'Office');
    const wifiUpdate = await request(owner, '/homes/' + sharedHome, 'PUT', { default_wifi_ssid: 'Home WiFi test', wifi_password: 'TestWifiPassword123!' });
    assert.equal(wifiUpdate.status, 200);
    const wifiHome = (await wifiUpdate.json()).home;
    assert.equal(wifiHome.default_wifi_ssid, 'Home WiFi test');
    assert.equal(wifiHome.wifi_password, undefined);
    assert.equal(wifiHome.wifi_password_encrypted, undefined);
    const savedWifi = (await db.query('SELECT wifi_password_encrypted FROM homes WHERE id=$1', [sharedHome])).rows[0];
    assert.ok(savedWifi.wifi_password_encrypted);
    assert.notEqual(savedWifi.wifi_password_encrypted, 'TestWifiPassword123!');
    assert.deepEqual(await homeService.getHomeWifiCredentials(sharedHome, owner), { ssid: 'Home WiFi test', password: 'TestWifiPassword123!' });
    assert.equal((await request(owner, '/homes/' + sharedHome, 'PUT', { default_wifi_ssid: 'Home WiFi test' })).status, 200);
    assert.equal((await homeService.getHomeWifiCredentials(sharedHome, owner)).password, 'TestWifiPassword123!');
    assert.equal((await request(member, '/homes/' + sharedHome, 'PUT', { default_wifi_ssid: 'Forbidden' })).status, 404);
    assert.equal((await request(owner, '/homes/' + sharedHome, 'PUT', { default_wifi_ssid: 'a'.repeat(33) })).status, 400);
    assert.equal((await request(owner, '/homes/' + sharedHome, 'PUT', { wifi_password: 'short' })).status, 400);
    assert.equal((await request(owner, '/homes/' + sharedHome, 'PUT', { default_wifi_ssid: 'Open test', wifi_password: '' })).status, 200);
    assert.deepEqual(await homeService.getHomeWifiCredentials(sharedHome, owner), { ssid: 'Open test', password: '' });
    assert.equal(room.image_path, 'Rooms Images/Office.png');
    assert.equal((await homeService.getRoomsByHome(sharedHome, owner)).find(item => item.id === room.id).image_path, room.image_path);
    const provisionResponse = await request(owner, '/devices/provision', 'POST', {
      homeId: sharedHome, roomId: room.id, deviceId: 'test-' + suffix, modelCode: 'TP4',
      customName: 'Fixture panel', wifiSsid: 'Fixture Wi-Fi',
    });
    assert.equal(provisionResponse.status, 201);
    const panel = await provisionResponse.json();
    assert.equal(panel.device.is_online, false);
    assert.equal(panel.device.ip_address, null);
    const statusPath = '/devices/' + panel.deviceId + '/pairing-status?after=' + encodeURIComponent(panel.verificationFrom);
    const status = async () => (await (await request(owner, statusPath)).json()).online;
    assert.equal(await status(), false);
    assert.equal((await request(other, statusPath)).status, 404);
    assert.equal((await request(owner, '/devices/' + panel.deviceId + '/pairing-status?after=invalid')).status, 400);
    await db.query("UPDATE devices SET is_online=TRUE,last_seen_at=$2::timestamptz-INTERVAL '1 second' WHERE device_id=$1", [panel.deviceId, panel.verificationFrom]);
    assert.equal(await status(), false);
    await db.query("UPDATE devices SET last_seen_at=clock_timestamp() WHERE device_id=$1", [panel.deviceId]);
    assert.equal(await status(), true);
    const stalePath = '/devices/' + panel.deviceId + '/pairing-status?after=2000-01-01';
    await db.query("UPDATE devices SET last_seen_at=clock_timestamp()-INTERVAL '20 seconds' WHERE device_id=$1", [panel.deviceId]);
    assert.equal((await (await request(owner, stalePath)).json()).online, false);
    await db.query("UPDATE devices SET is_online=FALSE,last_seen_at=NULL WHERE device_id=$1", [panel.deviceId]);
    const inviteResponse = await request(owner, '/homes/' + sharedHome + '/invitations', 'POST', { email: addresses[1] });
    assert.equal(inviteResponse.status, 201);
    const { code } = await inviteResponse.json();
    const history = await (await request(owner, '/homes/' + sharedHome + '/invitations')).json();
    assert.equal(JSON.stringify(history).includes(code), false);
    assert.equal((await request(other, '/homes/join', 'POST', { code })).status, 400);
    assert.equal((await request(member, '/homes/join', 'POST', { code })).status, 200);
    assert.equal((await request(member, '/homes/join', 'POST', { code })).status, 400);

    const { homes } = await (await request(member, '/homes')).json();
    assert.deepEqual(homes.map(home => home.id), [sharedHome]);
    assert.equal((await request(member, '/homes/' + sharedHome + '/rooms')).status, 200);
    assert.equal((await request(member, '/devices/home/' + sharedHome)).status, 200);
    assert.equal((await request(member, '/devices/' + panel.deviceId)).status, 200);
    assert.equal((await request(member, '/devices/home/' + privateHome)).status, 404);
    assert.equal((await request(member, '/homes/' + sharedHome + '/rooms', 'POST', { name: 'Forbidden test' })).status, 404);
    assert.equal((await request(member, '/devices/' + panel.deviceId, 'PATCH', { name: 'New panel', roomId: room.id })).status, 404);
    assert.equal((await request(owner, '/devices/' + panel.deviceId, 'PATCH', { name: 'New panel', roomId: room.id })).status, 200);
    const sensor = await deviceService.provisionDevice({
      homeId: sharedHome, roomId: room.id, deviceId: 'meter-' + suffix, modelCode: 'SHUB',
      customName: 'Fixture sensor', wifiSsid: 'Fixture Wi-Fi',
    });
    await deviceService.handleTelemetryUpdate(sensor.deviceId, {
      readings: { '1': { value: 24.75, unit: '?C' }, '2': { value: 66, unit: '%' } },
      alerts: { over_voltage: true },
    });
    await deviceService.handleTelemetryUpdate(sensor.deviceId, { alerts: { over_voltage: true } });
    const devices = (await (await request(member, '/devices/home/' + sharedHome)).json()).devices;
    const endpoint = devices.find(device => device.device_id === sensor.deviceId).endpoints[0];
    assert.equal(endpoint.state.reading.value, 24.75);
    assert.equal(endpoint.state.reading.unit, '?C');
    assert.ok(endpoint.state.reading.reportedAt);
    const items = (await (await request(member, '/notifications')).json()).notifications;
    // Pairing-status checks also create real online/offline notifications for the panel.
    const sensorItems = items.filter(item => item.device_name === 'Fixture sensor');
    assert.deepEqual(sensorItems.map(item => item.kind).sort(), ['alert', 'online']);
    assert.ok(sensorItems.every(item => item.home_id === sharedHome && item.device_id === sensor.device.id));
    assert.equal((await (await request(other, '/notifications')).json()).notifications.length, 0);
    assert.equal((await request(member, '/notifications/read', 'POST', { ids: items.map(item => item.id) })).status, 200);
    assert.ok((await (await request(member, '/notifications')).json()).notifications.every(item => item.read));
    assert.ok((await (await request(owner, '/notifications')).json()).notifications.every(item => !item.read));
    const scope = { role: 'view', roomIds: [], deviceIds: [panel.device.id] };
    assert.equal((await request(owner, '/homes/' + sharedHome + '/members/' + member, 'PATCH', scope)).status, 200);
    const memberHomes = (await (await request(member, '/homes')).json()).homes;
    const memberHome = memberHomes.find(home => home.id === sharedHome);
    assert.equal(memberHome.access_role, 'view');
    assert.deepEqual(memberHome.access_room_ids, []);
    assert.deepEqual(memberHome.access_device_ids, [panel.device.id]);
    assert.equal(memberHome.wifi_password, undefined);
    assert.equal(memberHome.wifi_password_encrypted, undefined);
    assert.equal(memberHomes.some(home => home.id === privateHome), false);
    const ownerHome = (await (await request(owner, '/homes')).json()).homes.find(home => home.id === sharedHome);
    assert.equal(ownerHome.access_role, 'owner');
    assert.equal(ownerHome.access_room_ids, null);
    assert.equal(ownerHome.access_device_ids, null);
    const scoped = (await (await request(member, '/devices/home/' + sharedHome)).json()).devices;
    assert.deepEqual(scoped.map(device => [device.id, device.can_control]), [[panel.device.id, false]]);
    assert.equal((await request(member, '/devices/' + sensor.deviceId + '/activity')).status, 404);
    assert.equal((await request(member, '/devices/' + panel.deviceId + '/action', 'POST', { action: 'on', channel: 1 })).status, 404);
    const scopedNotifications = (await (await request(member, '/notifications')).json()).notifications;
    const panelNotificationIds = items.filter(item => item.device_name !== 'Fixture sensor').map(item => item.id).sort();
    assert.deepEqual(scopedNotifications.map(item => item.id).sort(), panelNotificationIds);
    assert.equal((await request(owner, '/devices/' + panel.deviceId + '/action', 'POST', { action: 'on', channel: 1 })).status, 400);
    await deviceService.handleTelemetryUpdate(panel.deviceId, { switches: { '1': true } });
    const activity = (await (await request(owner, '/devices/' + panel.deviceId + '/activity')).json()).entries;
    assert.ok(activity.some(entry => entry.outcome === 'reported' && entry.target === true));
    assert.ok(activity.some(entry => entry.outcome === 'failed' && entry.failure === 'Device offline'));
    const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
    const publish = context.mock.method(emqxService, 'sendSwitchCommand', async () => {});
    assert.equal((await request(owner, '/devices/' + panel.deviceId + '/action', 'POST', { action: 'off', channel: 1 })).status, 200);
    assert.equal(publish.mock.calls.length, 1);
    const sent = (await (await request(owner, '/devices/' + panel.deviceId + '/activity')).json()).entries;
    assert.equal(sent[0].outcome, 'sent');
    await deviceService.handleTelemetryUpdate(panel.deviceId, { switches: { '1': false } });
    const observed = (await (await request(owner, '/devices/' + panel.deviceId + '/activity')).json()).entries;
    assert.equal(observed[0].outcome, 'observed');
    assert.ok(observed[0].observed_at);

    const [, , , viewer, controller, claimantOne, claimantTwo, expiredMember] = ids;
    const createLink = async role => {
      const response = await request(owner, '/homes/' + sharedHome + '/invitations', 'POST', {
        access: { role, roomIds: null, deviceIds: null },
      });
      assert.equal(response.status, 201);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const result = await response.json();
      const pending = (await (await request(owner, '/homes/' + sharedHome + '/invitations')).json()).invitations.find(item => item.id === result.id);
      assert.equal(pending.role, role);
      assert.equal(pending.room_ids, null);
      assert.equal(pending.device_ids, null);
      assert.equal(Date.parse(pending.expires_at), Date.parse(result.expiresAt));
      return result;
    };
    const membership = async userId => (await db.query(
      'SELECT role,room_ids,device_ids FROM home_members WHERE home_id=$1 AND user_id=$2', [sharedHome, userId]
    )).rows[0];

    await context.test('a view-only link keeps its stored grant despite recipient permission changes', async () => {
      const invite = await createLink('view');
      assert.ok(new Date(invite.expiresAt).getTime() > Date.now());
      assert.equal((await request(owner, '/homes/join', 'POST', { code: invite.code })).status, 400);
      assert.equal((await request(viewer, '/homes/join', 'POST', {
        code: invite.code, role: 'control', access: { role: 'control', roomIds: null, deviceIds: null },
      })).status, 200);
      assert.deepEqual(await membership(viewer), { role: 'view', room_ids: null, device_ids: null });
      const visible = (await (await request(viewer, '/devices/home/' + sharedHome)).json()).devices;
      assert.ok(visible.length >= 2);
      assert.ok(visible.every(device => device.can_control === false));
      assert.equal((await request(viewer, '/devices/' + panel.deviceId)).status, 200);
      const before = publish.mock.calls.length;
      assert.equal((await request(viewer, '/devices/' + panel.deviceId + '/action', 'POST', { action: 'on', channel: 1 })).status, 404);
      assert.equal(publish.mock.calls.length, before);
      assert.equal((await request(other, '/homes/join', 'POST', { code: invite.code })).status, 400);
      assert.equal(await membership(other), undefined);
    });

    await context.test('full access controls devices without receiving home ownership or sharing rights', async () => {
      const invite = await createLink('control');
      assert.equal((await request(controller, '/homes/join', 'POST', {
        code: invite.code, role: 'view', access: { role: 'view', roomIds: [], deviceIds: [] },
      })).status, 200);
      assert.deepEqual(await membership(controller), { role: 'control', room_ids: null, device_ids: null });
      const visible = (await (await request(controller, '/devices/home/' + sharedHome)).json()).devices;
      assert.ok(visible.length >= 2);
      assert.ok(visible.every(device => device.can_control === true));
      await deviceService.handleTelemetryUpdate(panel.deviceId, { switches: { '1': true } });
      const before = publish.mock.calls.length;
      assert.equal((await request(controller, '/devices/' + panel.deviceId + '/action', 'POST', { action: 'off', channel: 1 })).status, 200);
      assert.equal(publish.mock.calls.length, before + 1);
      assert.deepEqual(publish.mock.calls.at(-1).arguments, [panel.deviceId, 1, false]);

      for (const userId of [viewer, controller]) {
        for (const [path, method, body] of [
          ['/homes/' + sharedHome + '/invitations', 'POST', { access: { role: 'control', roomIds: null, deviceIds: null } }],
          ['/homes/' + sharedHome + '/invitations', 'GET'],
          ['/homes/' + sharedHome + '/invitations/' + invite.id, 'DELETE'],
          ['/homes/' + sharedHome + '/members', 'GET'],
          ['/homes/' + sharedHome + '/members/' + userId, 'PATCH', { role: 'control', roomIds: null, deviceIds: null }],
          ['/homes/' + sharedHome + '/members/' + member, 'DELETE'],
          ['/homes/' + sharedHome + '/wifi', 'GET'],
          ['/homes/' + sharedHome, 'PUT', { name: 'Not permitted' }],
          ['/homes/' + sharedHome, 'DELETE'],
          ['/homes/' + sharedHome + '/rooms', 'POST', { name: 'Not permitted' }],
          ['/devices/' + panel.deviceId, 'PATCH', { name: 'Not permitted', roomId: room.id }],
          ['/devices/' + panel.deviceId, 'DELETE'],
          ['/devices/' + panel.deviceId + '/switches/config', 'POST', { configs: [] }],
        ]) {
          assert.equal((await request(userId, path, method, body)).status, 404, method + ' ' + path);
        }
        assert.equal((await request(userId, '/devices/home/' + privateHome)).status, 404);
      }
      assert.equal((await request(owner, '/homes/' + sharedHome + '/members')).status, 200);
      assert.equal((await request(owner, '/homes/' + sharedHome + '/invitations', 'POST', { access: { role: 'owner' } })).status, 400);
      assert.equal((await request(owner, '/homes/' + sharedHome + '/members/' + controller, 'DELETE')).status, 200);
      assert.equal((await request(controller, '/devices/home/' + sharedHome)).status, 404);
      assert.equal((await request(controller, '/devices/' + panel.deviceId + '/action', 'POST', { action: 'on', channel: 1 })).status, 404);
      assert.equal(publish.mock.calls.length, before + 1);
    });

    await context.test('links expire, can be revoked, and can be claimed by only one recipient', async () => {
      const expired = await createLink('view');
      await db.query("UPDATE home_invitations SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1", [expired.id]);
      assert.equal((await request(expiredMember, '/homes/join', 'POST', { code: expired.code })).status, 400);
      assert.equal(await membership(expiredMember), undefined);
      const revoked = await createLink('control');
      assert.equal((await request(owner, '/homes/' + sharedHome + '/invitations/' + revoked.id, 'DELETE')).status, 200);
      assert.equal((await request(expiredMember, '/homes/join', 'POST', { code: revoked.code })).status, 400);
      assert.equal(await membership(expiredMember), undefined);

      const singleUse = await createLink('view');
      const claims = await Promise.all([claimantOne, claimantTwo].map(userId => request(userId, '/homes/join', 'POST', { code: singleUse.code })));
      assert.deepEqual(claims.map(response => response.status).sort(), [200, 400]);
      const winner = [claimantOne, claimantTwo][claims.findIndex(response => response.status === 200)];
      const loser = winner === claimantOne ? claimantTwo : claimantOne;
      assert.deepEqual(await membership(winner), { role: 'view', room_ids: null, device_ids: null });
      assert.equal(await membership(loser), undefined);
      assert.equal((await request(owner, '/homes/' + sharedHome + '/members/' + winner, 'DELETE')).status, 200);
      assert.equal((await request(winner, '/devices/home/' + sharedHome)).status, 404);
      assert.equal((await request(loser, '/homes/join', 'POST', { code: singleUse.code })).status, 400);
    });

    const meter = await deviceService.provisionDevice({
      homeId: sharedHome, roomId: room.id, deviceId: 'energy-' + suffix, modelCode: 'EM1',
      customName: 'Fixture energy meter', wifiSsid: 'Fixture Wi-Fi',
    });
    assert.equal((await request(owner, '/devices/' + meter.deviceId + '/energy-threshold', 'PUT', { watts: 100 })).status, 200);
    await deviceService.handleTelemetryUpdate(meter.deviceId, { energy_kwh: 10, power: 80 });
    await deviceService.handleTelemetryUpdate(meter.deviceId, { energy_kwh: 10.25, power: 120 });
    await deviceService.handleTelemetryUpdate(meter.deviceId, { energy_kwh: 10.4, power: 130 });
    await deviceService.handleTelemetryUpdate(meter.deviceId, { energy_kwh: 0, power: 130 });
    const energy = (await (await request(owner, '/devices/' + meter.deviceId + '/energy?period=month')).json());
    // Legacy frames have no measurement time. Retain the counter increase
    // without attributing it to a day using the server's receipt clock.
    assert.equal(energy.periods[0].kwh, 0);
    assert.equal(energy.periods[0].unallocatedKwh, 0.4);
    assert.ok(energy.periods[0].gaps > 0);
    assert.equal(energy.watts, 100);
    const daily = await (await request(owner, '/devices/' + meter.deviceId + '/energy?period=day')).json();
    assert.equal(daily.periods[0].kwh, 0);
    assert.equal(daily.periods[0].unallocatedKwh, 0.4);
    const alertFeed = (await (await request(owner, '/notifications')).json()).notifications;
    assert.equal(alertFeed.filter(item => item.detail?.includes('configured limit')).length, 1);

    const scheduleResponse = await request(owner, '/routines', 'POST', {
      name: 'Fixture timed-only schedule', homeId: sharedHome, type: 'schedule', icon: 'sun',
      scheduleTime: '07:00 AM IST', scheduleOffTime: '10:00 PM IST', repeatDays: ['Fri'],
      actions: [{ deviceId: meter.deviceId, deviceName: 'Fixture energy meter', channel: 1, targetState: true }],
    });
    assert.equal(scheduleResponse.status, 201);
    const savedSchedule = (await scheduleResponse.json()).routine;
    assert.equal((await request(owner, '/routines/' + savedSchedule.id + '/run', 'POST')).status, 400);
    assert.equal(Number((await db.query('SELECT COUNT(*) AS count FROM routine_history WHERE home_id=$1 AND name=$2', [sharedHome, 'Fixture timed-only schedule'])).rows[0].count), 0);
    await routineService.dispatchActions({
      name: 'Fixture schedule', home_id: sharedHome, user_id: owner,
      actions: [{ deviceId: meter.deviceId, deviceName: 'Fixture energy meter', channel: 1, targetState: true }],
    }, true, new Date());
    const historyResult = (await (await request(owner, '/routines/history/' + sharedHome)).json()).runs;
    assert.equal(historyResult[0].results[0].device, 'Fixture energy meter');
    assert.equal(historyResult[0].results[0].sent, false);
    assert.ok(historyResult[0].scheduled_at);
    assert.equal((await request(owner, '/homes/' + sharedHome + '/members/' + member, 'DELETE')).status, 200);
    assert.equal((await request(member, '/devices/home/' + sharedHome)).status, 404);
    assert.equal((await (await request(member, '/notifications')).json()).notifications.length, 0);
  } finally {
    await db.query('DELETE FROM email_otps WHERE email = ANY($1::text[])', [addresses]);
    await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
    await new Promise(resolve => server.close(resolve));
    await db.end();
  }
});
