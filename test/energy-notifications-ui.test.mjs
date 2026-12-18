import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import * as notificationState from '../src/utils/notificationState.ts';
import * as commandStatus from '../src/utils/commandStatus.ts';

const code = new Map(await Promise.all([
  ['useNotifications', 'hooks'], ['HistoryPanel', 'components'], ['EnergyGraphCard', 'components'], ['NotificationCenter', 'components'],
].map(async ([name, folder]) => [name, (await transformWithOxc(await readFile(new URL('../src/' + folder + '/' + name + (name === 'useNotifications' ? '.ts' : '.tsx'), import.meta.url), 'utf8'), name + '.tsx', { jsx: { runtime: 'classic', pragma: 'fixtureJsx', pragmaFrag: 'fixtureFragment' } })).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '')])));
const settle = async () => { await new Promise(resolve => setImmediate(resolve)); };
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const item = (id, age = 0, extra = {}) => ({ id: String(id), device_name: 'Fixture meter', home_name: 'Fixture home', kind: 'alert', created_at: new Date(Date.now() - age).toISOString(), read: false, ...extra });
class MockApiError extends Error {
  constructor(status) { super('Private backend error'); this.status = status; }
}

function fixture(name, initial = {}, deps = {}) {
  const hooks = [], timers = new Map(), events = new Map(), storage = deps.storage ?? new Map();
  let cursor = 0, effects = [], tree, valid = true, writes = 0, active = true;
  const props = initial;
  const state = { hidden: false };
  const calls = { get: [], post: [], put: [], del: [], alerts: 0, permission: [] };
  const react = {
    useRef(value) { return hooks[cursor++] ||= { current: value }; },
    useState(value) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof value === 'function' ? value() : value; return [hooks[index], next => { writes++; hooks[index] = typeof next === 'function' ? next(hooks[index]) : next; }]; },
    useEffect(effect, dependencies) { const index = cursor++, previous = hooks[index]; if (!previous || !dependencies || dependencies.some((value, i) => value !== previous.dependencies[i])) effects.push(() => { previous?.cleanup?.(); hooks[index] = { dependencies, cleanup: effect() }; }); },
  };
  const addEventListener = (type, handler) => { const set = events.get(type) ?? new Set(); set.add(handler); events.set(type, set); };
  const removeEventListener = (type, handler) => events.get(type)?.delete(handler);
  const context = vm.createContext({ ...react, ...notificationState, ...commandStatus, Date, BigInt, console, ApiError: MockApiError,
    fixtureJsx: (type, attributes, ...children) => { const props = { ...attributes, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) }; return typeof type === 'function' ? type(props) : { type, props }; }, fixtureFragment: 'Fragment',
    Modal: 'Modal', Zap: 'Zap', authStorage: { getSessionIdentity: () => 'fixture-session', isCurrentSession: () => valid },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    window: { setInterval(handler) { const id = timers.size + 1; timers.set(id, handler); return id; }, addEventListener, removeEventListener }, clearInterval: id => timers.delete(id),
    document: { get hidden() { return state.hidden; }, addEventListener, removeEventListener },
    isNativeDevice: !!deps.native,
    NativeApp: { addListener: async (type, handler) => { addEventListener(type, handler); return { remove: () => removeEventListener(type, handler) }; }, getState: () => deps.nativeState ? deps.nativeState() : Promise.resolve({ isActive: active }) },
    deviceFeatures: { notificationPermission: async request => { calls.permission.push(request); return deps.permission ? deps.permission(request) : 'granted'; }, showNotification: async () => { calls.alerts++; } },
    api: {
      get(path) { calls.get.push(path); return deps.get ? deps.get(path) : Promise.resolve({ notifications: [] }); },
      post(path, body) { calls.post.push({ path, body }); return deps.post ? deps.post(path, body) : Promise.resolve({ success: true }); },
      put(path, body) { calls.put.push({ path, body }); return deps.put ? deps.put(path, body) : Promise.resolve({ success: true }); },
      del(path) { calls.del.push(path); return deps.del ? deps.del(path) : Promise.resolve({ success: true, clearedThroughId: null }); },
    },
  });
  vm.runInContext(code.get(name) + '\nglobalThis.Component = ' + name + ';', context);
  function render() { cursor = 0; effects = []; tree = name === 'useNotifications' ? context.Component(props.account) : context.Component(props); const pending = effects; effects = []; pending.forEach(effect => effect()); }
  const nodes = () => { const found = []; const visit = node => { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; if (node.type) found.push(node); visit(node.props?.children); }; visit(tree); return found; };
  const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  render();
  return { render, props, calls, storage, nodes, text: () => text(tree), get value() { return tree; }, writes: () => writes, invalidate() { valid = false; },
    poll: () => [...timers.values()].forEach(callback => callback()),
    event: (name, value) => [...events.get(name) ?? []].forEach(handler => handler(value)),
    background: value => { state.hidden = value; active = !value; [...events.get('appStateChange') ?? []].forEach(handler => handler({ isActive: !value })); },
    unmount: () => hooks.forEach(hook => hook?.cleanup?.()),
  };
}

