import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('schedule edits, durable minute claims and missed-window guards never replay obsolete commands', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL=process.env.NEURO_TEST_DATABASE_URL; process.env.JWT_SECRET=randomBytes(32).toString('hex');
  const {db}=await import('../dist/config/database.js');
  const {authService}=await import('../dist/modules/auth/auth.service.js');
  const {homeService}=await import('../dist/modules/homes/home.service.js');
  const {deviceService}=await import('../dist/modules/devices/device.service.js');
  const {routineService}=await import('../dist/modules/routines/routine.service.js');
  const {routineRouter}=await import('../dist/modules/routines/routine.controller.js');
  const {initializeNotifications}=await import('../dist/modules/notifications/notification.controller.js');
  const {initializeHistory}=await import('../dist/modules/history/history.service.js');
  const {emqxService}=await import('../dist/modules/mqtt/emqx.client.js');
  await authService.ensureTablesExist(); await homeService.ensureTableExists(); await deviceService.ensureTablesExist();
  await routineService.ensureTableExists(); await initializeNotifications(); await initializeHistory();
  await db.query('DELETE FROM routine_scheduler_checkpoint');
  const app=express(); app.use(express.json()); app.use('/routines',routineRouter);
  const server=app.listen(0,'127.0.0.1'); await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port, suffix=randomBytes(6).toString('hex'), users=[];
  let current='2026-11-20T01:30:10Z'; const clock=()=>new Date(current);
  const sends=[]; const publish=context.mock.method(emqxService,'sendSwitchCommand',async(...args)=>{sends.push(args);});
  const request=(user,id,body,method='PUT')=>fetch(base+'/routines/'+id,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+authService.generateToken(user)},body:method==='GET'?undefined:JSON.stringify(body)});
  let owner,home,device;
  const create=async(extra={})=>{
    const saved=await routineService.createRoutine(owner,{name:'Schedule fixture',homeId:home,type:'schedule',scheduleTime:'07:00',scheduleOffTime:'22:00',repeatDays:['Fri'],actions:[{deviceId:device.id,deviceName:'Panel',channel:1,switchName:'Light',targetState:true}],...extra});
    await db.query("UPDATE routines SET created_at='2026-11-19T00:00:00Z',updated_at='2026-11-19T00:00:00Z' WHERE id=$1",[saved.id]);
    return routineService.getRoutineById(saved.id);
  };
  const clear=async()=>{await db.query('DELETE FROM routines WHERE user_id=$1',[owner]);await db.query('DELETE FROM routine_history WHERE user_id=$1',[owner]);await db.query('DELETE FROM routine_scheduler_checkpoint');};
  const claims=async id=>(await db.query('SELECT * FROM routine_executions WHERE routine_id=$1',[id])).rows;
  const setFresh=()=>db.query('UPDATE devices SET is_online=true,last_seen_at=clock_timestamp() WHERE id=$1',[device.id]);
  const tick=async()=>{await setFresh(); await routineService.runSchedulerTick(clock);};
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id',[['owner','viewer','controller','other'].map(role=>'schedule-'+role+'-'+suffix+'@example.test')])).rows.map(row=>row.id));
    owner=users[0]; home=(await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Schedule fixture','House') RETURNING id",[owner])).rows[0].id;
    await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'view'),($1,$3,'control')",[home,users[1],users[2]]);
    device=(await db.query("INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid,is_online,last_seen_at) VALUES($1,$2,'ABCD','TP4','Panel','Fixture',true,clock_timestamp()) RETURNING *",[home,'schedule-'+suffix])).rows[0];
    await db.query("INSERT INTO device_endpoints(device_id,endpoint_index,name,endpoint_type) VALUES($1,1,'Light','RELAY')",[device.device_id]);

    await context.test('cleared OFF persists as null, ON-only/OFF-only remain valid and malformed edits do not change the schedule',async()=>{
      const r=await create(); let response=await request(owner,r.id,{scheduleOffTime:null}); assert.equal(response.status,200); assert.equal((await response.json()).routine.schedule_off_time,null);
      assert.equal((await routineService.getRoutineById(r.id)).schedule_time,'07:00');
      response=await request(owner,r.id,{},'GET'); assert.equal((await response.json()).routine.schedule_off_time,null);
      for(const body of [{scheduleTime:null},{scheduleTime:700},{scheduleOffTime:[]},{repeatDays:['MondayOops']},{isActive:'false'},{type:null}]) assert.equal((await request(owner,r.id,body)).status,400);
      response=await request(owner,r.id,{scheduleTime:null,scheduleOffTime:'22:00'}); assert.equal(response.status,200); assert.equal((await response.json()).routine.schedule_time,null);
      response=await request(owner,r.id,{scheduleTime:'07:00',scheduleOffTime:''}); assert.equal(response.status,200); assert.equal((await response.json()).routine.schedule_off_time,null);
      response=await request(owner,r.id,{type:'schedule',scheduleOffTime:null}); assert.equal(response.status,200);
      await clear();
    });
    await context.test('owner-only schedule management remains enforced for viewers, controllers and other accounts',async()=>{
      const r=await create();
      for(const user of users.slice(1)) assert.equal((await request(user,r.id,{isActive:false})).status,404);
      assert.equal((await routineService.getRoutineById(r.id)).is_active,true); await clear();
    });
    await context.test('concurrent time clearing validates the locked latest schedule instead of removing both events',async()=>{
      const r=await create();
      const responses=await Promise.all([request(owner,r.id,{scheduleTime:null}),request(owner,r.id,{scheduleOffTime:null})]);
      assert.deepEqual(responses.map(response=>response.status).sort(),[200,400]);
      const saved=await routineService.getRoutineById(r.id);
      assert.ok(saved.schedule_time!==null || saved.schedule_off_time!==null); await clear();
    });
    await context.test('parallel workers, repeated ticks and a later worker instance share one persisted minute claim',async()=>{
      const r=await create(); current='2026-11-20T01:30:10Z'; await setFresh(); const before=sends.length;
      await Promise.all([routineService.runSchedulerTick(clock),routineService.runSchedulerTick(clock)]);
      await tick(); assert.equal(sends.length-before,1); assert.equal((await claims(r.id)).length,1);
      assert.equal((await claims(r.id))[0].target_state,true);
      // No in-memory last-run state participates: the persisted claim alone excludes a restarted worker.
      await routineService.runSchedulerTick(()=>new Date('2026-11-20T01:30:59Z')); assert.equal(sends.length-before,1);
      await request(owner,r.id,{isActive:false}); await request(owner,r.id,{isActive:true}); await tick(); assert.equal(sends.length-before,1); await clear();
    });
    await context.test('an unresolved pre-crash claim is never resent but a future due day is independent',async()=>{
      const r=await create(); current='2026-11-20T01:30:10Z';
      await db.query('INSERT INTO routine_executions(routine_id,scheduled_minute,target_state) VALUES($1,$2,true)',[r.id,'2026-11-20T01:30:00Z']);
      const before=sends.length; await tick(); assert.equal(sends.length,before);
      current='2026-11-27T01:30:10Z'; await tick(); assert.equal(sends.length,before+1); assert.equal((await claims(r.id)).length,3);
      assert.ok((await claims(r.id)).some(row=>row.status==='skipped'&&row.reason_code==='SCHEDULE_WINDOW_MISSED')); await clear();
    });
    await context.test('weekday and overnight OFF use IST and downtime never causes catch-up ON or OFF commands',async()=>{
      const r=await create({scheduleTime:'22:00',scheduleOffTime:'06:00'}); const before=sends.length;
      current='2026-11-20T16:31:00Z'; await tick(); assert.equal(sends.length,before);
      current='2026-11-21T00:30:15Z'; await tick(); assert.equal(sends.length,before+1); assert.equal(sends.at(-1)[2],false);
      current='2026-11-21T00:31:00Z'; await tick(); current='2026-11-21T16:30:00Z'; await tick(); assert.equal(sends.length,before+1);
      current='2026-11-27T16:30:10Z'; await tick(); assert.equal(sends.at(-1)[2],true); assert.equal((await claims(r.id)).length,2); await clear();
    });
    await context.test('edit or disable after a scan but before its claim cannot dispatch an obsolete revision',async child=>{
      current='2026-11-20T01:30:10Z';
      for(const patch of ["is_active=false","schedule_time='08:00'","repeat_days='[\"Sat\"]'::jsonb","actions='[]'::jsonb","type='scene'"]) {
        const r=await create(), original=db.query.bind(db); let changed=false; const before=sends.length;
        const query=child.mock.method(db,'query',async(sql,...args)=>{
          const result=await original(sql,...args);
          if(!changed&&typeof sql==='string'&&sql.startsWith('SELECT *,updated_at::text AS schedule_revision FROM routines WHERE is_active')) {changed=true; await original('UPDATE routines SET '+patch+',updated_at=clock_timestamp() WHERE id=$1',[r.id]);}
          return result;
        });
        try {await tick();} finally {query.mock.restore();}
        assert.equal(changed,true); assert.equal(sends.length,before); assert.equal((await claims(r.id)).length,0); await clear();
      }
    });
    await context.test('disable, time/day edits and minute expiry during device validation stop claimed but not yet sent actions',async child=>{
      const original=routineService.validateActions;
      for(const patch of ["is_active=false","schedule_time='08:00'","repeat_days='[\"Sat\"]'::jsonb",null]) {
        current='2026-11-20T01:30:10Z'; const r=await create(), before=sends.length;
        const validation=child.mock.method(routineService,'validateActions',async(...args)=>{
          const result=await original(...args);
          if(patch) await db.query('UPDATE routines SET '+patch+',updated_at=clock_timestamp() WHERE id=$1',[r.id]); else current='2026-11-20T01:31:00Z';
          return result;
        });
        try {await tick();} finally {validation.mock.restore();}
        assert.equal(sends.length,before); assert.equal((await claims(r.id)).length,1);
        const history=(await db.query('SELECT results FROM routine_history WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1',[owner])).rows[0];
        assert.equal(history.results[0].delivery,'not_sent'); assert.equal(history.results[0].code,patch?'SCHEDULE_CHANGED':'SCHEDULE_WINDOW_MISSED'); await clear();
      }
    });
    await context.test('a slow earlier routine cannot start later routines after their due minute',async child=>{
      const first=await create(), second=await create(), before=sends.length; current='2026-11-20T01:30:59Z';
      const p=child.mock.method(emqxService,'sendSwitchCommand',async(...args)=>{sends.push(args); current='2026-11-20T01:31:00Z';});
      try {await tick(); await tick();} finally {p.mock.restore();}
      assert.equal(sends.length-before,1); assert.equal((await claims(first.id)).length+(await claims(second.id)).length,2);
      const skipped=(await db.query("SELECT reason_code FROM routine_executions WHERE routine_id=ANY($1::uuid[]) AND reason_code='SCHEDULE_WINDOW_MISSED'",[[first.id,second.id]])).rows;
      assert.equal(skipped.length,1); await clear();
    });
    await context.test('a command failure consumes its minute claim and no automatic transport replay occurs',async child=>{
      const r=await create(), before=publish.mock.calls.length; current='2026-11-20T01:30:10Z';
      const p=child.mock.method(emqxService,'sendSwitchCommand',async()=>{throw new Error('Synthetic transport failure');});
      try {await tick(); await tick(); assert.equal(p.mock.calls.length,1);} finally {p.mock.restore();}
      assert.equal((await claims(r.id)).length,1); assert.equal(publish.mock.calls.length,before); await clear();
    });
    await context.test('downtime records a missed minute once without dispatching historical actions',async()=>{
      const r=await create(), before=sends.length;current='2026-11-20T01:29:00Z';await tick();
      current='2026-11-20T01:31:00Z';await tick();await tick();assert.equal(sends.length,before);
      const ledger=await claims(r.id);assert.equal(ledger.length,1);assert.equal(ledger[0].status,'skipped');assert.equal(ledger[0].reason_code,'SCHEDULE_WINDOW_MISSED');
      const rows=(await db.query("SELECT event_code,event_detail,results FROM routine_history WHERE user_id=$1 AND event_code='SCHEDULE_WINDOW_MISSED' ORDER BY created_at DESC LIMIT 1",[owner])).rows;
      assert.equal(rows[0].event_detail.actionCount,1);assert.deepEqual(rows[0].results,[]);await clear();
    });
    await context.test('older-than-retention and edited-revision gaps are notices rather than invented action outcomes',async()=>{
      const r=await create(), before=sends.length;current='2026-11-01T00:00:00Z';await tick();
      current='2026-11-27T01:29:00Z';await tick();assert.equal(sends.length,before);
      assert.equal((await claims(r.id)).length,2);
      let notices=(await db.query("SELECT event_code,results FROM routine_history WHERE user_id=$1 AND event_code='SCHEDULE_COVERAGE_GAP'",[owner])).rows;
      assert.ok(notices.length);assert.ok(notices.every(row=>row.results.length===0));await clear();
      const changed=await create();current='2026-11-20T01:29:00Z';await tick();
      await db.query("UPDATE routines SET updated_at='2026-11-20T01:30:30Z',schedule_time='08:00' WHERE id=$1",[changed.id]);
      current='2026-11-20T01:31:00Z';await tick();assert.equal((await claims(changed.id)).length,0);
      notices=(await db.query("SELECT event_code,results FROM routine_history WHERE user_id=$1 AND event_code='SCHEDULE_COVERAGE_GAP' ORDER BY created_at DESC LIMIT 1",[owner])).rows;
      assert.equal(notices[0].event_code,'SCHEDULE_COVERAGE_GAP');assert.deepEqual(notices[0].results,[]);await clear();
    });
    await context.test('restart repairs claimed uncertainty and a skipped claim whose history insert was interrupted',async()=>{
      const unknown=await create(), skipped=await create(), before=sends.length;
      await db.query("INSERT INTO routine_executions(routine_id,scheduled_minute,target_state,status) VALUES($1,'2026-11-20T01:30:00Z',true,'claimed'),($2,'2026-11-20T01:30:00Z',true,'skipped')",[unknown.id,skipped.id]);
      current='2026-11-20T01:31:00Z';await tick();await tick();assert.equal(sends.length,before);
      assert.equal((await claims(unknown.id))[0].status,'unconfirmed');
      const notices=(await db.query('SELECT event_code,results FROM routine_history WHERE id=ANY($1::uuid[])',[[...(await claims(unknown.id)),...(await claims(skipped.id))].map(row=>row.run_id).filter(Boolean)])).rows;
      assert.ok(notices.some(row=>row.event_code==='SCHEDULE_RESULT_UNCONFIRMED'&&row.results===null));
      assert.ok(notices.some(row=>row.event_code==='SCHEDULE_WINDOW_MISSED'));await clear();
    });
    await context.test('minute expiry in the actual device activity preparation is rechecked before publication',async child=>{
      const r=await create(), original=deviceService.controlSwitch, before=sends.length;current='2026-11-20T01:30:59.900Z';let delayed=false;
      const connection=child.mock.method(deviceService,'controlSwitch',async(...args)=>{
        const client=args[6], wrapped={query:async(sql,...values)=>{const result=await client.query(sql,...values);if(!delayed&&typeof sql==='string'&&sql.startsWith('INSERT INTO device_activity')){delayed=true;current='2026-11-20T01:31:00Z';}return result;}};
        return original.apply(deviceService,[...args.slice(0,6),wrapped]);
      });
      try{await tick();}finally{connection.mock.restore();}
      assert.equal(delayed,true);assert.equal(sends.length,before);
      const history=(await db.query('SELECT results FROM routine_history WHERE id=$1',[(await claims(r.id))[0].run_id])).rows[0];
      assert.equal(history.results[0].code,'SCHEDULE_WINDOW_MISSED');assert.equal(history.results[0].delivery,'not_sent');await clear();
    });
    await context.test('a pause waits for an already publishing action, then prevents later scheduled publication',async child=>{
      const r=await create();current='2026-11-20T01:30:10Z';let entered,release;
      const started=new Promise(resolve=>{entered=resolve;}), held=new Promise(resolve=>{release=resolve;});
      const publisher=child.mock.method(emqxService,'sendSwitchCommand',async(...args)=>{sends.push(args);entered();await held;});
      const running=tick();await started;let paused=false;const editing=request(owner,r.id,{isActive:false}).then(response=>{paused=true;return response;});
      try{await new Promise(resolve=>setTimeout(resolve,30));assert.equal(paused,false);release();await running;assert.equal((await editing).status,200);}finally{release();publisher.mock.restore();}
      assert.equal((await routineService.getRoutineById(r.id)).is_active,false);await clear();
    });
  } finally {if(users.length)await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);await db.query('DELETE FROM routine_scheduler_checkpoint'); await new Promise(resolve=>server.close(resolve)); await db.end();}
});
