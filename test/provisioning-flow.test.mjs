import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProvisioningFlow, ProvisioningFailure } from '../src/services/provisioningFlow.ts';

const epoch = Date.parse('2026-12-03T10:00:00.000Z');
const input = { homeId: 'fixture-home', deviceId: 'ntqa-AB12-TP4', ssid: 'Fixture Wi-Fi', password: 'wrong-example-password' };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(overrides = {}) {
  let clock = epoch; let current = true;
  const calls = { send: 0, register: 0, release: 0, status: 0, waits: [], phases: [] };
  const result = () => ({ deviceId: input.deviceId, verificationFrom: new Date(clock).toISOString(), fixture: 'canonical registration' });
  const fresh = () => ({ online: true, lastSeenAt: new Date(clock).toISOString() });
  const operations = {
    send: async () => ({ delivery: 'accepted' }), register: async () => result(), release() {}, status: async () => fresh(),
    wait: async ms => { clock += ms; }, ...overrides,
  };
  const deps = {
    isCurrent: () => current, timeoutMs: 4500, now: () => clock,
    send: (...args) => { calls.send++; return operations.send(...args); },
    register: (...args) => { calls.register++; return operations.register(...args); },
    release: (...args) => { calls.release++; return operations.release(...args); },
    status: (...args) => { calls.status++; return operations.status(...args); },
    wait: ms => { calls.waits.push(ms); return operations.wait(ms); },
    onPhase: (...args) => calls.phases.push(args),
  };
  return { flow: new ProvisioningFlow(), deps, calls, operations, result, fresh, now: () => clock, advance: ms => { clock += ms; }, invalidate: () => { current = false; } };
}

const failureKind = (kind, recovery) => error => error instanceof ProvisioningFailure && error.kind === kind && error.recovery === recovery;

test('a receipt without online proof remains recoverable and never claims the password was rejected', async () => {
  const f = fixture({ status: async () => ({ online: false, lastSeenAt: null }) });
  await assert.rejects(f.flow.run(input, f.deps), error => {
    assert.ok(failureKind('device-offline', 'check')(error)); assert.doesNotMatch(error.message, /wrong|authentication failure|wrong-example-password/); return true;
  });
  assert.equal(f.calls.send, 1); assert.equal(f.calls.register, 1); assert.equal(f.calls.release, 1); assert.equal(f.flow.busy, false);
  assert.equal(f.flow.attempt.deviceId, input.deviceId); assert.equal(f.flow.attempt.password, input.password); assert.ok(f.flow.attempt.result);
  const copy = f.flow.attempt; copy.receipt.delivery = 'unconfirmed'; assert.equal(f.flow.attempt.receipt.delivery, 'accepted');
});

test('Check again reuses the hardware receipt and canonical registration, including a lost hardware reply', async () => {
  for (const delivery of ['accepted', 'unconfirmed']) {
    const f = fixture({ send: async () => ({ delivery }), status: async () => ({ online: false, lastSeenAt: null }) });
    await assert.rejects(f.flow.run(input, f.deps), failureKind('device-offline', 'check'));
    f.operations.status = async () => f.fresh();
    const verified = await f.flow.run(input, f.deps);
    assert.equal(verified.result.fixture, 'canonical registration'); assert.equal(verified.lastSeenAt, f.fresh().lastSeenAt);
    assert.equal(f.calls.send, 1); assert.equal(f.calls.register, 1); assert.equal(f.calls.release, 1);
    assert.equal(f.flow.attempt.receipt.delivery, delivery);
  }
});

test('editing a password invalidates the old proof, resends to the same device ID and registers once', async () => {
  const f = fixture({ status: async () => ({ online: false, lastSeenAt: null }) });
  await assert.rejects(f.flow.run(input, f.deps)); const oldReport = f.fresh().lastSeenAt;
  assert.equal(f.flow.resetCredentials(), true); assert.equal(f.flow.attempt, null); f.advance(10);
  let status = 0; f.operations.status = async () => ++status === 1 ? { online: true, lastSeenAt: oldReport } : f.fresh();
  const verified = await f.flow.run({ ...input, password: 'correct-example-password' }, f.deps);
  assert.equal(f.flow.attempt.deviceId, input.deviceId); assert.equal(f.flow.attempt.password, 'correct-example-password');
  assert.equal(f.calls.send, 2); assert.equal(f.calls.register, 2); assert.equal(status, 2); assert.notEqual(verified.lastSeenAt, oldReport);
});