test('notification snapshots validate BIGINT identity, deduplicate and sort without numeric precision loss', () => {
  const created_at = new Date().toISOString();
  const rows = notificationState.notificationSnapshot([item('9000000000000000001', 0, { created_at }), item('2', 0, { created_at }), item('2', 0, { created_at })]);
  assert.deepEqual(rows.map(row => row.id), ['9000000000000000001', '2']);
  for (const id of ['x', '0', '9223372036854775808']) assert.throws(() => notificationState.notificationSnapshot([item(id)]));
  assert.equal(notificationState.notificationAdvance([item(2)], 5n).latest, 5n);
  assert.equal(notificationState.notificationAdvance([], 5n).latest, 5n);
  assert.equal(notificationState.notificationAdvance([item(6, 3600000)], 5n).hasRecentUnread, false);
  assert.equal(notificationState.notificationAdvance([item(6, -60000)], 5n).hasRecentUnread, false);
});

test('delayed relay events keep recorded-time order across midnight while notification identity still advances', () => {
  const rows = notificationState.notificationSnapshot([
    item('2', 0, { created_at: '2026-12-14T18:29:59Z' }),
    item('1', 0, { created_at: '2026-12-14T18:30:02Z' }),
    item('9000000000000000001', 0, { created_at: '2026-12-14T18:29:59Z' }),
  ]);
  assert.deepEqual(rows.map(row => row.id), ['1', '9000000000000000001', '2']);
  assert.equal(notificationState.notificationAdvance(rows, 0n).latest, 9000000000000000001n);
});

test('mark all as read remains available when this entire page is read but older records may be unread', async () => {
  let marked = 0;
  const f = fixture('NotificationCenter', { notifications: { items: Array.from({ length: 50 }, (_, index) => item(index + 2, 0, { read: true })), markingRead: [], permission: 'granted', enabled: true, scopeKey: 'session-a', markAllRead: async () => { marked++; } }, onClose() {} });
  const action = f.nodes().find(node => node.type === 'button' && node.props.children === 'Mark all as read');
  assert.equal(action.props.disabled, false);
  action.props.onClick(); await settle(); assert.equal(marked, 1); f.unmount();
});

test('notification loads explicitly opt into relay events on initial, polling, manual and resume refreshes', async () => {
  const relay = item(1, 0, { kind: 'relay', event_source: 'APP', relay: 1, state: true });
  const f = fixture('useNotifications', { account: 'a' }, { get: async path => ({ notifications: path === '/notifications?include=relay' ? [relay] : [] }) });
  await settle(); f.render(); assert.equal(f.value.items[0]?.kind, 'relay');
  f.poll(); await settle(); f.render();
  f.value.refresh(); f.render(); await settle(); f.render();
  f.event('focus'); f.render(); await settle(); f.render();
  assert.equal(f.calls.get.length, 4);
  assert.ok(f.calls.get.every(path => path === '/notifications?include=relay'));
  assert.equal(f.value.items[0]?.event_source, 'APP'); f.unmount();
});

