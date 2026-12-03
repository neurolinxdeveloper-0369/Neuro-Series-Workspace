import { App as NativeApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { api, ApiError } from './api';
import { authApi, authStorage, type AuthResponse } from './auth';
import { clearGoogleTransaction, GOOGLE_EMAIL_VERIFICATION_MESSAGE, GOOGLE_SIGNIN_EVENT, isNativeGoogleState, parseGoogleNativeCallback, queueGoogleSignInError, readGoogleTransaction } from '../utils/googleSignIn';

let nativeListenerInstalled = false;
let nativeReturn: { url: string; failed: boolean; message?: string } | null = null;
const inFlight = new Set<string>();
const failureMessage = 'Google sign-in could not be completed. Please start sign-in again.';
export function getGoogleNativeReturn() { return nativeReturn; }
function returnToNative(values: { code?: string; error?: string; state: string }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) params.set(key, value);
  nativeReturn = { url: `in.neurolinx.neuroseries://auth?${params}`, failed: !!values.error, ...(values.error === 'email_verification_required' ? { message: GOOGLE_EMAIL_VERIFICATION_MESSAGE } : {}) };
  try { window.location.assign(nativeReturn.url); } catch { /* A visible return link supplies the required user gesture. */ }
}

function notify(detail: { user?: AuthResponse['user']; error?: string }) {
  window.dispatchEvent(new CustomEvent(GOOGLE_SIGNIN_EVENT, { detail }));
}

export async function completeGoogleNativeCallback(value: string, bootstrap = false): Promise<boolean> {
  const callback = parseGoogleNativeCallback(value);
  const pending = readGoogleTransaction();
  if (!callback || !pending?.native || pending.state !== callback.state || !pending.verifier || inFlight.has(callback.state)) return false;
  inFlight.add(callback.state);
  try {
    if (!callback.code) throw new Error(failureMessage);
    const result = await api.post<AuthResponse>('/auth/google/native/redeem', { code: callback.code, state: callback.state, verifier: pending.verifier });
    if (readGoogleTransaction()?.state !== pending.state) return false;
    if (!result.success || !result.token || !result.user) throw new Error(failureMessage);
    authStorage.setSession(result.token, result.user);
    clearGoogleTransaction(pending.state);
    if (!bootstrap) notify({ user: result.user });
    return true;
  } catch (error) {
    if (readGoogleTransaction()?.state !== pending.state) return false;
    clearGoogleTransaction(pending.state);
    const message = callback.error === 'email_verification_required' || error instanceof ApiError && error.status === 409 ? GOOGLE_EMAIL_VERIFICATION_MESSAGE : failureMessage;
    if (bootstrap) queueGoogleSignInError(message); else notify({ error: message });
    return false;
  } finally {
    inFlight.delete(callback.state);
    void Browser.close().catch(() => {});
  }
}

async function completeHostedRedirect(): Promise<void> {
  const params = new URLSearchParams(window.location.hash.slice(1));
  if (!params.has('access_token') && !params.has('error') && !params.has('id_token')) return;
  // Remove provider tokens immediately, including when the exchange fails.
  history.replaceState(history.state, '', window.location.pathname + window.location.search);
  const state = params.get('state') || '';
  const nativeState = isNativeGoogleState(state);
  const pending = readGoogleTransaction();
  const accessToken = params.get('access_token');
  try {
    if (params.getAll('state').length !== 1 || params.getAll('access_token').length !== 1 || !accessToken || accessToken.length > 16384 || params.has('error') || params.has('id_token')) throw new Error(failureMessage);
    if (nativeState) {
      const result = await api.post<{ success: boolean; code: string }>('/auth/google/native/exchange', { accessToken, state });
      if (!result.success || !/^[A-Za-z0-9_-]{43}$/.test(result.code)) throw new Error(failureMessage);
      // Only a short-lived proof-bound code crosses the custom-scheme boundary.
      returnToNative({ code: result.code, state });
      return;
    }
    if (!pending || pending.native || pending.state !== state) throw new Error(failureMessage);
    const result = await authApi.loginWithGoogle({ accessToken }, { persistSession: false });
    if (readGoogleTransaction()?.state !== pending.state || !result.success || !result.token || !result.user) throw new Error(failureMessage);
    authStorage.setSession(result.token, result.user);
    clearGoogleTransaction(pending.state);
  } catch (error) {
    const emailRequired = error instanceof ApiError && error.status === 409;
    if (nativeState) {
      returnToNative({ error: emailRequired ? 'email_verification_required' : 'google_signin_failed', state });
    } else if (pending?.state === state) clearGoogleTransaction(state);
    if (!nativeState) queueGoogleSignInError(emailRequired ? GOOGLE_EMAIL_VERIFICATION_MESSAGE : failureMessage);
  }
}

export async function bootstrapGoogleSignIn(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      if (!nativeListenerInstalled) {
        nativeListenerInstalled = true;
        await NativeApp.addListener('appUrlOpen', event => { void completeGoogleNativeCallback(event.url); });
      }
      const launch = await NativeApp.getLaunchUrl();
      if (launch?.url) await completeGoogleNativeCallback(launch.url, true);
    } else await completeHostedRedirect();
  } catch { queueGoogleSignInError(failureMessage); }
}
