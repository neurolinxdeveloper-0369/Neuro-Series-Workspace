import { useCallback, useEffect, useRef, useState } from 'react';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { authApi, authStorage, GOOGLE_WEB_CLIENT_ID, type UserProfile } from '../services/auth';
import { ApiError } from '../services/api';
import { clearGoogleTransaction, consumeGoogleSignInError, createGoogleTransaction, GOOGLE_SIGNIN_EVENT, googleAuthorizationUrl, readGoogleTransaction, saveGoogleTransaction } from '../utils/googleSignIn';

interface GoogleOptions {
  isOpen: boolean; onSuccess: (user: UserProfile) => void; onError: (message: string) => void; onLoading: (loading: boolean) => void;
}
type TokenResult = { access_token?: string; error?: string };
type GoogleSdk = { accounts?: { oauth2?: { initTokenClient: (options: { client_id: string; scope: string; callback: (result: TokenResult) => void; error_callback: () => void }) => { requestAccessToken: (options: { prompt: string }) => void } } } };

export function useGoogleSignIn(options: GoogleOptions) {
  const actions = useRef(options); actions.current = options;
  const generation = useRef(0);
  const active = useRef(false);
  const mounted = useRef(false);
  const [isPending, setPending] = useState(false);
  const cancel = useCallback(() => {
    generation.current++; active.current = false; clearGoogleTransaction();
    if (mounted.current) { setPending(false); actions.current.onLoading(false); }
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; generation.current++; active.current = false; };
  }, []);
  useEffect(() => {
    if (!options.isOpen) { if (active.current) cancel(); return; }
    const error = consumeGoogleSignInError();
    if (error) actions.current.onError(error);
    if (Capacitor.isNativePlatform() && readGoogleTransaction()?.native && !active.current) {
      active.current = true; setPending(true); actions.current.onLoading(true);
    }
  }, [options.isOpen, cancel]);
  useEffect(() => {
    if (!isPending) return;
    const timeout = window.setTimeout(() => {
      if (!active.current) return;
      cancel(); actions.current.onError('Google sign-in expired. Please start again.');
    }, Math.max(1, (readGoogleTransaction()?.expiresAt || Date.now() + 600000) - Date.now()));
    if (!Capacitor.isNativePlatform()) return () => window.clearTimeout(timeout);
    let disposed = false;
    let remove: (() => Promise<void>) | undefined;
    void Browser.addListener('browserFinished', () => {
      if (!active.current) return;
      cancel(); actions.current.onError('Google sign-in was closed. You can try again.');
    }).then(listener => { if (disposed) void listener.remove(); else remove = () => listener.remove(); }).catch(() => {});
    return () => { disposed = true; window.clearTimeout(timeout); void remove?.(); };
  }, [isPending, cancel]);
  useEffect(() => {
    const completed = (event: Event) => {
      if (!mounted.current || !actions.current.isOpen || !active.current) return;
      const detail = (event as CustomEvent<{ user?: UserProfile; error?: string }>).detail;
      generation.current++; active.current = false; setPending(false); actions.current.onLoading(false);
      if (detail?.user) actions.current.onSuccess(detail.user);
      else actions.current.onError(detail?.error || 'Google sign-in could not be completed. Try again.');
    };
    window.addEventListener(GOOGLE_SIGNIN_EVENT, completed);
    return () => window.removeEventListener(GOOGLE_SIGNIN_EVENT, completed);
  }, []);

  const start = useCallback(async () => {
    if (active.current || !actions.current.isOpen) return;
    clearGoogleTransaction();
    active.current = true; const request = ++generation.current;
    setPending(true); actions.current.onLoading(true);
    const current = () => mounted.current && active.current && request === generation.current && actions.current.isOpen;
    const fail = (message: string) => {
      if (!current()) return;
      clearGoogleTransaction(); active.current = false; setPending(false); actions.current.onLoading(false); actions.current.onError(message);
    };
    try {
      const native = Capacitor.isNativePlatform();
      const sdk = (window as unknown as { google?: GoogleSdk }).google?.accounts?.oauth2;
      if (!native && sdk) {
        sdk.initTokenClient({ client_id: GOOGLE_WEB_CLIENT_ID, scope: 'openid profile email',
          error_callback: () => fail('Google sign-in was closed or could not open. Try again.'),
          callback: result => { void (async () => {
            if (!current()) return;
            if (result.error || !result.access_token) { fail('Google sign-in was cancelled or denied.'); return; }
            try {
              const response = await authApi.loginWithGoogle({ accessToken: result.access_token }, { persistSession: false });
              if (!current()) return;
              if (!response.success || !response.token || !response.user) throw new Error();
              authStorage.setSession(response.token, response.user);
              active.current = false; setPending(false); actions.current.onLoading(false); actions.current.onSuccess(response.user);
            } catch (error) {
              fail(error instanceof ApiError && error.status === 409
                ? error.message.replace(/^API Error \[409\]:\s*/, '')
                : 'Google sign-in could not be verified. Check your connection and try again.');
            }
          })(); },
        }).requestAccessToken({ prompt: 'select_account' });
        return;
      }
      const transaction = await createGoogleTransaction(native);
      if (!current()) return;
      saveGoogleTransaction(transaction);
      const url = googleAuthorizationUrl(GOOGLE_WEB_CLIENT_ID, transaction.state);
      if (native) await Browser.open({ url });
      else window.location.assign(url);
    } catch { fail('Google sign-in could not open. Check your connection and try again.'); }
  }, []);
  return { start, cancel, isPending };
}
