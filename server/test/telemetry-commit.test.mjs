import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

test('failed telemetry COMMIT rolls back and cannot broadcast uncommitted live or energy state', async context => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const {db}=await import('../dist/config/database.js');
  const {socketManager}=await import('../dist/modules/websocket/socket.server.js');
  const {persistDeviceReport}=await import('../dist/modules/devices/telemetry-ingest.js');
  const broadcasts=context.mock.method(socketManager,'broadcastDeviceUpdate',()=>{});
  context.mock.method(console,'error',()=>{});
  for(const delayed of [false,true]) {
    const queries=[];let releases=0;
    const client={query:async (sql)=>{
      queries.push(sql);
      if(sql==='COMMIT')throw Error('fixture commit failed');
      if(sql.startsWith('SELECT * FROM devices'))return {rows:[{id:'00000000-0000-0000-0000-000000000001',model_code:delayed?'EMS1':'GATE'}]};
      if(sql.startsWith('INSERT INTO energy_readings'))return {rows:[{id:'1'}],rowCount:1};
      if(sql.includes('RETURNING last_seen_at'))return {rows:[{last_seen_at:new Date(),switch_reported_at:{'1':new Date().toISOString()}}]};
      return {rows:[],rowCount:1};
    },release(){releases++;}};
    const connect=context.mock.method(db,'connect',async()=>client);
    await persistDeviceReport('commit-fixture',delayed?{energy_kwh:10,measured_at:new Date(Date.now()-3600000).toISOString()}:{relay:true},'telemetry');
    assert.ok(queries.includes('COMMIT')); assert.ok(queries.includes('ROLLBACK')); assert.equal(releases,1);
    connect.mock.restore();
  }
  assert.equal(broadcasts.mock.callCount(),0);
  await db.end();
});
