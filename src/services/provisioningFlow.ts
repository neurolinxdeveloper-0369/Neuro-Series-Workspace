export type ProvisioningRecovery = 'check' | 'edit-wifi' | 'rejoin' | 'retry' | 'stop';
export type ProvisioningPhase = 'sending' | 'registering' | 'verifying';
export interface ProvisioningReceipt { delivery: 'accepted' | 'unconfirmed'; ipAddress?: string; }
export type Receipt = ProvisioningReceipt;
export interface ProvisioningInput { homeId: string; deviceId: string; ssid: string; password: string; }
type Registration = { deviceId: string; verificationFrom: string };
export interface ProvisioningAttempt<R extends Registration> extends ProvisioningInput { receipt: ProvisioningReceipt; result?: R; }
export interface ProvisioningDependencies<R extends Registration> {
  isCurrent: () => boolean;
  send: () => Promise<ProvisioningReceipt>;
  register: (receipt: ProvisioningReceipt) => Promise<R>;
  release: () => void;
  status: (result: R) => Promise<{ online: boolean; lastSeenAt: string | null }>;
  onPhase: (phase: ProvisioningPhase, delivery?: ProvisioningReceipt['delivery']) => void;
  /** Epoch milliseconds, also used to validate server report timestamps. */
  now?: () => number;
  wait?: (milliseconds: number) => Promise<void>;
  timeoutMs?: number;
}

const messages: Record<string, string> = {
  'wifi-rejected': 'The device reported a Wi-Fi authentication failure. Check the home Wi-Fi password and try again.',
  'device-rejected': 'The device rejected setup. Check its Wi-Fi details and try again.',
  'hardware-unreachable': 'Could not reach the device. Rejoin its setup Wi-Fi and try again.',
  'network-blocked': 'The phone blocked access to the device Wi-Fi. Check VPN or local-network settings, then rejoin the setup Wi-Fi.',
  'unsupported-firmware': 'This device does not support Wi-Fi setup. Check the device firmware.',
  'setup-not-configured': 'Device setup is not configured on the server. Contact support before trying again.',
  'session-ended': 'Your sign-in ended. Sign in again before continuing setup.',
  'permission-denied': 'You no longer have permission to set up this device in this home.',
  'device-unavailable': 'The device or home is unavailable. Reopen setup before trying again.',
  'device-conflict': 'The server cannot continue this setup. Check the device and home before trying again.',
  'provisioning-busy': 'The server is still processing setup. Wait a moment, then check again.',
  'device-model-conflict': 'This device was registered with a different model. Choose its original model before trying again.',
  'device-registration-conflict': 'This device is registered to another home. Use that home or remove its existing registration before setting it up here.',
  'room-unavailable': 'The selected room is unavailable. Reopen room selection and choose an existing room in this home.',
  'invalid-wifi': 'Enter a Wi-Fi name of up to 32 bytes and a valid Wi-Fi password, or leave the password empty for an open network.',
  'invalid-setup': 'The setup details are invalid. Review the device, home and room before trying again.',
  'invalid-response': 'The server could not confirm the setup details. Refresh before trying again.',
  'invalid-proof': 'The server has not provided a fresh device report yet. Check again after the device reconnects.',
  'server-unreachable': 'Setup was sent, but the server could not be reached. Reconnect your phone to the internet, then check again.',
  'server-unavailable': 'The setup service is temporarily unavailable. Wait a moment, then try again.',
  'rate-limited': 'The setup service received too many requests. Wait before checking again.',
  'connection-unavailable': 'Could not connect to the setup service. Check your internet connection and try again.',
  'device-offline': 'The device has not come online. Check its power and home Wi-Fi. Check again, or edit Wi-Fi to retry setup.',
  'setup-failed': 'Setup could not continue. Reopen setup and try again.',
};

/** Public failures contain static copy only; transport messages may contain secrets. */
export class ProvisioningFailure extends Error {
  readonly kind: string;
  readonly recovery: ProvisioningRecovery;
  constructor(kind: string, recovery: ProvisioningRecovery) {
    super(messages[kind] || messages['setup-failed']);
    this.name = 'ProvisioningFailure'; this.kind = kind; this.recovery = recovery;
  }
}