test('foreground updates remain in-app; background new events alert once, not on older/replayed/empty snapshots', async () => {
  let snapshot = [item(1)]; const storage = new Map([['neuro_system_alerts:a', 'on']]);
  const f = fixture('useNotifications', { account: 'a' }, { storage, get: async () => ({ notifications: snapshot }) });
  await settle(); f.render(); assert.equal(f.value.items.length, 1); assert.equal(f.calls.alerts, 0);
  snapshot = [item(2)]; f.poll(); await settle(); f.render(); assert.equal(f.calls.alerts, 0);
  f.background(true); snapshot = [item(3)]; f.poll(); await settle(); f.render(); assert.equal(f.calls.alerts, 1);
  for (const next of [[item(1)], [], [item(3)], [item(4, 3600000)], [item(5, -60000)]]) { snapshot = next; f.poll(); await settle(); f.render(); }
  assert.equal(f.calls.alerts, 1); assert.equal(storage.get('neuro_notification_seen:a'), '5'); f.unmount();
  const reopened = fixture('useNotifications', { account: 'a' }, { storage, get: async () => ({ notifications: [item(3)] }) });
  reopened.background(true); await settle(); reopened.render(); assert.equal(reopened.calls.alerts, 0); reopened.unmount();
});

test('native foreground suppresses local alerts and resume refreshes permission and the in-app list', async () => {
  let snapshot = [item(1)]; const storage = new Map([['neuro_system_alerts:a', 'on']]);
  const f = fixture('useNotifications', { account: 'a' }, { native: true, storage, get: async () => ({ notifications: snapshot }) });
  await settle(); f.render(); snapshot = [item(2)]; f.poll(); await settle(); f.render(); assert.equal(f.calls.alerts, 0);
  f.background(true); snapshot = [item(3)]; f.poll(); await settle(); f.render(); assert.equal(f.calls.alerts, 1);
  const permissions = f.calls.permission.length; f.background(false); f.render(); await settle(); f.render();
  assert.ok(f.calls.permission.length > permissions); assert.equal(f.calls.alerts, 1); f.unmount();
});

test('disabling alerts supersedes an outstanding permission request and repeated enabling asks only once', async () => {
  const pending = deferred(); const f = fixture('useNotifications', { account: 'a' }, { permission: request => request ? pending.promise : Promise.resolve('prompt') });
  await settle(); f.render(); const first = f.value.setSystemEnabled(true), second = f.value.setSystemEnabled(true);
  f.value.setSystemEnabled(false); pending.resolve('granted'); await Promise.all([first, second]); f.render();
  assert.equal(f.value.enabled, false); assert.equal(f.storage.get('neuro_system_alerts:a'), 'off'); assert.equal(f.calls.permission.filter(Boolean).length, 1); f.unmount();
});
test('account A → B → A does not revive an old permission request or block the new account', async () => {
  const pending = deferred(); let requests = 0;
  const f = fixture('useNotifications', { account: 'a' }, { permission: request => request && ++requests === 1 ? pending.promise : Promise.resolve('granted') });
  const old = f.value.setSystemEnabled(true); f.props.account = 'b'; f.render(); await f.value.setSystemEnabled(true); f.render();
  assert.equal(f.storage.get('neuro_system_alerts:b'), 'on'); f.props.account = 'a'; f.render();
  pending.resolve('granted'); await old; f.render(); assert.notEqual(f.storage.get('neuro_system_alerts:a'), 'on'); f.unmount();
});
test('a delayed native getState response cannot overwrite a newer background lifecycle event', async () => {
  const state = deferred(); let snapshot = [item(1)];
  const f = fixture('useNotifications', { account: 'a' }, { native: true, nativeState: () => state.promise, storage: new Map([['neuro_system_alerts:a', 'on']]), get: async () => ({ notifications: snapshot }) });
  await settle(); f.render(); f.background(true); state.resolve({ isActive: true }); await settle();
  snapshot = [item(2)]; f.poll(); await settle(); f.render(); assert.equal(f.calls.alerts, 1); f.unmount();
});

test('late loads and permission completions cannot write or alert after logout', async () => {
  const load = deferred(), permission = deferred(); const f = fixture('useNotifications', { account: 'a' }, { get: () => load.promise, permission: request => request ? permission.promise : Promise.resolve('prompt') });
  const enable = f.value.setSystemEnabled(true); f.invalidate(); const writes = f.writes();
  load.resolve({ notifications: [item(1)] }); permission.resolve('granted'); await enable; await settle();
  assert.equal(f.writes(), writes); assert.equal(f.storage.size, 0); assert.equal(f.calls.alerts, 0); f.unmount();
});

