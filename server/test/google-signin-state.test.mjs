import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import ts from 'typescript';

const source = await fs.readFile(new URL('../../src/utils/googleSignIn.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const helper = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }; };

test('Google transactions bind native proof and reject forged, stale and legacy callbacks', async context => {
  const previous = new Map();
  for (const [key, value] of [['localStorage', storage()], ['sessionStorage', storage()], ...(!globalThis.crypto ? [['crypto', webcrypto]] : [])]) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  context.after(() => { for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const native = await helper.createGoogleTransaction(true);
  assert.equal(helper.isNativeGoogleState(native.state), true);
  assert.match(native.verifier, /^[A-Za-z0-9_-]{43}$/);
  const challenge = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(native.verifier))).toString('base64url');
  assert.equal(native.state.split('.')[2], challenge);
  helper.saveGoogleTransaction(native); assert.deepEqual(helper.readGoogleTransaction(), native);
  const opaque = 'A'.repeat(43);
  assert.deepEqual(helper.parseGoogleNativeCallback(`in.neurolinx.neuroseries://auth?code=${opaque}&state=${native.state}`), { code: opaque, state: native.state });
  assert.deepEqual(helper.parseGoogleNativeCallback(`in.neurolinx.neuroseries://auth?error=email_verification_required&state=${native.state}`), { error: 'email_verification_required', state: native.state });
  for (const url of [
    'in.neurolinx.neuroseries://auth?token=raw-jwt&user=untrusted',
    `in.neurolinx.neuroseries://auth-attacker?code=${opaque}&state=${native.state}`,
    `https://neurolinx.in/auth?code=${opaque}&state=${native.state}`,
    `in.neurolinx.neuroseries://auth?code=${opaque}&state=${native.state}&token=raw-jwt`,
    `in.neurolinx.neuroseries://auth?code=${opaque}&state=${native.state}&state=${native.state}`,
    `in.neurolinx.neuroseries://auth?code=${opaque}&state=${native.state}#extra`,
    `in.neurolinx.neuroseries://auth?error=untrusted_error&state=${native.state}`,
    `in.neurolinx.neuroseries://auth?error=email_verification_required&state=${native.state}&email=untrusted`,
  ]) assert.equal(helper.parseGoogleNativeCallback(url), null, url);
  helper.clearGoogleTransaction('different-state'); assert.deepEqual(helper.readGoogleTransaction(), native);
  helper.clearGoogleTransaction(native.state); assert.equal(helper.readGoogleTransaction(), null);
  helper.saveGoogleTransaction({ ...native, expiresAt: Date.now() - 1 }); assert.equal(helper.readGoogleTransaction(), null);
  const web = await helper.createGoogleTransaction(false); assert.equal(helper.isWebGoogleState(web.state), true); assert.equal(web.verifier, undefined);
  const url = new URL(helper.googleAuthorizationUrl('public-client-id', web.state));
  assert.equal(url.origin, 'https://accounts.google.com'); assert.equal(url.searchParams.get('state'), web.state);
  assert.equal(url.searchParams.get('redirect_uri'), 'https://neurolinx.in/neuro-series/');
  helper.queueGoogleSignInError('Try again.'); assert.equal(helper.hasGoogleSignInError(), true);
  assert.equal(helper.consumeGoogleSignInError(), 'Try again.'); assert.equal(helper.hasGoogleSignInError(), false);
});
