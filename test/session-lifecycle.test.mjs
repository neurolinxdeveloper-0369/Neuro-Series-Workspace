import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSessionFixture, jsonResponse, profile } from './helpers/session-fixture.mjs';

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const lifecycle = (fixture, onForeground = () => {}, nativeResume) => fixture.startSessionLifecycle({
  windowEvents: fixture.windowEvents, documentEvents: fixture.documentEvents, now: fixture.now,
  setTimer: fixture.setTimer, clearTimer: fixture.clearTimer, ...(nativeResume ? { nativeResume } : {}),
}, onForeground);

test('each login is a new non-secret identity; profile refresh preserves it and transition clears private caches only', () => {
  const f = createSessionFixture(); const token = f.jwt('account-a');
  f.authStorage.setSession(token, profile('account-a'));
  const first = f.authStorage.getSessionIdentity();
  f.localStorage.setItem('neuro_private_device:account-a:panel', 'private');
  f.localStorage.setItem('neuro_switch_configs_old', 'legacy-private');
  f.localStorage.setItem('neuro_active_home_id', 'old-home');
  for (const key of ['neuro_biometrics:account-a', 'neuro_system_alerts:account-a', 'neuro_sign_in_identifier']) f.localStorage.setItem(key, 'preference');
  assert.equal(f.sessionStore.updateProfile({ ...profile('account-a'), full_name: 'Updated' }, first), true);
  assert.equal(f.authStorage.getSessionIdentity(), first);
  f.authStorage.setSession(token, profile('account-a'));
  assert.notEqual(f.authStorage.getSessionIdentity(), first); assert.match(f.authStorage.getSessionIdentity(), /^session-\d+$/);
  assert.equal(f.localStorage.getItem('neuro_private_device:account-a:panel'), null);
  assert.equal(f.localStorage.getItem('neuro_switch_configs_old'), null); assert.equal(f.localStorage.getItem('neuro_active_home_id'), null);
  for (const key of ['neuro_biometrics:account-a', 'neuro_system_alerts:account-a', 'neuro_sign_in_identifier']) assert.equal(f.localStorage.getItem(key), 'preference');
});

test('a foreground deadline expires an idle signed-in session without a request', () => {
  const f = createSessionFixture({ fakeTimers: true });
  f.authStorage.setSession(f.jwt('account-a', 5), profile('account-a'));
  const stop = lifecycle(f);
  f.advance(5001);
  assert.equal(f.authStorage.getToken(), null); assert.equal(f.sessionStore.getSnapshot().endedReason, 'expired');
  assert.equal(f.timerCount(), 0); stop(); assert.equal(f.windowEvents.count(), 0);
});

test('a suspended expiry timer cannot allow a late API result or current-session guard to accept expired access', async () => {
  const response = deferred(); const f = createSessionFixture({ fakeTimers: true, fetch: () => response.promise });
  const token = f.jwt('account-a', 5); f.authStorage.setSession(token, profile('account-a'));
  const identity = f.authStorage.getSessionIdentity(); const request = f.client.secureApiCall('/homes');
  f.setNow(f.now() + 6000); // No timer, focus or native-resume callback is fired.
  const beforeGuard = f.sessionStore.getSnapshot();
  assert.equal(f.authStorage.isCurrentSession(identity), false, 'biometric/AI guards must reject an expired login immediately');
  assert.equal(f.sessionStore.getSnapshot(), beforeGuard, 'a render-time identity check must not mutate or notify');
  assert.equal(f.sessionStore.getSnapshot().token, token);
  response.resolve(jsonResponse({ private: 'expired account data' }));
  await assert.rejects(request, error => error instanceof f.client.SessionChangedError);
  assert.equal(f.sessionStore.getSnapshot().token, null); assert.equal(f.sessionStore.getSnapshot().endedReason, 'expired');
  assert.equal(f.authStorage.isCurrentSession(f.authStorage.getSessionIdentity()), true, 'the current guest identity remains valid');
  f.authStorage.setSession(f.jwt('account-a'), profile('account-a'));
  assert.equal(f.authStorage.isCurrentSession(identity), false); assert.equal(f.authStorage.isCurrentSession(f.authStorage.getSessionIdentity()), true);
});

