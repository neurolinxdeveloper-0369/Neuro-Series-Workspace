import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SwitchCommandState } from '../dist/utils/switch-command-state.js';

function harness(context, send = async () => ({})) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const states = new Map([[1, false], [2, false]]);
  const errors = [];
  const requests = [];
  const controller = new SwitchCommandState({ 1: false, 2: false }, {
    send: (channel, state) => { requests.push([channel, state]); return send(channel, state); },
    display: (channel, state) => states.set(channel, state),
    fail: (channel, reason) => errors.push([channel, reason]),
  });
  context.after(() => controller.dispose());
  return { controller, states, errors, requests };
}

test('HTTP acceptance alone never confirms a switch; rollback occurs at three seconds', async context => {
  const { controller, states, errors } = harness(context);
  controller.toggle(1);
  assert.equal(states.get(1), true);
  await Promise.resolve();
  context.mock.timers.tick(2999);
  assert.equal(states.get(1), true);
  context.mock.timers.tick(1);
  assert.equal(states.get(1), false);
  assert.equal(errors.length, 1);
});

test('matching hardware confirmation cancels rollback only for its own channel', context => {
  const { controller, states, errors } = harness(context);
  controller.toggle(1); controller.toggle(2);
  controller.observe(2, true, Date.now());
  context.mock.timers.tick(3000);
  assert.equal(states.get(1), false);
  assert.equal(states.get(2), true);
  assert.deepEqual(errors.map(([channel]) => channel), [1]);
});

test('rapid taps show the latest target immediately and serialize/coalesce transport requests', async context => {
  let resolve;
  const first = new Promise(done => { resolve = done; });
  let calls = 0;
  const { controller, states, requests, errors } = harness(context, () => ++calls === 1 ? first : Promise.resolve());
  controller.toggle(1); controller.toggle(1); controller.toggle(1);
  assert.equal(states.get(1), true);
  assert.deepEqual(requests, [[1, true]]);
  controller.observe(1, false, Date.now());
  assert.equal(states.get(1), true);
  resolve(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(requests, [[1, true], [1, true]]);
  controller.observe(1, true, Date.now() + 1);
  context.mock.timers.tick(3000);
  assert.equal(states.get(1), true);
  assert.equal(errors.length, 0);
});

test('a superseded HTTP failure cannot roll back the latest tap', async context => {
  let reject;
  let calls = 0;
  const first = new Promise((_, fail) => { reject = fail; });
  const { controller, states, requests, errors } = harness(context, () => ++calls === 1 ? first : Promise.resolve());
  controller.toggle(1); controller.toggle(1);
  reject(new Error('Old request failed')); await Promise.resolve(); await Promise.resolve();
  assert.equal(states.get(1), false);
  assert.deepEqual(requests, [[1, true], [1, false]]);
  controller.observe(1, false, Date.now());
  context.mock.timers.tick(3000);
  assert.equal(errors.length, 0);
});

test('mismatched reports do not acknowledge the target and older snapshots cannot overwrite newer state', context => {
  const { controller, states, errors } = harness(context);
  controller.observe(1, false, Date.now());
  controller.toggle(1);
  controller.observe(1, false, Date.now() + 10);
  context.mock.timers.tick(3000);
  assert.equal(states.get(1), false);
  assert.equal(errors.length, 1);
  controller.observe(1, true, Date.now());
  controller.observe(1, false, Date.now() - 1);
  assert.equal(states.get(1), true);
});

test('disposal and offline cancellation clear pending watchdogs', context => {
  const { controller, states, errors } = harness(context);
  controller.toggle(1); controller.toggle(2);
  controller.cancel('Device offline');
  assert.equal(states.get(1), false);
  assert.equal(states.get(2), false);
  assert.equal(errors.length, 2);
  controller.toggle(1);
  controller.dispose();
  context.mock.timers.tick(3000);
  assert.equal(errors.length, 2);
});

test('each new tap gets its own three-second deadline and reverts to the last hardware state', async context => {
  let resolve;
  const first = new Promise(done => { resolve = done; });
  const { controller, states, requests, errors } = harness(context, () => first);
  controller.toggle(1);
  context.mock.timers.tick(2000);
  controller.toggle(1);
  controller.observe(1, true, Date.now());
  assert.equal(states.get(1), false);
  context.mock.timers.tick(1000);
  assert.equal(errors.length, 0);
  context.mock.timers.tick(2000);
  assert.equal(states.get(1), true);
  assert.equal(errors.length, 1);
  resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(requests.length, 1, 'expired requests must not dispatch after the timeout');
});

test('untimed cached and pre-request telemetry cannot acknowledge a new command', async context => {
  const { controller, states, errors } = harness(context);
  controller.observe(1, false, Date.now());
  context.mock.timers.tick(100);
  controller.toggle(1);
  controller.observe(1, true);
  controller.observe(1, true, 1000);
  controller.observe(1, true, 1050);
  await Promise.resolve();
  context.mock.timers.tick(3000);
  assert.equal(errors.length, 1, 'no fresh acknowledgement was received');
  assert.equal(states.get(1), true, 'rollback uses latest known hardware reading without calling it a command acknowledgement');
});

test('a lost or malformed receipt remains uncertain and never automatically resends', async context => {
  const { controller, requests, errors, states } = harness(context, async () => { throw new Error('Receipt lost after broker acceptance'); });
  controller.toggle(1); await Promise.resolve(); await Promise.resolve();
  assert.equal(requests.length, 1); assert.equal(states.get(1), false);
  assert.match(errors[0][1], /delivery could not be confirmed/); assert.doesNotMatch(errors[0][1], /Could not send/);
  context.mock.timers.tick(3000); assert.equal(requests.length, 1);
});

test('matching reports must advance past the pre-command baseline and be finite', context => {
  const { controller, errors } = harness(context);
  controller.observe(1, false, Date.now());
  controller.toggle(1);
  for (const stamp of [NaN, Infinity, Date.now() + 5001, Date.now()]) controller.observe(1, true, stamp);
  context.mock.timers.tick(3000);
  assert.equal(errors.length, 1);
});