function apiFailure(error: unknown, hasReceipt = false): ProvisioningFailure | undefined {
  if (error instanceof ProvisioningFailure) return error;
  const value = error !== null && typeof error === 'object' ? error as { status?: unknown; code?: unknown } : {};
  if (value.code === 'PROVISIONING_BUSY') return new ProvisioningFailure('provisioning-busy', hasReceipt ? 'check' : 'retry');
  if (value.code === 'DEVICE_MODEL_CONFLICT') return new ProvisioningFailure('device-model-conflict', 'stop');
  if (value.code === 'DEVICE_REGISTRATION_CONFLICT') return new ProvisioningFailure('device-registration-conflict', 'stop');
  if (value.code === 'ROOM_NOT_FOUND') return new ProvisioningFailure('room-unavailable', 'stop');
  if (value.status === 401 || value.code === 'INVALID_SESSION' || value.code === 'SESSION_REQUIRED') return new ProvisioningFailure('session-ended', 'stop');
  if (value.status === 403) return new ProvisioningFailure('permission-denied', 'stop');
  if (value.status === 404) return new ProvisioningFailure('device-unavailable', 'stop');
  if (value.status === 409) return new ProvisioningFailure('device-conflict', 'stop');
  if (value.status === 400 || value.status === 422) return new ProvisioningFailure('invalid-setup', 'stop');
}

const sameInput = (attempt: ProvisioningInput, input: ProvisioningInput) => (['homeId', 'deviceId', 'ssid', 'password'] as const).every(key => attempt[key] === input[key]);
const responseStatus = (error: unknown): number | undefined => error !== null && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number' ? (error as { status: number }).status : undefined;
const freshProof = (value: unknown, verification: number, now: number): value is string => {
  if (typeof value !== 'string' || !value.trim()) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && time >= verification && time >= now - 12000 && time <= now + 5000;
};

/** One physical setup attempt. A retry verifies its receipt rather than resending it. */
export class ProvisioningFlow<R extends Registration> {
  private generation = 0;
  private pending = false;
  private savedAttempt: ProvisioningAttempt<R> | null = null;

  get busy(): boolean { return this.pending; }
  get attempt(): Readonly<ProvisioningAttempt<R>> | null {
    return this.savedAttempt ? { ...this.savedAttempt, receipt: { ...this.savedAttempt.receipt } } : null;
  }

  cancel(): void { this.generation++; this.pending = false; this.savedAttempt = null; }
  resetCredentials(): boolean {
    if (this.pending) return false;
    this.generation++; this.savedAttempt = null; return true;
  }