test('changed SSID, password, home or device automatically discards an old attempt; trimmed-equivalent SSID does not', async () => {
  for (const patch of [{ ssid: 'Other Wi-Fi' }, { password: 'another-password' }, { homeId: 'other-home' }, { deviceId: 'ntqa-CD34-TP4' }]) {
    const f = fixture(); await f.flow.run(input, f.deps);
    const next = { ...input, ...patch }; f.operations.register = async () => ({ ...f.result(), deviceId: next.deviceId });
    await f.flow.run(next, f.deps); assert.equal(f.calls.send, 2); assert.equal(f.calls.register, 2);
  }
  const f = fixture(); await f.flow.run(input, f.deps); await f.flow.run({ ...input, ssid: '  ' + input.ssid + '  ' }, f.deps);
  assert.equal(f.calls.send, 1); assert.equal(f.calls.register, 1);
});

test('the synchronous busy guard prevents double taps and credential reset during an outstanding send', async () => {
  const pending = deferred(); const f = fixture({ send: () => pending.promise });
  const first = f.flow.run(input, f.deps);
  assert.equal(f.flow.busy, true); assert.equal(f.flow.resetCredentials(), false);
  assert.equal(await f.flow.run(input, f.deps), null); assert.equal(f.calls.send, 1);
  pending.resolve({ delivery: 'accepted' }); assert.ok(await first); assert.equal(f.flow.busy, false); assert.equal(f.calls.register, 1);
});

test('input is snapshotted before awaits so edits cannot retarget an in-flight command or its receipt', async () => {
  const pending = deferred(); const f = fixture({ send: () => pending.promise }); const draft = { ...input };
  const run = f.flow.run(draft, f.deps); draft.deviceId = 'other-device'; draft.password = 'changed-password'; draft.homeId = 'other-home';
  pending.resolve({ delivery: 'accepted' }); await run;
  assert.equal(f.flow.attempt.deviceId, input.deviceId); assert.equal(f.flow.attempt.homeId, input.homeId); assert.equal(f.flow.attempt.password, input.password);
});

for (const phase of ['send', 'register', 'status', 'wait']) {
  test('cancel while awaiting ' + phase + ' blocks all later side effects and success', async () => {
    const pending = deferred(); const f = fixture({ ...(phase === 'wait' ? { status: async () => ({ online: false, lastSeenAt: null }) } : {}), [phase]: () => pending.promise });
    const run = f.flow.run(input, f.deps); await settle();
    const before = { send: f.calls.send, register: f.calls.register, status: f.calls.status, release: f.calls.release };
    f.flow.cancel(); assert.equal(f.flow.busy, false); assert.equal(f.flow.attempt, null);
    pending.resolve(phase === 'send' ? { delivery: 'accepted' } : phase === 'register' ? f.result() : phase === 'status' ? f.fresh() : undefined);
    assert.equal(await run, null); assert.deepEqual({ send: f.calls.send, register: f.calls.register, status: f.calls.status, release: f.calls.release }, before);
  });
}

test('external session/home invalidation rejects an old send result even before component cleanup calls cancel', async () => {
  const pending = deferred(); const f = fixture({ send: () => pending.promise }); const run = f.flow.run(input, f.deps);
  f.invalidate(); pending.resolve({ delivery: 'accepted' }); assert.equal(await run, null);
  assert.equal(f.calls.register, 0); assert.equal(f.calls.release, 0); assert.equal(f.flow.attempt, null);
});

test('old completion cannot release a replacement setup network or clear its busy state', async () => {
  const a = deferred(); const b = deferred(); const f = fixture({ send: () => a.promise });
  const old = f.flow.run(input, f.deps); f.flow.cancel(); f.operations.send = () => b.promise;
  const replacement = f.flow.run({ ...input, password: 'replacement-password' }, f.deps);
  a.resolve({ delivery: 'accepted' }); assert.equal(await old, null);
  assert.equal(f.flow.busy, true); assert.equal(f.calls.release, 0); assert.equal(f.calls.register, 0);
  b.resolve({ delivery: 'accepted' }); assert.ok(await replacement); assert.equal(f.flow.busy, false); assert.equal(f.calls.release, 1); assert.equal(f.flow.attempt.password, 'replacement-password');
});