test('mark-read double taps coalesce; failed acknowledgement preserves unread state and reports failure', async () => {
  const pending = deferred(); const f = fixture('useNotifications', { account: 'a' }, { get: async () => ({ notifications: [item(1)] }), post: () => pending.promise });
  await settle(); f.render(); const first = f.value.markRead(['1']), second = f.value.markRead(['1']);
  assert.equal(f.calls.post.length, 1); pending.resolve({ success: false }); await Promise.all([first, second]); f.render();
  assert.equal(f.value.items[0].read, false); assert.match(f.value.error, /Could not mark/); assert.equal(f.value.markingRead.length, 0); f.unmount();
});

test('a failed refresh preserves previous notification rows and labels their staleness', async () => {
  let fail = false; const f = fixture('useNotifications', { account: 'a' }, { get: async () => { if (fail) throw Error('private backend detail'); return { notifications: [item(1)] }; } });
  await settle(); f.render(); fail = true; f.poll(); await settle(); f.render();
  assert.equal(f.value.items.length, 1); assert.match(f.value.error, /out of date/); assert.doesNotMatch(f.value.error, /private backend/); f.unmount();
});
test('a stale refresh cannot revert a successfully acknowledged mark-read', async () => {
  const f = fixture('useNotifications', { account: 'a' }, { get: async () => ({ notifications: [item(1)] }) });
  await settle(); f.render(); await f.value.markRead(['1']); f.render(); await settle(); f.render();
  assert.equal(f.value.items[0].read, true); assert.equal(f.value.unread, 0); f.unmount();
});

test('relay notifications validate the reported source, switch number and boolean state while preserving legacy records', () => {
  const relay = item(1, 0, { kind: 'relay', event_source: 'TOUCH', relay: 1, state: false });
  for (const source of ['TOUCH', 'RELAY_IR', 'TOUCH_IR', 'APP', 'BOOT', 'OTHER']) {
    assert.equal(notificationState.notificationSnapshot([{ ...relay, event_source: source }])[0].event_source, source);
  }
  for (const invalid of [{ event_source: 'VOICE' }, { event_source: null }, { relay: 0 }, { relay: 13 }, { relay: 1.5 }, { state: 'OFF' }, { state: null }]) {
    assert.throws(() => notificationState.notificationSnapshot([{ ...relay, ...invalid }]));
  }
  assert.equal(notificationState.notificationSnapshot([item(2, 0, { event_source: null, relay: null, state: null })]).length, 1);
});

test('notification center labels every reported source without inferring a voice assistant', () => {
  const sources = ['TOUCH', 'RELAY_IR', 'TOUCH_IR', 'APP', 'BOOT', 'OTHER'];
  const f = fixture('NotificationCenter', { notifications: { items: sources.map((event_source, index) => item(index + 1, 0, { kind: 'relay', event_source, relay: index + 1, state: index % 2 === 0 })), permission: 'granted', enabled: true, markingRead: [], scopeKey: 'session-a' }, onClose() {} });
  for (const source of ['Touch panel', 'Relay IR remote', 'Touch IR remote', 'App or connected service', 'Device startup', 'Other device source']) assert.match(f.text(), new RegExp(source));
  assert.match(f.text(), /reported switch 1 ON/); assert.match(f.text(), /reported switch 2 OFF/);
  assert.doesNotMatch(f.text(), /Alexa|voice assistant|Google Assistant/i); f.unmount();
});

test('mark all read calls the server action once, keeps logs and acknowledges only the returned cutoff', async () => {
  const pending = deferred();
  const f = fixture('useNotifications', { account: 'a' }, { get: async () => ({ notifications: [item(2), item(1)] }), post: () => pending.promise });
  await settle(); f.render(); const first = f.value.markAllRead(), second = f.value.markAllRead(); f.render();
  assert.equal(f.value.markingAllRead, true); assert.equal(f.calls.post.length, 1); assert.equal(f.calls.post[0].path, '/notifications/read-all');
  pending.resolve({ success: true, readThroughId: '1' }); await Promise.all([first, second]); f.render(); await settle(); f.render();
  assert.equal(f.value.items.length, 2); assert.equal(f.value.items.find(row => row.id === '1').read, true); assert.equal(f.value.items.find(row => row.id === '2').read, false);
  assert.equal(f.calls.del.length, 0); assert.equal(f.value.markingAllRead, false); f.unmount();
});

