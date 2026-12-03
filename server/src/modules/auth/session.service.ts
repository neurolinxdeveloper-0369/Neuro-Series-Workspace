import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { db } from '../../config/database.js';
import { ENV } from '../../config/env.js';

export interface SessionClaims {
  id: string;
  email?: string;
  phone_number?: string;
  expiresAt: number;
  jti?: string;
}
export interface ActiveSession extends SessionClaims { tokenHash: string }

export class SessionError extends Error {
  constructor(message: string, public status: 403 | 503, public code: 'INVALID_SESSION' | 'SESSION_UNAVAILABLE') { super(message); }
}
const invalid = (message = 'Invalid or expired session. Sign in again.') => new SessionError(message, 403, 'INVALID_SESSION');
const unavailable = () => new SessionError('Session verification is temporarily unavailable. Please try again.', 503, 'SESSION_UNAVAILABLE');
const sessionQuery = (text: string, values: unknown[]) => {
  const query = { text, values, query_timeout: 5000 };
  return db.query(query);
};

// Remains synchronous and does not require a jti, preserving already-issued sessions.
export function verifySessionToken(token: string): SessionClaims {
  if (typeof token !== 'string' || token.length > 8192) throw invalid();
  const decoded = jwt.verify(token, ENV.JWT_SECRET, { algorithms: ['HS256'], audience: 'neuro-series-verified-session' });
  if (typeof decoded === 'string' || typeof decoded.id !== 'string' || decoded.id.length !== 36 ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(decoded.id) || typeof decoded.exp !== 'number' ||
    !Number.isFinite(decoded.exp) || decoded.exp <= 0 || decoded.exp * 1000 > 8640000000000000) throw invalid();
  return { id: decoded.id, email: decoded.email, phone_number: decoded.phone_number, expiresAt: decoded.exp * 1000,
    ...(typeof decoded.jti === 'string' ? { jti: decoded.jti } : {}) };
}

export const sessionTokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function initializeSessionRevocations() {
  await db.query(`CREATE TABLE IF NOT EXISTS session_revocations (
    token_hash CHAR(64) PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  );
  CREATE INDEX IF NOT EXISTS idx_session_revocations_expiry ON session_revocations(expires_at);`);
  // Expiry is enforced by the JWT verifier; cleanup retains a small clock-skew buffer.
  await db.query('DELETE FROM session_revocations WHERE expires_at<=$1',[new Date(Date.now()-300000)]);
}

export async function verifyActiveSession(token: string): Promise<ActiveSession> {
  let claims: SessionClaims;
  try { claims = verifySessionToken(token); } catch { throw invalid(); }
  const tokenHash = sessionTokenHash(token);
  let row;
  try {
    row = (await sessionQuery(`SELECT EXISTS(SELECT 1 FROM session_revocations r WHERE r.token_hash=$2) AS revoked
      FROM users WHERE id=$1`,[claims.id,tokenHash])).rows[0];
  } catch { throw unavailable(); }
  if (!row) throw invalid('Account no longer exists. Sign in again.');
  if (row.revoked || claims.expiresAt <= Date.now()) throw invalid();
  return { ...claims, tokenHash };
}

// Batched state checks for authenticated WebSockets; no raw bearer is retained.
export async function activeSessionHashes(sessions: readonly ActiveSession[]): Promise<Set<string>> {
  const candidates=sessions.filter(session=>session.expiresAt>Date.now());
  if (!candidates.length) return new Set();
  try {
    const result = await sessionQuery(`SELECT s.token_hash FROM unnest($1::uuid[],$2::text[]) AS s(user_id,token_hash)
      JOIN users u ON u.id=s.user_id WHERE NOT EXISTS(SELECT 1 FROM session_revocations r
        WHERE r.token_hash=s.token_hash)`,
    [candidates.map(s=>s.id),candidates.map(s=>s.tokenHash)]);
    const unexpired=new Set(candidates.filter(session=>session.expiresAt>Date.now()).map(session=>session.tokenHash));
    return new Set(result.rows.map(row=>row.token_hash).filter(hash=>unexpired.has(hash)));
  } catch { throw unavailable(); }
}

// A valid bearer can revoke only itself. Repeated logout succeeds even if already revoked.
export async function revokeSession(token: string): Promise<string> {
  let claims: SessionClaims;
  try { claims = verifySessionToken(token); } catch { throw invalid(); }
  const hash = sessionTokenHash(token);
  try {
    await sessionQuery(`INSERT INTO session_revocations(token_hash,user_id,expires_at)
      SELECT $1,id,$3::timestamptz FROM users WHERE id=$2 ON CONFLICT(token_hash) DO NOTHING`,
    [hash,claims.id,new Date(claims.expiresAt)]);
  } catch { throw unavailable(); }
  return hash;
}
