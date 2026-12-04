import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import ts from 'typescript';

const sources = await Promise.all(['../utils/googleSignIn.ts', './googleSignIn.ts'].map(path => fs.readFile(new URL('../../src/services/' + path, import.meta.url), 'utf8')));
const compiled = sources.map(source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
const storage = () => { const entries = new Map(); return { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) }; };

function harness(native = false) {
  const localStorage = storage(), sessionStorage = storage(), commits = [], requests = [], events = [], navigations = [];
  let pendingRequest; let launchUrl; let failureStatus;
  class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const listeners = new Map();
  const window = {
    location: { hash: '', pathname: '/neuro-series/', search: '', assign: url => navigations.push(url) },
    dispatchEvent: event => events.push(event),
  };
  const globals = { URL, URLSearchParams, Uint8Array, TextEncoder, crypto: webcrypto, btoa, localStorage, sessionStorage, window,
    history: { state: null, replaceState() { window.location.hash = ''; } },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
  };
  const load = (source, dependencies) => {
    const module = { exports: {} };
    vm.runInNewContext(source, { ...globals, module, exports: module.exports, require: name => {
      assert.ok(name in dependencies, name); return dependencies[name];
    } });
    return module.exports;
  };
  const helper = load(compiled[0], {});
  const response = { success: true, token: 'synthetic-app-session', user: { id: 'synthetic-user', full_name: '100% test' } };
  const runtime = load(compiled[1], {
    '@capacitor/app': { App: { addListener: async (name, fn) => { listeners.set(name, fn); }, getLaunchUrl: async () => launchUrl ? { url: launchUrl } : undefined } },
    '@capacitor/browser': { Browser: { close: async () => {} } },
    '@capacitor/core': { Capacitor: { isNativePlatform: () => native } },
    './api': { ApiError, api: { post: async (path, body) => { requests.push({ path, body, hash: window.location.hash }); if (failureStatus) throw new ApiError('Synthetic safe provider error', failureStatus); return pendingRequest ? pendingRequest : path.endsWith('/exchange') ? { success: true, code: 'A'.repeat(43) } : response; } } },
    './auth': { authApi: { loginWithGoogle: async (body, options) => { requests.push({ body, options, hash: window.location.hash }); if (failureStatus) throw new ApiError('Synthetic safe provider error', failureStatus); return response; } }, authStorage: { setSession: (token, user) => commits.push({ token, user }) } },
    '../utils/googleSignIn': helper,
  });
  return { helper, runtime, window, commits, requests, events, navigations, listeners,
    setLaunch: url => { launchUrl = url; }, defer: promise => { pendingRequest = promise; }, fail: status => { failureStatus = status; } };
}

test('web redirect consumes matching state before app mount, strips token and uses verified session storage', async () => {
  const h = harness(); const proof = await h.helper.createGoogleTransaction(false); h.helper.saveGoogleTransaction(proof);
  h.window.location.hash = '#access_token=synthetic-google-token&state=' + proof.state;
  await h.runtime.bootstrapGoogleSignIn();
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].hash, '');
  assert.equal(h.requests[0].options.persistSession, false);
  assert.equal(h.commits.length, 1); assert.equal(h.commits[0].token, 'synthetic-app-session');
  assert.equal(h.helper.readGoogleTransaction(), null); assert.equal(h.navigations.length, 0);
});

test('forged, stale and denied web callbacks recover without exchanging or storing a session', async () => {
  for (const kind of ['wrong-state', 'expired', 'denied', 'no-state']) {
    const h = harness(); const proof = await h.helper.createGoogleTransaction(false);
    h.helper.saveGoogleTransaction(kind === 'expired' ? { ...proof, expiresAt: Date.now() - 1 } : proof);
    h.window.location.hash = kind === 'denied' ? '#error=access_denied&state=' + proof.state
      : '#access_token=synthetic-token' + (kind === 'no-state' ? '' : '&state=' + (kind === 'wrong-state' ? 'ngw1.' + 'Z'.repeat(43) : proof.state));
    await h.runtime.bootstrapGoogleSignIn();
    assert.equal(h.requests.length, 0, kind); assert.equal(h.commits.length, 0, kind);
    assert.equal(h.window.location.hash, ''); assert.equal(h.helper.hasGoogleSignInError(), true, kind);
  }
});

test('hosted native callback hands off only opaque code and public state, with a return-link fallback', async () => {
  const h = harness(); const proof = await h.helper.createGoogleTransaction(true);
  h.window.location.hash = '#access_token=synthetic-provider-token&state=' + proof.state;
  await h.runtime.bootstrapGoogleSignIn();
  assert.equal(h.requests[0].path, '/auth/google/native/exchange');
  assert.equal(h.requests[0].hash, ''); assert.deepEqual(Object.keys(h.requests[0].body).sort(), ['accessToken', 'state']);
  assert.equal(h.commits.length, 0);
  const callback = new URL(h.runtime.getGoogleNativeReturn().url);
  assert.equal(callback.hostname, 'auth'); assert.equal(callback.searchParams.get('code'), 'A'.repeat(43));
  assert.equal(callback.searchParams.get('state'), proof.state);
  assert.equal(callback.searchParams.has('token'), false); assert.equal(callback.searchParams.has('user'), false);
  assert.equal(callback.href.includes(proof.verifier), false);
});

