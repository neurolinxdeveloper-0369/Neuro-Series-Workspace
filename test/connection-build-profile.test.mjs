import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';

test('development-mode production compilation packages exactly the targets used at runtime', async () => {
  const keys=['VITE_APP_ENV','VITE_API_BASE_URL','VITE_MQTT_PUBLIC_HOST','VITE_MQTT_PUBLIC_PORT','NODE_ENV'];
  const previous=new Map(keys.map(key=>[key,process.env[key]]));
  try {
    for(const key of keys) delete process.env[key];
    process.env.NODE_ENV='production';
    const result=await build({configFile:'vite.config.ts',mode:'development',logLevel:'silent',build:{
      write:false,minify:false,lib:{entry:'test/fixtures/connection-profile.ts',formats:['es'],fileName:'profile'},
    }});
    const output=(Array.isArray(result)?result[0]:result).output;
    const packaged=JSON.parse(output.find(item=>item.type==='asset'&&item.fileName==='client-environment.json').source);
    const compiled=output.find(item=>item.type==='chunk'&&item.isEntry).code;
    const runtime=(await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'))).default;
    assert.equal(packaged.environment,'development');
    assert.equal(packaged.apiBaseUrl,'http://localhost:3056/api');
    assert.deepEqual(runtime,packaged);
  } finally {
    for(const [key,value] of previous) {if(value===undefined) delete process.env[key]; else process.env[key]=value;}
  }
});
