import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { test } from 'node:test';
import { createSessionFixture, profile,jsonResponse } from './helpers/session-fixture.mjs';

// Run the real hook's effect and real lifecycle controller. A browser host timer
// rejects an environment object as its receiver; Node's permissive timer hid this.
const source = await readFile(new URL('../src/hooks/useSessionLifecycle.ts', import.meta.url), 'utf8');
const code = stripTypeScriptTypes(source.replace(/^import .* from .*;\r?\n/gm, '')).replace(/^export /gm, '') + '\nglobalThis.hook = useSessionLifecycle;';

test('session hook rearms and cleans up browser timers without rebinding their Window receiver', () => {
  const f = createSessionFixture({ fakeTimers: true });
  f.authStorage.setSession(f.jwt('account-a'), profile('account-a'));
  let cleanup; const cleared = [];
  const browserClearTimeout = function (timer) {
    if (this !== undefined && this !== f.windowEvents) throw new TypeError('Illegal invocation');
    cleared.push(timer); f.clearTimer(timer);
  };
  const context = vm.createContext({
    useEffect: setup => { cleanup = setup(); },
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    sessionStore: f.sessionStore, startSessionLifecycle: f.startSessionLifecycle,
    authApi: f.authApi, Capacitor: { isNativePlatform: () => false },
    window: f.windowEvents, document: f.documentEvents, Date: { now: f.now },
    setTimeout: (handler, delay) => f.setTimer(handler, delay), clearTimeout: browserClearTimeout,
  });
  vm.runInContext(code, context);
  const mounted = context.hook();
  assert.equal(mounted.user.id, profile('account-a').id); assert.equal(f.timerCount(), 1);
  f.authStorage.setSession(f.jwt('account-b'), profile('account-b'));
  assert.equal(cleared.length, 1, 'account transition must clear the previous timer rather than swallow a receiver error');
  assert.equal(f.timerCount(), 1);
  assert.doesNotThrow(() => cleanup());
  assert.equal(cleared.length, 2); assert.equal(f.timerCount(), 0);
  assert.equal(f.windowEvents.count(), 0); assert.equal(f.documentEvents.count(), 0);
  context.hook(); assert.equal(f.timerCount(), 1);
  assert.doesNotThrow(() => cleanup()); assert.equal(f.timerCount(), 0);
});

test('actual foreground hook absorbs profile503 and offline failures, preserves the login and remains retryable',async()=>{
  let calls=0,cleanup;
  const f=createSessionFixture({fakeTimers:true,fetch:async()=>{calls++;return jsonResponse({error:'Temporary unavailable',code:'SESSION_UNAVAILABLE'},503);}});
  const token=f.jwt('account-a');f.authStorage.setSession(token,profile('account-a'));
  const context=vm.createContext({useEffect:setup=>{cleanup=setup();},useSyncExternalStore:(_subscribe,snapshot)=>snapshot(),sessionStore:f.sessionStore,startSessionLifecycle:f.startSessionLifecycle,authApi:f.authApi,
    Capacitor:{isNativePlatform:()=>false},window:f.windowEvents,document:f.documentEvents,Date:{now:f.now},setTimeout:f.setTimer,clearTimeout:f.clearTimer});
  vm.runInContext(code,context);context.hook();await new Promise(resolve=>setImmediate(resolve));
  const before=calls;assert.doesNotThrow(()=>f.windowEvents.dispatch('focus'));await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,before+1);
  assert.equal(f.authStorage.getToken(),token);f.setFetch(async()=>{calls++;throw new TypeError('Fixture offline');});
  f.windowEvents.dispatch('focus');await new Promise(resolve=>setImmediate(resolve));assert.equal(f.authStorage.getToken(),token);assert.equal(f.authStorage.getUser().full_name,'account-a');
  cleanup();assert.equal(f.windowEvents.count(),0);assert.equal(f.timerCount(),0);
});
