export const OTP_LENGTH = 6;
export type SignInMethod = 'whatsapp' | 'email';
export const emptyOtp = (): string[] => Array<string>(OTP_LENGTH).fill('');

export function editOtp(current: readonly string[], index: number, input: string, paste = false): { digits: string[]; focusIndex: number } {
  const position = Math.max(0, Math.min(OTP_LENGTH - 1, Math.trunc(index)));
  const previous = Array.from({ length: OTP_LENGTH }, (_, slot) => /^\d$/.test(current[slot] || '') ? current[slot] : '');
  const entered = input.replace(/\D/g, '').slice(0, OTP_LENGTH);
  if (!entered) {
    if (!input && !paste) previous[position] = '';
    return { digits: previous, focusIndex: position };
  }
  // A full autofill/paste is a complete code, regardless of the focused box.
  if (entered.length === OTP_LENGTH) return { digits: entered.split(''), focusIndex: OTP_LENGTH - 1 };
  if (paste || entered.length > 1) {
    // Keep the prefix, but never combine a new partial code with an old tail.
    previous.fill('', position);
    const chunk = entered.slice(0, OTP_LENGTH - position);
    for (let offset = 0; offset < chunk.length; offset++) previous[position + offset] = chunk[offset];
    return { digits: previous, focusIndex: Math.min(position + chunk.length, OTP_LENGTH - 1) };
  }
  previous[position] = entered;
  return { digits: previous, focusIndex: Math.min(position + 1, OTP_LENGTH - 1) };
}

export function normalizeSignInIdentifier(method: SignInMethod, value: string): string | null {
  const trimmed = value.trim();
  if (method === 'email') return trimmed.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed.toLowerCase() : null;
  const compact = trimmed.replace(/[\s().-]/g, '');
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
  if (/^(?:\+91|91)[6-9]\d{9}$/.test(compact)) return `+${compact.replace(/^\+/, '')}`;
  return null;
}

export const signInIdentityKey = (method: SignInMethod, identifier: string): string => `${method}:${identifier}`;
export const cooldownSeconds = (deadline: number | undefined, now: number): number => Math.max(0, Math.ceil(((deadline || 0) - now) / 1000));
