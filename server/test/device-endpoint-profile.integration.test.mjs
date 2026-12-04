import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('catalog endpoint consistency blocks ambiguous legacy SN/PN commands without rewriting registrations', {skip:!process.env.NEURO_TEST_DATABASE_URL},async context=>{
  const target=new URL(process.env.NEURO_TEST_DATABASE_URL);assert.ok(['127.0.0.1','localhost','[::1]'].includes(target.hostname));
  process.env.DATABASE_URL=target.href;process.env.JWT_SECRET=randomBytes(32).toString('hex');
  const {db}=await import('../dist/config/database.js');const {authService}=await import('../dist/modules/auth/auth.service.js');
  const {homeService}=await import('../dist/modules/homes/home.service.js');const {deviceService}=await import('../dist/modules/devices/device.service.js');
  const {routineService}=await import('../dist/modules/routines/routine.service.js');const {deviceRouter}=await import('../dist/modules/devices/device.controller.js');
  const {routineRouter}=await import('../dist/modules/routines/routine.controller.js');const {initializeNotifications}=await import('../dist/modules/notifications/notification.controller.js');
  const {initializeHistory}=await import('../dist/modules/history/history.service.js');const {emqxService}=await import('../dist/modules/mqtt/emqx.client.js');
  const {getOffTargets}=await import('../dist/utils/quick-controls.js');
  await authService.ensureTablesExist();await homeService.ensureTableExists();await deviceService.ensureTablesExist();await routineService.ensureTableExists();await initializeNotifications();await initializeHistory();
  const app=express();app.use(express.json());app.use('/devices',deviceRouter);app.use('/routines',routineRouter);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port,suffix=randomBytes(5).toString('hex');
  const owner=(await db.query("INSERT INTO users(email,full_name) VALUES($1,'Profile fixture') RETURNING id",['endpoint-'+suffix+'@example.test'])).rows[0].id;
  const home=(await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Profile fixture','House') RETURNING id",[owner])).rows[0].id;
  const token=authService.generateToken(owner),sends=[];let serial=0;
  for(const method of ['sendSwitchCommand','sendDeviceDisplayConfig','sendSwitchDisplayConfig','sendOtaCommand','createGatePulsePublisher'])context.mock.method(emqxService,method,async(...args)=>{sends.push({method,args});});
  const request=(path,method='GET',body)=>fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const input=(code,deviceId)=>({homeId:home,deviceId,modelCode:code,mac4:'ABCD',customName:'Profile fixture',wifiSsid:'Fixture Wi-Fi'});
  const seed=async(code,count)=>{
    const d=(await db.query("INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at) VALUES($1,$2,'ABCD',$3,'Legacy fixture','Original Wi-Fi',true,clock_timestamp()) RETURNING *",[home,'profile-'+suffix+'-'+ ++serial,code])).rows[0];
    for(let index=1;index<=count;index++)await db.query("INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type,icon,state) VALUES($1,$2,$3,'RELAY','keep-icon','{\"status\":\"ON\"}')",[d.device_id,index,'Stored '+index]);
    return d;
  };
  const snapshot=async d=>(await db.query('SELECT to_jsonb(d) AS device,(SELECT jsonb_agg(to_jsonb(e) ORDER BY endpoint_index) FROM device_endpoints e WHERE e.device_id=d.device_id) AS endpoints FROM devices d WHERE d.id=$1',[d.id])).rows[0];
  try {
    await context.test('old SN1/PN2 and malformed rows reject direct, scene, metadata and LED commands with no publication',async()=>{
      for(const [code,count]of[['SN',1],['PN',2],['SN',3],['PN',0]]){
        const d=await seed(code,count),before=await snapshot(d),sent=sends.length;
        let response=await request('/devices/'+d.id+'/action','POST',{action:'on',channel:1});assert.equal(response.status,400);assert.equal((await response.json()).code,'DEVICE_UNAVAILABLE');
        response=await request('/devices/'+d.id+'/display-config');assert.equal(response.status,404);
        response=await request('/devices/'+d.id+'/display-config','PATCH',{brightness:55});assert.equal(response.status,404);
        response=await request('/devices/'+d.id+'/switches/1/display-config','PATCH',{color_on:'#123456'});assert.equal(response.status,404);
        response=await request('/devices/'+d.id+'/switches/config','POST',{configs:[{index:0,name:'Must not save'}]});assert.equal(response.status,400);
        const scene=await routineService.createRoutine(owner,{name:'Legacy scene',homeId:home,type:'scene',actions:[{deviceId:d.id,deviceName:'Legacy',channel:1,switchName:'Stored',targetState:true}]});
        response=await request('/routines/'+scene.id+'/run','POST',{requestId:randomUUID()});assert.equal(response.status,200);const result=await response.json();assert.equal(result.results[0].delivery,'not_sent');assert.equal(result.results[0].code,'DEVICE_UNAVAILABLE');
        const endpoints=(await db.query('SELECT * FROM device_endpoints WHERE device_id=$1',[d.device_id])).rows;
        assert.deepEqual(getOffTargets([{...d,endpoints}],null),[]);assert.equal(sends.length,sent);assert.deepEqual(await snapshot(d),before);
      }
    });
    await context.test('retry never fills missing endpoints or removes surplus rows and preserves saved metadata on conflicts',async()=>{
      for(const [code,count]of[['SN',1],['PN',2],['SN',0],['TP4',1]]){
        const d=await seed(code,count),before=await snapshot(d);
        const response=await request('/devices/provision','POST',{...input(code,d.device_id),customName:'Changed name',wifiSsid:'Changed Wi-Fi'});
        assert.equal(response.status,409);assert.equal((await response.json()).code,'DEVICE_ENDPOINT_CONFLICT');assert.deepEqual(await snapshot(d),before);
      }
    });
    await context.test('new registrations and matching retries retain current catalog SN2/PN1 rows without claiming physical verification',async()=>{
      for(const[code,count]of[['SN',2],['PN',1]]){
        const deviceId='new-profile-'+suffix+'-'+ ++serial;
        let response=await request('/devices/provision','POST',input(code,deviceId));assert.equal(response.status,201);const first=await response.json();assert.equal(first.endpoints.length,count);
        await db.query("UPDATE device_endpoints SET name='Keep registered name',icon='keep-icon',state='{\"status\":\"ON\"}' WHERE device_id=$1",[deviceId]);
        const before=(await db.query('SELECT * FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index',[deviceId])).rows;
        response=await request('/devices/provision','POST',input(code,deviceId));assert.equal(response.status,201);const retry=await response.json();assert.equal(retry.device.id,first.device.id);
        assert.deepEqual(retry.endpoints.map(row=>row.id),first.endpoints.map(row=>row.id));assert.equal(retry.endpoints.every(row=>row.name==='Keep registered name'&&row.icon==='keep-icon'),true);
        assert.deepEqual((await db.query('SELECT * FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index',[deviceId])).rows,before);
        await db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE id=$1',[first.device.id]);
        response=await request('/devices/'+first.device.id+'/action','POST',{action:'off',channel:count});assert.equal(response.status,200);assert.equal((await response.json()).hardwareConfirmed,false);
        response=await request('/devices/'+first.device.id+'/display-config','PATCH',{brightness:55});assert.equal(response.status,200);assert.equal((await response.json()).hardwareConfirmed,false);
      }
    });
  }finally{await db.query('DELETE FROM users WHERE id=$1',[owner]);await new Promise(resolve=>server.close(resolve));await db.end();}
});
