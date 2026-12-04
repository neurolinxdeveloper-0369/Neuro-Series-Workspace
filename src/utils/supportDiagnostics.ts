export interface SupportDiagnostics { appVersion?: string; errorCode?: string; topic?: string }
const safeCodes = new Set(['OTP_INVALID', 'OTP_EXPIRED', 'OTP_COOLDOWN', 'OTP_ATTEMPTS_EXHAUSTED', 'DELIVERY_UNAVAILABLE', 'NETWORK_ERROR', 'TIMEOUT', 'UNAUTHORIZED', 'SESSION_EXPIRED', 'PERMISSION_DENIED', 'WIFI_DISABLED', 'USER_DECLINED_OR_UNAVAILABLE', 'SETUP_NOT_CONNECTED', 'VPN_BLOCKED', 'BROKER_UNAVAILABLE', 'DEVICE_OFFLINE', 'INVITATION_EXPIRED', 'EMAIL_VERIFICATION_REQUIRED', 'HOME_LOAD_UNAVAILABLE', 'DEVICE_LOAD_UNAVAILABLE']);
/** Deliberately excludes account IDs, free text, URLs, credentials and raw errors. */
export function supportDiagnosticSummary(input: SupportDiagnostics = {}) {
  const version = typeof input.appVersion === 'string' && (/^v?\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,30})?$/.test(input.appVersion) || /^[0-9a-f]{7,40}$/i.test(input.appVersion)) ? input.appVersion : 'Not reported';
  const code = typeof input.errorCode === 'string' && safeCodes.has(input.errorCode) ? input.errorCode : 'Not provided';
  const topic = ['index','account','pairing','devices','sharing','alerts','privacy','contact'].includes(input.topic || '') ? input.topic : 'contact';
  return `Neuro Touch diagnostic summary\nApp version: ${version}\nHelp topic: ${topic}\nError code: ${code}\nNo account identifiers, passwords, Wi-Fi credentials or verification codes are included.`;
}
