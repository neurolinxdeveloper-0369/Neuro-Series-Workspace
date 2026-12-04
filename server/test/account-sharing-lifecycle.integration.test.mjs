import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';

test('scoped sharing changes and reviewed self-account deletion use local fixtures only', {skip:!process.env.NEURO_TEST_DATABASE_URL}, async context=>{
  process.env.DATABASE_URL=process.env.NEURO_TEST_DATABASE_URL;process.env.JWT_SECRET=randomBytes(32).toString('hex');process.env.GOOGLE_WEB_CLIENT_ID='fixture-google-client';
  const {db}=await import('../dist/config/database.js');
  const {authService}=await import('../dist/modules/auth/auth.service.js');
  const {homeService}=await import('../dist/modules/homes/home.service.js');
  const {deviceService}=await import('../dist/modules/devices/device.service.js');
  const {routineService}=await import('../dist/modules/routines/routine.service.js');
  const {initializeHistory}=await import('../dist/modules/history/history.service.js');
  const {initializeNotifications}=await import('../dist/modules/notifications/notification.controller.js');
  const {otaService}=await import('../dist/modules/ota/ota.service.js');
  const {emqxService}=await import('../dist/modules/mqtt/emqx.client.js');
  const {socketManager}=await import('../dist/modules/websocket/socket.server.js');
  const {authRouter}=await import('../dist/modules/auth/auth.controller.js');
  const {homeRouter}=await import('../dist/modules/homes/home.controller.js');
  const {deviceRouter}=await import('../dist/modules/devices/device.controller.js');
  await authService.ensureTablesExist();await homeService.ensureTableExists();await deviceService.ensureTablesExist();await routineService.ensureTableExists();await initializeNotifications();await initializeHistory();await otaService.initialize();
  const app=express();app.use(express.json());app.use('/auth',authRouter);app.use('/homes',homeRouter);app.use('/devices',deviceRouter);
  app.use((error,_req,res,_next)=>res.status(error.status===400?400:500).json({success:false,error:'Fixture request rejected'}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;
  const suffix=randomBytes(8).toString('hex'),users=[],firmware=[];const sent=[];
  context.mock.method(emqxService,'sendSwitchCommand',async(...args)=>{sent.push(args);});
  context.mock.method(emqxService,'sendEnergyResetCommand',async()=>{throw new Error('No energy command expected');});
  context.mock.method(emqxService,'sendOtaCommand',async()=>{throw new Error('No firmware command expected');});
  const query=db.query.bind(db);
  try{
    const rows=(await db.query("INSERT INTO users(email,full_name) SELECT email,'Fixture account' FROM unnest($1::text[]) email RETURNING id,email",[['owner','member','other'].map(name=>name+'-'+suffix+'@example.test')])).rows;users.push(...rows.map(row=>row.id));const[owner,member,other]=users;
    const tokens=Object.fromEntries(users.map(id=>[id,authService.generateToken(id)]));
    const request=(id,path,method='GET',body,token=tokens[id])=>fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    const home=(await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Delete fixture home','House') RETURNING id",[owner])).rows[0].id;
    const keep=(await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Other home stays','House') RETURNING id",[other])).rows[0].id;
    const roomA=await homeService.createRoom(home,'Office'),roomB=await homeService.createRoom(home,'Bedroom');
    const panel=(await deviceService.provisionDevice({homeId:home,roomId:roomA.id,deviceId:'share-'+suffix,modelCode:'TP4',customName:'Fixture panel',wifiSsid:'Fixture WiFi'})).device;
    const second=(await deviceService.provisionDevice({homeId:home,roomId:roomB.id,deviceId:'second-'+suffix,modelCode:'TP4',customName:'Second panel',wifiSsid:'Fixture WiFi'})).device;
    await db.query('INSERT INTO home_members(home_id,user_id,role,room_ids,device_ids) VALUES($1,$2,$3,$4,$5)',[home,member,'control',[roomA.id],[]]);
    await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'view')",[keep,owner]);
    const membership=async()=> (await db.query('SELECT role,room_ids,device_ids FROM home_members WHERE home_id=$1 AND user_id=$2',[home,member])).rows[0];
    await context.test('scoped control cannot see other rooms and malformed PATCH cannot broaden or replace access',async()=>{
      assert.deepEqual((await(await request(member,'/homes/'+home+'/rooms')).json()).rooms.map(row=>row.id),[roomA.id]);
      assert.equal((await request(member,'/devices/'+second.id)).status,404);
      for(const body of [undefined,null,[],{}, {role:'control',roomIds:null,deviceIds:null,unknown:true},{role:'view',roomIds:[roomA.id+'\n'],deviceIds:[]}])assert.equal((await request(owner,'/homes/'+home+'/members/'+member,'PATCH',body)).status,400);
      assert.deepEqual(await membership(),{role:'control',room_ids:[roomA.id],device_ids:[]});
      assert.equal((await request(member,'/homes/'+home+'/members/'+member,'PATCH',{role:'control',roomIds:null,deviceIds:null})).status,404);
      assert.equal((await request(owner,'/homes/'+home+'/members/'+member,'PATCH',{role:'view',roomIds:[],deviceIds:[second.id]})).status,200);
      assert.equal((await request(member,'/devices/'+panel.id)).status,404);assert.equal((await request(member,'/devices/'+second.id)).status,200);
      assert.equal((await request(member,'/devices/'+second.id+'/action','POST',{channel:1,action:'on'})).status,404);
    });
    await context.test('a role change after HTTP authorization prevents publication',async child=>{
      await db.query("UPDATE home_members SET role='control',room_ids=NULL,device_ids=NULL WHERE home_id=$1 AND user_id=$2",[home,member]);
      await db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE id=$1',[panel.id]);
      let changed=false;child.mock.method(db,'query',async(text,...args)=>{const result=await query(text,...args);if(typeof text==='string'&&text.startsWith('INSERT INTO device_activity')&&!changed){changed=true;await query("UPDATE home_members SET role='view' WHERE home_id=$1 AND user_id=$2",[home,member]);}return result;});
      const before=sent.length;assert.notEqual((await request(member,'/devices/'+panel.id+'/action','POST',{channel:1,action:'on'})).status,200);assert.equal(sent.length,before);
    });
    await context.test('energy reset rechecks a role changed after route authorization without sending',async child=>{
      const meter=(await deviceService.provisionDevice({homeId:home,roomId:roomA.id,deviceId:'meter-'+suffix,modelCode:'EM1',customName:'Meter',wifiSsid:'Fixture'})).device;
      await db.query("UPDATE home_members SET role='control' WHERE home_id=$1 AND user_id=$2",[home,member]);await db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE id=$1',[meter.id]);
      let changed=false;child.mock.method(db,'query',async(text,...args)=>{const result=await query(text,...args);if(typeof text==='string'&&text.includes('SELECT id,device_id,model_code,is_online,last_seen_at FROM devices')&&!changed){changed=true;await query("UPDATE home_members SET role='view' WHERE home_id=$1 AND user_id=$2",[home,member]);}return result;});
      assert.equal((await request(member,'/devices/'+meter.id+'/reset-energy','POST',{})).status,404);assert.equal(emqxService.sendEnergyResetCommand.mock.calls.length,0);
    });
    await context.test('revoking control after an accepted gate ON never cancels its OFF cleanup',async child=>{
      const {GatePulseController}=await import('../dist/modules/devices/gate-pulse.js');let resume,onSent;const delay=new Promise(resolve=>{resume=resolve;}),on=new Promise(resolve=>{onSent=resolve;}),states=[];
      const original=deviceService.gatePulses;deviceService.gatePulses=new GatePulseController(()=>delay);
      child.mock.method(emqxService,'createGatePulsePublisher',()=>async state=>{states.push(state);if(state){await query("UPDATE home_members SET role='view' WHERE home_id=$1 AND user_id=$2",[home,member]);onSent();}});
      try{
        const gate=(await deviceService.provisionDevice({homeId:home,roomId:roomA.id,deviceId:'gate-'+suffix,modelCode:'GATE',customName:'Gate',wifiSsid:'Fixture'})).device;
        await db.query("UPDATE home_members SET role='control' WHERE home_id=$1 AND user_id=$2",[home,member]);await db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE id=$1',[gate.id]);
        const work=request(member,'/devices/'+gate.id+'/action','POST',{channel:1,action:'pulse'});await on;resume();assert.equal((await work).status,200);assert.deepEqual(states,[true,false]);
      }finally{resume();deviceService.gatePulses=original;}
    });
    await context.test('expired, revoked and already-redeemed invitations cannot rejoin with recipient-selected roles',async()=>{
      const invite=await homeService.createInvite(home,owner,undefined,{role:'view',roomIds:[roomA.id],deviceIds:[]});
      await db.query("UPDATE home_invitations SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1",[invite.id]);assert.equal((await request(other,'/homes/join','POST',{code:invite.code})).status,400);
      const revoked=await homeService.createInvite(home,owner,undefined,{role:'control',roomIds:null,deviceIds:null});await request(owner,'/homes/'+home+'/invitations/'+revoked.id,'DELETE');assert.equal((await request(other,'/homes/join','POST',{code:revoked.code})).status,400);
      const allowed=await homeService.createInvite(home,owner,undefined,{role:'view',roomIds:[],deviceIds:[panel.id]});assert.equal((await request(other,'/homes/join','POST',{code:allowed.code,role:'control',access:{role:'control'}})).status,200);
      assert.deepEqual((await db.query('SELECT role,room_ids,device_ids FROM home_members WHERE home_id=$1 AND user_id=$2',[home,other])).rows[0],{role:'view',room_ids:[],device_ids:[panel.id]});
      await request(owner,'/homes/'+home+'/members/'+other,'DELETE');assert.equal((await request(other,'/homes/join','POST',{code:allowed.code})).status,400);
    });
    await context.test('member invalidation drops an in-flight WebSocket authorization snapshot',async child=>{
      await db.query("UPDATE home_members SET role='control' WHERE home_id=$1 AND user_id=$2",[home,member]);
      const {verifyActiveSession}=await import('../dist/modules/auth/session.service.js');const session=await verifyActiveSession(tokens[member]),messages=[];let closeCode;const client={readyState:1,send:message=>messages.push(message),close(code){closeCode=code;this.readyState=3;}};
      socketManager.sessions.set(client,session);let revoked=false;const completion=new Promise(resolve=>{
        child.mock.method(db,'query',async(text,...args)=>{const result=await query(text,...args);if(typeof text==='string'&&text.includes('SELECT h.owner_id AS user_id')&&!revoked){revoked=true;assert.equal((await request(owner,'/homes/'+home+'/members/'+member,'DELETE')).status,200);resolve();}return result;});
      });socketManager.broadcastDeviceUpdate(panel.device_id,{switches:{1:true}});await completion;await new Promise(resolve=>setTimeout(resolve,10));assert.deepEqual(messages,[]);assert.equal(socketManager.sessions.has(client),false);assert.equal(closeCode,1012,'Permission refresh must reconnect without invalidating sign-in');
    });
    await context.test('profile update changes only own display name and rejects credentials or control characters',async()=>{
      assert.equal((await request(owner,'/auth/me','PATCH',{fullName:'  My chosen display name  '})).status,200);
      const profile=(await(await request(owner,'/auth/me')).json()).user;assert.equal(profile.full_name,'My chosen display name');assert.equal(profile.email,rows[0].email);
      for(const value of [{fullName:''},{fullName:'x'.repeat(81)},{fullName:'bad\nname'},{fullName:'Valid',email:'other@example.test'},{fullName:'Valid',userId:other}])assert.equal((await request(owner,'/auth/me','PATCH',value)).status,400);
      await db.query("INSERT INTO email_otps(email,otp,expires_at) VALUES($1,'102938',NOW()+INTERVAL '1 minute')",[rows[0].email]);await authService.verifyEmailOtp(rows[0].email,'102938');assert.equal((await authService.getUserById(owner)).full_name,'My chosen display name');
    });
    await context.test('first Google linking cannot overwrite a display name chosen in profile settings',async child=>{
      const {OAuth2Client}=await import('google-auth-library');child.mock.method(OAuth2Client.prototype,'verifyIdToken',async()=>({getPayload:()=>({sub:'profile-sub-'+suffix,email:rows[0].email,email_verified:true,hd:'example.test',name:'Provider name should not overwrite'})}));
      await authService.handleGoogleAuth({idToken:'mock-only-no-network'});assert.equal((await authService.getUserById(owner)).full_name,'My chosen display name');
    });
    await context.test('own deletion requires a fresh same-session preview and blocks active gate/OTA work',async child=>{
      assert.equal((await fetch(base+'/auth/me/deletion-preview')).status,401);assert.equal((await request(owner,'/auth/me','DELETE',{confirmation:other,previewToken:'bad'})).status,400);
      const blocked=child.mock.method(deviceService,'hasActiveGatePulse',()=>true);assert.equal((await request(owner,'/auth/me/deletion-preview')).status,409);blocked.mock.restore();
      const fw=await otaService.upload(null,Buffer.from([0xe9,...new Array(63).fill(0)]),'account.bin','TP4','fixture');firmware.push(fw.id);
      const job=(await db.query("INSERT INTO ota_jobs(device_id,firmware_id,status,download_token_hash) VALUES($1,$2,'queued',$3) RETURNING id",[panel.id,fw.id,'a'.repeat(64)])).rows[0].id;
      assert.equal((await request(owner,'/auth/me/deletion-preview')).status,409);await db.query("UPDATE ota_jobs SET status='success' WHERE id=$1",[job]);
      let preview=await(await request(owner,'/auth/me/deletion-preview')).json();assert.equal(preview.id,owner);
      assert.equal((await request(owner,'/auth/me','DELETE',{confirmation:owner,previewToken:preview.token},authService.generateToken(owner))).status,409);
      await request(owner,'/auth/me','PATCH',{fullName:'Changed after review'});assert.equal((await request(owner,'/auth/me','DELETE',{confirmation:owner,previewToken:preview.token})).status,409);
      assert.ok(await authService.getUserById(owner));
    });
    await context.test('confirmed own deletion cascades owned resources, keeps other homes and invalidates every old session',async()=>{
      const routine=(await db.query("INSERT INTO routines(home_id,user_id,name,type,actions) VALUES($1,$2,'Deleted scene','scene','[]') RETURNING id",[home,owner])).rows[0].id;
      await db.query("INSERT INTO routine_manual_runs(id,routine_id,user_id,request_id,status) VALUES(gen_random_uuid(),$1,$2,gen_random_uuid(),'running')",[routine,owner]);
      await db.query("INSERT INTO auth_identities(user_id,provider,provider_key) VALUES($1,'google',$2)",[owner,'deleted-sub-'+suffix]);
      const beforeToken=tokens[owner],preview=await(await request(owner,'/auth/me/deletion-preview')).json();
      const deleted=await request(owner,'/auth/me','DELETE',{confirmation:owner,previewToken:preview.token});assert.equal(deleted.status,200,await deleted.clone().text());assert.deepEqual((await deleted.json()).deleted,{kind:'users',id:owner});
      for(const table of ['homes','rooms','devices','routines'])assert.equal((await db.query(`SELECT count(*)::int AS count FROM ${table} WHERE id=$1`,[table==='homes'?home:table==='rooms'?roomA.id:table==='devices'?panel.id:routine])).rows[0].count,0);
      assert.equal((await db.query('SELECT count(*)::int AS count FROM homes WHERE id=$1',[keep])).rows[0].count,1);assert.equal((await db.query('SELECT count(*)::int AS count FROM home_members WHERE user_id=$1',[owner])).rows[0].count,0);
      assert.equal((await db.query('SELECT count(*)::int AS count FROM auth_identities WHERE user_id=$1',[owner])).rows[0].count,0);assert.equal((await db.query('SELECT count(*)::int AS count FROM routine_manual_runs WHERE user_id=$1',[owner])).rows[0].count,0);
      assert.equal((await request(owner,'/auth/me','GET',undefined,beforeToken)).status,403);assert.ok(await authService.getUserById(other));
    });
  } finally{await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);await db.query('DELETE FROM ota_firmware WHERE id=ANY($1::uuid[])',[firmware]);await new Promise(resolve=>server.close(resolve));await db.end();}
});
