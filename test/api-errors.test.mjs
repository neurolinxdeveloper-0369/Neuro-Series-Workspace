import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { test } from 'node:test';

// Execute the real client with stubbed Capacitor, build environment and fetch.
// No HTTP request, provider delivery or PostgreSQL connection is available here.
const source = await readFile(new URL('../src/services/api.ts', import.meta.url), 'utf8');
const code = stripTypeScriptTypes(source.replace(/^import \{ Capacitor \} from '@capacitor\/core';\r?\n/, '').replaceAll('import.meta.env', 'fixtureEnv'))
  .replace(/^export /gm, '') + '\nglobalThis.client = { secureApiCall, ApiError, ApiSecurityError };';

function fixture(fetch, { production = false, now = Date.now() } = {}) {
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({
    fixtureEnv: { DEV: !production, PROD: production, BASE_URL: '/neuro-series/' },
    Capacitor: { isNativePlatform: () => false },
    fetch, AbortController, Error, TypeError, DOMException, Date: Clock, setTimeout, clearTimeout,
  });
  vm.runInContext(code, context);
  return context.client;
}

const rateLimited = (body, header) => new Response(JSON.stringify({ error: 'Please wait before trying again.', ...body }), {
  status: 429, headers: { 'Content-Type': 'application/json', ...(header === undefined ? {} : { 'Retry-After': header }) },
});

test('429 numeric Retry-After preserves the typed status and readable server message', async () => {
  const client = fixture(async () => rateLimited({}, '90'));
  await assert.rejects(client.secureApiCall('/auth/send-otp'), error => {
    assert.ok(error instanceof client.ApiError);
    assert.equal(error.status, 429); assert.equal(error.retryAfterSeconds, 90);
    assert.equal(error.message, 'API Error [429]: Please wait before trying again.');
    return true;
  });
});

test('429 HTTP-date Retry-After uses the remaining wall-clock interval', async () => {
  const now = Date.parse('2026-12-03T10:00:00.000Z');
  const client = fixture(async () => rateLimited({}, new Date(now + 45000).toUTCString()), { now });
  await assert.rejects(client.secureApiCall('/auth/send-otp'), error => error.retryAfterSeconds === 45);
});

test('429 body metadata takes precedence, rounds up and stays bounded', async () => {
  for (const [value, expected] of [[12.2, 13], [8000, 3600]]) {
    const client = fixture(async () => rateLimited({ retryAfterSeconds: value }, '90'));
    await assert.rejects(client.secureApiCall('/auth/send-otp'), error => error.retryAfterSeconds === expected);
  }
});

test('invalid body metadata falls back to the header; invalid or expired dates do not invent a deadline', async () => {
  for (const value of [-1, 0, null, '20']) {
    const client = fixture(async () => rateLimited({ retryAfterSeconds: value }, '25'));
    await assert.rejects(client.secureApiCall('/auth/send-otp'), error => error.retryAfterSeconds === 25);
  }
  for (const header of ['not-a-date', 'Thu, 01 Jan 1970 00:00:00 GMT', '0']) {
    const client = fixture(async () => rateLimited({}, header));
    await assert.rejects(client.secureApiCall('/auth/send-otp'), error => error.retryAfterSeconds === undefined);
  }
});

test('a request timeout replaces the browser AbortError with a useful message', async () => {
  const client = fixture((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('The user aborted a request.', 'AbortError')), { once: true });
  }));
  await assert.rejects(client.secureApiCall('/auth/send-otp', { timeoutMs: 5 }), error => {
    assert.equal(error.message, 'The request timed out. Check your connection and try again.');
    return true;
  });
});

test('network TypeError replaces implementation details with connection guidance', async () => {
  const client = fixture(async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(client.secureApiCall('/auth/send-otp'), error => error.message === 'Could not connect. Check your internet connection and try again.');
});

test('existing API and security errors are preserved instead of being masked as network failures', async () => {
  let expected;
  const client = fixture(async () => { throw expected; });
  expected = new client.ApiError('API Error [401]: Sign in again.', 401);
  await assert.rejects(client.secureApiCall('/auth/me'), error => error === expected);
  expected = new client.ApiSecurityError('Blocked by security policy.');
  await assert.rejects(client.secureApiCall('/auth/me'), error => error === expected);
  let calls = 0;
  const production = fixture(async () => { calls++; throw new Error('Unexpected network access'); }, { production: true });
  await assert.rejects(production.secureApiCall('http://127.0.0.1:3056/api/auth/me'), error => error instanceof production.ApiSecurityError);
  assert.equal(calls, 0);
});
