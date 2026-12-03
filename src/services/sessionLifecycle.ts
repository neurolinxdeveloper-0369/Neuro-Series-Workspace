import { sessionStore, type SessionSnapshot } from './sessionStore';

type Events = { addEventListener: (type: string, handler: () => void) => void; removeEventListener: (type: string, handler: () => void) => void };
type LifecycleEnvironment = {
  windowEvents: Events;
  documentEvents: Events & { visibilityState: string };
  now: () => number;
  setTimer: (handler: () => void, delay: number) => ReturnType<typeof setTimeout>;
  clearTimer: (timer: ReturnType<typeof setTimeout>) => void;
  nativeResume?: (handler: (state: { isActive: boolean }) => void) => Promise<{ remove: () => Promise<void> }>;
};

export function startSessionLifecycle(environment: LifecycleEnvironment, onForeground: (session: SessionSnapshot) => void): () => void {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let removeNative: (() => Promise<void>) | undefined;
  let scheduledIdentity = '';
  let scheduledExpiry: number | null = null;

  const arm = () => {
    const current = sessionStore.getSnapshot();
    if (timer !== undefined) environment.clearTimer(timer);
    timer = undefined; scheduledIdentity = current.identity; scheduledExpiry = current.expiresAt;
    if (current.token && current.expiresAt !== null) timer = environment.setTimer(() => {
      if (disposed) return;
      sessionStore.expireIfNeeded(environment.now()); arm();
    }, Math.max(0, Math.min(2147483647, current.expiresAt - environment.now())));
  };
  const revalidate = (nativeActive = false) => {
    if (disposed || !nativeActive && environment.documentEvents.visibilityState === 'hidden') return;
    sessionStore.refreshFromStorage(); sessionStore.expireIfNeeded(environment.now()); arm();
    const current = sessionStore.getSnapshot();
    if (current.token) onForeground(current);
  };
  const check = () => revalidate();
  const visibility = () => { if (environment.documentEvents.visibilityState === 'visible') check(); };
  const stop = sessionStore.subscribe(() => {
    const current = sessionStore.getSnapshot();
    if (current.identity !== scheduledIdentity || current.expiresAt !== scheduledExpiry) arm();
  });
  for (const event of ['focus', 'online', 'storage']) environment.windowEvents.addEventListener(event, check);
  environment.documentEvents.addEventListener('visibilitychange', visibility);
  if (environment.nativeResume) void environment.nativeResume(state => { if (state.isActive) revalidate(true); }).then(handle => {
    if (disposed) void handle.remove(); else removeNative = () => handle.remove();
  }, () => {});
  sessionStore.expireIfNeeded(environment.now()); arm();
  return () => {
    disposed = true; stop(); if (timer !== undefined) environment.clearTimer(timer);
    for (const event of ['focus', 'online', 'storage']) environment.windowEvents.removeEventListener(event, check);
    environment.documentEvents.removeEventListener('visibilitychange', visibility);
    if (removeNative) void removeNative();
  };
}
