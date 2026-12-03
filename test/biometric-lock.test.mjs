import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBiometricLock } from '../src/utils/biometricLock.ts';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));
function fixture({ enabled = true, available, cancel } = {}) {
  const preferences = new Map([['a', enabled], ['b', true]]), prompts = [], cancellations = [], writes = [];
  let live = { account: 'a', session: 'first-login' };
  const controller = createBiometricLock({
    supported: true,
    readEnabled: account => preferences.get(account) === true,
    writeEnabled: (account, value) => { writes.push({ account, value }); preferences.set(account, value); },
    available: available || (async () => true),
    authenticate: () => { const prompt = deferred(); prompts.push(prompt); return prompt.promise; },
    cancelAuthentication: () => { cancellations.push(true); return cancel ? cancel() : Promise.resolve(); },
    isCurrentIdentity: identity => identity.account === live.account && identity.session === live.session,
  }, live);
  return { controller, preferences, prompts, cancellations, writes, switchTo(identity, synchronize = true) { live = identity; if (synchronize) controller.setIdentity(identity); }, live: () => live };
}

test('successful authentication unlocks only the current login and a rejected/cancelled prompt stays locked', async () => {
  const h = fixture(); assert.equal(h.controller.snapshot().locked, true);
  const success = h.controller.authenticate(); await settle(); h.prompts[0].resolve();
  assert.equal(await success, true); assert.equal(h.controller.snapshot().locked, false);
  h.controller.reset(); const cancelled = h.controller.authenticate(); await settle(); h.prompts[1].reject(new Error('user cancellation'));
  assert.equal(await cancelled, false); assert.equal(h.controller.snapshot().locked, true);
  assert.equal(h.controller.snapshot().busy, false); assert.match(h.controller.snapshot().error, /Could not unlock/);
  assert.equal(h.preferences.get('a'), true); assert.deepEqual(h.writes, []);
});

test('a new account or session renders locked synchronously before identity synchronization', async () => {
  const h = fixture(); const unlock = h.controller.authenticate(); await settle(); h.prompts[0].resolve(); await unlock;
  for (const identity of [{ account: 'b', session: 'second-login' }, { account: 'a', session: 'same-account-new-login' }]) {
    assert.equal(h.controller.snapshot(identity).locked, true);
    assert.equal(h.controller.snapshot(identity).busy, false);
  }
});

test('stale account results cannot enable a preference or unlock after switching away and back', async () => {
  const h = fixture({ enabled: false }); const old = h.controller.authenticate(true); await settle();
  h.switchTo({ account: 'b', session: 'other-login' });
  h.switchTo({ account: 'a', session: 'fresh-login' });
  h.prompts[0].resolve(); assert.equal(await old, false); await settle();
  assert.equal(h.preferences.get('a'), false); assert.deepEqual(h.writes, []);
  assert.equal(h.controller.snapshot().busy, false); assert.equal(h.cancellations.length, 1);
});

test('logout and login to the same account never inherits an unlock, even when no signed-out render occurred', async () => {
  const h = fixture(); const first = h.controller.authenticate(); await settle(); h.prompts[0].resolve(); await first;
  h.switchTo({ account: 'a', session: 'fresh-login' });
  assert.equal(h.controller.snapshot().locked, true); assert.equal(h.preferences.get('a'), true);
});

test('the live session check rejects success before React receives a session-change render', async () => {
  const h = fixture(); const old = h.controller.authenticate(); await settle();
  h.switchTo({ account: 'a', session: 'fresh-login' }, false); h.prompts[0].resolve();
  assert.equal(await old, false); assert.equal(h.controller.snapshot(h.live()).locked, true);
});

test('backgrounding invalidates an in-progress prompt and resume requires a new explicit unlock', async () => {
  const h = fixture(); const old = h.controller.authenticate(); await settle();
  h.controller.setActive(false); assert.equal(h.controller.snapshot().locked, true); assert.equal(h.controller.snapshot().busy, false);
  assert.equal(await h.controller.authenticate(), false); await settle(); assert.equal(h.cancellations.length, 1);
  h.controller.setActive(true); assert.equal(h.prompts.length, 1);
  h.prompts[0].resolve(); assert.equal(await old, false); assert.equal(h.controller.snapshot().locked, true);
  const next = h.controller.authenticate(); await settle(); h.prompts[1].resolve();
  assert.equal(await next, true); assert.equal(h.controller.snapshot().locked, false);
});

test('backgrounding during availability lookup prevents a late native prompt from opening', async () => {
  const available = deferred(); const h = fixture({ available: () => available.promise });
  const result = h.controller.authenticate(); await settle(); h.controller.setActive(false); available.resolve(true);
  assert.equal(await result, false); assert.equal(h.prompts.length, 0); assert.equal(h.controller.snapshot().locked, true);
});

test('recovery reset and unmount preserve saved preference and discard pending successful results', async () => {
  const h = fixture(); const result = h.controller.authenticate(); await settle();
  h.controller.reset(); h.controller.dispose(); h.prompts[0].resolve();
  assert.equal(await result, false); assert.equal(h.preferences.get('a'), true); assert.deepEqual(h.writes, []);
  assert.equal(h.controller.snapshot().locked, true);
});

test('disabling the saved lock requires successful current-session authentication', async () => {
  const h = fixture(); const cancelled = h.controller.authenticate(false); await settle(); h.prompts[0].reject(new Error('cancelled'));
  assert.equal(await cancelled, false); assert.equal(h.preferences.get('a'), true);
  const confirmed = h.controller.authenticate(false); await settle(); h.prompts[1].resolve();
  assert.equal(await confirmed, true); assert.equal(h.preferences.get('a'), false); assert.equal(h.controller.snapshot().enabled, false);
  assert.deepEqual(h.writes, [{ account: 'a', value: false }]);
});

test('concurrent taps launch one prompt, cancellation settles before a replacement prompt, and stale failure cannot clear its busy state', async () => {
  const cancellation = deferred(); const h = fixture({ cancel: () => cancellation.promise });
  const first = h.controller.authenticate(); assert.equal(await h.controller.authenticate(), false); await settle(); assert.equal(h.prompts.length, 1);
  h.controller.reset(); const replacement = h.controller.authenticate(); await settle(); assert.equal(h.prompts.length, 1);
  cancellation.resolve(); await settle(); assert.equal(h.prompts.length, 2);
  h.prompts[0].reject(new Error('old native cancellation')); assert.equal(await first, false);
  assert.equal(h.controller.snapshot().busy, true); assert.equal(h.controller.snapshot().error, '');
  h.prompts[1].resolve(); assert.equal(await replacement, true); assert.equal(h.controller.snapshot().busy, false);
});
