import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {test} from 'node:test';
import express from 'express';

test('routine writes canonicalize current home rooms and serialize with room renames',{skip:!process.env.NEURO_TEST_DATABASE_URL},async context=>{
  const target=new URL(process.env.NEURO_TEST_DATABASE_URL);assert.ok(['localhost','127.0.0.1','[::1]'].includes(target.hostname));
  process.env.DATABASE_URL=target.href;process.env.JWT_SECRET=randomBytes(32).toString('hex');
  const {db}=await import('../dist/config/database.js');
  const {authService}=await import('../dist/modules/auth/auth.service.js');
  const {homeService}=await import('../dist/modules/homes/home.service.js');
  const {deviceService}=await import('../dist/modules/devices/device.service.js');
  const {routineService}=await import('../dist/modules/routines/routine.service.js');
  const {routineRouter}=await import('../dist/modules/routines/routine.controller.js');
  const {emqxService}=await import('../dist/modules/mqtt/emqx.client.js');
  await authService.ensureTablesExist();await homeService.ensureTableExists();await deviceService.ensureTablesExist();await routineService.ensureTableExists();
  const publish=context.mock.method(emqxService,'sendSwitchCommand',async()=>{throw Error('Routine management must not publish');});
  const app=express();app.use(express.json());app.use('/routines',routineRouter);const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port,suffix=randomBytes(5).toString('hex');const users=[];
  const request=(user,path,method='POST',body={})=>fetch(base+'/routines'+path,{method,headers:{Authorization:'Bearer '+authService.generateToken(user),'Content-Type':'application/json'},body:JSON.stringify(body)});
  const room=async(home,name)=>(await db.query('INSERT INTO rooms(home_id,name) VALUES($1,$2) RETURNING id',[home,name])).rows[0].id;
  const create=(owner,homeId,roomId)=>routineService.createRoutine(owner,{name:'Room fixture',type:'scene',homeId,roomId,actions:[]});
  try {
    users.push(...(await db.query('INSERT INTO users(email,full_name) SELECT email,email FROM unnest($1::text[]) email RETURNING id', [['owner','viewer','other'].map(role=>'room-routine-'+role+'-'+suffix+'@example.test')])).rows.map(row=>row.id));
    const [owner,viewer,other]=users;
    const h=(await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Room fixture','House') RETURNING id",[owner])).rows[0].id;
    const foreign=(await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Foreign fixture','House') RETURNING id",[other])).rows[0].id;
    await db.query("INSERT INTO home_members(home_id,user_id,role) VALUES($1,$2,'control')",[h,viewer]);
    const bedroom=await room(h,'Bedroom'),foreignRoom=await room(foreign,'Foreign room');

    await context.test('create and update resolve a unique current name or same-home UUID; All rooms stays reserved',async()=>{
      let response=await request(owner,'','POST',{name:'Named room',type:'scene',homeId:h.toUpperCase(),roomId:'Bedroom',actions:[]});assert.equal(response.status,201,await response.clone().text());
      const saved=(await response.json()).routine;assert.equal(saved.room_id,bedroom);
      response=await request(owner,'/'+saved.id,'PUT',{roomId:bedroom.toUpperCase()});assert.equal(response.status,200);assert.equal((await response.json()).routine.room_id,bedroom);
      await room(h,'all');response=await request(owner,'/'+saved.id,'PUT',{roomId:'all'});assert.equal(response.status,200);assert.equal((await response.json()).routine.room_id,'all');
      const global=await create(owner,undefined,undefined);assert.equal(global.home_id,null);assert.equal(global.room_id,'all');
      response=await request(owner,'/'+global.id,'PUT',{description:'No-home partial edit'});assert.equal(response.status,200);assert.equal((await response.json()).routine.room_id,'all');
      response=await request(owner,'/'+global.id,'PUT',{roomId:'Bedroom'});assert.equal(response.status,400);
    });
    await context.test('retired, foreign and ambiguous references are rejected without mutating the routine',async()=>{
      const saved=await create(owner,h,bedroom);await room(h,'Duplicate');await room(h,'Duplicate');
      for(const [reference,status] of [['Retired room',404],[foreignRoom,404],['Foreign room',404],['Duplicate',409],[null,400],[[],400],['Bedroom\n',400]]){
        const response=await request(owner,'/'+saved.id,'PUT',{roomId:reference});assert.equal(response.status,status,await response.clone().text());assert.equal((await routineService.getRoutineById(saved.id)).room_id,bedroom);
      }
      for(const actor of [viewer,other])assert.equal((await request(actor,'/'+saved.id,'PUT',{roomId:'all'})).status,404);
      for(const [reference,status] of [['Retired room',404],[foreignRoom,404],['Duplicate',409]])assert.equal((await request(owner,'','POST',{name:'Rejected',type:'scene',homeId:h,roomId:reference,actions:[]})).status,status);
    });
    await context.test('rename migrates legacy associations and a stale full editor cannot restore the retired name',async()=>{
      const before=await create(owner,h,'Bedroom');await db.query("UPDATE routines SET room_id='Bedroom' WHERE id=$1",[before.id]);
      await homeService.renameRoom(h,bedroom,owner,'Office');assert.equal((await routineService.getRoutineById(before.id)).room_id,bedroom);
      let response=await request(owner,'/'+before.id,'PUT',{name:'Old editor',roomId:'Bedroom'});assert.equal(response.status,404);assert.equal((await routineService.getRoutineById(before.id)).name,'Room fixture');
      response=await request(owner,'/'+before.id,'PUT',{description:'Partial edit after rename'});assert.equal(response.status,200);assert.equal((await response.json()).routine.room_id,bedroom);
      assert.equal((await create(owner,h,'Office')).room_id,bedroom);
    });
    await context.test('an edit queued behind a rename waits on the home before it can lock the routine',async child=>{
      const saved=await create(owner,h,bedroom),holder=await db.connect();let queued;
      await holder.query('BEGIN');await holder.query('SELECT id FROM homes WHERE id=$1 FOR UPDATE',[h]);
      await holder.query("UPDATE rooms SET name='Study',updated_at=clock_timestamp() WHERE id=$1",[bedroom]);
      const originalConnect=db.connect.bind(db),ready=new Promise(resolve=>{queued=resolve;});
      const connect=child.mock.method(db,'connect',async()=>{const client=await originalConnect(),query=client.query.bind(client);return {query:(sql,...args)=>{if(typeof sql==='string'&&sql.startsWith('SELECT id FROM homes'))queued();return query(sql,...args);},release:()=>client.release()};});
      let pending;
      try {
        pending=routineService.updateRoutine(saved.id,{roomId:'Office'},owner);await ready;
        await holder.query("SET LOCAL lock_timeout='500ms'");await holder.query('UPDATE routines SET room_id=$2 WHERE id=$1',[saved.id,bedroom]);
        await holder.query('COMMIT');await assert.rejects(pending,error=>error.status===404&&error.code==='ROOM_NOT_FOUND');
      } finally {await holder.query('ROLLBACK').catch(()=>{});holder.release();connect.mock.restore();if(pending)await pending.catch(()=>{});}
      assert.equal((await routineService.getRoutineById(saved.id)).room_id,bedroom);
    });
    assert.equal(publish.mock.callCount(),0);
  } finally {await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);await new Promise(resolve=>server.close(resolve));await db.end();}
});
