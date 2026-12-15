import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.OPENWA_API_KEY = 'fixture-only';
process.env.OPENWA_BASE_URL = 'https://gateway.invalid/api';
process.env.OPENWA_SESSION_ID = 'fixture-session';
process.env.OPENWA_SESSION_NAME = 'fixture-name';
const { OpenWAService } = await import('../dist/modules/auth/openwa.service.js');

function fixture(context) {
  let payload = {}, status = 200, sessions = [{ id: 'fixture-session', name: 'fixture-name', status: 'ready' }], sessionStatus = 200;
  const calls = [], sessionCalls = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(options.signal);
    if (url === 'https://gateway.invalid/api/sessions') {
      assert.equal(options.method, undefined);
      sessionCalls.push({ url, options });
      return new Response(JSON.stringify(sessions), { status: sessionStatus, headers: { 'Retry-After': '90' } });
    }
    assert.equal(url, 'https://gateway.invalid/api/sessions/fixture-session/messages/send-text');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { chatId: '919876543210@c.us', text: 'inert fixture' });
    calls.push({ url, options });
    return new Response(JSON.stringify(payload), { status, headers: { 'Retry-After': '90' } });
  });
  const service = new OpenWAService();
  return {
    calls, sessionCalls,
    respond(body, httpStatus = 200) { payload = body; status = httpStatus; },
    setSessions(body, httpStatus = 200) { sessions = body; sessionStatus = httpStatus; },
    send: () => service.sendTextMessage('919876543210', 'inert fixture', undefined, 'fixture-session'),
    sendConfigured: () => service.sendTextMessage('919876543210', 'inert fixture'),
  };
}

test('OpenWA accepts positive receipts only as provider acceptance, without claiming delivery', async context => {
  const provider = fixture(context);
  for (const body of [{ success: true }, { messageId: 'fixture-message' }, { success: true, messageId: 'fixture-message', status: 'queued' }]) {
    provider.respond(body);
    const result = await provider.send();
    assert.equal(result.success, true);
    assert.equal(result.delivery, 'provider_accepted');
    assert.equal(Object.hasOwn(result, 'delivered'), false);
    assert.equal(result.messageId, body.messageId);
  }
  assert.equal(provider.sessionCalls.length, 3);
  for (const [index, call] of provider.calls.entries()) assert.equal(call.options.signal, provider.sessionCalls[index].options.signal);
});

test('OpenWA refuses non-ready configured or explicit sessions before any message POST', async context => {
  const provider = fixture(context);
  provider.respond({ success: true });
  for (const status of ['disconnected', 'qr_ready', 'authenticating', 'authenticated', 'unknown', undefined, null]) {
    provider.setSessions([{ id: 'fixture-session', name: 'fixture-name', status }]);
    await assert.rejects(provider.send(), error => error.status === 503);
    await assert.rejects(provider.sendConfigured(), error => error.status === 503);
  }
  assert.equal(provider.calls.length, 0);
});

test('OpenWA never falls back to an unrelated ready session and explicit IDs cannot use a matching name', async context => {
  const provider = fixture(context);
  provider.respond({ success: true });
  provider.setSessions([{ id: 'unrelated-session', name: 'unrelated-name', status: 'ready' }]);
  await assert.rejects(provider.sendConfigured(), error => error.status === 503);
  await assert.rejects(provider.send(), error => error.status === 503);
  provider.setSessions([{ id: 'recreated-session', name: 'fixture-name', status: 'ready' }]);
  await assert.rejects(provider.send(), error => error.status === 503);
  assert.equal(provider.calls.length, 0);
});

