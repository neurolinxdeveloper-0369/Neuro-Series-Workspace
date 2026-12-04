export type AppEnvironment = 'production' | 'staging' | 'development';
export interface ConnectionProfile {
  version: 1; environment: AppEnvironment; apiBaseUrl: string; socketUrl: string; mqttHost: string; mqttPort: number;
}
export const PRODUCTION_API_BASE = 'https://neurolinx.in/neuro-series/api';
const productionConnectionHosts = new Set(['neurolinx.in', 'www.neurolinx.in', 'api.neurolinx.in']);
const localConnectionHosts = new Set(['localhost', '127.0.0.1', '[::1]', '10.0.2.2']);
const connectionString = (value: unknown) => typeof value === 'string' ? value.trim() : '';

function canonicalApiBase(raw: string, allowLocalHttp: boolean): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('Use a valid API base.'); }
  if (url.username || url.password || url.search || url.hash || !/^https?:$/.test(url.protocol)
    || (url.protocol !== 'https:' && !(allowLocalHttp && localConnectionHosts.has(url.hostname)))
    || url.hostname.endsWith('.') || !/^(?:\/[A-Za-z0-9_-]+)*\/api\/?$/.test(url.pathname)) throw new Error('Use an HTTPS API base ending in /api.');
  url.pathname = url.pathname.replace(/\/$/, '');
  return url.href.replace(/\/$/, '');
}

export function socketUrlForApi(apiBaseUrl: string): string {
  const url = new URL(apiBaseUrl);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash || !/\/api$/.test(url.pathname)) throw new Error('Invalid API base for telemetry.');
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = url.pathname.slice(0, -4) + '/ws';
  return url.href;
}

/** Native bridge policy and client runtime are built from this same profile. */
export function buildConnectionProfile(env: Record<string, unknown>): ConnectionProfile {
  const name = connectionString(env.VITE_APP_ENV) || (env.DEV === true ? 'development' : 'production');
  if (!['production', 'staging', 'development'].includes(name)) throw new Error('Use a valid VITE_APP_ENV.');
  const environment = name as AppEnvironment;
  const configured = connectionString(env.VITE_API_BASE_URL);
  const absolute = /^https?:\/\//i.test(configured);
  if (configured && !absolute && !/^(?:\/(?!\/)|\.\/)/.test(configured)) throw new Error('Invalid API base.');
  if (environment === 'staging' && !absolute) throw new Error('Staging requires an explicit HTTPS API base.');
  const apiBaseUrl = canonicalApiBase(absolute ? configured : environment === 'production' ? PRODUCTION_API_BASE : 'http://localhost:3056/api', environment === 'development');
  if (environment === 'production' && apiBaseUrl !== PRODUCTION_API_BASE) throw new Error('A non-production native API requires a staging profile.');
  if (environment === 'staging' && localConnectionHosts.has(new URL(apiBaseUrl).hostname)) throw new Error('Staging requires a separate HTTPS API host.');
  if (environment === 'development' && !localConnectionHosts.has(new URL(apiBaseUrl).hostname)) throw new Error('Remote development APIs require a staging profile.');
  if (environment !== 'production' && productionConnectionHosts.has(new URL(apiBaseUrl).hostname)) throw new Error('Non-production profiles cannot use the production API.');
  const mqttHost = (connectionString(env.VITE_MQTT_PUBLIC_HOST) || (environment === 'production' ? 'api.neurolinx.in' : environment === 'development' ? 'localhost' : '')).toLowerCase();
  const mqttPortText = connectionString(env.VITE_MQTT_PUBLIC_PORT) || (environment === 'staging' ? '' : '1887');
  const mqttPort = /^\d+$/.test(mqttPortText) ? Number(mqttPortText) : 0;
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(mqttHost) || !Number.isInteger(mqttPort) || mqttPort < 1 || mqttPort > 65535) throw new Error('Set an explicit valid MQTT host and port for this environment.');
  if (environment !== 'production' && productionConnectionHosts.has(mqttHost)) throw new Error('Non-production profiles cannot provision the production broker.');
  return { version: 1, environment, apiBaseUrl, socketUrl: socketUrlForApi(apiBaseUrl), mqttHost, mqttPort };
}

export function resolveClientConnections(env: Record<string, unknown>, native: boolean, location?: { href?: string; protocol: string; host: string }): ConnectionProfile {
  const profile = buildConnectionProfile(env);
  if (native || !location || env.DEV === true || profile.environment !== 'production') return profile;
  const configured = connectionString(env.VITE_API_BASE_URL);
  if (/^https?:\/\//i.test(configured)) return profile;
  const current = location.href || `${location.protocol}//${location.host}/`;
  const builtBase = connectionString(env.BASE_URL);
  // Relative asset paths also support native packaging. They cannot establish a
  // web API mount from a nested page such as /neuro-series/OTA/.
  const base = !builtBase || builtBase === './' ? '/neuro-series/' : builtBase;
  const address = configured ? new URL(configured, current) : new URL('api', new URL(base.endsWith('/') ? base : base + '/', current));
  const apiBaseUrl = canonicalApiBase(address.href, localConnectionHosts.has(address.hostname));
  return { ...profile, apiBaseUrl, socketUrl: socketUrlForApi(apiBaseUrl) };
}

/** Bearers may go only to the configured API origin and path, never to pairing HTTP. */
export function resolveApiEndpoint(endpoint: string, apiBaseUrl: string): string {
  if (typeof endpoint !== 'string' || !endpoint.trim()) throw new Error('Use an API endpoint.');
  const base = new URL(apiBaseUrl);
  const value = endpoint.trim();
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//');
  const target = new URL(absolute ? value : value.replace(/^\//, ''), base.href + '/');
  if (target.origin !== base.origin || target.username || target.password || target.hash
    || !(target.pathname === base.pathname || target.pathname.startsWith(base.pathname + '/'))
    || /%(?:2f|5c)/i.test(target.pathname) || value.includes('\\')) throw new Error('API requests must stay within the configured API.');
  return target.href;
}

export function pairingMatchesEnvironment(config: { mqttHost: string; mqttPort: number; environment?: string; apiBaseUrl?: string }, profile: ConnectionProfile): boolean {
  if (config.mqttHost.toLowerCase() !== profile.mqttHost || config.mqttPort !== profile.mqttPort) return false;
  if (profile.environment !== 'production' && (config.environment !== profile.environment || config.apiBaseUrl !== profile.apiBaseUrl)) return false;
  return (config.environment === undefined || config.environment === profile.environment)
    && (config.apiBaseUrl === undefined || config.apiBaseUrl === profile.apiBaseUrl);
}
