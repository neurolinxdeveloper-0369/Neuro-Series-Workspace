import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { API_SERVICE, WEB_SERVICE, buildInfo, buildRevision, deploymentRevisionStatus } from '../dist/config/build-info.js';

const revision='a'.repeat(40), previous='b'.repeat(40);
test('only full public commit revisions enter build metadata; local and malformed input remain development',()=>{
  for(const input of [undefined,null,{},['a'.repeat(40)],'PRIVATE-ENV-VALUE','a'.repeat(39),'a'.repeat(41),revision+'\n','g'.repeat(40)]) {
    assert.equal(buildRevision(input),'development');
    assert.deepEqual(buildInfo(WEB_SERVICE,input),{service:WEB_SERVICE,revision:'development'});
  }
  assert.equal(buildRevision(revision.toUpperCase()),revision);
});
test('healthy old or split frontend/API releases cannot satisfy exact revision verification',()=>{
  const api={service:API_SERVICE,status:'healthy',revision},web={service:WEB_SERVICE,revision};
  assert.deepEqual(deploymentRevisionStatus(revision,api,web),{apiCurrent:true,webCurrent:true});
  assert.deepEqual(deploymentRevisionStatus(revision,{...api,revision:previous},web),{apiCurrent:false,webCurrent:true});
  assert.deepEqual(deploymentRevisionStatus(revision,api,{...web,revision:previous}),{apiCurrent:true,webCurrent:false});
  assert.equal(deploymentRevisionStatus('development',api,web).apiCurrent,false);
  assert.equal(deploymentRevisionStatus(revision,{...api,status:'unhealthy'},web).apiCurrent,false);
  assert.equal(deploymentRevisionStatus(revision,api,{...web,service:API_SERVICE}).webCurrent,false);
});
test('health aliases expose only validated runtime revision with no-store and preserve availability fields',async()=>{
  process.env.JWT_SECRET=randomBytes(32).toString('hex');
  const {app}=await import('../dist/app.js');
  const {db}=await import('../dist/config/database.js');
  const original=process.env.BUILD_REVISION,server=app.listen(0,'127.0.0.1'); await once(server,'listening');
  try {
    for(const input of ['PRIVATE-ENV-VALUE',revision.toUpperCase()]) {
      process.env.BUILD_REVISION=input;
      for(const path of ['/health','/api/health','/neuro-series/api/health']) {
        const response=await fetch('http://127.0.0.1:'+server.address().port+path),body=await response.json();
        assert.equal(response.status,200); assert.equal(response.headers.get('cache-control'),'no-store');
        assert.equal(body.status,'healthy'); assert.equal(body.service,API_SERVICE); assert.equal(body.revision,input.startsWith('PRIVATE')?'development':revision);
        assert.ok(Number.isFinite(Date.parse(body.timestamp))); assert.equal(JSON.stringify(body).includes('PRIVATE'),false);
      }
    }
  } finally {if(original===undefined)delete process.env.BUILD_REVISION;else process.env.BUILD_REVISION=original;await new Promise(resolve=>server.close(resolve));await db.end();}
});