test('cold native launch redeems once and duplicate callbacks cannot overwrite the session', async () => {
  const h = harness(true); const proof = await h.helper.createGoogleTransaction(true); h.helper.saveGoogleTransaction(proof);
  const callback = `in.neurolinx.neuroseries://auth?code=${'A'.repeat(43)}&state=${proof.state}`;
  h.setLaunch(callback); await h.runtime.bootstrapGoogleSignIn();
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].path, '/auth/google/native/redeem');
  assert.equal(h.requests[0].body.verifier, proof.verifier); assert.equal(h.commits.length, 1);
  assert.equal(h.commits[0].user.full_name, '100% test'); assert.equal(h.events.length, 0);
  await h.listeners.get('appUrlOpen')({ url: callback });
  assert.equal(h.requests.length, 1); assert.equal(h.commits.length, 1);
});

test('cancelled native redemption ignores a delayed verified session response', async () => {
  const h = harness(true); const proof = await h.helper.createGoogleTransaction(true); h.helper.saveGoogleTransaction(proof);
  let release; h.defer(new Promise(resolve => { release = resolve; }));
  const result = h.runtime.completeGoogleNativeCallback(`in.neurolinx.neuroseries://auth?code=${'A'.repeat(43)}&state=${proof.state}`);
  assert.equal(h.requests.length, 1); h.helper.clearGoogleTransaction();
  release({ success: true, token: 'synthetic-session', user: { id: 'synthetic-user' } });
  assert.equal(await result, false); assert.equal(h.commits.length, 0); assert.equal(h.events.length, 0);
});

test('hosted web409 recovers to the email-code sign-in message without a session or token fragment', async () => {
  const h = harness(); const proof = await h.helper.createGoogleTransaction(false); h.helper.saveGoogleTransaction(proof);
  h.fail(409); h.window.location.hash = '#access_token=synthetic-google-token&state=' + proof.state;
  await h.runtime.bootstrapGoogleSignIn();
  assert.equal(h.requests.length, 1); assert.equal(h.commits.length, 0); assert.equal(h.navigations.length, 0);
  assert.equal(h.window.location.hash, ''); assert.equal(h.helper.readGoogleTransaction(), null);
  assert.equal(h.helper.consumeGoogleSignInError(), 'Please sign in with an email verification code for this address.');
});

test('hosted native409 uses only the allowlisted error enum and cold native callback recovers to email-code sign-in', async () => {
  const hosted = harness(); const proof = await hosted.helper.createGoogleTransaction(true);
  hosted.fail(409); hosted.window.location.hash = '#access_token=synthetic-google-token&state=' + proof.state;
  await hosted.runtime.bootstrapGoogleSignIn();
  const returning = hosted.runtime.getGoogleNativeReturn(); const url = new URL(returning.url);
  assert.equal(returning.failed, true); assert.equal(returning.message, hosted.helper.GOOGLE_EMAIL_VERIFICATION_MESSAGE);
  assert.deepEqual([...url.searchParams.keys()].sort(), ['error', 'state']);
  assert.equal(url.searchParams.get('error'), 'email_verification_required');
  assert.equal(url.searchParams.get('state'), proof.state); assert.equal(hosted.commits.length, 0);
  assert.equal(returning.url.includes('synthetic-google-token'), false); assert.equal(returning.url.includes(proof.verifier), false);
  const native = harness(true); native.helper.saveGoogleTransaction(proof); native.setLaunch(returning.url);
  await native.runtime.bootstrapGoogleSignIn();
  assert.equal(native.requests.length, 0); assert.equal(native.commits.length, 0); assert.equal(native.events.length, 0);
  assert.equal(native.helper.readGoogleTransaction(), null);
  assert.equal(native.helper.consumeGoogleSignInError(), native.helper.GOOGLE_EMAIL_VERIFICATION_MESSAGE);
});

test('web and native Google callbacks preserve safe busy/outage classifications without provider details', async () => {
  for (const [status,kind,copy] of [[429,'google_busy',/busy.*wait/],[503,'google_unavailable',/temporarily unavailable/]]) {
    const web=harness(),webProof=await web.helper.createGoogleTransaction(false);web.helper.saveGoogleTransaction(webProof);web.fail(status);
    web.window.location.hash='#access_token=synthetic-google-token&state='+webProof.state;await web.runtime.bootstrapGoogleSignIn();
    assert.match(web.helper.consumeGoogleSignInError(),copy);assert.equal(web.commits.length,0);assert.equal(web.window.location.hash,'');assert.equal(web.helper.readGoogleTransaction(),null);
    const hosted=harness(),proof=await hosted.helper.createGoogleTransaction(true);hosted.fail(status);
    hosted.window.location.hash='#access_token=synthetic-google-token&state='+proof.state;await hosted.runtime.bootstrapGoogleSignIn();
    const returning=hosted.runtime.getGoogleNativeReturn(),url=new URL(returning.url);assert.equal(url.searchParams.get('error'),kind);assert.deepEqual([...url.searchParams.keys()].sort(),['error','state']);assert.match(returning.message,copy);
    assert.equal(returning.url.includes('synthetic-google-token'),false);assert.equal(returning.url.includes('Synthetic safe provider error'),false);assert.equal(returning.url.includes(proof.verifier),false);
    const native=harness(true);native.helper.saveGoogleTransaction(proof);native.setLaunch(returning.url);await native.runtime.bootstrapGoogleSignIn();
    assert.match(native.helper.consumeGoogleSignInError(),copy);assert.equal(native.requests.length,0);assert.equal(native.commits.length,0);
  }
});
