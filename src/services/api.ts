import { Capacitor } from '@capacitor/core';
import { sessionStore } from './sessionStore';

/**
 * Strict Production API Client
 * - Enforces HTTPS and blocks accidental localhost calls in production
 * - Automatically routes to https://neurolinx.in/neuro-series/api on native mobile (APK/IPA)
 * - Enforces strict security headers and bearer token authentication
 * - Handles error normalization and request timeouts
 */

const getApiBaseUrl = (): string => {
  const envUrl = import.meta.env.VITE_API_BASE_URL;
  if (envUrl && !envUrl.startsWith('/')) {
    return envUrl.replace(/\/+$/, '');
  }

  // When running inside Capacitor native mobile container (Android/iOS)
  if (typeof window !== 'undefined') {
    const isNative = Capacitor.isNativePlatform() || 
      window.location.protocol === 'capacitor:' || 
      (window.location.hostname === 'localhost' && !import.meta.env.DEV);
    if (isNative) {
      return 'https://neurolinx.in/neuro-series/api';
    }
  }

  if (import.meta.env.DEV) {
    return 'http://localhost:3056/api';
  }

  const basePath = (import.meta.env.BASE_URL || '/neuro-series/').replace(/\/+$/, '');
  return `${basePath}/api`;
};

export const API_BASE_URL = getApiBaseUrl();

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
  params?: Record<string, string | number | boolean | undefined>;
  /** Only an explicit old-token logout is allowed to outlive its local session. */
  sessionBound?: boolean;
}

export class ApiSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiSecurityError';
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly code?: string;
  constructor(message: string, status: number, retryAfterSeconds?: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.code = code;
  }
}

export class SessionChangedError extends Error {
  constructor() { super('The signed-in session changed. Reopen this screen to continue.'); this.name = 'SessionChangedError'; }
}

function parseRetryAfterSeconds(bodyValue: unknown, header: string | null): number | undefined {
  if (typeof bodyValue === 'number' && Number.isFinite(bodyValue) && bodyValue > 0) return Math.min(3600, Math.ceil(bodyValue));
  const value = header?.trim();
  const seconds = value && /^\d+$/.test(value) ? Number(value)
    : value ? Math.ceil((Date.parse(value) - Date.now()) / 1000) : undefined;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.min(3600, Math.ceil(seconds)) : undefined;
}

/**
 * Validates target URL against strict production security standards.
 * Rejects insecure HTTP and localhost calls when in production (except AP 192.168.4.1).
 */
export const validateEndpointSecurity = (url: string): string => {
  const isProduction = import.meta.env.PROD;
  
  // Resolve relative endpoints to the API base URL
  const fullUrl = (url.startsWith('http://') || url.startsWith('https://'))
    ? url 
    : `${API_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;

  if (isProduction) {
    // Only block localhost if not on native platform or explicitly calling local server
    if (!Capacitor.isNativePlatform() && (fullUrl.includes('localhost:') || fullUrl.includes('127.0.0.1:'))) {
      throw new ApiSecurityError(`[Security Blocked] Insecure localhost API calls are forbidden in production: ${fullUrl}`);
    }
    if (fullUrl.startsWith('http://') && !fullUrl.includes('192.168.4.1')) {
      // Force HTTPS upgrade in production for external links
      return fullUrl.replace('http://', 'https://');
    }
  }

  return fullUrl;
};

/**
 * Executes a secure API request with strict security headers
 */
export async function secureApiCall<T>(endpoint: string, options: ApiRequestOptions = {}): Promise<T> {
  sessionStore.expireIfNeeded();
  const session = sessionStore.getSnapshot();
  const current = () => options.sessionBound === false || sessionStore.isCurrent(session.identity);
  const assertCurrent = () => { sessionStore.expireIfNeeded(); if (!current()) throw new SessionChangedError(); };
  const targetUrl = validateEndpointSecurity(endpoint);
  const timeoutMs = options.timeoutMs ?? 15000;

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const unsubscribe = sessionStore.subscribe(() => { if (!current()) controller.abort(); });

  const secureHeaders = new Headers({
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
  });
  new Headers(options.headers).forEach((value, name) => secureHeaders.set(name, value));
  const requestToken = /^Bearer (.+)$/i.exec(secureHeaders.get('Authorization') || '')?.[1];

  try {
    const response = await fetch(targetUrl, {
      ...options,
      headers: secureHeaders,
      signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
    });
    assertCurrent();

    if (!response.ok) {
      const body = response.headers.get('content-type')?.includes('application/json')
        ? await response.json().catch(() => null)
        : null;
      assertCurrent();
      const detail = typeof body?.error === 'string'
        ? body.error
        : response.status === 404 || response.status >= 500
          ? 'The service is unavailable. Try again shortly.'
          : 'The request could not be completed.';
      const retryAfterSeconds = parseRetryAfterSeconds(body?.retryAfterSeconds, response.headers.get('Retry-After'));
      const code = typeof body?.code === 'string' ? body.code : undefined;
      if (options.sessionBound !== false && requestToken && requestToken === session.token && (response.status === 401 || response.status === 403 && code === 'INVALID_SESSION')) sessionStore.clearSession('invalid', session.identity);
      throw new ApiError(`API Error [${response.status}]: ${detail}`, response.status, retryAfterSeconds, code);
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const result = await response.json(); assertCurrent(); return result as T;
    }
    const result = await response.text(); assertCurrent(); return result as unknown as T;
  } catch (error) {
    if (error instanceof ApiError || error instanceof ApiSecurityError || error instanceof SessionChangedError) throw error;
    assertCurrent();
    if (timedOut || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name) && !options.signal?.aborted)) {
      throw new Error('The request timed out. Check your connection and try again.');
    }
    if (error instanceof TypeError) throw new Error('Could not connect. Check your internet connection and try again.');
    throw error;
  } finally {
    unsubscribe();
    clearTimeout(timeoutId);
  }
}

export const api = {
  get: <T>(url: string, options?: ApiRequestOptions) => secureApiCall<T>(url, { ...options, method: 'GET' }),
  post: <T>(url: string, data?: unknown, options?: ApiRequestOptions) => 
    secureApiCall<T>(url, { ...options, method: 'POST', body: data ? JSON.stringify(data) : undefined }),
  put: <T>(url: string, data?: unknown, options?: ApiRequestOptions) => 
    secureApiCall<T>(url, { ...options, method: 'PUT', body: data ? JSON.stringify(data) : undefined }),
  patch: <T>(url: string, data?: unknown, options?: ApiRequestOptions) => 
    secureApiCall<T>(url, { ...options, method: 'PATCH', body: data ? JSON.stringify(data) : undefined }),
  del: <T>(url: string, options?: ApiRequestOptions) => secureApiCall<T>(url, { ...options, method: 'DELETE' }),
};
