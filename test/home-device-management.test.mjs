import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { storage } from './helpers/session-fixture.mjs';
import { isDeviceOnline } from '../src/utils/deviceFreshness.ts';

const homeSource = await readFile(new URL('../src/services/home.ts', import.meta.url), 'utf8');
const deviceSource = await readFile(new URL('../src/services/device.ts', import.meta.url), 'utf8');

function serviceFixture() {
  const calls = []; let result;
  const localStorage = storage({ neuro_active_home_id: 'home-a' });
  const api = Object.fromEntries(['get', 'put', 'patch', 'del'].map(method => [method, async (...args) => { calls.push({ method, args }); return result; }]));
  const context = vm.createContext({ api, localStorage, window: {}, Capacitor: { isNativePlatform: () => false } });
  for (const source of [homeSource, deviceSource]) vm.runInContext(stripTypeScriptTypes(source).replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, ''), context);
  vm.runInContext('globalThis.result = {homeApi,deviceApi};', context);
  return { ...context.result, calls, localStorage, respond: value => { result = value; } };
}

const home = (id = 'home-a', owner = 'owner') => ({ id, owner_id: owner, name: id === 'home-a' ? 'Main home' : 'Office', property_type: 'House' });
const room = (id = 'room-a', homeId = 'home-a') => ({ id, home_id: homeId, name: 'Living room' });
const device = (id = 'dev-a', homeId = 'home-a') => ({ id, home_id: homeId, device_id: 'hardware-' + id, custom_name: 'Panel ' + id, room_id: null, model_code: 'TP4', is_online: true });

test('home rename sends only its trimmed name and returns the canonical home', async () => {
  const f = serviceFixture(); const saved = { ...home(), name: 'Canonical name' };
  f.respond({ success: true, home: saved });
  assert.equal((await f.homeApi.updateHomeName('home-a', ' New name ')).name, 'Canonical name');
  assert.equal(f.calls[0].method, 'put'); assert.equal(f.calls[0].args[0], '/homes/home-a');
  assert.equal(JSON.stringify(f.calls[0].args[1]), JSON.stringify({ name: 'New name' }));
  for (const name of ['', ' ', 'a'.repeat(101), 'bad\nname']) await assert.rejects(f.homeApi.updateHomeName('home-a', name));
  assert.equal(f.calls.length, 1);
  f.respond({ success: true, home: home('other') }); await assert.rejects(f.homeApi.updateHomeName('home-a', 'New'), /did not confirm/);
});

test('failed and malformed lists never masquerade as an empty home', async () => {
  const f = serviceFixture();
  for (const response of [{ success: false, rooms: [], devices: [] }, { success: true }, { success: true, rooms: {}, devices: {} }]) {
    f.respond(response); await assert.rejects(f.homeApi.getRooms('home-a')); await assert.rejects(f.deviceApi.getDevicesByHome('home-a')); await assert.rejects(f.deviceApi.getDevices());
  }
  f.respond({ success: true, rooms: [room('other', 'other-home')], devices: [device('other', 'other-home')] });
  await assert.rejects(f.homeApi.getRooms('home-a')); await assert.rejects(f.deviceApi.getDevicesByHome('home-a'));
  f.respond({ success: true, rooms: [], devices: [] });
  assert.equal((await f.homeApi.getRooms('home-a')).length, 0); assert.equal((await f.deviceApi.getDevicesByHome('home-a')).length, 0);
});

test('device move uses UUID or null and cannot invent success from an invalid server response', async () => {
  const f = serviceFixture(); const saved = { ...device(), custom_name: 'Server name', room_id: 'room-b' };
  f.respond({ success: true, device: saved });
  assert.equal((await f.deviceApi.updateDetails('dev-a', ' Draft name ', 'room-b')).custom_name, 'Server name');
  assert.equal(JSON.stringify(f.calls[0].args[1]), JSON.stringify({ name: 'Draft name', roomId: 'room-b' }));
  f.respond({ success: true, device: { ...saved, room_id: null } }); await f.deviceApi.updateDetails('dev-a', 'Name', null);
  assert.equal(f.calls[1].args[1].roomId, null);
  for (const response of [{ success: false, device: saved }, { success: true }, { success: true, device: device('other') }, { success: true, device: { custom_name: 'Missing identity', room_id: null } }]) {
    f.respond(response); await assert.rejects(f.deviceApi.updateDetails('dev-a', 'Name', null), /did not confirm/);
  }
});

