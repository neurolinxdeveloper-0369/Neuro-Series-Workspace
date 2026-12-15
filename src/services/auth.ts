import { api, ApiError } from './api';
import { sessionStore, tokenClaims } from './sessionStore';

export interface UserProfile {
  id: string;
  full_name: string | null;
  email: string | null;
  phone_number: string | null;
  avatar_url: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AuthResponse {
  success: boolean;
  user: UserProfile;
  token: string;
  error?: string;
}

export interface SessionOptions { persistSession?: boolean; }
export interface OtpSendResponse { success: boolean; message: string; delivery?: 'provider_accepted'; phoneNumber?: string; resendAfterSeconds?: number; expiresInSeconds?: number; }

export const GOOGLE_WEB_CLIENT_ID = 
  import.meta.env.VITE_GOOGLE_CLIENT_ID || 
  '600716895881-bjunr7bllqd3ccgmnmfmub46cfu0q8ug.apps.googleusercontent.com';

export const authStorage = {
  getToken: (): string | null => {
    sessionStore.expireIfNeeded();
    return sessionStore.getSnapshot().token;
  },
  getUser: (): UserProfile | null => sessionStore.getSnapshot().user,
  getAccountId: (): string | undefined => {
    const token = sessionStore.getSnapshot().token;
    return token ? tokenClaims(token)?.account : undefined;
  },
  getSessionIdentity: (): string => sessionStore.getSnapshot().identity,
  isCurrentSession: (identity: string): boolean => sessionStore.isCurrent(identity),
  setSession: (token: string, user: UserProfile): void => sessionStore.setSession(token, user),
  clearSession: (): void => { sessionStore.clearSession(); },
  isAuthenticated: (): boolean => !!authStorage.getToken(),
};

let logoutSequence = 0;
let pendingLogout: { id: number; token: string; attempts: number; expiresAt: number; busy: boolean } | null = null;
let logoutTimer: ReturnType<typeof setTimeout> | undefined;
const forgetLogoutToken = () => { pendingLogout = null; if (logoutTimer !== undefined) clearTimeout(logoutTimer); logoutTimer = undefined; };
async function revokeLoggedOutSession(record: NonNullable<typeof pendingLogout>): Promise<boolean> {
  if (record.busy) return false;
  record.busy = true;
  record.attempts++;
  if (pendingLogout?.id === record.id) sessionStore.setLogoutStatus({ state: 'pending', message: 'Local sign-out is complete. Confirming server sign-out…', canRetry: false });
  try {
    const result = await api.post<{ success: boolean }>('/auth/logout', {}, { headers: { Authorization: `Bearer ${record.token}` }, sessionBound: false, timeoutMs: 5000 });
    if (result?.success !== true) throw new Error('Server sign-out could not be confirmed.');
  } catch (error) {
    const alreadyInvalid = error instanceof ApiError && (error.status === 401 || error.status === 403 && error.code === 'INVALID_SESSION');
    if (!alreadyInvalid) {
      if (pendingLogout?.id === record.id) {
        const canRetry = record.attempts < 3 && Date.now() < record.expiresAt;
        if (!canRetry) forgetLogoutToken();
        sessionStore.setLogoutStatus({ state: 'unconfirmed', message: 'Signed out on this device. Server sign-out could not be confirmed; a copied session may remain usable until it expires.', canRetry });
      }
      record.busy = false; return false;
    }
  }
  if (pendingLogout?.id === record.id) {
    forgetLogoutToken();
    sessionStore.setLogoutStatus({ state: 'confirmed', message: 'Signed out on this device and the server.', canRetry: false });
  }
  record.busy = false; return true;
}

export const authApi = {
  // Submit Google token (idToken or accessToken) to backend for verification and Postgres registration
  loginWithGoogle: async (payload: { idToken?: string; accessToken?: string } | string, options: SessionOptions = {}): Promise<AuthResponse> => {
    const identity = authStorage.getSessionIdentity();
    const body = typeof payload === 'string' ? { idToken: payload } : payload;
    const response = await api.post<AuthResponse>('/auth/google', body);
    if (authStorage.isCurrentSession(identity) && options.persistSession !== false && response.success && response.token && response.user) {
      authStorage.setSession(response.token, response.user);
    }
    return response;
  },

  // Request 6-digit verification code to email
  sendEmailOtp: async (email: string): Promise<OtpSendResponse> => {
    return api.post<OtpSendResponse>('/auth/send-otp', { email });
  },

  // Verify email OTP and authenticate
  verifyEmailOtp: async (email: string, otp: string, fullName?: string, options: SessionOptions = {}): Promise<AuthResponse> => {
    const identity = authStorage.getSessionIdentity();
    const response = await api.post<AuthResponse>('/auth/verify-otp', { email, otp, fullName });
    if (authStorage.isCurrentSession(identity) && options.persistSession !== false && response.success === true && response.token && response.user) {
      authStorage.setSession(response.token, response.user);
    }
    return response;
  },

  // Request 6-digit verification code to WhatsApp via OpenWA Gateway
  sendWhatsAppOtp: async (phoneNumber: string): Promise<OtpSendResponse> => {
    return api.post<OtpSendResponse>('/auth/whatsapp/send-otp', { phoneNumber });
  },

  // Verify WhatsApp OTP and authenticate
  verifyWhatsAppOtp: async (phoneNumber: string, otp: string, fullName?: string, options: SessionOptions = {}): Promise<AuthResponse> => {
    const identity = authStorage.getSessionIdentity();
    const response = await api.post<AuthResponse>('/auth/whatsapp/verify-otp', { phoneNumber, otp, fullName });
    if (authStorage.isCurrentSession(identity) && options.persistSession !== false && response.success === true && response.token && response.user) {
      authStorage.setSession(response.token, response.user);
    }
    return response;
  },

  // Get current user profile with JWT token
  getProfile: async (): Promise<UserProfile | null> => {
    const identity = authStorage.getSessionIdentity();
    const token = authStorage.getToken();
    if (!token || !authStorage.isCurrentSession(identity)) return null;
    const profileAtStart = sessionStore.getSnapshot().user;
    try {
      const response = await api.get<{ success: boolean; user: UserProfile }>('/auth/me');
      if (!authStorage.isCurrentSession(identity)) return null;
      if (response.success && response.user) {
        // A confirmed name edit (or another completed refresh) in this session
        // is newer than the snapshot on which this GET began.
        const currentProfile = sessionStore.getSnapshot().user;
        if (currentProfile !== profileAtStart) return currentProfile;
        if (sessionStore.updateProfile(response.user, identity)) return response.user;
      }
      return null;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403 && error.code === 'INVALID_SESSION')) sessionStore.clearSession('invalid', identity);
      return null;
    }
  },

  logout: async (): Promise<boolean> => {
    const token = authStorage.getToken();
    const identity = authStorage.getSessionIdentity();
    sessionStore.clearSession('signed-out', identity);
    if (!token) return true;
    forgetLogoutToken();
    const record = { id: ++logoutSequence, token, attempts: 0, expiresAt: Date.now() + 5 * 60 * 1000, busy: false };
    pendingLogout = record;
    logoutTimer = setTimeout(() => {
      if (pendingLogout?.id !== record.id) return;
      forgetLogoutToken();
      sessionStore.setLogoutStatus({ state: 'unconfirmed', message: 'Signed out on this device. Server sign-out was not confirmed. The local retry has expired.', canRetry: false });
    }, 5 * 60 * 1000);
    if (typeof logoutTimer === 'object') logoutTimer.unref?.();
    return revokeLoggedOutSession(record);
  },
  retryLogout: async (): Promise<boolean> => {
    const record = pendingLogout;
    if (!record || record.attempts >= 3 || Date.now() >= record.expiresAt) return false;
    return revokeLoggedOutSession(record);
  },
  dismissLogoutStatus: (): void => { forgetLogoutToken(); sessionStore.setLogoutStatus(null); },
};
