import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serverConnectionEnvironment } from '../dist/config/connection-environment.js';

const staging={APP_ENV:'staging',API_PUBLIC_BASE_URL:'https://staging.example.test/neuro-series/api',MQTT_PUBLIC_HOST:'mqtt.staging.example.test',MQTT_PUBLIC_PORT:'1887',MQTT_BROKER_URL:'mqtt://staging-emqx:1883'};
test('server staging requires explicit API and broker targets and refuses known production targets',()=>{
  const result=serverConnectionEnvironment(staging);assert.equal(result.environment,'staging');assert.equal(result.mqttHost,staging.MQTT_PUBLIC_HOST);assert.equal(result.apiBaseUrl,staging.API_PUBLIC_BASE_URL);
  for(const patch of [{API_PUBLIC_BASE_URL:''},{MQTT_PUBLIC_HOST:''},{MQTT_PUBLIC_PORT:''},{MQTT_BROKER_URL:''},{API_PUBLIC_BASE_URL:'https://neurolinx.in/neuro-series/api'},
    {API_PUBLIC_BASE_URL:'https://neurolinx.in./api'},{API_PUBLIC_BASE_URL:'https://127.0.0.1/api'},{MQTT_PUBLIC_HOST:'api.neurolinx.in'},
    {MQTT_BROKER_URL:'mqtt://api.neurolinx.in:1887'},{MQTT_BROKER_URL:'mqtt://api.neurolinx.in.:1887'},{MQTT_PUBLIC_PORT:'1887invalid'}]) assert.throws(()=>serverConnectionEnvironment({...staging,...patch}));
});
test('production and local development defaults are distinct and malformed secrets are not reflected in failures',()=>{
  assert.equal(serverConnectionEnvironment({NODE_ENV:'production'}).mqttHost,'api.neurolinx.in');
  assert.equal(serverConnectionEnvironment({}).mqttHost,'localhost');
  assert.throws(()=>serverConnectionEnvironment({...staging,MQTT_BROKER_URL:'broken private-credential'}),error=>!error.message.includes('private-credential'));
});
