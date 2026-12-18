import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('owner management preserves home scope and atomically removes cloud registrations', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { homeService } = await import('../dist/modules/homes/home.service.js');
  const { deviceService } = await import('../dist/modules/devices/device.service.js');
  const { routineService } = await import('../dist/modules/routines/routine.service.js');
  const { homeRouter } = await import('../dist/modules/homes/home.controller.js');
  const { deviceRouter } = await import('../dist/modules/devices/device.controller.js');
  const { initializeNotifications } = await import('../dist/modules/notifications/notification.controller.js');
  const { initializeHistory } = await import('../dist/modules/history/history.service.js');
  const { otaService } = await import('../dist/modules/ota/ota.service.js');
  const { emqxService } = await import('../dist/modules/mqtt/emqx.client.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  await routineService.ensureTableExists(); await initializeNotifications(); await initializeHistory(); await otaService.initialize();
  const app = express(); app.use(express.json()); app.use('/homes', homeRouter); app.use('/devices', deviceRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port, suffix = randomBytes(6).toString('hex');
  const users = [], firmware = []; let serial = 0, hardwareSends = 0;
  context.mock.method(emqxService, 'sendSwitchCommand', async () => { hardwareSends++; throw new Error('No hardware calls in management tests'); });
  context.mock.method(emqxService, 'sendOtaCommand', async () => { hardwareSends++; throw new Error('No hardware calls in management tests'); });
  const request = (user, path, method = 'GET', body) => fetch(base + path, { method,
    headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer ' + authService.generateToken(user) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const home = async owner => (await db.query("INSERT INTO homes(owner_id,name,property_type,wifi_password_encrypted) VALUES($1,'Management fixture','House','SECRET-WIFI-CIPHERTEXT') RETURNING id", [owner])).rows[0].id;
  const room = async (homeId, name = 'Living room') => (await db.query('INSERT INTO rooms(home_id,name) VALUES($1,$2) RETURNING id', [homeId, name])).rows[0].id;
  const device = async (homeId, roomId = null) => (await db.query(`INSERT INTO devices(home_id,room_id,device_id,mac_4,model_code,custom_name,wifi_ssid)
    VALUES($1,$2,$3,'ABCD','TP8','Panel','SECRET-WIFI-SSID') RETURNING *`, [homeId, roomId, 'mgmt-' + suffix + '-' + ++serial])).rows[0];
  const action = deviceId => ({ deviceId, deviceName: 'Panel', channel: 1, targetState: true });
  const routine = async (user, homeId, actions, roomId = 'all', type = 'scene') => (await db.query(`INSERT INTO routines(user_id,home_id,name,type,room_id,actions,is_active)
    VALUES($1,$2,'Management routine',$5,$4,$3,true) RETURNING *`, [user, homeId, JSON.stringify(actions), roomId, type])).rows[0];
  const exists = async (table, id) => Boolean((await db.query(`SELECT 1 FROM ${table} WHERE id=$1`, [id])).rowCount);
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [['owner', 'controller', 'viewer', 'other'].map(role => 'mgmt-' + role + '-' + suffix + '@example.test')])).rows.map(row => row.id));
    const [owner, controller, viewer, other] = users;

    await context.test('owner room rename preserves assignments and access, normalizes unambiguous legacy routines and rejects cross-home changes', async () => {
      const h = await home(owner), another = await home(owner), foreign = await home(other);
      const first = await room(h, 'Bedroom'), elsewhere = await room(another), foreignRoom = await room(foreign);
      const d = await device(h, first);
      const legacy = await routine(owner, h, [action(d.id)], 'Bedroom');
      const stable = await routine(owner, h, [action(d.id)], first);
      const all = await routine(owner, h, [action(d.id)], 'all');
      await db.query("UPDATE rooms SET image_path='/custom-room-art.png' WHERE id=$1", [first]);
      await db.query("INSERT INTO home_members(home_id,user_id,role,room_ids) VALUES($1,$2,'control',$4),($1,$3,'view',$4)", [h,controller,viewer,[first]]);
      const path = '/homes/' + h + '/rooms/' + first;
      assert.equal((await request(null, path, 'PATCH', {name:'No access'})).status,401);
      for (const member of [controller,viewer,other]) assert.equal((await request(member,path,'PATCH',{name:'No access'})).status,404);
      for (const body of [{},[],{name:null},{name:' '},{name:'bad\nname'},{name:'a'.repeat(101)},{name:'Room',homeId:another}]) assert.equal((await request(owner,path,'PATCH',body)).status,400);
      for (const id of [elsewhere,foreignRoom,randomUUID()]) assert.equal((await request(owner,'/homes/'+h+'/rooms/'+id,'PATCH',{name:'Wrong home'})).status,404);
      assert.equal((await request(owner,'/homes/'+h+'/rooms/not-a-uuid','PATCH',{name:'Room'})).status,400);
      await assert.rejects(homeService.renameRoom(h,first,other,'No direct access'),error=>error.status===404);
      const response = await request(owner,path,'PATCH',{name:'  Reading room  '});
      assert.equal(response.status,200,await response.clone().text());
      const saved = (await response.json()).room;
      assert.equal(saved.id,first);assert.equal(saved.home_id,h);assert.equal(saved.name,'Reading room');assert.equal(saved.image_path,'/custom-room-art.png');
      assert.equal((await db.query('SELECT room_id FROM devices WHERE id=$1',[d.id])).rows[0].room_id,first);
      assert.deepEqual((await db.query('SELECT room_ids FROM home_members WHERE home_id=$1 AND user_id=$2',[h,controller])).rows[0].room_ids,[first]);
      for (const savedRoutine of [legacy,stable]) assert.equal((await db.query('SELECT room_id FROM routines WHERE id=$1',[savedRoutine.id])).rows[0].room_id,first);
      assert.equal((await db.query('SELECT room_id FROM routines WHERE id=$1',[all.id])).rows[0].room_id,'all');
      const ambiguous = await room(h,'Duplicate');await room(h,'Duplicate');
      const old = await routine(owner,h,[action(d.id)],'Duplicate');
      assert.equal((await request(owner,'/homes/'+h+'/rooms/'+ambiguous,'PATCH',{name:'Unclear room'})).status,409);
      assert.equal((await db.query('SELECT name FROM rooms WHERE id=$1',[ambiguous])).rows[0].name,'Duplicate');
      assert.equal((await db.query('SELECT room_id FROM routines WHERE id=$1',[old.id])).rows[0].room_id,'Duplicate');
      const allNamed = await room(h,'all');
      assert.equal((await request(owner,'/homes/'+h+'/rooms/'+allNamed,'PATCH',{name:'Entry'})).status,200);
      assert.equal((await db.query('SELECT room_id FROM routines WHERE id=$1',[all.id])).rows[0].room_id,'all');
      assert.equal(hardwareSends,0);
    });

    await context.test('device icons save, reset and preserve canonical metadata without broadening owner or room access', async () => {
      const { ICON_ARTWORK } = await import('../dist/config/icon-artwork.js');
      const [icon, anotherIcon] = Object.keys(ICON_ARTWORK);
      assert.ok(icon && anotherIcon);
      const h = await home(owner), anotherHome = await home(owner), foreign = await home(other);
      const first = await room(h), second = await room(h, 'Office'), foreignRoom = await room(anotherHome);
      const d = await device(h, first), outsiderDevice = await device(foreign);
      const { updateOwnedDevice } = await import('../dist/modules/homes/management.service.js');
      await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'control'),($1,$3,'view')", [h, controller, viewer]);
      const path = '/devices/' + d.id;
      assert.equal((await request(null, path, 'PATCH', { icon })).status, 401);
      for (const user of [controller, viewer, other]) {
        assert.equal((await request(user, path, 'PATCH', { icon })).status, 404);
        await assert.rejects(updateOwnedDevice(user, d.id, { icon }), error => error.status === 404);
      }
      assert.equal((await request(owner, '/devices/' + outsiderDevice.id, 'PATCH', { icon })).status, 404);

      let response = await request(owner, path, 'PATCH', { icon });
      assert.equal(response.status, 200, await response.clone().text());
      let saved = (await response.json()).device;
      assert.equal(saved.icon, icon); assert.equal(saved.id, d.id); assert.equal(saved.room_id, first); assert.equal(saved.custom_name, d.custom_name);
      assert.equal(JSON.stringify(saved).includes('SECRET-'), false);
      response = await request(owner, '/devices/' + d.device_id, 'PATCH', { name: '  Roof panel  ', roomId: second });
      assert.equal(response.status, 200); saved = (await response.json()).device;
      assert.equal(saved.icon, icon); assert.equal(saved.custom_name, 'Roof panel'); assert.equal(saved.room_id, second);
      await assert.rejects(updateOwnedDevice(owner, d.id, { icon: anotherIcon, roomId: foreignRoom }), error => error.status === 404);
      let stored = (await db.query('SELECT custom_name,room_id,icon FROM devices WHERE id=$1', [d.id])).rows[0];
      assert.deepEqual(stored, { custom_name: 'Roof panel', room_id: second, icon });
      for (const invalid of [null, 4, {}, [], ' ', 'unknown-icon.png', '../' + icon, 'ICONS/' + icon, '\\' + icon, 'https://example.test/' + icon, 'data:image/png;base64,AA', icon + '?v=1', icon + '\n', '__proto__', 'constructor']) {
        response = await request(owner, path, 'PATCH', { icon: invalid, name: 'Must not save' });
        assert.equal(response.status, 400, 'Rejected icon ' + JSON.stringify(invalid));
      }
      assert.deepEqual((await db.query('SELECT custom_name,room_id,icon FROM devices WHERE id=$1', [d.id])).rows[0], stored);
      saved = await updateOwnedDevice(owner, d.id, { icon: anotherIcon });
      assert.equal(saved.icon, anotherIcon); assert.equal(saved.room_id, second);
      response = await request(owner, path, 'PATCH', { icon: '' }); assert.equal(response.status, 200);
      saved = (await response.json()).device; assert.equal(saved.icon, '');
      stored = (await db.query('SELECT icon FROM devices WHERE id=$1', [d.id])).rows[0]; assert.equal(stored.icon, '');
      await db.query('UPDATE devices SET icon=NULL WHERE id=$1', [d.id]);
      saved = await updateOwnedDevice(owner, d.id, { name: 'Default panel' }); assert.equal(saved.icon, '');
      assert.equal((await db.query('SELECT icon FROM devices WHERE id=$1', [d.id])).rows[0].icon, null);
      assert.equal(hardwareSends, 0);
    });

    await context.test('strict home rename and partial device changes preserve canonical state and owner permissions', async () => {
      const h = await home(owner), another = await home(owner), foreign = await home(other);
      const first = await room(h), second = await room(h, 'Kitchen'), foreignRoom = await room(another);
      const d = await device(h, first), outsiderDevice = await device(foreign);
      await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'control'),($1,$3,'view')", [h, controller, viewer]);
      assert.equal((await request(null, '/devices/' + d.id, 'PATCH', { name: 'No access' })).status, 401);
      for (const member of [controller, viewer, other]) {
        assert.equal((await request(member, '/devices/' + d.id, 'PATCH', { name: 'No access' })).status, 404);
        assert.equal((await request(member, '/devices/' + d.id, 'DELETE')).status, 404);
        assert.equal((await request(member, '/homes/' + h, 'PUT', { name: 'No access' })).status, 404);
        assert.equal((await request(member, '/homes/' + h, 'DELETE')).status, 404);
      }
      assert.equal((await request(controller, '/homes/' + h + '/rooms')).status, 200);
      assert.equal((await request(viewer, '/devices/home/' + h)).status, 200);
      for (const name of ['', '  ', 42, ['name'], 'a'.repeat(101), 'bad\nname']) assert.equal((await request(owner, '/homes/' + h, 'PUT', { name })).status, 400);
      for (const body of [{}, { name: null }, { name: 'a'.repeat(81) }, { name: 'bad\0name' }, { roomId: '' }, { roomId: [] }, { homeId: another }, []]) assert.equal((await request(owner, '/devices/' + d.id, 'PATCH', body)).status, 400);
      for (const method of ['PUT', 'PATCH']) {
        const result = await request(owner, '/homes/' + h.toUpperCase(), method, { name: '  Renamed home  ' });
        assert.equal(result.status, 200, await result.clone().text()); const data = await result.json();
        assert.equal(data.home.name, 'Renamed home'); assert.equal(data.home.has_wifi_configured, true);
        assert.equal(JSON.stringify(data).includes('SECRET-'), false);
      }
      let saved = await request(owner, '/devices/' + d.id, 'PATCH', { name: '  Reading light  ' });
      assert.equal(saved.status, 200, await saved.clone().text()); let data = (await saved.json()).device;
      assert.equal(data.custom_name, 'Reading light'); assert.equal(data.room_id, first); assert.equal(data.id, d.id);
      assert.equal(JSON.stringify(data).includes('SECRET-'), false);
      saved = await request(owner, '/devices/' + d.device_id, 'PATCH', { roomId: second.toUpperCase() });
      assert.equal(saved.status, 200); data = (await saved.json()).device; assert.equal(data.room_id, second); assert.equal(data.custom_name, 'Reading light');
      assert.equal((await request(owner, '/devices/' + d.id, 'PATCH', { roomId: foreignRoom })).status, 404);
      assert.equal((await request(owner, '/devices/' + d.id, 'PATCH', { roomId: randomUUID() })).status, 404);
      saved = await request(owner, '/devices/' + d.id, 'PATCH', { roomId: null }); assert.equal((await saved.json()).device.room_id, null);
      assert.equal((await request(owner, '/devices/' + outsiderDevice.id, 'PATCH', { name: 'No access' })).status, 404);
      assert.equal((await request(owner, '/homes/not-a-uuid', 'DELETE')).status, 400);
      assert.equal((await request(owner, '/homes/' + h + '%0A', 'DELETE')).status, 400);
      assert.equal((await request(owner, '/devices/' + d.id, 'PATCH', { roomId: first + '\n' })).status, 400);
      assert.equal((await request(owner, '/homes/' + h + '/rooms/not-a-uuid', 'DELETE')).status, 400);
      assert.equal((await request(owner, '/homes/' + h, 'PUT', { city: ['City'] })).status, 400);
      assert.equal((await request(owner, '/homes/' + h, 'PUT', { latitude: Infinity })).status, 400);
      assert.equal((await request(owner, '/homes/' + h, 'PUT', { default_wifi_ssid: 'x'.repeat(33) })).status, 400);
      assert.equal((await request(owner, '/homes/' + h, 'PUT', { wifi_password: 'short' })).status, 400);
      assert.equal((await request(owner, '/homes/' + h + '/rooms', 'POST', { name: {} })).status, 400);
      assert.equal((await request(owner, '/homes', 'POST', { name: 'x'.repeat(101) })).status, 400);
    });

    await context.test('a replacement registration cannot be deleted by an earlier authorized request for the same hardware ID', async child => {
      const h = await home(owner), old = await device(h); let replacement, replaced = false;
      const query = db.query;
      child.mock.method(db, 'query', async function (sql, ...args) {
        const result = await query.call(db, sql, ...args);
        if (!replaced && typeof sql === 'string' && sql.includes('SELECT d.device_id, d.home_id') && args[0]?.[1] === old.device_id) {
          replaced = true;
          await query.call(db, 'DELETE FROM devices WHERE id=$1', [old.id]);
          replacement = (await query.call(db, `INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid)
            VALUES($1,$2,'ABCD','TP8','Replacement registration','Fixture') RETURNING id`, [h, old.device_id])).rows[0].id;
        }
        return result;
      });
      const result = await request(owner, '/devices/' + old.device_id, 'DELETE');
      assert.equal(result.status, 404, await result.clone().text()); assert.equal(replaced, true); assert.equal(await exists('devices', replacement), true);
    });

    await context.test('device deletion prunes both identifiers, preserves empty restricted scopes and removes dependent records', async () => {
      const h = await home(owner), r = await room(h), keep = await device(h, r), removed = await device(h, r);
      const otherHome = await home(other), otherDevice = await device(otherHome);
      const local = await routine(owner, h, [action(removed.id), action(removed.device_id), action(keep.id)]);
      const global = await routine(owner, null, [action(removed.device_id), action(keep.device_id)]);
      const unrelated = await routine(other, otherHome, [action(otherDevice.id)]);
      await db.query('INSERT INTO home_members(home_id,user_id,device_ids) VALUES($1,$2,$3)', [h, viewer, [removed.id]]);
      await db.query("INSERT INTO home_invitations(home_id,invited_by,email,device_ids) VALUES($1,$2,'',$3)", [h, owner, [removed.id]]);
      await db.query("INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) VALUES($1,1,'Switch 1','RELAY')", [removed.device_id]);
      await db.query('INSERT INTO device_activity(device_id,channel,target) VALUES($1,1,true)', [removed.id]);
      await db.query('INSERT INTO energy_usage(device_id,day,kwh,samples) VALUES($1,CURRENT_DATE,2,1)', [removed.id]);
      await db.query('INSERT INTO energy_thresholds(device_id,watts) VALUES($1,100)', [removed.id]);
      const notice = (await db.query("INSERT INTO device_notifications(home_id,device_id,device_name,kind) VALUES($1,$2,'Panel','offline') RETURNING id", [h, removed.id])).rows[0].id;
      await db.query('INSERT INTO notification_reads(notification_id,user_id) VALUES($1,$2)', [notice, owner]);
      const result = await request(owner, '/devices/' + removed.id, 'DELETE'); assert.equal(result.status, 200, await result.clone().text());
      const data = await result.json(); assert.equal(data.deleted.id, removed.id); assert.equal(data.impact.actionsRemoved, 3); assert.equal(data.impact.routinesDisabled, 2);
      assert.equal(await exists('devices', removed.id), false); assert.equal(await exists('devices', keep.id), true); assert.equal(await exists('devices', otherDevice.id), true);
      for (const id of [local.id, global.id]) { const row = (await db.query('SELECT actions,is_active FROM routines WHERE id=$1', [id])).rows[0]; assert.equal(row.is_active, false); assert.equal(row.actions.length, 1); }
      assert.equal((await db.query('SELECT is_active FROM routines WHERE id=$1', [unrelated.id])).rows[0].is_active, true);
      for (const table of ['home_members', 'home_invitations']) assert.deepEqual((await db.query(`SELECT room_ids,device_ids FROM ${table} WHERE home_id=$1`, [h])).rows[0], { room_ids: null, device_ids: [] });
      for (const table of ['device_activity', 'energy_usage', 'energy_thresholds', 'device_notifications']) assert.equal((await db.query(`SELECT 1 FROM ${table} WHERE device_id=$1`, [removed.id])).rowCount, 0);
      assert.equal((await db.query('SELECT 1 FROM device_endpoints WHERE device_id=$1', [removed.device_id])).rowCount, 0);
      assert.equal((await db.query('SELECT 1 FROM notification_reads WHERE notification_id=$1', [notice])).rowCount, 0);
      assert.equal((await request(owner, '/devices/' + removed.id, 'DELETE')).status, 404);
      // Re-registering a hardware ID cannot resurrect commands from the deleted registration.
      await db.query(`INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid) VALUES($1,$2,'ABCD','TP8','Replacement','Fixture')`, [h, removed.device_id]);
      assert.equal((await db.query("SELECT 1 FROM routines WHERE id=ANY($1::uuid[]) AND actions::text LIKE $2", [[local.id, global.id], '%' + removed.device_id + '%'])).rowCount, 0);
    });

    await context.test('room deletion unassigns devices, repairs scope and prevents stale manual and scheduled dispatch', async child => {
      const h = await home(owner), r = await room(h), keepRoom = await room(h, 'Bedroom'), d = await device(h, r), keep = await device(h, keepRoom);
      const scene = await routine(owner, h, [action(d.id)], r), schedule = await routine(owner, h, [action(d.device_id)], 'Living room', 'schedule');
      await db.query('INSERT INTO home_members(home_id,user_id,room_ids) VALUES($1,$2,$3)', [h, viewer, [r]]);
      await db.query("INSERT INTO home_invitations(home_id,invited_by,email,room_ids) VALUES($1,$2,'',$3)", [h, owner, [r]]);
      const result = await request(owner, '/homes/' + h + '/rooms/' + r, 'DELETE'); assert.equal(result.status, 200, await result.clone().text());
      assert.equal((await result.json()).impact.devicesUnassigned, 1); assert.equal((await db.query('SELECT room_id FROM devices WHERE id=$1', [d.id])).rows[0].room_id, null);
      assert.equal((await db.query('SELECT room_id FROM devices WHERE id=$1', [keep.id])).rows[0].room_id, keepRoom);
      for (const table of ['home_members', 'home_invitations']) assert.deepEqual((await db.query(`SELECT room_ids FROM ${table} WHERE home_id=$1`, [h])).rows[0].room_ids, []);
      for (const original of [scene, schedule]) { const row = (await db.query('SELECT is_active,room_id FROM routines WHERE id=$1', [original.id])).rows[0]; assert.equal(row.is_active, false); assert.equal(row.room_id, 'all'); }
      const send = child.mock.method(deviceService, 'controlSwitch', async () => { throw new Error('Stale scene must never send'); });
      assert.equal((await routineService.dispatchActions(scene)).success, false);
      assert.equal((await routineService.dispatchActions(schedule, true, new Date())).success, false);
      assert.equal(send.mock.calls.length, 0);
    });

    await context.test('home deletion cascades home data and disables surviving global or other-home references', async () => {
      const h = await home(owner), r = await room(h), d = await device(h, r), keepHome = await home(other), keep = await device(keepHome);
      const local = await routine(owner, h, [action(d.id)]), global = await routine(owner, null, [action(d.id), action(keep.id)]), foreign = await routine(other, keepHome, [action(d.device_id), action(keep.id)]);
      await db.query('INSERT INTO home_members(home_id,user_id) VALUES($1,$2)', [h, viewer]);
      await db.query("INSERT INTO home_invitations(home_id,invited_by,email) VALUES($1,$2,'')", [h, owner]);
      const run = (await db.query("INSERT INTO routine_history(home_id,user_id,name) VALUES($1,$2,'Home history') RETURNING id", [h, owner])).rows[0].id;
      await db.query('INSERT INTO routine_executions(routine_id,scheduled_minute,target_state) VALUES($1,NOW(),true)', [local.id]);
      const result = await request(owner, '/homes/' + h, 'DELETE'); assert.equal(result.status, 200, await result.clone().text()); const data = await result.json();
      assert.equal(data.impact.devicesDeleted, 1); assert.equal(data.impact.roomsDeleted, 1); assert.equal(data.impact.routinesDeleted, 1); assert.equal(data.impact.routinesDisabled, 2);
      for (const [table, id] of [['homes', h], ['rooms', r], ['devices', d.id], ['routines', local.id], ['routine_history', run]]) assert.equal(await exists(table, id), false);
      for (const table of ['home_members', 'home_invitations']) assert.equal((await db.query(`SELECT 1 FROM ${table} WHERE home_id=$1`, [h])).rowCount, 0);
      assert.equal(await exists('homes', keepHome), true); assert.equal(await exists('devices', keep.id), true);
      for (const saved of [global, foreign]) { const current = (await db.query('SELECT actions,is_active FROM routines WHERE id=$1', [saved.id])).rows[0]; assert.equal(current.is_active, false); assert.deepEqual(current.actions.map(item => item.deviceId), [keep.id]); }
    });

    await context.test('active OTA and both gate busy states block every deletion path without publishing', async child => {
      const h = await home(owner), r = await room(h), d = await device(h, r);
      const fw = (await db.query("INSERT INTO ota_firmware(filename,model_code,version,sha256,byte_size,image_bytes) VALUES('fixture.bin','TP8','1',$1,1,$2) RETURNING id", ['a'.repeat(64), Buffer.from([0xe9])])).rows[0].id; firmware.push(fw);
      const job = (await db.query("INSERT INTO ota_jobs(device_id,firmware_id,status,download_token_hash) VALUES($1,$2,'queued',$3) RETURNING id", [d.id, fw, 'b'.repeat(64)])).rows[0].id;
      const paths = ['/devices/' + d.id, '/homes/' + h + '/rooms/' + r, '/homes/' + h];
      for (const status of ['queued', 'downloading', 'unconfirmed']) {
        await db.query('UPDATE ota_jobs SET status=$2 WHERE id=$1', [job, status]);
        for (const path of paths) assert.equal((await request(owner, path, 'DELETE')).status, 409);
      }
      await db.query("UPDATE ota_jobs SET download_expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1", [job]);
      let busy = true; const local = child.mock.method(deviceService.gatePulses, 'isActive', () => busy);
      for (const path of paths) assert.equal((await request(owner, path, 'DELETE')).status, 409);
      busy = false; const transport = child.mock.method(emqxService, 'isGatePulsePending', () => true);
      for (const path of paths) assert.equal((await request(owner, path, 'DELETE')).status, 409);
      transport.mock.restore(); local.mock.restore();
      assert.equal((await request(owner, '/devices/' + d.id, 'DELETE')).status, 200);
      assert.equal(hardwareSends, 0);
    });

    await context.test('cleanup rolls back completely on a database failure and safe errors contain no SQL details', async child => {
      const h = await home(owner), d = await device(h), saved = await routine(owner, h, [action(d.id)]);
      await db.query('INSERT INTO home_members(home_id,user_id,device_ids) VALUES($1,$2,$3)', [h, viewer, [d.id]]);
      const client = await db.connect(), query = client.query.bind(client); let released = false;
      const connection = child.mock.method(db, 'connect', async () => ({
        query: (sql, ...args) => typeof sql === 'string' && sql.startsWith('DELETE FROM devices WHERE') ? Promise.reject(new Error('PRIVATE SQL FAILURE')) : query(sql, ...args),
        release: () => { released = true; client.release(); },
      }));
      try { await assert.rejects(deviceService.deleteDevice(owner, d.id), error => error.status === 503 && !error.message.includes('PRIVATE')); }
      finally { connection.mock.restore(); if (!released) client.release(); }
      assert.equal(await exists('devices', d.id), true);
      assert.equal((await db.query('SELECT is_active FROM routines WHERE id=$1', [saved.id])).rows[0].is_active, true);
      assert.deepEqual((await db.query('SELECT device_ids FROM home_members WHERE home_id=$1', [h])).rows[0].device_ids, [d.id]);
      const original = db.query; const unavailable = child.mock.method(db, 'query', function (sql, ...args) {
        if (typeof sql === 'string' && sql.includes('SELECT d.device_id, d.home_id')) throw new Error('PRIVATE HOST SQL FAILED');
        return original.call(db, sql, ...args);
      });
      const result = await request(owner, '/devices/' + d.id, 'PATCH', { name: 'Retry' }); assert.equal(result.status, 503); assert.equal((await result.text()).includes('PRIVATE'), false); unavailable.mock.restore();
    });

    await context.test('deletion returns recoverable409 under a concurrent routine write lock and leaves records intact', async () => {
      const h = await home(owner), d = await device(h), client = await db.connect();
      try {
        await client.query('BEGIN'); await client.query('LOCK TABLE routines IN ROW EXCLUSIVE MODE');
        const result = await request(owner, '/devices/' + d.id, 'DELETE'); assert.equal(result.status, 409, await result.clone().text());
        assert.equal(await exists('devices', d.id), true);
      } finally { await client.query('ROLLBACK'); client.release(); }
    });
    assert.equal(hardwareSends, 0);
  } finally {
    if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    if (firmware.length) await db.query('DELETE FROM ota_firmware WHERE id=ANY($1::uuid[])', [firmware]);
    await new Promise(resolve => server.close(resolve)); await db.end();
  }
});
