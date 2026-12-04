import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { createSessionFixture, jsonResponse, profile } from './helpers/session-fixture.mjs';

const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
const source=stripTypeScriptTypes(await readFile(new URL('../src/services/profile.ts',import.meta.url),'utf8')).replace(/^import [^\n]*\r?\n/gm,'').replace(/^export /gm,'');
function actualProfileApi(fixture) {
  const context=vm.createContext({authStorage:fixture.authStorage,sessionStore:fixture.sessionStore,api:{patch:(path,body)=>fixture.client.secureApiCall(path,{method:'PATCH',body:JSON.stringify(body)})}});
  vm.runInContext(source+'\nglobalThis.subject=profileApi;',context);return context.subject;
}

test('a delayed startup profile GET cannot overwrite a name saved through the actual profile API and session store',async()=>{
  const old=deferred(),original=profile('account-a'),updated={...original,full_name:'Saved name'};const requests=[];
  const f=createSessionFixture({fetch:(_url,options)=>{requests.push(options.method);return options.method==='PATCH'?Promise.resolve(jsonResponse({success:true,user:updated})):old.promise;}});
  f.authStorage.setSession(f.jwt('account-a'),original);const identity=f.authStorage.getSessionIdentity();
  const refresh=f.authApi.getProfile();await actualProfileApi(f).updateName('Saved name');
  assert.equal(f.authStorage.getUser().full_name,'Saved name');old.resolve(jsonResponse({success:true,user:original}));
  assert.equal((await refresh).full_name,'Saved name');assert.equal(f.authStorage.getUser().full_name,'Saved name');
  assert.equal(JSON.parse(f.localStorage.getItem('neuro_auth_user')).full_name,'Saved name');assert.equal(f.authStorage.getSessionIdentity(),identity);
  assert.deepEqual(requests,['GET','PATCH']);
});
test('a null startup profile still loads and persists normally when no newer profile has arrived',async()=>{
  const seed=createSessionFixture(),token=seed.jwt('account-a'),canonical=profile('account-a');
  const f=createSessionFixture({initial:{neuro_auth_token:token},fetch:async()=>jsonResponse({success:true,user:canonical})});
  assert.equal(f.authStorage.getUser(),null);const identity=f.authStorage.getSessionIdentity();
  assert.equal((await f.authApi.getProfile()).full_name,canonical.full_name);assert.equal(f.authStorage.getUser().id,canonical.id);
  assert.equal(JSON.parse(f.localStorage.getItem('neuro_auth_user')).id,canonical.id);assert.equal(f.authStorage.getSessionIdentity(),identity);
});
test('an earlier GET finishing last cannot replace a completed same-session refresh',async()=>{
  const first=deferred(),second=deferred();let calls=0;const initial=profile('account-a'),newer={...initial,full_name:'Current profile'};
  const f=createSessionFixture({fetch:()=>++calls===1?first.promise:second.promise});f.authStorage.setSession(f.jwt('account-a'),initial);
  const olderRequest=f.authApi.getProfile(),newerRequest=f.authApi.getProfile();second.resolve(jsonResponse({success:true,user:newer}));
  assert.equal((await newerRequest).full_name,'Current profile');first.resolve(jsonResponse({success:true,user:initial}));
  assert.equal((await olderRequest).full_name,'Current profile');assert.equal(f.authStorage.getUser().full_name,'Current profile');
});
