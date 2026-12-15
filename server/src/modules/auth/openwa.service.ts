import { ENV } from '../../config/env.js';
import { AuthError, authUnavailable, boundedRetryAfter, normalizeOtp, normalizePhone } from './auth-errors.js';

interface OpenWASession { id: string; name: string; status: string }

export class OpenWAService {
  public cleanPhoneNumber(rawPhone: unknown): string {
    try { return normalizePhone(rawPhone); } catch { return ''; }
  }

  public getChatId(phone: string): string {
    return `${normalizePhone(phone)}@c.us`;
  }

  public async getSessionId(signal: AbortSignal = AbortSignal.timeout(10000), explicitSessionId?: string): Promise<string> {
    try {
      const response = await fetch(`${ENV.OPENWA_BASE_URL}/sessions`, {
        headers: { 'Content-Type': 'application/json', 'X-API-Key': ENV.OPENWA_API_KEY }, signal,
      });
      if (response.status === 429) throw new AuthError('WhatsApp delivery is busy. Please wait before requesting another code.', 429, boundedRetryAfter(response.headers.get('Retry-After')));
      if (!response.ok) throw new AuthError('WhatsApp delivery is unavailable. Try again later.', 503);
      const sessions: unknown = await response.json();
      if (!Array.isArray(sessions)) throw new AuthError('WhatsApp delivery is unavailable. Try again later.', 503);
      const valid = sessions.filter((s): s is OpenWASession => s && typeof s.id === 'string' && s.id.length > 0 && s.id.length <= 128 && typeof s.name === 'string');
      const found = explicitSessionId ? valid.find(s => s.id === explicitSessionId)
        : valid.find(s => s.name === ENV.OPENWA_SESSION_NAME) || valid.find(s => s.id === ENV.OPENWA_SESSION_ID);
      // Authentication alone is insufficient; the selected session must currently be ready to send.
      if (!found || found.status !== 'ready') throw new AuthError('WhatsApp delivery is unavailable. Try again later.', 503);
      return found.id;
    } catch (error) { throw authUnavailable(error, 'WhatsApp delivery could not be confirmed. Try again later.'); }
  }

  public async sendOtp(rawPhone: string, otp: string, validityMinutes = 5) {
    const phone = normalizePhone(rawPhone);
    const code = normalizeOtp(otp);
    const text = `Your Neuro Series login OTP is: *${code}*. Valid for ${validityMinutes} minutes.\n\n_Do not share this code with anyone._`;
    return this.sendTextMessage(this.getChatId(phone), text, phone);
  }

  public async sendTextMessage(chatIdOrPhone: string, text: string, displayPhone?: string, explicitSessionId?: string) {
    if (!ENV.OPENWA_API_KEY) throw new AuthError('WhatsApp delivery is unavailable. Try again later.', 503);
    const chatId = chatIdOrPhone.includes('@') ? chatIdOrPhone : this.getChatId(chatIdOrPhone);
    // One budget covers session lookup, optional 404 refresh, POST, and response body.
    const signal = AbortSignal.timeout(10000);
    try {
      let sessionId = await this.getSessionId(signal, explicitSessionId);
      const send = (id: string) => fetch(`${ENV.OPENWA_BASE_URL}/sessions/${encodeURIComponent(id)}/messages/send-text`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': ENV.OPENWA_API_KEY },
        body: JSON.stringify({ chatId, text }), signal,
      });
      let response = await send(sessionId);
      if (response.status === 404) {
        sessionId = await this.getSessionId(signal, explicitSessionId);
        response = await send(sessionId);
      }
      if (response.status === 429) throw new AuthError('WhatsApp delivery is busy. Please wait before requesting another code.', 429, boundedRetryAfter(response.headers.get('Retry-After')));
      const body: unknown = await response.json().catch(() => null);
      const data = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
      if (response.status === 429 || data.statusCode === 429) throw new AuthError('WhatsApp delivery is busy. Please wait before requesting another code.', 429, boundedRetryAfter(response.headers.get('Retry-After')));
      // Require a positive provider acceptance acknowledgement, not a delivery/read receipt.
      const failureStatus = typeof data.status === 'string' && ['failed', 'error', 'disconnected', 'offline', 'unauthenticated'].includes(data.status.trim().toLowerCase());
      if (!response.ok || Object.hasOwn(data, 'success') && typeof data.success !== 'boolean' || data.success === false || data.error ||
        typeof data.statusCode === 'number' && data.statusCode >= 400 || failureStatus ||
        !(data.success === true || typeof data.messageId === 'string' && data.messageId.trim().length > 0 && data.messageId.length <= 512)) {
        throw new AuthError('WhatsApp delivery could not be confirmed. Try again later.', 503);
      }
      return { success: true, delivery: 'provider_accepted' as const, messageId: typeof data.messageId === 'string' && data.messageId.length <= 512 ? data.messageId : undefined, phone: displayPhone || chatId };
    } catch (error) { throw authUnavailable(error, 'WhatsApp delivery could not be confirmed. Try again later.'); }
  }
}

export const openwaService = new OpenWAService();
