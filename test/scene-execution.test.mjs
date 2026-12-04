import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';
import { SceneRunController, sceneRunFailure } from '../src/utils/sceneRunController.ts';
import { HomeRequestScope } from '../src/utils/homeRequestScope.ts';

const source = stripTypeScriptTypes(await readFile(new URL('../src/services/routine.ts', import.meta.url), 'utf8'))
  .replace(/^import [^\n]*\r?\n/gm, '').replace(/^export \{[^\n]*\r?\n/gm, '').replace(/^export /gm, '');
const apiFixture = operation => {
  const context = vm.createContext({ api: { post: operation } });
  vm.runInContext(source + '\nglobalThis.subject = {routineApi,parseSceneRunResult};', context);
  return context.subject;
};
const result = (requestId, deliveries = ['broker_accepted']) => {
  const accepted = deliveries.filter(item => item === 'broker_accepted').length;
  return { success: accepted === deliveries.length, requestId, runId: 'run-a', hardwareConfirmed: false, historySaved: true,
    executedActions: accepted, failedActions: deliveries.length - accepted,
    outcome: accepted === deliveries.length ? 'sent' : accepted ? 'partial' : 'failed',
    results: deliveries.map((delivery, index) => ({ index, deviceId: 'panel-' + index, device: 'Panel ' + index,
      channel: index + 1, switchName: 'Light', target: index % 2 ? 'off' : 'on', sent: delivery === 'broker_accepted', delivery, hardwareConfirmed: false })) };
};
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const request = { homeId: 'home-a', sceneId: 'scene-a' };

test('scene API returns complete single, mixed, all-failed and unconfirmed action results', async () => {
  for (const deliveries of [['broker_accepted'], ['broker_accepted', 'not_sent', 'unconfirmed'], ['not_sent'], ['unconfirmed']]) {
    const expected = result('request-a', deliveries); let sent;
    const { routineApi } = apiFixture(async (...args) => { sent = args; return expected; });
    assert.equal(await routineApi.runRoutine('scene / a', 'request-a'), expected);
    assert.equal(sent[0], '/routines/scene%20%2F%20a/run');
    assert.equal(sent[1].requestId, 'request-a'); assert.ok(sent[2].timeoutMs > 0);
  }
});

test('scene API preserves permission errors and rejects legacy, malformed or inflated success replies', async () => {
  const denied = Object.assign(new Error('Denied'), { status: 403 });
  await assert.rejects(apiFixture(async () => { throw denied; }).routineApi.runRoutine('scene', 'request-a'), error => error === denied);
  const valid = result('request-a', ['broker_accepted', 'not_sent']);
  const candidates = [{ success: true }, { ...valid, requestId: 'other-request' }, { ...valid, success: true },
    { ...valid, executedActions: 2 }, { ...valid, outcome: 'sent' }, { ...valid, hardwareConfirmed: true },
    { ...valid, results: [] }, { ...valid, results: [valid.results[0], valid.results[0]] },
    { ...valid, results: [{ ...valid.results[0], sent: false }] },
    { ...valid, results: [{ ...valid.results[0], channel: 0 }] },
    { ...valid, results: [{ ...valid.results[0], channel: 13 }] },
    { ...valid, results: [{ ...valid.results[0], index: 1 }] },
    { ...valid, replayed: 'false' }];
  for (const candidate of candidates) await assert.rejects(apiFixture(async () => candidate).routineApi.runRoutine('scene', 'request-a'));
});

test('synchronous repeated taps and a second scene cannot launch overlapping requests', async () => {
  const controller = new SceneRunController(), pending = deferred(); let sends = 0;
  const deps = { isCurrent: () => true, createRequestId: () => 'one-key', send: async () => { sends++; return pending.promise; } };
  const first = controller.run(request, deps);
  assert.equal(controller.busy, true);
  assert.equal(await controller.run(request, deps), null);
  assert.equal(await controller.run({ ...request, sceneId: 'another-scene' }, deps), null);
  pending.resolve(result('one-key')); assert.ok(await first); assert.equal(sends, 1); assert.equal(controller.busy, false);
});

test('lost replies retry the same durable request; a reviewed result permits a new intentional run', async () => {
  const controller = new SceneRunController(); let next = 0; const keys = []; let fail = true;
  const deps = { isCurrent: () => true, createRequestId: () => 'key-' + ++next, send: async key => { keys.push(key); if (fail) throw new TypeError('Network lost'); return result(key, ['broker_accepted', 'not_sent']); } };
  await assert.rejects(controller.run(request, deps)); assert.equal(controller.hasPending(request), true);
  fail = false; assert.ok(await controller.run(request, deps)); assert.equal(controller.hasPending(request), false);
  assert.ok(await controller.run(request, deps)); assert.deepEqual(keys, ['key-1', 'key-1', 'key-2']);
});

test('reviewed recovery can replace an abandoned key, while an active run cannot be replaced', async () => {
  const controller = new SceneRunController(), pending = deferred(); let keys = 0;
  const deps = { isCurrent: () => true, createRequestId: () => 'key-' + ++keys, send: () => pending.promise };
  const run = controller.run(request, deps);
  assert.equal(controller.forgetPending(request), false);
  pending.reject({ status: 409, code: 'SCENE_RUN_UNCONFIRMED' }); await assert.rejects(run);
  assert.equal(controller.hasPending(request), true);
  assert.equal(controller.forgetPending({ ...request, sceneId: 'other-scene' }), false);
  assert.equal(controller.hasPending(request), true);
  assert.equal(controller.forgetPending(request), true);
  let key;
  await controller.run(request, { ...deps, send: async id => { key = id; return result(id); } });
  assert.equal(key, 'key-2');
});

test('home A→B→A rejects old results and keeps A request key for a safe explicit retry', async () => {
  const controller = new SceneRunController(), old = deferred(), replacement = deferred(); let next = 0;
  const a = controller.run(request, { isCurrent: () => true, createRequestId: () => 'a-' + ++next, send: () => old.promise });
  controller.cancel();
  const bRequest = { homeId: 'home-b', sceneId: 'scene-b' };
  const b = controller.run(bRequest, { isCurrent: () => true, createRequestId: () => 'b-key', send: () => replacement.promise });
  old.resolve(result('a-1')); assert.equal(await a, null); assert.equal(controller.busy, true, 'old finally cannot clear B busy');
  replacement.resolve(result('b-key')); assert.ok(await b);
  controller.cancel(); let reused;
  assert.ok(await controller.run(request, { isCurrent: () => true, createRequestId: () => { throw new Error('Must reuse A'); }, send: async key => { reused = key; return result(key); } }));
  assert.equal(reused, 'a-1');
});

test('session loss ignores late success and stale errors without leaking results into the next session', async () => {
  for (const failed of [false, true]) {
    const controller = new SceneRunController(), pending = deferred(); let current = true;
    const run = controller.run(request, { isCurrent: () => current, createRequestId: () => 'old-session', send: () => pending.promise });
    current = false; if (failed) pending.reject(new Error('Old account failure')); else pending.resolve(result('old-session'));
    assert.equal(await run, null); assert.equal(controller.busy, false);
    assert.equal(await controller.run(request, { isCurrent: () => false, createRequestId: () => { throw new Error('No new key'); }, send: () => { throw new Error('No send'); } }), null);
  }
});

test('a retained callback cannot start its old home scene after A→B or A→B→A', async () => {
  const scope = new HomeRequestScope(), controller = new SceneRunController();
  scope.select('home-a');
  const renderScope = scope.checkpoint(); let sends = 0;
  const callback = () => controller.run({ homeId: renderScope.homeId, sceneId: 'scene-a' }, {
    isCurrent: () => scope.matches(renderScope), createRequestId: () => 'render-key',
    send: async key => { sends++; return result(key); },
  });
  scope.select('home-b'); assert.equal(await callback(), null);
  scope.select('home-a'); assert.equal(await callback(), null);
  assert.equal(sends, 0); assert.equal(controller.busy, false);
});

test('denied and invalid requests do not retain retry keys, but active/unconfirmed requests do', async () => {
  for (const status of [400, 401, 403, 404, 422, 409, 503]) {
    const controller = new SceneRunController();
    await assert.rejects(controller.run(request, { isCurrent: () => true, createRequestId: () => 'key', send: async () => { throw { status }; } }));
    assert.equal(controller.hasPending(request), [409, 503].includes(status));
  }
  assert.match(sceneRunFailure({ status: 404 }), /no longer available/);
  assert.match(sceneRunFailure({ code: 'SCENE_RUN_UNCONFIRMED' }), /history/i);
  assert.doesNotMatch(sceneRunFailure(new Error('password=secret')), /secret/);
});
