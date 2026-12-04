import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import { once } from 'node:events';
import { verifyDeployment, deploymentWebhookUrl } from '../scripts/verify-deployment.mjs';
import { API_SERVICE,WEB_SERVICE } from '../server/src/config/build-info.ts';

const revision='a'.repeat(40),old='b'.repeat(40);
test('release webhook replaces stale tag parameters and pins only the app images', () => {
  const url = new URL(deploymentWebhookUrl('https://portainer.example/api/stacks/webhooks/example?tag=bad&tag=other&NEURO_IMAGE_TAG=old&NEURO_IMAGE_TAG=older&pullimage=false&pullimage=false&keep=1', revision));
  assert.equal(url.searchParams.has('tag'), false);
  assert.deepEqual(url.searchParams.getAll('NEURO_IMAGE_TAG'), [revision]);
  assert.deepEqual(url.searchParams.getAll('pullimage'), ['true']);
  assert.equal(url.searchParams.get('keep'), '1');
  for (const value of ['http://portainer.example/hook','https://user:password@portainer.example/hook','https://portainer.example/hook#fragment']) assert.throws(() => deploymentWebhookUrl(value,revision));
  assert.throws(() => deploymentWebhookUrl('https://portainer.example/hook','development'));
});
async function fixture(run) {
  let apiRevision=revision,webRevision=revision,ws=true,hang=false,hits=0,upgradeHits=0,apiStatus='healthy';
  const paths=[],sockets=new Set();
  const server=http.createServer((req,res)=>{
    paths.push(req.url);
    if(hang)return;
    const health=req.url.startsWith('/neuro-series/api/health?');if(health)hits++;
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(health?{service:API_SERVICE,status:apiStatus,revision:typeof apiRevision==='function'?apiRevision(hits):apiRevision}:{service:WEB_SERVICE,revision:webRevision}));
  });
  server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
  server.on('upgrade',(req,socket)=>{upgradeHits++;if(hang)return; socket.end(ws?'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n':'HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n');});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const logs=[],baseUrl='http://127.0.0.1:'+server.address().port+'/neuro-series';
  const verify=(options={})=>verifyDeployment({baseUrl,revision,attempts:1,intervalMs:1,requestTimeoutMs:1000,websocketTimeoutMs:1000,log:message=>logs.push(message),...options});
  try {await run({verify,logs,paths,set(values){if('apiRevision'in values)apiRevision=values.apiRevision;if('webRevision'in values)webRevision=values.webRevision;if('ws'in values)ws=values.ws;if('hang'in values)hang=values.hang;if('apiStatus'in values)apiStatus=values.apiStatus;},get hits(){return hits;},get upgradeHits(){return upgradeHits;}});}
  finally {for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));}
}
test('deployment verification requires both exact revisions and a live WebSocket upgrade',async()=>fixture(async f=>{
  await f.verify();assert.equal(f.hits,1);assert.equal(f.upgradeHits,1);assert.equal(f.logs.length,1);assert.match(f.logs[0],/verified/);
  assert.ok(f.paths.every(path=>path.includes('revision='+revision)&&path.includes('&check=')));
}));
test('healthy older backend or frontend never makes a deployment pass',async()=>fixture(async f=>{
  f.set({apiRevision:old});await assert.rejects(f.verify(),/did not become available/);
  f.set({apiRevision:revision,webRevision:old});await assert.rejects(f.verify(),/did not become available/);
  f.set({webRevision:revision,ws:false});await assert.rejects(f.verify(),/did not become available/);
  f.set({ws:true,apiStatus:'unhealthy'});await assert.rejects(f.verify(),/did not become available/);
}));
test('rollout verification waits until the API switches from old to requested revision',async()=>fixture(async f=>{
  f.set({apiRevision:attempt=>attempt<2?old:revision});await f.verify({attempts:3});
  assert.equal(f.hits,2);assert.match(f.logs[0],/stale or unavailable/);assert.match(f.logs[1],/verified/);
}));
test('hanging health and upgrade connections have bounded deadlines and no success claim',async()=>fixture(async f=>{
  f.set({hang:true});const started=Date.now();await assert.rejects(f.verify({requestTimeoutMs:30,websocketTimeoutMs:30}),/did not become available/);
  assert.ok(Date.now()-started<2000);assert.equal(f.logs.some(message=>message.includes('verified.')),false);
}));
test('invalid expected revisions fail before any network request',async()=>fixture(async f=>{
  for(const invalid of ['development','a'.repeat(39),revision+'\n','PRIVATE'])await assert.rejects(f.verify({revision:invalid}),/40-character/);
  assert.equal(f.hits,0);assert.equal(f.upgradeHits,0);
}));
