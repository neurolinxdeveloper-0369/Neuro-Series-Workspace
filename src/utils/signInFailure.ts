import type { SignInMethod } from './otpInput';

/** User-facing guidance is static; upstream error text may contain delivery details. */
export function signInFailure(failure: unknown, method: SignInMethod, verify = false) {
  const issue = failure && typeof failure === 'object' ? failure as { status?: number; code?: string; retryAfterSeconds?: number } : {};
  const seconds = typeof issue.retryAfterSeconds === 'number' && Number.isFinite(issue.retryAfterSeconds) && issue.retryAfterSeconds > 0
    ? Math.min(3600, Math.ceil(issue.retryAfterSeconds)) : undefined;
  if (issue.status === 429) return { message: verify ? 'Please wait for the verification timer, then try your code again.' : 'Please wait for the resend timer before requesting another code.', invalidCode: false, retryAfterSeconds: seconds || 60 };
  if (verify && issue.status === 400 && issue.code === 'OTP_EXPIRED') return { message: 'This code has expired. Resend a new code when the timer ends.', invalidCode: true };
  if (verify && issue.status === 400 && issue.code === 'OTP_ATTEMPTS_EXHAUSTED') return { message: 'Too many incorrect codes. Resend a new code when the timer ends.', invalidCode: true };
  if (verify && issue.status === 400 && issue.code === 'OTP_INVALID') return { message: 'That code is not valid. Check the newest code and try again.', invalidCode: true };
  if (verify && [400, 401].includes(issue.status || 0)) return { message: 'That code is invalid or has expired. Use the newest code, or resend a new one when the timer ends.', invalidCode: true };
  if (issue.status === 503 && issue.code === 'AUTH_DELIVERY_UNAVAILABLE') return { message: `We could not confirm sending your code ${method === 'email' ? 'by email' : 'via WhatsApp'}. Wait for the resend timer, then try again or choose another sign-in method.`, invalidCode: false, retryAfterSeconds: seconds || 60 };
  if (typeof issue.status === 'number' && issue.status >= 500) return { message: 'Sign-in is temporarily unavailable. Try again later or choose another sign-in method.', invalidCode: false };
  if (!verify && issue.status === 400) return { message: method === 'email' ? 'Check your email address and try again.' : 'Check your WhatsApp number, including the country code, and try again.', invalidCode: false };
  if (issue.status === 403) return { message: 'This sign-in could not be completed. Try again or choose another sign-in method.', invalidCode: false };
  return { message: 'Could not reach sign-in. Check your internet connection and try again.', invalidCode: false };
}
