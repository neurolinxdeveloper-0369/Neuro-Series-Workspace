import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GatePulseController } from '../dist/modules/devices/gate-pulse.js';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test('an accepted gate pulse sends OFF on time even while ON acknowledgement is pending', async () => {
  const timer = deferred(), on = deferred(), started = deferred(), off = deferred(), states = [];
  const pulse = new GatePulseController(ms => { assert.equal(ms, 1500); return timer.promise; });
  const run = pulse.run('gate', async () => async state => {
    states.push(state); if (state) { started.resolve(); await on.promise; } else off.resolve();
  });
  await started.promise;
  await assert.rejects(pulse.run('gate', async () => { throw new Error('must not prepare a second pulse'); }), error => error.status === 409);
  timer.resolve(); await off.promise; assert.deepEqual(states, [true, false]);
  on.resolve(); assert.deepEqual(await run, { pulseMs: 1500, delivery: 'broker_accepted', hardwareConfirmed: false });
});

test('ambiguous ON failure still attempts OFF and reports unconfirmed delivery, with no retry', async () => {
  const states = []; const pulse = new GatePulseController(async () => {});
  await assert.rejects(pulse.run('gate', async () => async state => { states.push(state); if (state) throw new Error('broker acknowledgement lost'); }), error => error.status === 503);
  assert.equal(states.filter(Boolean).length, 1); assert.equal(states.filter(state => !state).length, 1);
  const next = [];
  await pulse.run('gate', async () => async state => { next.push(state); });
  assert.equal(next.length, 2);
});

test('preparation failure never publishes; OFF failure is not reported as hardware success', async () => {
  const pulse = new GatePulseController(async () => {}); let prepared = false;
  await assert.rejects(pulse.run('gate', async () => { prepared = true; throw new Error('database unavailable'); }), /database unavailable/);
  assert.equal(prepared, true);
  const states = [];
  await assert.rejects(pulse.run('gate', async () => async state => { states.push(state); if (!state) throw new Error('OFF unconfirmed'); }), error => error.status === 503);
  assert.equal(states.length, 2);
});
