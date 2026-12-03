import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { authStorage } from '../services/auth';
import { deviceFeatures, isNativeDevice } from '../services/deviceFeatures';
import { createBiometricLock } from '../utils/biometricLock';

const key = (account: string) => 'neuro_biometrics:' + account;

export function useBiometricLock(account?: string, sessionIdentity?: string) {
  const input = useRef({ account, session: sessionIdentity });
  input.current = { account, session: sessionIdentity };
  const [, render] = useReducer(value => value + 1, 0);
  const [controller] = useState(() => createBiometricLock({
    supported: isNativeDevice,
    readEnabled: id => localStorage.getItem(key(id)) === 'enabled',
    writeEnabled: (id, enabled) => { if (enabled) localStorage.setItem(key(id), 'enabled'); else localStorage.removeItem(key(id)); },
    available: () => deviceFeatures.biometricsAvailable(),
    authenticate: () => deviceFeatures.authenticate(),
    cancelAuthentication: () => deviceFeatures.cancelAuthentication(),
    isCurrentIdentity: identity => identity.account === input.current.account && identity.session === input.current.session
      && !!identity.session && authStorage.isCurrentSession(identity.session),
  }, input.current));

  useLayoutEffect(() => {
    controller.activate();
    const unsubscribe = controller.subscribe(render);
    return () => { unsubscribe(); controller.dispose(); };
  }, [controller]);
  useLayoutEffect(() => { controller.setIdentity({ account, session: sessionIdentity }); }, [controller, account, sessionIdentity]);

  useEffect(() => {
    if (!isNativeDevice) return;
    let disposed = false;
    const change = (active: boolean) => { if (!disposed) controller.setActive(active); };
    // iOS appStateChange includes biometric/system interruptions. Its pause event
    // means actual backgrounding; Android appStateChange instead uses onStop.
    const listeners = Capacitor.getPlatform() === 'ios'
      ? [NativeApp.addListener('pause', () => change(false)), NativeApp.addListener('resume', () => change(true))]
      : [NativeApp.addListener('appStateChange', ({ isActive }) => change(isActive))];
    listeners.forEach(listener => { void listener.catch(() => {}); });
    return () => {
      disposed = true;
      listeners.forEach(listener => { void listener.then(handle => handle.remove(), () => {}); });
    };
  }, [controller]);

  return {
    ...controller.snapshot(input.current),
    unlock: () => controller.authenticate(),
    setEnabled: (value: boolean) => controller.authenticate(value),
    resetUnlock: () => controller.reset(),
    cancelUnlock: () => controller.reset(),
    // Recovery logs out; only an authenticated settings change removes opt-in.
    resetForAccountRecovery: () => controller.reset(),
  };
}
