const codePattern = /^[A-Za-z0-9_-]{32}$/;
const invitationOrigin = 'https://neurolinx.in';
const invitationPath = '/neuro-series/';

export function buildHomeInvitationUrl(code: string): string {
  if (typeof code !== 'string' || code.length !== 32 || !codePattern.test(code)) throw new Error('Invalid home invitation code.');
  return `${invitationOrigin}${invitationPath}#invite=${code}`;
}

export function parseHomeInvitationCode(input: string): string | null {
  if (typeof input !== 'string' || input.length > 512) return null;
  const value = input.trim();
  if (codePattern.test(value)) return value;
  if (!value || /[\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.origin !== invitationOrigin || url.pathname !== invitationPath || url.username || url.password || url.search) return null;
    const match = /^#invite=([A-Za-z0-9_-]{32})$/.exec(url.hash);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}
