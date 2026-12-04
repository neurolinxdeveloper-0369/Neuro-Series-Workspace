import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { triggerDeployment } from '../scripts/trigger-deployment.mjs';
import { databaseUrlForRuntime, requireJwtSecret } from '../server/src/config/secret-policy.ts';

const revision='a'.repeat(40), webhook='https://portainer.example/api/stacks/webhooks/new-private-hook';
test('missing, malformed and non-stack deployment configuration fails before any request', async()=>{
  let calls=0;
  for(const value of [undefined,'','invalid-private-value','http://portainer.example/api/stacks/webhooks/new','https://portainer.example/api/webhooks/container','https://portainer.example./api/stacks/webhooks/new']) {
    await assert.rejects(triggerDeployment({webhook:value,revision,fetcher:async()=>{calls++;return {ok:true};}}));
  }
  assert.equal(calls,0);
});
test('deployment request is pinned, refuses redirects and never prints endpoint/provider failure details', async()=>{
  let sent;
  await triggerDeployment({webhook,revision,fetcher:async(url,options)=>{sent={url:new URL(url),options};return {ok:true};}});
  assert.equal(sent.url.searchParams.get('NEURO_IMAGE_TAG'),revision);assert.equal(sent.options.method,'POST');assert.equal(sent.options.redirect,'error');
  for(const fetcher of [async()=>{throw new Error('private endpoint '+webhook);},async()=>({ok:false,status:302,text:async()=>webhook})]) {
    await assert.rejects(triggerDeployment({webhook,revision,fetcher}),error=>!error.message.includes(webhook)&&/did not accept/.test(error.message));
  }
});
test('JWT and production database settings refuse missing or placeholder secrets without echoing values',()=>{
  for(const value of [undefined,'short',' '.repeat(32),'replace_with_a_random_secret_of_at_least_32_bytes']) assert.throws(()=>requireJwtSecret(value));
  const managedJwt='managed-random-test-secret-with-more-than-32-bytes';
  assert.equal(requireJwtSecret(managedJwt),managedJwt);
  assert.equal(databaseUrlForRuntime({NODE_ENV:'test'}),'postgresql://localhost:5439/neurolinx_smart_workspace');
  for(const value of [undefined,'postgresql://localhost/database','postgresql://user:replace_me@db/database','postgresql://user:short@db/database','not-a-url-secret']) {
    assert.throws(()=>databaseUrlForRuntime({NODE_ENV:'production',DATABASE_URL:value}),error=>/explicit DATABASE_URL/.test(error.message)&&!error.message.includes('not-a-url-secret'));
  }
  const url='postgresql://user:'+encodeURIComponent('managed-password-example-12345#?@')+'@db/database';
  assert.equal(databaseUrlForRuntime({APP_ENV:'staging',DATABASE_URL:url}),url);
  assert.equal(databaseUrlForRuntime({APP_ENV:'staging',DATABASE_URL:url+'?sslmode=require'}),url+'?sslmode=require');
  for(const query of ['password=short','%70assword=short','password=first&password=short','user=other','host=other','port=1234','dbname=other']) {
    assert.throws(()=>databaseUrlForRuntime({APP_ENV:'production',DATABASE_URL:url+'?'+query}));
  }
});
test('production manifest requires managed secrets and CI has no embedded fallback deployment URL',async()=>{
  const compose=await readFile(new URL('../docker-compose.yml',import.meta.url),'utf8');
  for(const name of ['POSTGRES_PASSWORD','DATABASE_URL','JWT_SECRET','EMQX_DASHBOARD_PASSWORD']) {
    assert.ok(compose.includes('${'+name+':?'),name+' must be required');
    assert.equal(compose.includes('${'+name+':-'),false);
  }
  const workflow=await readFile(new URL('../.github/workflows/deploy.yml',import.meta.url),'utf8');
  assert.ok(workflow.includes('secrets.PORTAINER_WEBHOOK_URL'));assert.ok(workflow.includes('scripts/trigger-deployment.mjs'));
  assert.doesNotMatch(workflow,/https:\/\/[^\s"']+\/api\/stacks\/webhooks\//);
});