test('unconfirmed deletion retains active home and throws for either record kind', async () => {
  const f = serviceFixture(); f.respond({ success: false });
  await assert.rejects(f.homeApi.deleteHome('home-a')); await assert.rejects(f.deviceApi.removeDevice('dev-a'));
  assert.equal(f.localStorage.getItem('neuro_active_home_id'), 'home-a');
  f.respond({ success: true }); await assert.rejects(f.homeApi.deleteHome('home-a')); await assert.rejects(f.deviceApi.removeDevice('dev-a'));
  f.respond({ success: true, deleted: { kind: 'home', id: 'other-home' } }); await f.homeApi.deleteHome('other-home');
  assert.equal(f.localStorage.getItem('neuro_active_home_id'), 'home-a');
  f.respond({ success: true, deleted: { kind: 'home', id: 'home-a' } });
  await f.homeApi.deleteHome('home-a'); assert.equal(f.localStorage.getItem('neuro_active_home_id'), null);
});

// Evaluate the actual components with a small hook scheduler and inert JSX trees.
// This exercises async event handlers without a DOM, backend or real device command.
const componentSource = await Promise.all(['DeviceManagement', 'HomeManagementScreen'].map(async name => [name, (await transformWithOxc(await readFile(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8'), name + '.tsx', { jsx: { runtime: 'classic', pragma: 'fixtureJsx', pragmaFrag: 'fixtureFragment' } })).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '')]));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));
class MockApiError extends Error { constructor(message, status) { super(message); this.status = status; } }

function componentFixture(name, props, overrides = {}) {
  let validSession = true; let tree; let cursor = 0; const hooks = []; let effects = [];
  const react = {
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial; return [hooks[index], value => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef(value) { const index = cursor++; return hooks[index] ||= { current: value }; },
    useMemo(compute) { cursor++; return compute(); },
    useEffect(effect, deps) { const index = cursor++; const previous = hooks[index]; if (!previous || !deps || deps.some((value, key) => value !== previous.deps[key])) { effects.push(() => { previous?.cleanup?.(); hooks[index] = { deps, cleanup: effect() }; }); } },
  };
  const jsx = (type, props, ...children) => ({ type, props: { ...props, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } });
  const authStorage = { getSessionIdentity: () => 'fixture-session', isCurrentSession: () => validSession };
  const api = { getRooms: async () => [], getDevicesByHome: async () => [], ...overrides };
  const icons = Object.fromEntries(['ArrowLeft','ArrowUpRight','Check','Cpu','DoorOpen','House','Pencil','Plus','RefreshCw','Search','Trash2'].map(key => [key, key]));
  const context = vm.createContext({ ...react, ...icons, fixtureJsx: jsx, fixtureFragment: 'Fragment', homeApi: api, deviceApi: api, authStorage, ApiError: MockApiError, Modal: 'Modal', isDeviceOnline, ...(name === 'HomeManagementScreen' ? { DeviceManagement: 'DeviceManagement', managementError: error => error.message } : {}), document: { activeElement: null }, HTMLElement: class {}, AbortController, console });
  vm.runInContext(componentSource.find(([key]) => key === name)[1] + (name === 'DeviceManagement' ? '\nglobalThis.TestComponent = DeviceManagementForm;' : '\nglobalThis.TestComponent = HomeManagementScreen;'), context);
  const render = () => { cursor = 0; effects = []; tree = context.TestComponent(props); const pending = effects; effects = []; for (const effect of pending) effect(); return tree; };
  const nodes = () => { const all = []; function visit(node) { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; if (node.type) all.push(node); visit(node.props?.children); } visit(tree); return all; };
  const text = () => { function content(node) { if (Array.isArray(node)) return node.map(content).join(' '); if (node && typeof node === 'object') return content(node.props?.children); return typeof node === 'string' || typeof node === 'number' ? String(node) : ''; } return content(tree); };
  render();
  return { render, nodes, text, invalidate: () => { validSession = false; }, unmount: () => { for (const hook of hooks) hook?.cleanup?.(); } };
}

test('device editor rejects an unavailable room, synchronous double-submit and a late session result', async () => {
  const pending = deferred(); let saves = 0; let changed = 0;
  const props = { device: device(), rooms: [room(), room('foreign', 'other-home')], onSaved: () => changed++, onRemoved() {} };
  const f = componentFixture('DeviceManagement', props, { updateDetails: () => { saves++; return pending.promise; } });
  f.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'foreign' } }); f.render();
  await f.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); assert.equal(saves, 0);
  f.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'room-a' } }); f.render();
  const form = f.nodes().find(node => node.type === 'form'); const first = form.props.onSubmit({ preventDefault() {} }); await form.props.onSubmit({ preventDefault() {} });
  assert.equal(saves, 1); f.invalidate(); pending.resolve({ ...device(), room_id: 'room-a' }); await first;
  assert.equal(changed, 0);
});