test('OpenWA configured name takes precedence for recreated sessions and must itself be ready', async context => {
  let ready = true, posts = 0;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://gateway.invalid/api/sessions') {
      return new Response(JSON.stringify([
        { id: 'recreated-session', name: 'fixture-name', status: ready ? 'ready' : 'disconnected' },
        { id: 'fixture-session', name: 'old-name', status: 'ready' },
      ]), { status: 200 });
    }
    assert.equal(url, 'https://gateway.invalid/api/sessions/recreated-session/messages/send-text');
    assert.equal(options.method, 'POST');
    posts++;
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  });
  const service = new OpenWAService();
  assert.equal((await service.sendTextMessage('919876543210', 'inert fixture')).delivery, 'provider_accepted');
  ready = false;
  await assert.rejects(service.sendTextMessage('919876543210', 'inert fixture'), error => error.status === 503);
  assert.equal(posts, 1);
});

test('OpenWA rechecks session state before every send and a readiness outage prevents another POST', async context => {
  const provider = fixture(context);
  provider.respond({ success: true });
  await provider.send();
  provider.setSessions([{ id: 'fixture-session', name: 'fixture-name', status: 'disconnected' }]);
  await assert.rejects(provider.send(), error => error.status === 503);
  assert.equal(provider.sessionCalls.length, 2);
  assert.equal(provider.calls.length, 1);
  provider.setSessions([], 503);
  await assert.rejects(provider.send(), error => error.status === 503);
  assert.equal(provider.calls.length, 1);
});

test('OpenWA session lookup rate limits prevent any message POST', async context => {
  const provider = fixture(context);
  provider.setSessions([], 429);
  await assert.rejects(provider.send(), error => error.status === 429 && error.retryAfterSeconds === 90);
  assert.equal(provider.sessionCalls.length, 1);
  assert.equal(provider.calls.length, 0);
});

test('OpenWA rejects malformed and contradictory positive receipts without exposing provider details', async context => {
  const provider = fixture(context);
  const invalid = [null, [], {}, { messageId: '' }, { messageId: ' ' }, { messageId: 'a'.repeat(513) },
    { success: false, messageId: 'fixture-message' }, { success: true, error: 'private-provider-detail' },
    { success: true, statusCode: 500 }];
  for (const success of ['false', 'true', null, 0, 1, {}, []]) invalid.push({ success, messageId: 'fixture-message' });
  for (const status of ['failed', 'error', 'disconnected', 'offline', 'unauthenticated', ' DISCONNECTED ']) {
    invalid.push({ success: true, messageId: 'fixture-message', status });
  }
  for (const body of invalid) {
    provider.respond(body);
    await assert.rejects(provider.send(), error => error.status === 503 && !error.message.includes('private-provider-detail'));
  }
  provider.respond({ success: true, messageId: 'fixture-message' }, 503);
  await assert.rejects(provider.send(), error => error.status === 503);
  assert.equal(provider.calls.length, invalid.length + 1);
});

test('OpenWA rate limits retain retry guidance and never retry the send', async context => {
  const provider = fixture(context);
  for (const [body, status] of [[{ success: true }, 429], [{ success: true, statusCode: 429 }, 200]]) {
    provider.respond(body, status);
    const before = provider.calls.length;
    await assert.rejects(provider.send(), error => error.status === 429 && error.retryAfterSeconds === 90);
    assert.equal(provider.calls.length, before + 1);
  }
});

test('OpenWA send aborts within one ten-second budget without retrying', async context => {
  const controller = new AbortController();
  let entered, requests = 0, budgets = 0;
  const ready = new Promise(resolve => { entered = resolve; });
  context.mock.method(AbortSignal, 'timeout', milliseconds => {
    budgets++;
    assert.equal(milliseconds, 10000);
    return controller.signal;
  });
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests++;
    if (url === 'https://gateway.invalid/api/sessions') {
      return new Response(JSON.stringify([{ id: 'fixture-session', name: 'fixture-name', status: 'ready' }]), { status: 200 });
    }
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('private-provider-timeout')), { once: true });
      entered();
    });
  });
  const service = new OpenWAService();
  const rejection = assert.rejects(service.sendTextMessage('919876543210', 'inert fixture', undefined, 'fixture-session'),
    error => error.status === 503 && !error.message.includes('private-provider-timeout'));
  await ready;
  controller.abort();
  await rejection;
  assert.equal(requests, 2);
  assert.equal(budgets, 1);
});