test('a cloud-registration failure preserves the receipt so retry does not repeat hardware setup', async () => {
  const secret = 'do-not-display-password'; const f = fixture({ register: async () => { throw new Error(secret); } });
  await assert.rejects(f.flow.run(input, f.deps), error => { assert.ok(failureKind('server-unreachable', 'check')(error)); assert.doesNotMatch(error.message, new RegExp(secret)); return true; });
  assert.ok(f.flow.attempt); assert.equal(f.flow.attempt.result, undefined);
  f.operations.register = async () => f.result(); assert.ok(await f.flow.run(input, f.deps));
  assert.equal(f.calls.send, 1); assert.equal(f.calls.register, 2); assert.equal(f.calls.release, 1);
});

test('401,403,404 and409 stop verification immediately instead of being reported as offline', async () => {
  for (const [status, kind] of [[401, 'session-ended'], [403, 'permission-denied'], [404, 'device-unavailable'], [409, 'device-conflict']]) {
    const f = fixture({ status: async () => { throw { status, message: 'secret backend details' }; } });
    await assert.rejects(f.flow.run(input, f.deps), failureKind(kind, 'stop'));
    assert.equal(f.calls.status, 1); assert.equal(f.calls.waits.length, 0);
  }
});

test('503 and network failures remain bounded and preserve service-versus-connection recovery guidance', async () => {
  for (const [error, kind] of [[{ status: 503 }, 'server-unavailable'], [new TypeError('sensitive URL or password'), 'server-unreachable']]) {
    const f = fixture({ status: async () => { throw error; } });
    await assert.rejects(f.flow.run(input, f.deps), failureKind(kind, 'check'));
    assert.ok(f.calls.status >= 2 && f.calls.status <= 4); assert.equal(f.now(), epoch + 4500); assert.equal(f.calls.send, 1);
  }
  const f = fixture({ status: async () => { throw { status: 429, retryAfterSeconds: 30 }; } });
  await assert.rejects(f.flow.run(input, f.deps), error => { assert.ok(failureKind('rate-limited', 'check')(error)); assert.match(error.message, /Wait before checking/); assert.doesNotMatch(error.message, /internet|Reconnect/); return true; });
  assert.equal(f.calls.status, 1); assert.deepEqual(f.calls.waits, [4500]);
});

test('only fresh server proof after this registration can confirm success', async () => {
  for (const lastSeenAt of [null, 'invalid-date', new Date(epoch - 1).toISOString(), new Date(epoch + 60000).toISOString()]) {
    const f = fixture({ status: async () => ({ online: true, lastSeenAt }) });
    await assert.rejects(f.flow.run(input, f.deps), failureKind('invalid-proof', 'check'));
  }
  const freshBoundary = fixture({ register: async () => ({ deviceId: input.deviceId, verificationFrom: new Date(epoch - 20000).toISOString() }), status: async () => ({ online: true, lastSeenAt: new Date(epoch - 12000).toISOString() }) });
  assert.ok(await freshBoundary.flow.run(input, freshBoundary.deps));
  const futureBoundary = fixture({ status: async () => ({ online: true, lastSeenAt: new Date(epoch + 5000).toISOString() }) });
  assert.ok(await futureBoundary.flow.run(input, futureBoundary.deps));
});

test('malformed or mismatched registration and malformed status responses never confirm setup', async () => {
  for (const result of [null, {}, { deviceId: 'other', verificationFrom: new Date(epoch).toISOString() }, { deviceId: input.deviceId, verificationFrom: 'invalid' }, { deviceId: input.deviceId, verificationFrom: new Date(epoch + 60000).toISOString() }]) {
    const f = fixture({ register: async () => result });
    await assert.rejects(f.flow.run(input, f.deps), failureKind('invalid-response', 'stop')); assert.equal(f.calls.status, 0); assert.equal(f.flow.attempt.result, undefined);
  }
  const f = fixture({ status: async () => ({ online: 'yes', lastSeenAt: new Date(epoch).toISOString() }) });
  await assert.rejects(f.flow.run(input, f.deps), failureKind('invalid-response', 'stop'));
});

