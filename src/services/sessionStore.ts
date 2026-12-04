import type { UserProfile } from './auth';
import { clearPrivateDeviceCaches } from '../utils/deviceCache';

const TOKEN_KEY = 'neuro_auth_token';
const USER_KEY = 'neuro_auth_user';
const locallyCleared = new Map<string, number>();
export type SessionEndReason = 'signed-out' | 'expired' | 'invalid' | 'external';
export interface LogoutStatus { state: 'pending' | 'confirmed' | 'unconfirmed'; message: string; canRetry: boolean }
export interface SessionSnapshot {
  token: string | null;
  user: UserProfile | null;
  identity: string;
  revision: number;
  expiresAt: number | null;
  endedReason: SessionEndReason | null;
  logoutStatus: LogoutStatus | null;
}

export function tokenClaims(token: string): { expiresAt: number; account: string; tombstone: string } | null {
  try {
    if (typeof token !== 'string' || token.length > 8192) return null;
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part)) || parts[2].length !== 43) return null;
    const decode = (part: string) => { const base64 = part.replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))); };
    const header = decode(parts[0]); const claims = decode(parts[1]);
    if (!header || header.alg !== 'HS256' || !claims || typeof claims.id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(claims.id)
      || !(claims.aud === 'neuro-series-verified-session' || Array.isArray(claims.aud) && claims.aud.includes('neuro-series-verified-session'))
      || typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= 0 || claims.exp * 1000 > 8640000000000000) return null;
    // Structure is checked locally; the signature/revocation remain server-verified.
    return { expiresAt: claims.exp * 1000, account: claims.id,
      tombstone: JSON.stringify([claims.id, typeof claims.jti === 'string' ? claims.jti : null, typeof claims.iat === 'number' && Number.isFinite(claims.iat) ? claims.iat : null, claims.exp]) };
  } catch { return null; }
}

function pruneTombstones() { for (const [key, expiresAt] of locallyCleared) if (expiresAt <= Date.now()) locallyCleared.delete(key); }

function clearAccountState() {
  try {
    clearPrivateDeviceCaches(localStorage);
    for (const key of ['neuro_active_home_id', 'neuro_google_pending_v1', 'neuro_user']) localStorage.removeItem(key);
  } catch { /* A local session can still end when storage is unavailable. */ }
  try { sessionStorage.removeItem('neuro_explore_dismissed'); } catch { /* Optional UI preference. */ }
}

function persistedSession(): { token: string | null; user: UserProfile | null; expiresAt: number | null; expired: boolean; invalid: boolean } {
  pruneTombstones();
  try {
    const token = localStorage.getItem(TOKEN_KEY) || null;
    if (!token) return { token: null, user: null, expiresAt: null, expired: false, invalid: false };
    const claims = tokenClaims(token);
    if (!claims || claims.expiresAt <= Date.now()) {
      localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); clearAccountState();
      return { token: null, user: null, expiresAt: null, expired: !!claims, invalid: !claims };
    }
    if (locallyCleared.has(claims.tombstone)) return { token: null, user: null, expiresAt: null, expired: false, invalid: false };
    let user: UserProfile | null = null;
    try {
      const cached = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
      if (cached && cached.id === claims.account) user = cached;
    } catch { /* The authoritative profile can be fetched after startup. */ }
    return { token, user, expiresAt: claims.expiresAt, expired: false, invalid: false };
  } catch { return { token: null, user: null, expiresAt: null, expired: false, invalid: false }; }
}

let snapshot: SessionSnapshot = (() => {
  const initial = persistedSession();
  return { token: initial.token, user: initial.user, expiresAt: initial.expiresAt, revision: 0, identity: 'session-0', endedReason: initial.invalid ? 'invalid' : initial.expired ? 'expired' : null, logoutStatus: null };
})();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* One subscriber must not stop session cleanup. */ } } };

function transition(token: string | null, user: UserProfile | null, reason: SessionEndReason | null) {
  clearAccountState();
  const revision = snapshot.revision + 1;
  snapshot = { ...snapshot, token, user, expiresAt: token ? tokenClaims(token)?.expiresAt ?? null : null, revision, identity: `session-${revision}`, endedReason: reason };
  notify();
}

export const sessionStore = {
  getSnapshot: (): SessionSnapshot => snapshot,
  subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  isCurrent: (identity: string): boolean => snapshot.identity === identity && (!snapshot.token || snapshot.expiresAt !== null && snapshot.expiresAt > Date.now()),
  setSession(token: string, user: UserProfile): void {
    if (!token || !user || typeof user.id !== 'string') throw new Error('The sign-in response was incomplete. Try again.');
    const claims = tokenClaims(token);
    if (!claims) throw new Error('The sign-in response was not a valid session. Sign in again.');
    if (claims.expiresAt <= Date.now()) throw new Error('This sign-in session has expired. Sign in again.');
    if (claims.account !== user.id) throw new Error('The sign-in response did not match this account. Try again.');
    locallyCleared.delete(claims.tombstone);
    localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user));
    transition(token, user, null);
  },
  clearSession(reason: SessionEndReason = 'signed-out', expectedIdentity?: string): boolean {
    if (expectedIdentity !== undefined && snapshot.identity !== expectedIdentity) return false;
    if (!snapshot.token && !snapshot.user) return false;
    pruneTombstones();
    const clearedToken = snapshot.token;
    const claims = clearedToken ? tokenClaims(clearedToken) : null;
    if (claims) locallyCleared.set(claims.tombstone, claims.expiresAt);
    try {
      // A different tab may have persisted a newer login before its storage event
      // reaches this tab. End only this tab's captured session in that case.
      if (localStorage.getItem(TOKEN_KEY) === clearedToken) {
        localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY);
      }
    } catch { /* In-memory access is still removed immediately. */ }
    transition(null, null, reason);
    return true;
  },
  updateProfile(user: UserProfile, expectedIdentity: string): boolean {
    if (snapshot.identity !== expectedIdentity || !snapshot.token) return false;
    const account = tokenClaims(snapshot.token)?.account;
    if (!account || !user || account !== user.id) return false;
    try { localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch { /* Keep the valid in-memory profile. */ }
    if (JSON.stringify(snapshot.user) !== JSON.stringify(user)) { snapshot = { ...snapshot, user }; notify(); }
    return true;
  },
  expireIfNeeded(now = Date.now()): boolean {
    return snapshot.token !== null && snapshot.expiresAt !== null && snapshot.expiresAt <= now
      ? sessionStore.clearSession('expired', snapshot.identity) : false;
  },
  refreshFromStorage(): void {
    const next = persistedSession();
    if (next.token !== snapshot.token) transition(next.token, next.user, next.invalid ? 'invalid' : next.expired ? 'expired' : next.token ? null : 'external');
    else if (next.token && next.user) sessionStore.updateProfile(next.user, snapshot.identity);
  },
  setLogoutStatus(status: LogoutStatus | null): void { snapshot = { ...snapshot, logoutStatus: status }; notify(); },
};