test('focus, visibility and native resume recheck expiry after suspended timers', async () => {
  for (const source of ['focus', 'visibility', 'native']) {
    const f = createSessionFixture({ fakeTimers: true }); let native;
    f.authStorage.setSession(f.jwt('account-a', 5), profile('account-a'));
    const stop = lifecycle(f, () => { throw new Error('Expired session must not refresh'); }, async handler => { native = handler; return { remove: async () => {} }; });
    f.setNow(f.now() + 6000);
    if (source === 'focus') f.windowEvents.dispatch('focus');
    else if (source === 'visibility') f.documentEvents.dispatch('visibilitychange');
    else { f.documentEvents.visibilityState = 'hidden'; native({ isActive: true }); }
    assert.equal(f.authStorage.getToken(), null, source); stop();
  }
});

test('a late native listener registration is removed after lifecycle cleanup', async () => {
  const f = createSessionFixture({ fakeTimers: true }); const registration = deferred(); let removed = 0;
  const stop = lifecycle(f, () => {}, () => registration.promise);
  stop(); registration.resolve({ remove: async () => { removed++; } }); await Promise.resolve();
  assert.equal(removed, 1); assert.equal(f.windowEvents.count(), 0); assert.equal(f.documentEvents.count(), 0);
});

test('a late profile and an old-token unauthorized response never overwrite or clear a replacement account', async () => {
  for (const status of [200, 401, 403]) {
    const response = deferred(); const f = createSessionFixture({ fetch: () => response.promise });
    f.authStorage.setSession(f.jwt('account-a'), profile('account-a'));
    const old = f.authApi.getProfile();
    f.authStorage.setSession(f.jwt('account-b'), profile('account-b'));
    const identity = f.authStorage.getSessionIdentity();
    response.resolve(jsonResponse(status === 200 ? { success: true, user: profile('account-a') } : { error: 'Old session ended.', code: 'INVALID_SESSION' }, status));
    assert.equal(await old, null); assert.equal(f.authStorage.getUser().id, profile('account-b').id); assert.equal(f.authStorage.getSessionIdentity(), identity);
  }
});

test('requests from a prior same-account login reject even when its bearer is reused', async () => {
  const response = deferred(); const f = createSessionFixture({ fetch: () => response.promise }); const token = f.jwt('account-a');
  f.authStorage.setSession(token, profile('account-a'));
  const request = f.client.secureApiCall('/homes');
  f.authStorage.setSession(token, profile('account-a'));
  response.resolve(jsonResponse({ success: true, homes: ['old'] }));
  await assert.rejects(request, error => error instanceof f.client.SessionChangedError);
});

