import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import WebSocket from 'ws';

const bounded=(promise,timeout=8000)=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('Local session test timed out')),timeout);
  promise.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
});

test('logout revokes only its bearer across REST and WebSockets without invalidating legacy sessions', {skip:!process.env.NEURO_TEST_DATABASE_URL}, async context=>{
  process.env.DATABASE_URL=process.env.NEURO_TEST_DATABASE_URL;process.env.JWT_SECRET=randomBytes(32).toString('hex');
  const {db}=await import('../dist/config/database.js');
  const {authService}=await import('../dist/modules/auth/auth.service.js');
  const {authRouter}=await import('../dist/modules/auth/auth.controller.js');
  const {authenticateToken}=await import('../dist/modules/auth/auth.middleware.js');
  const {verifyActiveSession,verifySessionToken,revokeSession,sessionTokenHash}=await import('../dist/modules/auth/session.service.js');
  const {homeService}=await import('../dist/modules/homes/home.service.js');
  const {deviceService}=await import('../dist/modules/devices/device.service.js');
  const {socketManager}=await import('../dist/modules/websocket/socket.server.js');
  await authService.ensureTablesExist();await homeService.ensureTableExists();await deviceService.ensureTablesExist();
  const app=express();app.use(express.json());app.use('/auth',authRouter);
  app.get('/role-denied',authenticateToken,(_req,res)=>res.status(403).json({success:false,error:'This action requires ownership.'}));
  const server=createServer(app);socketManager.init(server);server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;const sockets=new Set();const users=[];const suffix=randomBytes(8).toString('hex');
  const user=(await db.query("INSERT INTO users(full_name,email) VALUES('Session fixture',$1) RETURNING id",['session-'+suffix+'@example.test'])).rows[0].id;users.push(user);
  const home=(await db.query("INSERT INTO homes(owner_id,name,property_type) VALUES($1,'Session fixture','House') RETURNING id",[user])).rows[0].id;
  const hardware='session-panel-'+suffix;
  await db.query("INSERT INTO devices(home_id,device_id,mac_4,model_code,custom_name,wifi_ssid) VALUES($1,$2,'ABCD','TP8','Session panel','fixture-only')",[home,hardware]);
  const request=(path,token,body)=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const open=async(token,expectAck=true)=>{
    const client=new WebSocket(base.replace('http:','ws:')+'/ws');sockets.add(client);client.received=[];client.on('message',message=>client.received.push(JSON.parse(String(message))));
    await bounded(once(client,'open'));const event=once(client,expectAck?'message':'close');client.send(JSON.stringify({type:'AUTH',token}));
    const result=await bounded(event);if(expectAck)assert.equal(JSON.parse(String(result[0])).type,'CONNECTION_ACK');
    return{client,result};
  };
  const close=async client=>{if(client.readyState===WebSocket.CLOSED)return;const closed=once(client,'close');client.close();await bounded(closed);};
  const originalQuery=db.query;
  try {
    await context.test('fresh issuance has independent jti and targeted logout closes only matching sockets',async()=>{
      const first=authService.generateToken(user),second=authService.generateToken(user);
      assert.notEqual(first,second);assert.notEqual(jwt.decode(first).jti,jwt.decode(second).jti);assert.ok(jwt.decode(first).jti);
      const a=(await open(first)).client,b=(await open(second)).client;const closed=once(a,'close');
      const response=await request('/auth/logout',first,{token:second,userId:user});assert.equal(response.status,200);assert.deepEqual(await response.json(),{success:true});
      assert.equal((await bounded(closed))[0],1008);assert.equal(b.readyState,WebSocket.OPEN);
      const invalid=await request('/auth/me',first);assert.equal(invalid.status,403);assert.equal((await invalid.json()).code,'INVALID_SESSION');
      assert.equal((await request('/auth/me',second)).status,200);assert.equal((await request('/auth/logout',first,{})).status,200);
      assert.equal((await open(first,false)).result[0],1008);
      const stored=(await db.query('SELECT token_hash FROM session_revocations WHERE user_id=$1',[user])).rows;
      assert.ok(stored.some(row=>row.token_hash===sessionTokenHash(first)));assert.equal(JSON.stringify(stored).includes(first),false);
      const role=await request('/role-denied',second);assert.equal(role.status,403);assert.equal((await role.json()).code,undefined);assert.equal((await request('/auth/me',second)).status,200);
      await close(b);
    });

    await context.test('already-issued no-jti JWTs remain usable until that credential is explicitly revoked',async()=>{
      const legacy=jwt.sign({id:user},process.env.JWT_SECRET,{audience:'neuro-series-verified-session',expiresIn:'1h'});
      assert.equal(verifySessionToken(legacy).jti,undefined);assert.equal((await verifyActiveSession(legacy)).id,user);assert.equal((await request('/auth/me',legacy)).status,200);
      const a=(await open(legacy)).client,b=(await open(legacy)).client;const closed=[once(a,'close'),once(b,'close')];
      assert.equal((await request('/auth/logout',legacy,{})).status,200);for(const pending of closed)assert.equal((await bounded(pending))[0],1008);
      await assert.rejects(verifyActiveSession(legacy),error=>error.code==='INVALID_SESSION');
      const missing=await request('/auth/me');assert.equal(missing.status,401);assert.equal((await missing.json()).code,'SESSION_REQUIRED');
      const forged=await request('/auth/me',legacy+'x');assert.equal(forged.status,403);assert.equal((await forged.json()).code,'INVALID_SESSION');
    });

    await context.test('DB failure is recoverable503 and WebSocket1013, never false session expiry',async()=>{
      const token=authService.generateToken(user);const existing=(await open(token)).client;const closed=once(existing,'close');
      db.query=async()=>{throw new Error('synthetic private database details');};
      try {
        for(const[path,body]of[['/auth/me',undefined],['/auth/logout',{}]]){
          const response=await request(path,token,body);assert.equal(response.status,503);const data=await response.json();assert.equal(data.code,'SESSION_UNAVAILABLE');assert.equal(JSON.stringify(data).includes('private database details'),false);
        }
        assert.equal((await open(token,false)).result[0],1013);
        socketManager.broadcastDeviceUpdate(hardware,{fixture:'unavailable'});assert.equal((await bounded(closed))[0],1013);
      } finally {db.query=originalQuery;}
      assert.equal((await request('/auth/me',token)).status,200);await close((await open(token)).client);
    });

    await context.test('quiet existing sockets expire and observe deletion or revocation committed elsewhere',async()=>{
      const removed=(await db.query("INSERT INTO users(full_name,email) VALUES('Deleted session fixture',$1) RETURNING id",['deleted-session-'+suffix+'@example.test'])).rows[0].id;users.push(removed);
      const revoked=authService.generateToken(user),deleted=authService.generateToken(removed);
      const expiring=jwt.sign({id:user},process.env.JWT_SECRET,{audience:'neuro-series-verified-session',expiresIn:2,jwtid:randomBytes(12).toString('hex')});
      const a=(await open(revoked)).client,b=(await open(deleted)).client,c=(await open(expiring)).client;
      const closures=[once(a,'close'),once(b,'close'),once(c,'close')];
      await revokeSession(revoked);await db.query('DELETE FROM users WHERE id=$1',[removed]);
      const absent=await request('/auth/me',deleted);assert.equal(absent.status,403);assert.equal((await absent.json()).code,'INVALID_SESSION');
      assert.equal((await open(deleted,false)).result[0],1008);
      for(const event of closures)assert.equal((await bounded(event,7500))[0],1008);
      const expired=await request('/auth/me',expiring);assert.equal(expired.status,403);assert.equal((await expired.json()).code,'INVALID_SESSION');
    });

    await context.test('logout cannot be undone by an AUTH check that was already in flight',async()=>{
      const token=authService.generateToken(user);let release;let entered;const ready=new Promise(resolve=>{entered=resolve;});let held=false;
      db.query=function(config,...rest){
        if(!held&&typeof config==='object'&&config.text.includes('SELECT EXISTS')&&config.values[1]===sessionTokenHash(token)){
          held=true;return originalQuery.call(db,config,...rest).then(result=>new Promise(resolve=>{release=()=>resolve(result);entered();}));
        }
        return originalQuery.call(db,config,...rest);
      };
      const client=new WebSocket(base.replace('http:','ws:')+'/ws');sockets.add(client);client.received=[];client.on('message',message=>client.received.push(JSON.parse(String(message))));
      try {
        await bounded(once(client,'open'));const closed=once(client,'close');client.send(JSON.stringify({type:'AUTH',token}));await bounded(ready);
        assert.equal((await request('/auth/logout',token,{})).status,200);assert.equal((await bounded(closed))[0],1008);
        release();release=undefined;await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(client.received,[]);
      } finally {release?.();db.query=originalQuery;}
    });

    await context.test('queued recipient and state lookups cannot broadcast after logout acknowledgement',async()=>{
      for(const stage of ['recipient','state']){
        const token=authService.generateToken(user),other=authService.generateToken(user);const a=(await open(token)).client,b=(await open(other)).client;
        let release;let entered;let held=false;let scopeFinished=false;const ready=new Promise(resolve=>{entered=resolve;});
        db.query=function(config,...rest){
          const text=typeof config==='string'?config:config.text;
          const scope=text.includes('SELECT h.owner_id AS user_id')&&rest[0]?.[0]===hardware;
          if(stage==='recipient'&&scope&&!held){held=true;return new Promise((resolve,reject)=>{release=()=>originalQuery.call(db,config,...rest).then(resolve,reject);entered();});}
          if(stage==='state'&&scope)return originalQuery.call(db,config,...rest).then(result=>{scopeFinished=true;return result;});
          if(stage==='state'&&scopeFinished&&!held&&text.includes('SELECT s.token_hash')&&config.values[1].includes(sessionTokenHash(token))){
            held=true;return originalQuery.call(db,config,...rest).then(result=>new Promise(resolve=>{release=()=>resolve(result);entered();}));
          }
          return originalQuery.call(db,config,...rest);
        };
        try {
          socketManager.broadcastDeviceUpdate(hardware,{fixture:stage});await bounded(ready);const aClosed=once(a,'close');
          assert.equal((await request('/auth/logout',token,{})).status,200);assert.equal((await bounded(aClosed))[0],1008);
          const delivered=once(b,'message');release();release=undefined;assert.equal(JSON.parse(String((await bounded(delivered))[0])).type,'DEVICE_STATE_CHANGED');
          assert.equal(a.received.some(message=>message.type==='DEVICE_STATE_CHANGED'),false);assert.equal(b.readyState,WebSocket.OPEN);
        } finally {release?.();db.query=originalQuery;await close(a);await close(b);}
      }
    });
  } finally {
    db.query=originalQuery;
    await Promise.all([...sockets].map(close));
    await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
    await new Promise(resolve=>server.close(resolve));await db.end();
  }
});