test('a failed or invalid bulk acknowledgement preserves logs and exposes a retryable error', async () => {
  for (const action of ['markAllRead', 'clearAll']) {
    for (const response of [{ success: false }, { success: true }]) {
      const f = fixture('useNotifications', { account: 'a' }, { get: async () => ({ notifications: [item(1)] }), post: async () => response, del: async () => response });
      await settle(); f.render(); await f.value[action](); f.render();
      assert.equal(f.value.items.length, 1); assert.equal(f.value.items[0].read, false); assert.match(f.value.error, /Could not.*Try again/);
      assert.equal(f.value.markingAllRead, false); assert.equal(f.value.clearing, false); f.unmount();
    }
  }
});

test('unsupported bulk routes explain the server update while denied actions preserve their generic failure', async () => {
  for (const action of ['markAllRead', 'clearAll']) {
    for (const status of [403, 404, 405]) {
      const pending = deferred();
      const f = fixture('useNotifications', { account: 'a' }, {
        get: async () => ({ notifications: [item(2, 0, { read: true }), item(1)] }),
        post: () => pending.promise, del: () => pending.promise,
      });
      await settle(); f.render();
      const work = f.value[action](); f.render();
      assert.equal(f.value.items.length, 2); assert.equal(f.value.items.find(row => row.id === '1').read, false);
      pending.reject(new MockApiError(status));
      const result = await work; f.render();
      if (action === 'clearAll') assert.equal(result, false);
      assert.equal(f.value.items.length, 2); assert.equal(f.value.items.find(row => row.id === '1').read, false);
      assert.equal(f.value.items.find(row => row.id === '2').read, true); assert.equal(f.value.notice, '');
      assert.equal(f.value.markingAllRead, false); assert.equal(f.value.clearing, false);
      assert.equal(f.calls.post.length, action === 'markAllRead' ? 1 : 0);
      assert.equal(f.calls.del.length, action === 'clearAll' ? 1 : 0);
      if (action === 'markAllRead') assert.equal(f.calls.post[0].path, '/notifications/read-all');
      else assert.equal(f.calls.del[0], '/notifications');
      if (status === 403) { assert.match(f.value.error, /Could not.*Try again/); assert.doesNotMatch(f.value.error, /server update/i); }
      else assert.match(f.value.error, /Server update required.*Contact support.*notification service/);
      assert.doesNotMatch(f.value.error, /Private backend/); f.unmount();
    }
  }
});

test('clear all uses the server cutoff and a late GET cannot resurrect cleared activity', async () => {
  const late = deferred(), next = deferred(), clearing = deferred(); let gets = 0;
  const f = fixture('useNotifications', { account: 'a' }, { get: () => ++gets === 1 ? Promise.resolve({ notifications: [item(1)] }) : gets === 2 ? late.promise : next.promise, del: () => clearing.promise });
  await settle(); f.render(); f.poll(); const first = f.value.clearAll(), second = f.value.clearAll(); f.render();
  assert.equal(f.value.clearing, true); assert.equal(f.calls.del.length, 1); assert.equal(f.calls.del[0], '/notifications');
  clearing.resolve({ success: true, clearedThroughId: '1' }); assert.equal(await first, true); assert.equal(await second, false); f.render();
  assert.equal(f.value.items.length, 0); assert.match(f.value.notice, /cleared for your account/);
  late.resolve({ notifications: [item(1)] }); await settle(); f.render(); assert.equal(f.value.items.length, 0);
  next.resolve({ notifications: [item(2)] }); await settle(); f.render(); assert.equal(f.value.items[0].id, '2'); f.unmount();
});

test('bulk actions cannot overlap reads and their late completions cannot affect another account or session', async () => {
  for (const action of ['markAllRead', 'clearAll']) {
    const pending = deferred();
    const f = fixture('useNotifications', { account: 'a' }, { get: async () => ({ notifications: [item(1)] }), post: () => pending.promise, del: () => pending.promise });
    await settle(); f.render(); const work = f.value[action](); await f.value.markRead(['1']); await f.value[action === 'clearAll' ? 'markAllRead' : 'clearAll']();
    assert.equal(f.calls.post.length + f.calls.del.length, 1);
    f.props.account = 'b'; f.render(); assert.equal(f.value.items.length, 0); await settle(); f.render();
    f.props.account = 'a'; f.render(); await settle(); f.render();
    pending.resolve({ success: true, readThroughId: '1', clearedThroughId: '1' }); await work; f.render();
    assert.equal(f.value.items.length, 1); assert.equal(f.value.items[0].read, false); assert.equal(f.value.notice, '');
    f.invalidate(); f.render(); assert.equal(f.value.items.length, 0); const writes = f.writes(); await f.value[action](); assert.equal(f.writes(), writes); f.unmount();
  }
});

