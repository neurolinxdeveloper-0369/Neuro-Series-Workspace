import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildConnectionProfile, resolveClientConnections, resolveApiEndpoint, pairingMatchesEnvironment } from '../src/utils/connectionEnvironment.ts';
import { verifyClientEnvironment } from '../scripts/verify-client-environment.mjs';
import { createSessionFixture, profile, jsonResponse } from './helpers/session-fixture.mjs';

const stagingEnv = { VITE_APP_ENV:'staging', VITE_API_BASE_URL:'https://staging.example.test/neuro-series/api', VITE_MQTT_PUBLIC_HOST:'mqtt.staging.example.test', VITE_MQTT_PUBLIC_PORT:'1887' };

test('native staging HTTP and real socket client share the same explicit staging profile', async () => {
  const requests=[];
  const f=createSessionFixture({ production:true,native:true,env:stagingEnv,fetch:async(url,options)=>{requests.push({url,options});return jsonResponse({success:true});} });
  f.authStorage.setSession(f.jwt('stage'),profile('stage'));
  const stop=f.realtimeSocket.subscribe(()=>{});
  assert.equal(f.sockets[0].url,'wss://staging.example.test/neuro-series/ws');
  await f.client.secureApiCall('/devices');
  assert.equal(requests[0].url,stagingEnv.VITE_API_BASE_URL+'/devices');
  assert.equal(requests[0].options.headers.get('Authorization'),'Bearer '+f.authStorage.getToken());
  assert.equal(f.client.CLIENT_CONNECTIONS.mqttHost,stagingEnv.VITE_MQTT_PUBLIC_HOST);
  stop();
});

test('bearers cannot escape to another origin, API prefix, pairing host or a lookalike', async () => {
  let requests=0;
  const f=createSessionFixture({production:true,native:true,fetch:async()=>{requests++;return jsonResponse({});}});
  f.authStorage.setSession(f.jwt('owner'),profile('owner'));
  for(const endpoint of ['https://evil.example/api/devices','//evil.example/api/devices','https://neurolinx.in/other-api/devices',
    'http://192.168.4.1/api/wifi/configure','http://192.168.4.1.evil.test/api','http://evil.test/192.168.4.1',
    'https://user:password@neurolinx.in/neuro-series/api/devices','../admin','/%2e%2e/admin','/devices%2f..%2fadmin','https://neurolinx.in./neuro-series/api/devices','/devices#fragment']) {
    await assert.rejects(f.client.secureApiCall(endpoint),error=>error instanceof f.client.ApiSecurityError,endpoint);
  }
  assert.equal(requests,0);
  assert.equal(resolveApiEndpoint('/devices?search=http%3A%2F%2F192.168.4.1',f.client.API_BASE_URL),'https://neurolinx.in/neuro-series/api/devices?search=http%3A%2F%2F192.168.4.1');
});

test('authenticated API requests cannot opt into redirect following', async () => {
  let options;
  const f=createSessionFixture({production:true,fetch:async(_url,value)=>{options=value;return new Response('',{status:302,headers:{Location:'https://evil.example/'}});}});
  f.authStorage.setSession(f.jwt('owner'),profile('owner'));
  await assert.rejects(f.client.secureApiCall('/devices',{redirect:'follow'}),error=>error instanceof f.client.ApiError&&error.status===302);
  assert.equal(options.redirect,'error');
});

test('web same-origin prefixes and production native URLs derive telemetry without a second setting', () => {
  const location={href:'https://neurolinx.in/neuro-series/OTA',protocol:'https:',host:'neurolinx.in'};
  const web=resolveClientConnections({PROD:true,BASE_URL:'./'},false,location);
  assert.equal(web.apiBaseUrl,'https://neurolinx.in/neuro-series/api');assert.equal(web.socketUrl,'wss://neurolinx.in/neuro-series/ws');
  for (const href of ['https://neurolinx.in/neuro-series/OTA/','https://neurolinx.in/neuro-series/deep/page/']) {
    assert.deepEqual(resolveClientConnections({PROD:true,BASE_URL:'./'},false,{...location,href}),web);
  }
  const native=resolveClientConnections({PROD:true,VITE_API_BASE_URL:'/neuro-series/api'},true,location);
  assert.equal(native.apiBaseUrl,web.apiBaseUrl);assert.equal(native.socketUrl,web.socketUrl);
  const local=resolveClientConnections({DEV:true},false,location);
  assert.equal(local.apiBaseUrl,'http://localhost:3056/api');assert.equal(local.socketUrl,'ws://localhost:3056/ws');
});

test('unsafe or incomplete staging profiles fail before any connection is created', () => {
  for(const patch of [{VITE_API_BASE_URL:''},{VITE_MQTT_PUBLIC_HOST:''},{VITE_MQTT_PUBLIC_PORT:''},
    {VITE_API_BASE_URL:'https://neurolinx.in/neuro-series/api'},{VITE_API_BASE_URL:'https://neurolinx.in./api'},
    {VITE_API_BASE_URL:'https://www.neurolinx.in/api'},{VITE_API_BASE_URL:'https://localhost/api'},
    {VITE_API_BASE_URL:'http://staging.example.test/api'},{VITE_API_BASE_URL:'https://secret:credential@staging.example.test/api'},
    {VITE_API_BASE_URL:'https://staging.example.test/api?token=secret'}, {VITE_API_BASE_URL:'https://staging.example.test/prefix%2Fapi/api'},
    {VITE_MQTT_PUBLIC_HOST:'api.neurolinx.in'},{VITE_MQTT_PUBLIC_HOST:'mqtt.staging.example.test/path'},{VITE_MQTT_PUBLIC_PORT:'1887oops'}]) {
    assert.throws(()=>buildConnectionProfile({...stagingEnv,...patch}),undefined,JSON.stringify(patch));
  }
  assert.throws(()=>buildConnectionProfile({VITE_API_BASE_URL:stagingEnv.VITE_API_BASE_URL}));
});

test('pairing refuses a production broker or unverified server environment in a staging build', () => {
  const staging=buildConnectionProfile(stagingEnv);
  const config={mqttHost:staging.mqttHost,mqttPort:staging.mqttPort,environment:'staging',apiBaseUrl:staging.apiBaseUrl};
  assert.equal(pairingMatchesEnvironment(config,staging),true);
  for(const patch of [{mqttHost:'api.neurolinx.in'},{mqttPort:1883},{environment:'production'},{environment:undefined},{apiBaseUrl:'https://neurolinx.in/neuro-series/api'},{apiBaseUrl:undefined}]) assert.equal(pairingMatchesEnvironment({...config,...patch},staging),false);
  const production=buildConnectionProfile({});
  assert.equal(pairingMatchesEnvironment({mqttHost:production.mqttHost,mqttPort:production.mqttPort},production),true,'production retains validated legacy pairing compatibility');
});

test('release profile verifier rejects drift, wrong declared environment and extra public fields', () => {
  const staging=buildConnectionProfile(stagingEnv);assert.equal(verifyClientEnvironment(staging,'staging',staging),staging);
  for(const value of [{...staging,socketUrl:'wss://neurolinx.in/neuro-series/ws'}, {...staging,mqttHost:'api.neurolinx.in'}, {...staging,mqttPassword:'must-never-be-packaged'}, buildConnectionProfile({})]) assert.throws(()=>verifyClientEnvironment(value,'staging',staging));
  const other=buildConnectionProfile({...stagingEnv,VITE_API_BASE_URL:'https://other-stage.example.test/api'});
  assert.throws(()=>verifyClientEnvironment(other,'staging',staging));
});
