export const GOOGLE_REDIRECT_URI = 'https://neurolinx.in/neuro-series/';
export const GOOGLE_SIGNIN_EVENT = 'neuro-google-signin';
export const GOOGLE_EMAIL_VERIFICATION_MESSAGE = 'Please sign in with an email verification code for this address.';
const googleFailureMessages = {
  google_signin_failed: 'Google sign-in could not be verified. Start Google sign-in again or choose another sign-in method.',
  email_verification_required: GOOGLE_EMAIL_VERIFICATION_MESSAGE,
  google_busy: 'Google sign-in is busy. Please wait before trying again, or choose another sign-in method.',
  google_unavailable: 'Google sign-in is temporarily unavailable. Try again later or choose another sign-in method.',
  google_connection_failed: 'Could not reach Google sign-in. Check your internet connection and try again.',
};
export type GoogleFailureKind = keyof typeof googleFailureMessages;
export function googleFailureKind(failure: unknown): GoogleFailureKind {
  const issue = failure && typeof failure === 'object' ? failure as { status?: number; name?: string; message?: string } : {};
  if (issue.status === 409) return 'email_verification_required';
  if (issue.status === 429) return 'google_busy';
  if (typeof issue.status === 'number' && issue.status >= 500) return 'google_unavailable';
  if (['TypeError', 'AbortError', 'TimeoutError'].includes(issue.name || '') || typeof issue.message === 'string' && /^(The request timed out\.|Could not connect\.)/.test(issue.message)) return 'google_connection_failed';
  return 'google_signin_failed';
}
export const googleFailureMessage = (kind: GoogleFailureKind) => googleFailureMessages[kind];
const pendingKey = 'neuro_google_pending_v1';
const errorKey = 'neuro_google_signin_error';
const randomPart = /^[A-Za-z0-9_-]{43}$/;
const lifetime = 10 * 60 * 1000;

export interface GoogleTransaction { state: string; verifier?: string; expiresAt: number; native: boolean }

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function random() { return base64url(crypto.getRandomValues(new Uint8Array(32))); }
export function isNativeGoogleState(state: string): boolean {
  const parts = state.split('.');
  return parts.length === 3 && parts[0] === 'ngn1' && randomPart.test(parts[1]) && randomPart.test(parts[2]);
}
export function isWebGoogleState(state: string): boolean {
  return state.startsWith('ngw1.') && randomPart.test(state.slice(5));
}
export async function createGoogleTransaction(native: boolean): Promise<GoogleTransaction> {
  const nonce = random();
  if (!native) return { state: `ngw1.${nonce}`, expiresAt: Date.now() + lifetime, native: false };
  const verifier = random();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return { state: `ngn1.${nonce}.${challenge}`, verifier, expiresAt: Date.now() + lifetime, native: true };
}
export function saveGoogleTransaction(value: GoogleTransaction) { localStorage.setItem(pendingKey, JSON.stringify(value)); }
export function readGoogleTransaction(): GoogleTransaction | null {
  try {
    const value = JSON.parse(localStorage.getItem(pendingKey) || 'null') as GoogleTransaction | null;
    if (!value || typeof value.native !== 'boolean' || !Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now() || value.expiresAt > Date.now() + lifetime ||
      (value.native ? !isNativeGoogleState(value.state) || !randomPart.test(value.verifier || '') : !isWebGoogleState(value.state))) return null;
    return value;
  } catch { return null; }
}
export function hasPendingGoogleNativeSignIn() { return readGoogleTransaction()?.native === true; }
export function clearGoogleTransaction(state?: string) {
  try { if (!state || readGoogleTransaction()?.state === state) localStorage.removeItem(pendingKey); } catch { /* Nothing can be resumed without storage. */ }
}
export function queueGoogleSignInError(message: string) { try { sessionStorage.setItem(errorKey, message); } catch { /* Storage can be unavailable in private browsing. */ } }
export function hasGoogleSignInError() { try { return !!sessionStorage.getItem(errorKey); } catch { return false; } }
export function consumeGoogleSignInError() {
  try { const message = sessionStorage.getItem(errorKey); sessionStorage.removeItem(errorKey); return message; } catch { return null; }
}
export function googleAuthorizationUrl(clientId: string, state: string) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: GOOGLE_REDIRECT_URI, response_type: 'token', scope: 'openid profile email', prompt: 'select_account', state }).toString();
  return url.toString();
}
export function parseGoogleNativeCallback(value: string): { code?: string; error?: GoogleFailureKind; state: string } | null {
  try {
    if (value.length > 1024) return null;
    const url = new URL(value);
    if (url.protocol !== 'in.neurolinx.neuroseries:' || url.hostname !== 'auth' || url.port || url.username || url.password || url.pathname || url.hash) return null;
    const state = url.searchParams.get('state') || '';
    if (!isNativeGoogleState(state) || url.searchParams.getAll('state').length !== 1) return null;
    const code = url.searchParams.get('code'); const error = url.searchParams.get('error');
    if (url.searchParams.size !== 2) return null;
    if (code && randomPart.test(code) && !error) return { code, state };
    if (error && Object.hasOwn(googleFailureMessages, error) && !code) return { error: error as GoogleFailureKind, state };
    return null;
  } catch { return null; }
}