test('device editor preserves drafts and removal review on server permission failure', async () => {
  let removed = 0;
  const f = componentFixture('DeviceManagement', { device: device(), rooms: [], onSaved() {}, onRemoved() { removed++; } }, { updateDetails: async () => { throw new MockApiError('API Error [404]: Not found', 404); }, removeDevice: async () => { throw new MockApiError('API Error [409]: An update is still active.', 409); } });
  f.nodes().find(node => node.type === 'input').props.onChange({ target: { value: 'Unsaved new name' } }); f.render();
  await f.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); await settle(); f.render();
  assert.match(f.text(), /no longer have permission/); assert.equal(f.nodes().find(node => node.type === 'input').props.value, 'Unsaved new name');
  f.nodes().find(node => node.type === 'button' && node.props.children === 'Delete device').props.onClick(); f.render();
  const review = f.nodes().find(node => node.type === 'Modal'); assert.ok(review); assert.match(f.text(), /Physical hardware is not reset/);
  assert.equal(f.nodes().filter(node => node.type === 'button' && node.props.children === 'Delete device').at(-1).props.disabled, true);
  f.nodes().filter(node => node.type === 'input').at(-1).props.onChange({ target: { value: device().custom_name } }); f.render();
  f.nodes().filter(node => node.type === 'button' && node.props.children === 'Delete device').at(-1).props.onClick(); await settle(); f.render();
  assert.equal(removed, 0); assert.match(f.text(), /An update is still active/); assert.ok(f.nodes().some(node => node.type === 'Modal'));
});

test('changing homes immediately clears descendants and ignores a slower previous home response', async () => {
  const a = deferred(); const b = deferred();
  const f = componentFixture('HomeManagementScreen', { homes: [home(), home('home-b')], currentUserId: 'owner', onClose() {}, onHomeUpdated() {}, onHomeDeleted() {} }, { getRooms: id => Promise.resolve([room('room-' + id, id)]), getDevicesByHome: id => id === 'home-a' ? a.promise : b.promise });
  f.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'home-b' } }); f.render();
  assert.doesNotMatch(f.text(), /hardware-dev-a/);
  b.resolve([device('dev-b', 'home-b')]); await settle(); f.render(); assert.match(f.text(), /hardware-dev-b/);
  a.resolve([device()]); await settle(); f.render(); assert.doesNotMatch(f.text(), /hardware-dev-a/); assert.match(f.text(), /hardware-dev-b/);
  f.unmount();
});

test('shared homes show accessible data without owner actions and failed loads stay explicit', async () => {
  const props = { homes: [home('home-a', 'someone-else')], currentUserId: 'member', onClose() {}, onHomeUpdated() {}, onHomeDeleted() {} };
  const shared = componentFixture('HomeManagementScreen', props, { getDevicesByHome: async () => [device()] });
  await settle(); shared.render(); assert.match(shared.text(), /hardware-dev-a/); assert.doesNotMatch(shared.text(), /Rename home|Delete home|Manage device/);
  const failed = componentFixture('HomeManagementScreen', { ...props, currentUserId: 'owner' }, { getRooms: async () => { throw new Error('Service temporarily unavailable.'); } });
  await settle(); failed.render(); assert.match(failed.text(), /Service temporarily unavailable/); assert.doesNotMatch(failed.text(), /No registered devices/);
});

test('home deletion requires typed review and keeps the record after an active-update rejection', async () => {
  let removed = 0; let deletes = 0;
  const f = componentFixture('HomeManagementScreen', { homes: [home()], currentUserId: 'owner', onClose() {}, onHomeUpdated() {}, onHomeDeleted() { removed++; } }, { deleteHome: async () => { deletes++; throw new Error('An update is still active.'); } });
  await settle(); f.render();
  const buttonText = node => node.type === 'button' && Array.isArray(node.props.children) && node.props.children.includes('Delete home');
  f.nodes().find(buttonText).props.onClick(); f.render(); assert.match(f.text(), /Physical hardware is not reset/);
  assert.equal(f.nodes().find(node => node.type === 'button' && node.props.type === 'submit').props.disabled, true);
  await f.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); assert.equal(deletes, 0);
  f.nodes().filter(node => node.type === 'input').at(-1).props.onChange({ target: { value: home().name } }); f.render();
  await f.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); f.render();
  await settle(); f.render();
  assert.equal(deletes, 1); assert.equal(removed, 0); assert.match(f.text(), /An update is still active/); assert.ok(f.nodes().some(node => node.type === 'Modal'));
});

test('a home rename result after session invalidation cannot reach the parent', async () => {
  const pending = deferred(); let updated = 0;
  const f = componentFixture('HomeManagementScreen', { homes: [home()], currentUserId: 'owner', onClose() {}, onHomeUpdated() { updated++; }, onHomeDeleted() {} }, { updateHomeName: () => pending.promise });
  await settle(); f.render();
  f.nodes().find(node => node.type === 'button' && Array.isArray(node.props.children) && node.props.children.includes('Rename home')).props.onClick(); f.render();
  const save = f.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  f.invalidate(); pending.resolve({ ...home(), name: 'Later name' }); await save; await settle();
  assert.equal(updated, 0);
});
