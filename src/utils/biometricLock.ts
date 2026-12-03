export interface BiometricIdentity { account?: string; session?: string }
export interface BiometricLockDependencies {
  supported: boolean;
  readEnabled: (account: string) => boolean;
  writeEnabled: (account: string, enabled: boolean) => void;
  available: () => Promise<boolean>;
  authenticate: () => Promise<void>;
  cancelAuthentication: () => Promise<void>;
  isCurrentIdentity: (identity: BiometricIdentity) => boolean;
}
interface Attempt extends BiometricIdentity { generation: number; promptStarted: boolean }

// Unlock belongs to a login session, while the opt-in preference belongs to an account.
export function createBiometricLock(dependencies: BiometricLockDependencies, initial: BiometricIdentity) {
  let identity = initial;
  let enabled = !!initial.account && dependencies.supported && dependencies.readEnabled(initial.account);
  let unlocked = false, busy = false, error = '', active = true, disposed = false, generation = 0;
  let pending: Attempt | undefined;
  let cancellation: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach(listener => listener());
  const sameIdentity = (value: BiometricIdentity) => value.account === identity.account && value.session === identity.session;
  const current = (attempt: Attempt) => !disposed && active && pending === attempt && generation === attempt.generation
    && sameIdentity(attempt) && dependencies.isCurrentIdentity(attempt);

  function invalidate() {
    generation++;
    if (pending?.promptStarted) {
      // A new request waits until cancellation of the old native prompt settles.
      cancellation = cancellation.catch(() => {}).then(() => dependencies.cancelAuthentication()).catch(() => {});
    }
    pending = undefined; busy = false; unlocked = false; error = '';
  }

  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    activate() { disposed = false; active = true; },
    setIdentity(value: BiometricIdentity) {
      if (sameIdentity(value)) return;
      invalidate(); identity = value;
      enabled = !!value.account && dependencies.supported && dependencies.readEnabled(value.account);
      emit();
    },
    snapshot(value: BiometricIdentity = identity) {
      // A new session renders locked before effects synchronize the controller.
      const matches = sameIdentity(value);
      const checked = matches ? enabled : !!value.account && dependencies.supported && dependencies.readEnabled(value.account);
      return { supported: dependencies.supported, enabled: checked, locked: !!value.account && checked && (!matches || !unlocked), busy: matches && busy, error: matches ? error : '' };
    },
    setActive(value: boolean) {
      if (disposed || active === value) return;
      active = value;
      if (!value) invalidate();
      emit();
    },
    reset() { invalidate(); emit(); },
    dispose() { invalidate(); disposed = true; active = false; listeners.clear(); },
    async authenticate(nextEnabled?: boolean) {
      if (disposed || !active || busy || !dependencies.supported || !identity.account || !identity.session || !dependencies.isCurrentIdentity(identity)) return false;
      const attempt: Attempt = { ...identity, generation, promptStarted: false };
      pending = attempt; busy = true; error = ''; emit();
      try {
        await cancellation;
        if (!current(attempt)) return false;
        if (!await dependencies.available()) throw new Error('Authentication unavailable');
        if (!current(attempt)) return false;
        attempt.promptStarted = true;
        await dependencies.authenticate();
        if (!current(attempt)) return false;
        if (nextEnabled !== undefined) {
          dependencies.writeEnabled(attempt.account!, nextEnabled);
          enabled = nextEnabled;
        }
        unlocked = true;
        return true;
      } catch {
        if (current(attempt)) error = 'Could not unlock. Try your device authentication again.';
        return false;
      } finally {
        if (current(attempt)) { pending = undefined; busy = false; emit(); }
      }
    },
  };
}
