import { useEffect, useSyncExternalStore } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { authApi } from '../services/auth';
import { sessionStore } from '../services/sessionStore';
import { startSessionLifecycle } from '../services/sessionLifecycle';

export function useSessionLifecycle() {
  const session = useSyncExternalStore(sessionStore.subscribe, sessionStore.getSnapshot, sessionStore.getSnapshot);
  useEffect(() => {
    let checking: string | null = null;
    return startSessionLifecycle({
      windowEvents: window, documentEvents: document, now: Date.now,
      setTimer: (handler, delay) => setTimeout(handler, delay), clearTimer: timer => clearTimeout(timer),
      ...(Capacitor.isNativePlatform() ? { nativeResume: handler => NativeApp.addListener('appStateChange', handler) } : {}),
    }, current => {
      if (checking === current.identity) return;
      checking = current.identity;
      void authApi.getProfile().finally(() => { if (checking === current.identity) checking = null; });
    });
  }, []);
  return session;
}