test('clear log requires an explicit confirmation, can be canceled, and cannot carry across account scope', async () => {
  let clears = 0;
  const props = { notifications: { items: [item(1)], markingRead: [], permission: 'granted', enabled: true, scopeKey: 'session-a:0', clearAll: async () => { clears++; return true; } }, onClose() {} };
  const f = fixture('NotificationCenter', props);
  const button = label => f.nodes().find(node => node.type === 'button' && node.props.children === label);
  button('Clear all logs').props.onClick(); f.render(); assert.equal(clears, 0); assert.match(f.text(), /including older entries.*Other members keep.*cannot be undone/);
  button('Keep logs').props.onClick(); f.render(); assert.equal(button('Clear my notification log'), undefined);
  button('Clear all logs').props.onClick(); f.render(); props.notifications.scopeKey = 'session-a:1'; f.render(); assert.equal(button('Clear my notification log'), undefined);
  button('Clear all logs').props.onClick(); f.render(); button('Clear my notification log').props.onClick(); await settle(); f.render(); assert.equal(clears, 1); assert.equal(button('Clear my notification log'), undefined); f.unmount();
});

test('history changes hide previous device records synchronously and reject late old responses', async () => {
  const late = deferred();
  const f = fixture('HistoryPanel', { kind: 'device', id: 'a', canManage: true, refreshRevision: 0, onClose() {} }, { get: async path => {
    if (path.includes('/b/')) return late.promise;
    return { entries: [{ id: '1', channel: 1, target: true, outcome: 'reported', device: 'Private A', observed_at: new Date().toISOString() }] };
  } });
  await settle(); f.render(); assert.match(f.text(), /Private A/); f.props.id = 'b'; f.render(); assert.doesNotMatch(f.text(), /Private A/);
  f.props.id = 'c'; f.render(); await settle(); f.render(); late.resolve({ entries: [{ id: '2', channel: 2, target: true, outcome: 'reported', device: 'Old B' }] }); await settle(); f.render();
  assert.doesNotMatch(f.text(), /Old B/); f.unmount();
});

test('actual device history separates broker delivery from reported state and treats legacy failure/unknown status conservatively',async()=>{
  // History is sorted newest first; use a defined order rather than the speed of Date calls.
  const newest = Date.parse('2026-12-04T12:00:00Z');
  const entries=['sent','observed','failed','unexpected'].map((outcome,index)=>({id:String(index),channel:index+1,target:true,outcome,device:'History '+index,created_at:new Date(newest-index*1000).toISOString()}));
  const f=fixture('HistoryPanel',{kind:'device',id:'fixture',canManage:true,refreshRevision:0,onClose(){}},{get:async()=>({entries})});
  await settle();f.render();const rows=f.nodes().filter(node=>node.type==='li');
  const content=node=>Array.isArray(node)?node.map(content).join(' '):node&&typeof node==='object'?content(node.props?.children):typeof node==='string'||typeof node==='number'?String(node):'';
  assert.match(content(rows[0]),/Request sent/);assert.doesNotMatch(content(rows[0]),/Device reported/);
  assert.match(content(rows[1]),/Device reported/);assert.match(content(rows[2]),/Unconfirmed/);assert.match(content(rows[3]),/Unconfirmed/);
  assert.doesNotMatch(f.text(),/successfully|physically confirmed/i);f.unmount();
});

test('energy history distinguishes meter report time and receipt-time limitations; threshold draft survives refresh', async () => {
  const response = { periods: [{ period: '2026-12-04', kwh: 0.5 }], watts: 100, lastReportedAt: '2026-01-01T00:00:00Z', sourceTimeVerified: false };
  const f = fixture('HistoryPanel', { kind: 'energy', id: 'meter', canManage: true, refreshRevision: 0, onClose() {} }, { get: async () => response });
  await settle(); f.render(); assert.match(f.text(), /Receipt time/); assert.match(f.text(), /Gaps are not estimated/);
  f.nodes().find(node => node.type === 'input').props.onChange({ target: { value: '250' } }); f.render();
  f.props.refreshRevision++; f.render(); await settle(); f.render(); assert.equal(f.nodes().find(node => node.type === 'input').props.value, '250'); f.unmount();
});

