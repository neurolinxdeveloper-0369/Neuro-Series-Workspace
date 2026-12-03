import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { db } from '../../config/database.js';
import { authService } from './auth.service.js';
import { authUnavailable } from './auth-errors.js';

export class GoogleNativeError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const part = '[A-Za-z0-9_-]{43}';
const statePattern = new RegExp(`^ngn1\\.${part}\\.${part}$`);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const challengeFor = (value: string) => createHash('sha256').update(value).digest('base64url');
export function nativeGoogleProof(state: unknown, verifier?: unknown): { state: string; challenge: string } {
  if (typeof state !== 'string' || state.length !== 92 || !statePattern.test(state)) throw new GoogleNativeError('Start Google sign-in again.');
  const challenge = state.split('.')[2];
  if (verifier !== undefined) {
    if (typeof verifier !== 'string' || verifier.length < 43 || verifier.length > 128 || !/^[A-Za-z0-9._~-]+$/.test(verifier)) throw new GoogleNativeError('Start Google sign-in again.');
    if (!timingSafeEqual(Buffer.from(challenge), Buffer.from(challengeFor(verifier)))) throw new GoogleNativeError('This sign-in belongs to a different request.');
  }
  return { state, challenge };
}

export async function initializeGoogleNativeHandoffs() {
  await db.query(`CREATE TABLE IF NOT EXISTS google_native_handoffs (
    code_digest TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    challenge TEXT NOT NULL,
    state_digest TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  ); CREATE INDEX IF NOT EXISTS idx_google_native_handoffs_expiry ON google_native_handoffs(expires_at);`);
}

export const googleNativeService = {
  async exchange(accessToken: unknown, state: unknown) {
    const proof = nativeGoogleProof(state);
    if (typeof accessToken !== 'string' || !accessToken || accessToken.length > 16384) throw new GoogleNativeError('A Google access token is required.');
    let identity: Awaited<ReturnType<typeof authService.handleGoogleAuth>>;
    try { identity = await authService.handleGoogleAuth({ accessToken }); }
    catch (error) { throw authUnavailable(error, 'Google sign-in is temporarily unavailable. Please try again.'); }
    const code = randomBytes(32).toString('base64url');
    await db.query('DELETE FROM google_native_handoffs WHERE expires_at <= NOW()');
    const result = await db.query(`INSERT INTO google_native_handoffs(code_digest,user_id,challenge,state_digest,expires_at)
      VALUES($1,$2,$3,$4,NOW()+INTERVAL '90 seconds') RETURNING expires_at`, [digest(code), identity.user.id, proof.challenge, digest(proof.state)]);
    return { code, expiresAt: result.rows[0].expires_at };
  },
  async redeem(code: unknown, state: unknown, verifier: unknown) {
    if (typeof verifier !== 'string') throw new GoogleNativeError('Start Google sign-in again.');
    const proof = nativeGoogleProof(state, verifier);
    if (typeof code !== 'string' || code.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(code)) throw new GoogleNativeError('This sign-in link is invalid or expired.');
    const client = await db.connect();
    const codeDigest = digest(code);
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='3s'");
      const locked = await client.query(`SELECT user_id FROM google_native_handoffs
        WHERE code_digest=$1 AND challenge=$2 AND state_digest=$3 FOR UPDATE`, [codeDigest, proof.challenge, digest(proof.state)]);
      if (!locked.rowCount) throw new GoogleNativeError('This sign-in link is invalid, expired or already used.');
      // NOW() is fixed at BEGIN; expiry must be checked after any row-lock wait.
      const available = await client.query('SELECT 1 FROM google_native_handoffs WHERE code_digest=$1 AND expires_at>clock_timestamp()', [codeDigest]);
      if (!available.rowCount) throw new GoogleNativeError('This sign-in link is invalid, expired or already used.');
      const profile = await client.query('SELECT id,full_name,email,phone_number,avatar_url,created_at FROM users WHERE id=$1', [locked.rows[0].user_id]);
      const user = profile.rows[0];
      if (!user) throw new GoogleNativeError('This account is no longer available.');
      const token = authService.generateToken(user.id, user.email, user.phone_number);
      const consumed = await client.query('DELETE FROM google_native_handoffs WHERE code_digest=$1 AND expires_at>clock_timestamp() RETURNING user_id', [codeDigest]);
      if (!consumed.rowCount) throw new GoogleNativeError('This sign-in link is invalid, expired or already used.');
      await client.query('COMMIT');
      return { user, token };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error instanceof GoogleNativeError) throw error;
      throw authUnavailable(error, 'Google sign-in is temporarily unavailable. Please try this link again.');
    } finally { client.release(); }
  },
};
