export class AuthError extends Error {
  constructor(message: string, public status = 400, public retryAfterSeconds?: number, public code?: string) { super(message); }
}

export const authUnavailable = (error: unknown, message = 'Sign-in is temporarily unavailable. Please try again.'): AuthError =>
  error instanceof AuthError ? error : new AuthError(message, 503, undefined, 'AUTH_UNAVAILABLE');

export function boundedRetryAfter(value: string | null, fallback = 60): number {
  if (!value) return fallback;
  const text = value.trim();
  const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - Date.now()) / 1000);
  return seconds > 0 ? Math.min(3600, Math.max(1, Math.ceil(seconds))) : fallback;
}

export function normalizeEmail(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) throw new AuthError('Please enter a valid email address.');
  const email = value.trim().toLowerCase();
  const parts = email.split('@');
  if (email.length > 255 || /\s/.test(email) || parts.length !== 2 || !parts[0] || parts[0].length > 64 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(parts[0]) || parts[0].startsWith('.') || parts[0].endsWith('.') || parts[0].includes('..') ||
    !parts[1].includes('.') || parts[1].split('.').some(label => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
    throw new AuthError('Please enter a valid email address.');
  }
  return email;
}

export function normalizePhone(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64 || !/^\+?[\d ()-]+$/.test(value.trim())) throw new AuthError('Please enter a valid phone number with country code.');
  const explicitCountryCode = value.trim().startsWith('+');
  let digits = value.replace(/\D/g, '');
  if (!explicitCountryCode && digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!explicitCountryCode && digits.length === 10 && /^[6-9]/.test(digits)) digits = '91' + digits;
  if (!/^[1-9]\d{7,14}$/.test(digits)) throw new AuthError('Please enter a valid phone number with country code.');
  return digits;
}

export function normalizeOtp(value: unknown): string {
  if (typeof value !== 'string' || value.length > 32 || !/^\d{6}$/.test(value.trim())) throw new AuthError('Enter the six-digit verification code.');
  return value.trim();
}

export function normalizeFullName(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length > 255 || /[\u0000-\u001f\u007f]/.test(value)) throw new AuthError('Enter a name of up to 255 characters.');
  return value.trim() || undefined;
}
