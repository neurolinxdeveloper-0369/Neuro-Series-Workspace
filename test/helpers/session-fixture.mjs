import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const files = ['src/utils/connectionEnvironment.ts', 'src/utils/deviceCache.ts', 'src/services/sessionStore.ts', 'src/services/sessionLifecycle.ts', 'src/services/api.ts', 'src/services/auth.ts', 'src/services/socket.ts'];
const sources = await Promise.all(files.map(async path => {
  const source = await readFile(new URL('../../' + path, import.meta.url), 'utf8');
  return stripTypeScriptTypes(source.replaceAll('import.meta.env', 'fixtureEnv')).replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, '');
}));

export function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { get length() { return values.size; }, key: index => [...values.keys()][index] ?? null, getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); }, entries: () => [...values.entries()] };
}

export function events() {
  const handlers = new Map();
  return { visibilityState: 'visible', addEventListener(type, handler) { if (!handlers.has(type)) handlers.set(type, new Set()); handlers.get(type).add(handler); },
    removeEventListener(type, handler) { handlers.get(type)?.delete(handler); }, dispatch(type) { for (const handler of [...(handlers.get(type) || [])]) handler(); },
    count: () => [...handlers.values()].reduce((sum, value) => sum + value.size, 0) };
}

export function createSessionFixture({ fetch = async () => { throw new Error('Unexpected mock fetch'); }, production = false, now = Date.now(), initial = {}, fakeTimers = false, env = {}, native = false } = {}) {
  let clock = now;
  let fetchImpl = fetch;
  let nextTimer = 0;
  const timers = new Map();
  const sockets = [];
  const localStorage = storage(initial);
  const sessionStorage = storage();
  const windowEvents = events(); const documentEvents = events();
  class Clock extends Date { static now() { return clock; } }
  class MockSocket {
    static CONNECTING = 0; static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(value) { this.sent.push(JSON.parse(value)); }
    open() { this.readyState = 1; this.onopen?.(); }
    receive(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
    close(code = 1000) { this.readyState = 3; this.onclose?.({ code }); }
  }
  const setTimer = fakeTimers ? (handler, delay) => { const timer = { id: ++nextTimer, unref() {} }; timers.set(timer.id, { timer, handler, at: clock + delay }); return timer; } : setTimeout;
  const clearTimer = fakeTimers ? timer => { timers.delete(timer?.id); } : clearTimeout;
  const context = vm.createContext({
    fixtureEnv: { DEV: !production, PROD: production, BASE_URL: '/neuro-series/', ...env }, Capacitor: { isNativePlatform: () => native }, URL,
    window: { ...windowEvents, location: { hostname: 'fixture.example', protocol: 'https:', host: 'fixture.example' } },
    localStorage, sessionStorage, fetch: (...args) => fetchImpl(...args), Headers, AbortController, AbortSignal, Error, TypeError, DOMException,
    Date: Clock, setTimeout: setTimer, clearTimeout: clearTimer, atob, btoa, WebSocket: MockSocket, console: { log() {}, warn() {}, error() {} },
  });
  for (const code of sources) vm.runInContext(code, context);
  vm.runInContext('globalThis.exports = { sessionStore, startSessionLifecycle, authStorage, authApi, realtimeSocket, inspectSessionTombstones: () => [...locallyCleared.entries()], inspectLogoutRetry: () => pendingLogout, client: { secureApiCall, ApiError, ApiSecurityError, SessionChangedError, API_BASE_URL, WEBSOCKET_URL, CLIENT_CONNECTIONS } };', context);
  return { ...context.exports, localStorage, sessionStorage, sockets, windowEvents, documentEvents, setTimer, clearTimer,
    setFetch: value => { fetchImpl = value; }, now: () => clock, setNow: value => { clock = value; },
    jwt: (id, seconds = 3600, jti = '') => [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify({ id: accountId(id), iat: Math.floor(clock / 1000), exp: Math.floor(clock / 1000) + seconds, aud: 'neuro-series-verified-session', ...(jti ? { jti } : {}) })).toString('base64url'), 'A'.repeat(43)].join('.'),
    advance(milliseconds) { clock += milliseconds; let turns = 0; while (true) { const due = [...timers.values()].filter(timer => timer.at <= clock).sort((a, b) => a.at - b.at)[0]; if (!due) break; timers.delete(due.timer.id); due.handler(); if (++turns > 1000) throw new Error('Timer loop'); } },
    timerCount: () => timers.size,
  };
}

const accountId = id => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? id : '00000000-0000-4000-8000-' + Buffer.from(id).toString('hex').padEnd(12, '0').slice(-12);
export const profile = id => ({ id: accountId(id), full_name: id, email: id + '@example.test', phone_number: null, avatar_url: null });
export const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