test('explicit firmware authentication failure has precise safe copy; generic errors never invent that cause', async () => {
  const specific = fixture({ send: async () => { throw new ProvisioningFailure('wifi-rejected', 'edit-wifi'); } });
  await assert.rejects(specific.flow.run(input, specific.deps), error => { assert.ok(failureKind('wifi-rejected', 'edit-wifi')(error)); assert.match(error.message, /reported a Wi-Fi authentication failure/); return true; });
  assert.equal(specific.calls.register, 0); assert.equal(specific.flow.attempt, null);
  const generic = fixture({ send: async () => { throw new ProvisioningFailure('device-rejected', 'edit-wifi'); } });
  await assert.rejects(generic.flow.run(input, generic.deps), error => { assert.doesNotMatch(error.message, /authentication|wrong.*password/); return true; });
  const unknown = fixture({ send: async () => { throw new Error('password=do-not-show-this'); } });
  await assert.rejects(unknown.flow.run(input, unknown.deps), error => { assert.ok(error instanceof ProvisioningFailure); assert.doesNotMatch(error.message, /do-not-show|password=/); return true; });
});

test('invalid credentials cannot send a command, and cancellation during phase notification prevents its next side effect', async () => {
  for (const patch of [{ ssid: ' ' }, { ssid: 'x'.repeat(33) }, { password: 'short' }, { homeId: '' }]) {
    const f = fixture(); await assert.rejects(f.flow.run({ ...input, ...patch }, f.deps), error => error instanceof ProvisioningFailure); assert.equal(f.calls.send, 0);
  }
  const f = fixture(); f.deps.onPhase = () => f.flow.cancel(); assert.equal(await f.flow.run(input, f.deps), null); assert.equal(f.calls.send, 0); assert.equal(f.flow.busy, false);
});

test('a transient provisioning lock retains its receipt for a cloud-only check retry', async () => {
  const f = fixture({ register: async () => { throw { status: 409, code: 'PROVISIONING_BUSY' }; } });
  await assert.rejects(f.flow.run(input, f.deps), failureKind('provisioning-busy', 'check'));
  assert.equal(f.flow.attempt.receipt.delivery, 'accepted'); assert.equal(f.flow.attempt.result, undefined);
  f.operations.register = async () => f.result(); assert.ok(await f.flow.run(input, f.deps));
  assert.equal(f.calls.send, 1); assert.equal(f.calls.register, 2); assert.equal(f.calls.release, 1);
});

test('model, registration and room conflicts have distinct static recovery guidance', async () => {
  for (const [status, code, kind, copy] of [[409, 'DEVICE_MODEL_CONFLICT', 'device-model-conflict', /original model/], [409, 'DEVICE_REGISTRATION_CONFLICT', 'device-registration-conflict', /another home/], [404, 'ROOM_NOT_FOUND', 'room-unavailable', /existing room/]]) {
    const f = fixture({ register: async () => { throw { status, code, message: 'secret transport details' }; } });
    await assert.rejects(f.flow.run(input, f.deps), error => { assert.ok(failureKind(kind, 'stop')(error)); assert.match(error.message, copy); assert.doesNotMatch(error.message, /secret transport/); return true; });
    assert.equal(f.calls.status, 0); assert.equal(f.calls.send, 1);
  }
  assert.match(new ProvisioningFailure('setup-not-configured', 'stop').message, /Contact support/);
});

test('registration503 and429 retain the receipt with wait guidance; only network failures suggest reconnecting', async () => {
  for (const [status, kind] of [[503, 'server-unavailable'], [429, 'rate-limited']]) {
    const f = fixture({ register: async () => { throw { status, message: 'secret transport details' }; } });
    await assert.rejects(f.flow.run(input, f.deps), error => { assert.ok(failureKind(kind, 'check')(error)); assert.match(error.message, /Wait/); assert.doesNotMatch(error.message, /internet|Reconnect|secret/); return true; });
    assert.ok(f.flow.attempt.receipt); f.operations.register = async () => f.result(); await f.flow.run(input, f.deps);
    assert.equal(f.calls.send, 1); assert.equal(f.calls.register, 2);
  }
  const network = fixture({ register: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(network.flow.run(input, network.deps), error => { assert.ok(failureKind('server-unreachable', 'check')(error)); assert.match(error.message, /Reconnect.*internet/); return true; });
});
