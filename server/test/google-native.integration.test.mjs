import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';

test('Google native handoff is opaque, proof-bound, expiring and consumed once', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { googleNativeRouter } = await import('../dist/modules/auth/google-native.controller.js');
  const { initializeGoogleNativeHandoffs } = await import('../dist/modules/auth/google-native.service.js');
  const { verifySessionToken } = await import('../dist/modules/auth/auth.middleware.js');
  const { AuthError } = await import('../dist/modules/auth/auth-errors.js');
  await authService.ensureTablesExist(); await initializeGoogleNativeHandoffs();
  const app = express(); app.use(express.json()); app.use('/google/native', googleNativeRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/google/native';
  let userId;
  const send = (path, value) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  const transaction = () => {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, state: 'ngn1.' + randomBytes(32).toString('base64url') + '.' + createHash('sha256').update(verifier).digest('base64url') };
  };
  try {
    userId = (await db.query("INSERT INTO users(email,full_name) VALUES($1,'100% synthetic profile') RETURNING id", ['google-native-' + randomBytes(8).toString('hex') + '@example.test'])).rows[0].id;
    const verify = context.mock.method(authService, 'handleGoogleAuth', async ({ accessToken }) => {
      assert.equal(accessToken, 'synthetic-provider-token');
      return { user: { id: userId }, token: 'not-exposed-by-exchange' };
    });
    const create = async proof => {
      const response = await send('/exchange', { accessToken: 'synthetic-provider-token', state: proof.state });
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const result = await response.json();
      assert.deepEqual(Object.keys(result).sort(), ['success', 'code', 'expiresAt'].sort());
      assert.match(result.code, /^[A-Za-z0-9_-]{43}$/); assert.equal(result.success, true);
      assert.ok(new Date(result.expiresAt).getTime() > Date.now());
      assert.ok(new Date(result.expiresAt).getTime() < Date.now() + 95000);
      return result.code;
    };
    const proof = transaction(); const code = await create(proof);
    const row = (await db.query('SELECT * FROM google_native_handoffs WHERE user_id=$1', [userId])).rows[0];
    assert.equal(row.code_digest, createHash('sha256').update(code).digest('hex'));
    assert.equal(JSON.stringify(row).includes(code), false);
    assert.equal(JSON.stringify(row).includes(proof.verifier), false);
    assert.equal((await send('/redeem', { code, ...proof, verifier: randomBytes(32).toString('base64url') })).status, 400);
    const other = transaction();
    assert.equal((await send('/redeem', { code, ...other })).status, 400);
    assert.equal((await send('/redeem', { code, state: proof.state, verifier: null })).status, 400);
    const claims = await Promise.all([send('/redeem', { code, ...proof }), send('/redeem', { code, ...proof })]);
    assert.deepEqual(claims.map(response => response.status).sort(), [200, 400]);
    const success = await claims.find(response => response.status === 200).json();
    assert.equal(verifySessionToken(success.token).id, userId);
    assert.equal(success.user.full_name, '100% synthetic profile');
    assert.equal((await send('/redeem', { code, ...proof })).status, 400);
    const expiredProof = transaction(); const expired = await create(expiredProof);
    await db.query("UPDATE google_native_handoffs SET expires_at=NOW()-INTERVAL '1 second' WHERE user_id=$1", [userId]);
    assert.equal((await send('/redeem', { code: expired, ...expiredProof })).status, 400);
    const calls = verify.mock.calls.length;
    for (const value of [{ accessToken: 'synthetic-provider-token', state: '' }, { accessToken: 'synthetic-provider-token', state: proof.state + '\n' }, { accessToken: [], state: proof.state }, { accessToken: 'synthetic-provider-token', state: proof.state, verifier: proof.verifier }]) {
      assert.equal((await send('/exchange', value)).status, 400);
    }
    assert.equal(verify.mock.calls.length, calls);
    await context.test('transient profile and token failures roll back consumption so the same code can be retried', async retryContext => {
      for (const failure of ['profile', 'token']) {
        const retryProof = transaction(); const retryCode = await create(retryProof);
        const originalConnect = db.connect.bind(db);
        let failed = false;
        const injected = failure === 'profile' ? retryContext.mock.method(db, 'connect', function (...args) {
          if (args.length) return originalConnect(...args);
          return originalConnect().then(client => ({
            query(...queryArgs) {
              if (!failed && typeof queryArgs[0] === 'string' && queryArgs[0].startsWith('SELECT id,full_name,email,phone_number,avatar_url,created_at FROM users')) {
                failed = true; throw new Error('synthetic sensitive profile failure');
              }
              return client.query(...queryArgs);
            },
            release() { client.release(); },
          }));
        }) : retryContext.mock.method(authService, 'generateToken', () => { failed = true; throw new Error('synthetic sensitive token failure'); });
        try {
          const response = await send('/redeem', { code: retryCode, ...retryProof });
          assert.equal(response.status, 503, failure);
          assert.equal((await response.text()).includes('synthetic sensitive'), false, failure);
          assert.equal(failed, true, failure);
        } finally { injected.mock.restore(); }
        const remaining = await db.query('SELECT 1 FROM google_native_handoffs WHERE code_digest=$1', [createHash('sha256').update(retryCode).digest('hex')]);
        assert.equal(remaining.rowCount, 1, failure);
        const retried = await send('/redeem', { code: retryCode, ...retryProof });
        assert.equal(retried.status, 200, failure);
        assert.equal(verifySessionToken((await retried.json()).token).id, userId);
        assert.equal((await send('/redeem', { code: retryCode, ...retryProof })).status, 400, failure);
      }
    });
    await context.test('a code expiring while waiting for its lock cannot produce a session', async () => {
      const lockedProof = transaction(); const lockedCode = await create(lockedProof);
      const blocker = await db.connect(); let released = false;
      try {
        await blocker.query('BEGIN');
        await blocker.query("UPDATE google_native_handoffs SET expires_at=clock_timestamp()+INTERVAL '200 milliseconds' WHERE code_digest=$1", [createHash('sha256').update(lockedCode).digest('hex')]);
        const response = send('/redeem', { code: lockedCode, ...lockedProof });
        await new Promise(resolve => setTimeout(resolve, 400));
        await blocker.query('COMMIT'); blocker.release(); released = true;
        const result = await response;
        assert.equal(result.status, 400); assert.equal('token' in await result.json(), false);
      } finally {
        if (!released) { await blocker.query('ROLLBACK'); blocker.release(); }
      }
    });
    await context.test('typed exchange failures preserve safe409 and429/503 retry metadata', async errorContext => {
      const emailMessage = 'Please sign in with an email verification code for this address.';
      for (const [status, retryAfterSeconds] of [[409, undefined], [429, 12], [503, 7]]) {
        const injected = errorContext.mock.method(authService, 'handleGoogleAuth', async () => {
          throw new AuthError(status === 409 ? emailMessage : 'synthetic sensitive provider failure', status, retryAfterSeconds);
        });
        try {
          const response = await send('/exchange', { accessToken: 'synthetic-provider-token', state: transaction().state });
          assert.equal(response.status, status);
          const result = await response.json();
          assert.equal(result.success, false);
          assert.equal(JSON.stringify(result).includes('synthetic sensitive'), false);
          if (status === 409) assert.equal(result.error, emailMessage);
          assert.equal(response.headers.get('retry-after'), retryAfterSeconds ? String(retryAfterSeconds) : null);
          assert.equal(result.retryAfterSeconds, retryAfterSeconds);
        } finally { injected.mock.restore(); }
      }
    });
    const deletedProof = transaction(); const deletedCode = await create(deletedProof);
    await db.query('DELETE FROM users WHERE id=$1', [userId]);
    assert.equal((await send('/redeem', { code: deletedCode, ...deletedProof })).status, 400);
  } finally {
    if (userId) await db.query('DELETE FROM users WHERE id=$1', [userId]);
    await new Promise(resolve => server.close(resolve)); await db.end();
  }
});