test('threshold saves coalesce and cannot update a later device or a closed session', async () => {
  const pending = deferred(); const f = fixture('HistoryPanel', { kind: 'energy', id: 'a', canManage: true, refreshRevision: 0, onClose() {} }, { get: async () => ({ periods: [], watts: 100 }), put: () => pending.promise });
  await settle(); f.render(); const submit = f.nodes().find(node => node.type === 'form').props.onSubmit;
  const event = { preventDefault() {} }; const first = submit(event), second = submit(event); assert.equal(f.calls.put.length, 1);
  f.props.id = 'b'; f.render(); await settle(); f.render(); pending.resolve({ success: true }); await Promise.all([first, second]); f.render(); assert.doesNotMatch(f.text(), /Threshold saved/);
  f.invalidate(); const writes = f.writes(); await f.nodes().find(node => node.type === 'form').props.onSubmit(event); assert.equal(f.writes(), writes); f.unmount();
});
test('an old threshold save cannot revive after A → B → A or unlock a newer save', async () => {
  const old = deferred(), next = deferred(); let calls = 0;
  const f = fixture('HistoryPanel', { kind: 'energy', id: 'a', canManage: true, refreshRevision: 0, onClose() {} }, { get: async () => ({ periods: [], watts: 100 }), put: () => ++calls === 1 ? old.promise : next.promise });
  await settle(); f.render(); const previous = f.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  f.props.id = 'b'; f.render(); await settle(); f.render(); f.props.id = 'a'; f.render(); await settle(); f.render();
  const latest = f.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); assert.equal(calls, 2);
  old.resolve({ success: true }); await previous; f.render(); assert.doesNotMatch(f.text(), /Threshold saved/);
  f.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); assert.equal(calls, 2);
  next.resolve({ success: true }); await latest; f.render(); assert.match(f.text(), /Threshold saved/); f.unmount();
});

test('energy card defaults to an honest empty state and only renders supplied finite historical data', () => {
  const empty = fixture('EnergyGraphCard'); assert.match(empty.text(), /No recorded energy data/); assert.doesNotMatch(empty.text(), /SOLAR|BATTERY|1.42|Quantum|96%/);
  const f = fixture('EnergyGraphCard', { periods: [{ period: 'Real period', kwh: 2.5 }, { period: 'Invalid', kwh: Infinity }] });
  assert.match(f.text(), /Real period/); assert.match(f.text(), /2.5\s+kWh/); assert.doesNotMatch(f.text(), /Invalid/);
});

test('energy gaps remain distinct from a measured zero in actual history and overview renders', async () => {
  const response={periods:[{period:'Gap day',kwh:0,unallocatedKwh:1.5,gaps:2,allocatedSamples:0},{period:'Measured zero',kwh:0,gaps:0,allocatedSamples:1}],
    watts:100,measuredAt:'2026-12-04T00:00:00Z',sourceTimeVerified:true,gaps:[{startAt:'2026-12-03T18:29:59Z',endAt:'2026-12-03T18:30:01Z',kwh:1.5,reason:'cross_day_interval'}]};
  const history=fixture('HistoryPanel',{kind:'energy',id:'meter',onClose(){}},{get:async()=>response});
  await settle();history.render();assert.match(history.text(),/No allocated interval/);assert.match(history.text(),/1\.5.*unallocated|unallocated.*1\.5/i);
  assert.match(history.text(),/midnight in IST/);assert.match(history.text(),/Measured zero/);assert.match(history.text(),/0\s+kWh/);history.unmount();
  const card=fixture('EnergyGraphCard',{periods:response.periods});assert.match(card.text(),/No allocated interval/);assert.match(card.text(),/1\.5/);
});