test('only current-token401 or explicitly invalid-session403 ends a session; role403,503 and offline errors do not', async () => {
  for (const [status, code, cleared] of [[401, undefined, true], [403, 'INVALID_SESSION', true], [403, 'FORBIDDEN', false], [503, 'SESSION_UNAVAILABLE', false]]) {
    const f = createSessionFixture({ fetch: async () => jsonResponse({ error: 'Mock rejection.', code }, status) });
    f.authStorage.setSession(f.jwt('account-a'), profile('account-a')); const identity = f.authStorage.getSessionIdentity();
    await assert.rejects(f.client.secureApiCall('/homes'), error => error instanceof f.client.ApiError && error.status === status);
    assert.equal(f.authStorage.getToken() === null, cleared, String(status) + code);
    if (!cleared) assert.equal(f.authStorage.getSessionIdentity(), identity);
  }
  const offline = createSessionFixture({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
  offline.authStorage.setSession(offline.jwt('account-a'), profile('account-a'));
  assert.equal(await offline.authApi.getProfile(), null); assert.equal(offline.authStorage.getUser().id, profile('account-a').id);
});

test('logout clears local state immediately and always revokes only its captured bearer after a new login', async () => {
  const response = deferred(); let sent;
  const f = createSessionFixture({ fakeTimers: true, fetch: async (_url, options) => { sent = options.headers.get('Authorization'); return response.promise; } });
  const oldToken = f.jwt('account-a', 1); f.authStorage.setSession(oldToken, profile('account-a'));
  f.localStorage.setItem('neuro_active_home_id', 'old-home');
  const logout = f.authApi.logout();
  assert.equal(f.authStorage.getToken(), null); assert.equal(f.localStorage.getItem('neuro_active_home_id'), null);
  assert.equal(sent, 'Bearer ' + oldToken);
  assert.ok(!f.localStorage.entries().some(([, value]) => value.includes(oldToken)));
  f.authStorage.setSession(f.jwt('account-b'), profile('account-b'));
  f.setNow(f.now() + 2000); // An intentional old-token logout outlives that token's local deadline.
  response.resolve(jsonResponse({ error: 'Already invalid.', code: 'INVALID_SESSION' }, 403));
  assert.equal(await logout, true); assert.equal(f.authStorage.getUser().id, profile('account-b').id);
});

test('offline logout is explicitly unconfirmed, retries are bounded and never persisted', async () => {
  let calls = 0;
  const f = createSessionFixture({ fakeTimers: true, fetch: async () => { calls++; throw new TypeError('Network down'); } });
  f.authStorage.setSession(f.jwt('account-a'), profile('account-a'));
  assert.equal(await f.authApi.logout(), false); assert.equal(f.authStorage.getToken(), null);
  assert.equal(f.sessionStore.getSnapshot().logoutStatus.state, 'unconfirmed'); assert.equal(f.sessionStore.getSnapshot().logoutStatus.canRetry, true);
  await f.authApi.retryLogout(); await f.authApi.retryLogout(); await f.authApi.retryLogout();
  assert.equal(calls, 3); assert.equal(f.sessionStore.getSnapshot().logoutStatus.canRetry, false);
  assert.equal(f.localStorage.getItem('neuro_auth_token'), null);
});

test('logout retry forgets its in-memory bearer after five minutes', async () => {
  let calls = 0;
  const f = createSessionFixture({ fakeTimers: true, fetch: async () => { calls++; throw new TypeError('Network down'); } });
  f.authStorage.setSession(f.jwt('account-a'), profile('account-a')); await f.authApi.logout();
  assert.ok(f.inspectLogoutRetry()?.token);
  f.advance(300001); assert.equal(await f.authApi.retryLogout(), false);
  assert.equal(f.inspectLogoutRetry(), null);
  assert.equal(calls, 1); assert.equal(f.sessionStore.getSnapshot().logoutStatus.canRetry, false);
});

test('an unexpected200 body cannot falsely confirm server logout', async () => {
  for (const body of [{ success: false }, { unexpected: true }]) {
    const f = createSessionFixture({ fakeTimers: true, fetch: async () => jsonResponse(body) });
    f.authStorage.setSession(f.jwt('account-a'), profile('account-a'));
    assert.equal(await f.authApi.logout(), false);
    assert.equal(f.authStorage.getToken(), null); assert.equal(f.sessionStore.getSnapshot().logoutStatus.state, 'unconfirmed');
  }
});

test('malformed, missing, wrong-audience and out-of-range session claims fail closed on startup and setSession', () => {
  const seed = createSessionFixture(); const valid = seed.jwt('account-a');
  const claims = JSON.parse(Buffer.from(valid.split('.')[1], 'base64url').toString());
  const tokenFor = (value, header = { alg: 'HS256' }) => [Buffer.from(JSON.stringify(header)).toString('base64url'), Buffer.from(JSON.stringify(value)).toString('base64url'), 'A'.repeat(43)].join('.');
  const { exp: _exp, ...withoutExpiry } = claims;
  const invalid = ['opaque-token', 'a.b', tokenFor(withoutExpiry), tokenFor({ ...claims, exp: null }), tokenFor({ ...claims, exp: '9999999999' }),
    tokenFor({ ...claims, exp: -1 }), tokenFor({ ...claims, exp: 8640000000001 }), tokenFor({ ...claims, id: '' }), tokenFor({ ...claims, id: 'not-an-account' }),
    tokenFor({ ...claims, aud: undefined }), tokenFor({ ...claims, aud: 'other-application' }), tokenFor(claims, { alg: 'none' })];
  for (const token of invalid) {
    const f = createSessionFixture({ initial: { neuro_auth_token: token, neuro_auth_user: JSON.stringify(profile('account-a')), 'neuro_private_device:old:panel': 'private' } });
    assert.equal(f.authStorage.getToken(), null); assert.equal(f.authStorage.getUser(), null); assert.equal(f.localStorage.getItem('neuro_private_device:old:panel'), null);
    assert.throws(() => f.authStorage.setSession(token, profile('account-a')));
  }
  seed.authStorage.setSession(valid, profile('account-a')); assert.equal(seed.authStorage.getUser().id, profile('account-a').id, 'legacy sessions without jti remain compatible');
});

test('local-clear tombstones retain only expiring non-secret claims, never old usable JWTs', async () => {
  const f = createSessionFixture({ fakeTimers: true, fetch: async () => { throw new TypeError('Offline'); } });
  const token = f.jwt('account-a', 600); f.authStorage.setSession(token, profile('account-a')); await f.authApi.logout();
  const tombstones = f.inspectSessionTombstones();
  assert.equal(tombstones.length, 1); assert.ok(!JSON.stringify(tombstones).includes(token));
  const descriptor = JSON.parse(tombstones[0][0]); assert.equal(descriptor[0], profile('account-a').id); assert.equal(descriptor[1], null);
  f.advance(300001); assert.equal(f.inspectLogoutRetry(), null);
  f.advance(300001); f.sessionStore.refreshFromStorage(); assert.equal(f.inspectSessionTombstones().length, 0);
});

test('a missing profile cache cannot hide the account identity used by the biometric lock during503', async () => {
  const seed = createSessionFixture(); const token = seed.jwt('account-a');
  const f = createSessionFixture({ initial: { neuro_auth_token: token, neuro_auth_user: '{broken-json' }, fetch: async () => jsonResponse({ error: 'Temporarily unavailable.', code: 'SESSION_UNAVAILABLE' }, 503) });
  assert.equal(f.authStorage.getUser(), null);
  assert.equal(f.authStorage.getAccountId(), profile('account-a').id);
  assert.equal(await f.authApi.getProfile(), null);
  assert.equal(f.authStorage.getAccountId(), profile('account-a').id); assert.equal(f.authStorage.getToken(), token);
});

test('storage failure cannot resurrect a locally cleared session on focus', () => {
  const f = createSessionFixture({ fakeTimers: true }); f.authStorage.setSession(f.jwt('account-a'), profile('account-a'));
  f.localStorage.removeItem = () => { throw new Error('Storage blocked'); };
  f.authStorage.clearSession(); f.sessionStore.refreshFromStorage(); assert.equal(f.authStorage.getToken(), null);
});

test('sockets bind frames, authentication and permanent rejection to one session identity', () => {
  const f = createSessionFixture({ fakeTimers: true }); let oldFrames = 0; let newFrames = 0;
  f.authStorage.setSession(f.jwt('account-a'), profile('account-a'));
  f.realtimeSocket.subscribe(() => { oldFrames++; }); const first = f.sockets[0]; first.open();
  const oldMessage = first.onmessage; const oldClose = first.onclose;
  f.authStorage.setSession(f.jwt('account-b'), profile('account-b'));
  f.realtimeSocket.subscribe(() => { newFrames++; }); const second = f.sockets[1]; second.open();
  oldMessage({ data: JSON.stringify({ type: 'DEVICE_STATE_CHANGED', deviceId: 'old-device', state: { relay: true } }) }); oldClose({ code: 1008 });
  assert.equal(f.authStorage.getUser().id, profile('account-b').id); assert.equal(oldFrames, 0);
  second.receive({ type: 'DEVICE_STATE_CHANGED', deviceId: 'new-device', state: { relay: true } }); assert.equal(newFrames, 1);
  second.close(1013); assert.equal(f.authStorage.getUser().id, profile('account-b').id); f.advance(3000);
  assert.equal(f.sockets.length, 3); f.sockets[2].open(); f.sockets[2].close(1008); assert.equal(f.authStorage.getToken(), null);
});