  async run(rawInput: ProvisioningInput, deps: ProvisioningDependencies<R>): Promise<{ result: R; lastSeenAt: string } | null> {
    if (this.pending || !deps.isCurrent()) return null;
    const input = { homeId: rawInput.homeId, deviceId: rawInput.deviceId, ssid: rawInput.ssid?.trim(), password: rawInput.password };
    if (typeof input.homeId !== 'string' || !input.homeId.trim() || typeof input.deviceId !== 'string' || !input.deviceId.trim()) throw new ProvisioningFailure('invalid-setup', 'stop');
    if (typeof input.ssid !== 'string' || !input.ssid || new TextEncoder().encode(input.ssid).length > 32 || typeof input.password !== 'string' || !(input.password === '' || input.password.length >= 8 && input.password.length <= 63 || /^[a-fA-F0-9]{64}$/.test(input.password))) throw new ProvisioningFailure('invalid-wifi', 'edit-wifi');
    if (this.savedAttempt && !sameInput(this.savedAttempt, input)) this.savedAttempt = null;
    const generation = ++this.generation;
    const current = () => generation === this.generation && deps.isCurrent();
    const now = deps.now || Date.now;
    const wait = deps.wait || (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
    const timeout = typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0 ? deps.timeoutMs : 40000;
    this.pending = true;
    let stage: ProvisioningPhase = 'sending';
    try {
      if (!this.savedAttempt) {
        deps.onPhase('sending'); if (!current()) return null;
        const receipt = await deps.send(); if (!current()) return null;
        if (!receipt || !['accepted', 'unconfirmed'].includes(receipt.delivery)) throw new ProvisioningFailure('invalid-response', 'rejoin');
        const safeReceipt: ProvisioningReceipt = { delivery: receipt.delivery, ...(typeof receipt.ipAddress === 'string' && receipt.ipAddress.length <= 255 ? { ipAddress: receipt.ipAddress } : {}) };
        this.savedAttempt = { ...input, receipt: safeReceipt };
        deps.release(); if (!current()) return null;
      }
      const attempt = this.savedAttempt;
      if (!attempt.result) {
        stage = 'registering'; deps.onPhase('registering', attempt.receipt.delivery); if (!current()) return null;
        const result = await deps.register({ ...attempt.receipt }); if (!current()) return null;
        const verification = typeof result?.verificationFrom === 'string' ? Date.parse(result.verificationFrom) : NaN;
        if (!result || result.deviceId !== input.deviceId || !Number.isFinite(verification) || verification > now() + 5000) throw new ProvisioningFailure('invalid-response', 'stop');
        attempt.result = result;
      }
      const result = attempt.result;
      const verification = Date.parse(result.verificationFrom);
      stage = 'verifying'; deps.onPhase('verifying', attempt.receipt.delivery); if (!current()) return null;
      const deadline = now() + timeout;
      let outcome: 'offline' | 'unreachable' | 'unavailable' | 'rate-limited' | 'invalid' = 'offline';
      // The count also bounds a clock moving backwards or an incorrectly mocked wait.
      const pollLimit = Math.ceil(timeout / 1500) + 1;
      for (let poll = 0; poll < pollLimit && (poll === 0 || now() < deadline); poll++) {
        if (!current()) return null;
        let delay = 1500;
        try {
          const status = await deps.status(result); if (!current()) return null;
          if (!status || typeof status.online !== 'boolean' || !(status.lastSeenAt === null || typeof status.lastSeenAt === 'string')) throw new ProvisioningFailure('invalid-response', 'stop');
          if (status.online && freshProof(status.lastSeenAt, verification, now())) return { result, lastSeenAt: status.lastSeenAt };
          outcome = status.online ? 'invalid' : 'offline';
        } catch (error) {
          if (!current()) return null;
          const failure = apiFailure(error, !!this.savedAttempt); if (failure) throw failure;
          outcome = responseStatus(error) === 503 ? 'unavailable' : responseStatus(error) === 429 ? 'rate-limited' : 'unreachable';
          const retry = error !== null && typeof error === 'object' ? (error as { retryAfterSeconds?: unknown }).retryAfterSeconds : undefined;
          if (typeof retry === 'number' && Number.isFinite(retry) && retry > 0) delay = Math.max(delay, Math.min(retry * 1000, timeout));
        }
        const remaining = deadline - now();
        if (remaining <= 0 || poll + 1 === pollLimit) break;
        await wait(Math.min(delay, remaining)); if (!current()) return null;
      }
      throw new ProvisioningFailure(outcome === 'unreachable' ? 'server-unreachable' : outcome === 'unavailable' ? 'server-unavailable' : outcome === 'rate-limited' ? 'rate-limited' : outcome === 'invalid' ? 'invalid-proof' : 'device-offline', 'check');
    } catch (error) {
      if (!current()) return null;
      const known = apiFailure(error, !!this.savedAttempt); if (known) throw known;
      const status = responseStatus(error);
      throw new ProvisioningFailure(status === 503 ? 'server-unavailable' : status === 429 ? 'rate-limited' : stage === 'sending' && !this.savedAttempt ? 'connection-unavailable' : 'server-unreachable', this.savedAttempt ? 'check' : 'retry');
    } finally {
      if (generation === this.generation) this.pending = false;
    }
  }
}