test('device activity groups dates in IST, puts reported state first, and keeps troubleshooting expandable',async()=>{
  const f=fixture('HistoryPanel',{kind:'device',id:'fixture',canManage:false,refreshRevision:0,onClose(){}},{get:async()=>({entries:[
    {id:'a',channel:1,target:false,outcome:'observed',device:'Lamp',created_at:'2026-12-03T18:29:00Z',observed_at:'2026-12-03T18:30:01Z',hardwareId:'fixture-hardware',failure:'History note'},
    {id:'b',channel:2,target:true,outcome:'sent',created_at:'2026-12-03T18:29:00Z'}]})});
  await settle();f.render();assert.match(f.text(),/4 Dec 2026.*IST/);assert.match(f.text(),/3 Dec 2026.*IST/);assert.match(f.text(),/Device reported.*OFF/);
  assert.ok(f.nodes().some(node=>node.type==='summary'&&node.props.children==='Troubleshooting details'));f.unmount();
});
test('routine history filters actual mixed results, identifies failed devices, resets empty matches and never labels broker receipt physical success',async()=>{
  const result=(device,sent,delivery)=>({device,deviceId:device,channel:1,target:'on',sent,delivery});
  const runs=[{id:'mixed',name:'Evening',created_at:'2026-12-04T12:00:00Z',commands:[],results:[result('Panel',true,'broker_accepted'),result('Offline lamp',false,'not_sent')]},
    {id:'sent',name:'Morning',created_at:'2026-12-04T06:00:00Z',commands:[],results:[result('Panel',true,'broker_accepted')]}];
  const f=fixture('HistoryPanel',{kind:'routines',id:'home',canManage:false,refreshRevision:0,onClose(){}},{get:async()=>({runs})});await settle();f.render();assert.match(f.text(),/Partial delivery/);assert.match(f.text(),/Check:\s+Offline lamp/);
  const filter=f.nodes().find(node=>node.type==='select'&&node.props['aria-label']==='Filter routine history by result');filter.props.onChange({target:{value:'partial'}});f.render();assert.match(f.text(),/Evening/);assert.doesNotMatch(f.text(),/Morning/);
  filter.props.onChange({target:{value:'not_sent'}});f.render();assert.match(f.text(),/No runs match/);f.nodes().find(node=>node.type==='button'&&node.props.children==='Reset result filter').props.onClick();f.render();assert.match(f.text(),/Morning/);assert.doesNotMatch(f.text(),/physically confirmed|successfully turned/i);f.unmount();
});
test('energy history exposes units and IST range with no-data days distinct from measured zero',async()=>{
  const f=fixture('HistoryPanel',{kind:'energy',id:'meter',canManage:false,refreshRevision:0,onClose(){}},{get:async()=>({periods:[{period:'2026-12-03',kwh:0,samples:0},{period:'2026-12-04',kwh:0,samples:1}],watts:null})});
  await settle();f.render();assert.match(f.text(),/Energy in kWh/);assert.match(f.text(),/IST \(UTC\+05:30\)/);assert.match(f.text(),/Missing periods are not zero readings/);assert.match(f.text(),/No data/);assert.match(f.text(),/0\s+kWh/);f.unmount();
});
test('energy summary excludes explicit no-data rows, counts measured zero and puts lengthy quality text under Details',async()=>{
  const periods=[{period:'2026-12-02',kwh:0,samples:0},{period:'2026-12-03',kwh:0,samples:1},{period:'2026-12-04',kwh:2.5,samples:4,allocatedSamples:3}];
  const f=fixture('HistoryPanel',{kind:'energy',id:'meter',canManage:false,refreshRevision:0,onClose(){}},{get:async()=>({periods,watts:null})});
  await settle();f.render();assert.match(f.text(),/2\.5 kWh allocated across 2 reported day/);assert.doesNotMatch(f.text(),/3 reported day/);
  const details=f.nodes().find(node=>node.type==='details'&&node.props.children?.some?.(child=>child?.type==='summary'&&child.props.children==='Details about readings'));
  assert.ok(details);assert.equal(details.props.open,undefined);assert.match(JSON.stringify(details),/Physical meter or billing accuracy/);assert.match(f.text(),/No data/);f.unmount();
});
test('known legacy totals remain counted and explicitly unverified rather than being reclassified as missing',async()=>{
  const f=fixture('HistoryPanel',{kind:'energy',id:'meter',canManage:false,refreshRevision:0,onClose(){}},{get:async()=>({periods:[{period:'2026-12-03',kwh:1.25,samples:0,legacyUnverified:true},{period:'2026-12-04',kwh:0.25}],watts:null})});
  await settle();f.render();assert.match(f.text(),/1\.5 kWh allocated across 2 reported day/);assert.match(f.text(),/legacy\/unverified/);f.unmount();
});
