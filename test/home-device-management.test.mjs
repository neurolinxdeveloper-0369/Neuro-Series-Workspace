import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { storage } from './helpers/session-fixture.mjs';
import { isDeviceOnline, mergeDeviceSnapshot, mergeDeviceTelemetry } from '../src/utils/deviceFreshness.ts';
import { connectionStatusLabel } from '../src/utils/commandStatus.ts';
import { getDeviceModel, getControllableRelayChannels } from '../server/src/config/device-models.ts';
import { waterTankConfigId } from '../server/src/config/water-tank.ts';
import { ICON_ARTWORK } from '../server/src/config/icon-artwork.ts';

const homeSource = await readFile(new URL('../src/services/home.ts', import.meta.url), 'utf8');
const deviceSource = await readFile(new URL('../src/services/device.ts', import.meta.url), 'utf8');

function serviceFixture() {
  const calls = []; let result;
  const localStorage = storage({ neuro_active_home_id: 'home-a' });
  const api = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map(method => [method, async (...args) => { calls.push({ method, args }); return result; }]));
  const context = vm.createContext({ api, localStorage, window: {}, HARDWARE_ICONS: Object.keys(ICON_ARTWORK), Capacitor: { isNativePlatform: () => false } });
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

test('device details save an approved main icon, reset it explicitly and require canonical confirmation', async () => {
  const f = serviceFixture(), icon = Object.keys(ICON_ARTWORK)[0];
  f.respond({ success: true, device: { ...device(), custom_name: 'Living room panel', room_id: 'room-a', icon } });
  assert.equal((await f.deviceApi.updateDetails('dev-a', ' Living room panel ', 'room-a', icon)).icon, icon);
  assert.equal(JSON.stringify(f.calls[0].args[1]), JSON.stringify({ name: 'Living room panel', roomId: 'room-a', icon }));
  for (const invalid of ['https://example.test/icon.png', '../icon.png', 'unknown.png']) await assert.rejects(f.deviceApi.updateDetails('dev-a', 'Panel', 'room-a', invalid), /Choose a device icon/);
  assert.equal(f.calls.length, 1, 'invalid icons must not reach the API');
  f.respond({ success: true, device: { ...device(), icon: null } });
  await f.deviceApi.updateDetails('dev-a', 'Panel', null, '');
  assert.equal(f.calls[1].args[1].icon, '');
  f.respond({ success: true, device: { ...device(), icon: '' } });
  await assert.rejects(f.deviceApi.updateDetails('dev-a', 'Panel', null, icon), /did not confirm the device icon/);
  f.respond({ success: true, device: { ...device(), icon } });
  await f.deviceApi.updateDetails('dev-a', 'Panel', null);
  assert.equal(Object.hasOwn(f.calls.at(-1).args[1], 'icon'), false, 'ordinary management must preserve omitted icon');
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
  const frames = new Set(), ready = new Set(), timers = new Map(); let nextTimer = 0;
  const realtimeSocket = { subscribe: handler => { frames.add(handler); return () => frames.delete(handler); }, onReady: handler => { ready.add(handler); return () => ready.delete(handler); } };
  const react = {
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial; return [hooks[index], value => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef(value) { const index = cursor++; return hooks[index] ||= { current: value }; },
    useMemo(compute) { cursor++; return compute(); },
    useEffect(effect, deps) { const index = cursor++; const previous = hooks[index]; if (!previous || !deps || deps.some((value, key) => value !== previous.deps[key])) { effects.push(() => { previous?.cleanup?.(); hooks[index] = { deps, cleanup: effect() }; }); } },
  };
  const jsx = (type, props, ...children) => ({ type, props: { ...props, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } });
  const authStorage = { getSessionIdentity: () => 'fixture-session', isCurrentSession: () => validSession };
  const api = { getRooms: async () => [], getDevicesByHome: async () => [], ...overrides };
  const icons = Object.fromEntries(['ArrowLeft','ArrowUpRight','Check','Cpu','DoorOpen','House','Pencil','Plus','RefreshCw','Search','ShieldCheck','Trash2'].map(key => [key, key]));
  const context = vm.createContext({ ...react, ...icons, fixtureJsx: jsx, fixtureFragment: 'Fragment', homeApi: api, deviceApi: api, authStorage, realtimeSocket, ApiError: MockApiError, Modal: 'Modal', InviteMemberModal: 'InviteMemberModal', SwitchDisplayConfigEditor: 'SwitchDisplayConfigEditor', WaterTankSettings: 'WaterTankSettings', getDeviceModel, getControllableRelayChannels, waterTankConfigId, isDeviceOnline, mergeDeviceSnapshot, mergeDeviceTelemetry, connectionStatusLabel, ...(name === 'HomeManagementScreen' ? { DeviceManagement: 'DeviceManagement', managementError: error => error.message } : {}), document: { activeElement: null }, window: { setInterval: handler => { const id = ++nextTimer; timers.set(id, handler); return id; }, clearInterval: id => timers.delete(id) }, HTMLElement: class {}, AbortController, Date, console });
  vm.runInContext(componentSource.find(([key]) => key === name)[1] + (name === 'DeviceManagement' ? '\nglobalThis.TestComponent = DeviceManagementForm;' : '\nglobalThis.TestComponent = HomeManagementScreen;'), context);
  const render = () => { cursor = 0; effects = []; tree = context.TestComponent(props); const pending = effects; effects = []; for (const effect of pending) effect(); return tree; };
  const nodes = () => { const all = []; function visit(node) { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; if (node.type) all.push(node); visit(node.props?.children); } visit(tree); return all; };
  const text = () => { function content(node) { if (Array.isArray(node)) return node.map(content).join(' '); if (node && typeof node === 'object') return content(node.props?.children); return typeof node === 'string' || typeof node === 'number' ? String(node) : ''; } return content(tree); };
  render();
  return { render, nodes, text, invalidate: () => { validSession = false; }, unmount: () => { for (const hook of hooks) hook?.cleanup?.(); }, frames, ready,
    emit: (id, state) => { for (const handler of [...frames]) handler(id, state); }, reconnect: () => { for (const handler of [...ready]) handler(); },
    tick: () => { for (const handler of [...timers.values()]) handler(); }, timerCount: () => timers.size };
}

test('standalone device management exposes its form without a second accordion heading', () => {
  const f = componentFixture('DeviceManagement', { device: device(), rooms: [], onSaved() {}, onRemoved() {}, standalone: true });
  assert.equal(f.nodes()[0].type, 'section');
  assert.equal(f.nodes().some(node => node.type === 'summary'), false);
  assert.equal(f.nodes().some(node => node.type === 'form'), true);
  assert.equal(f.nodes().some(node => node.type === 'button' && node.props.type === 'submit'), true);
});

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

test('room helpers bind canonical replies to the selected home and room and reject uncertain deletion', async () => {
  const f=serviceFixture();f.respond({success:true,room:room()});
  await f.homeApi.createRoom('home-a',' Living room ');assert.equal(f.calls[0].method,'post');assert.equal(f.calls[0].args[0],'/homes/home-a/rooms');assert.equal(f.calls[0].args[1].name,'Living room');
  await f.homeApi.updateRoomName('home-a','room-a',' New name ');assert.equal(f.calls[1].method,'patch');assert.equal(f.calls[1].args[0],'/homes/home-a/rooms/room-a');assert.equal(JSON.stringify(f.calls[1].args[1]),JSON.stringify({name:'New name'}));
  for(const value of ['', ' ', 'x'.repeat(101),'bad\nroom']){await assert.rejects(f.homeApi.createRoom('home-a',value));await assert.rejects(f.homeApi.updateRoomName('home-a','room-a',value));}
  assert.equal(f.calls.length,2);
  for(const value of [{success:false,room:room()},{success:true,room:room('other','other-home')},{success:true,room:{...room(),id:''}}]){f.respond(value);await assert.rejects(f.homeApi.createRoom('home-a','Room'));await assert.rejects(f.homeApi.updateRoomName('home-a','room-a','Room'));}
  for(const value of [{success:true},{success:true,deleted:{kind:'room',id:'other'}},{success:false,deleted:{kind:'room',id:'room-a'}}]){f.respond(value);await assert.rejects(f.homeApi.deleteRoom('home-a','room-a'));}
  f.respond({success:true,deleted:{kind:'room',id:'room-a'}});assert.equal(await f.homeApi.deleteRoom('home-a','room-a'),true);
});

const nodeText=node=>Array.isArray(node)?node.map(nodeText).join(' '):node&&typeof node==='object'?nodeText(node.props?.children):typeof node==='string'?node:'';
const button=(f,label)=>f.nodes().find(node=>node.type==='button'&&nodeText(node).replace(/\s+/g,' ').trim()===label);

test('Home Management exposes real access and room actions only to the owner and rejects captured handlers after role loss',async()=>{
  for(const role of ['view','control']){
    const member=componentFixture('HomeManagementScreen',{homes:[{...home('home-a','other'),role}],currentUserId:'owner',onClose(){},onHomeUpdated(){},onHomeDeleted(){}},{getRooms:async()=>[room()]});
    await settle();member.render();assert.doesNotMatch(member.text(),/Manage access|Add room|Rename room|Delete room/);assert.equal(member.nodes().some(node=>node.type==='InviteMemberModal'),false);
  }
  const props={homes:[home()],currentUserId:'owner',onClose(){},onHomeUpdated(){},onHomeDeleted(){}};
  const f=componentFixture('HomeManagementScreen',props,{getRooms:async()=>[room()],getDevicesByHome:async()=>[device()]});await settle();f.render();
  const open=button(f,'Manage access').props.onClick,add=button(f,'Add room').props.onClick;open();f.render();
  const access=f.nodes().find(node=>node.type==='InviteMemberModal');assert.equal(access.props.home.id,'home-a');assert.equal(access.props.rooms[0].id,'room-a');assert.equal(access.props.devices[0].id,'dev-a');access.props.onClose();
  props.homes=[home('home-a','other')];f.render();open();add();f.render();assert.equal(f.nodes().some(node=>node.type==='InviteMemberModal'||node.type==='form'),false);
});

test('room create/rename update local canonical rooms and reject duplicate or obsolete completions',async()=>{
  const created=deferred(),calls=[],changed=[];
  const f=componentFixture('HomeManagementScreen',{homes:[home()],currentUserId:'owner',onClose(){},onHomeUpdated(){},onHomeDeleted(){},onRoomsChanged:id=>changed.push(id)}, {
    getRooms:async()=>[room()],createRoom:async(...args)=>{calls.push(args);return created.promise;},updateRoomName:async(...args)=>{calls.push(args);return{...room(),name:'Renamed room'};},
  });await settle();f.render();button(f,'Add room').props.onClick();f.render();
  const field=f.nodes().find(node=>node.type==='input'&&node.props.required);field.props.onChange({target:{value:'Office'}});f.render();const form=f.nodes().find(node=>node.type==='form');form.props.onSubmit({preventDefault(){}});form.props.onSubmit({preventDefault(){}});assert.equal(calls.length,1);
  created.resolve({...room('room-b'),name:'Office'});await settle();f.render();assert.match(f.text(),/Room created/);assert.deepEqual(changed,['home-a']);assert.match(f.text(),/Office/);
  f.nodes().find(node=>node.props?.['aria-label']==='Rename room Living room').props.onClick();f.render();f.nodes().find(node=>node.type==='input'&&node.props.required).props.onChange({target:{value:'Renamed room'}});f.render();f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});await settle();f.render();assert.equal(calls[1][1],'room-a');assert.match(f.text(),/Renamed room/);assert.deepEqual(changed,['home-a','home-a']);
  for(const exit of ['session','unmount','home-return']){
    const pending=deferred();let late=0;const props={homes:[home()],currentUserId:'owner',onClose(){},onHomeUpdated(){},onHomeDeleted(){},onRoomsChanged:()=>late++};
    const other=componentFixture('HomeManagementScreen',props,{createRoom:()=>pending.promise});await settle();other.render();button(other,'Add room').props.onClick();other.render();other.nodes().find(node=>node.type==='input'&&node.props.required).props.onChange({target:{value:'Late room'}});other.render();other.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
    if(exit==='session')other.invalidate();else if(exit==='unmount')other.unmount();else{props.homes=[home('home-b')];other.render();other.render();props.homes=[home()];other.render();other.render();}
    pending.resolve({...room('late'),name:'Late room'});await settle();assert.equal(late,0,exit);
  }
});

test('deleting one of identically named rooms requires typed confirmation, preserves the review on failure and unassigns only its devices',async()=>{
  let rejection=true;const removed=[],changed=[];
  const f=componentFixture('HomeManagementScreen',{homes:[home()],currentUserId:'owner',onClose(){},onHomeUpdated(){},onHomeDeleted(){},onRoomsChanged:id=>changed.push(id)}, {
    getRooms:async()=>[room(),room('room-b')],getDevicesByHome:async()=>[{...device(),room_id:'room-b'}],deleteRoom:async(...args)=>{removed.push(args);if(rejection)throw new Error('A firmware update is active.');return true;},
  });await settle();f.render();f.nodes().filter(node=>node.props?.['aria-label']==='Delete room Living room')[1].props.onClick();f.render();assert.match(f.text(),/Devices stay registered.*become unassigned/);
  f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});assert.equal(removed.length,0);
  f.nodes().filter(node=>node.type==='input').at(-1).props.onChange({target:{value:'Living room'}});f.render();f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});await settle();f.render();assert.equal(removed[0][1],'room-b');assert.match(f.text(),/firmware update is active/);assert.ok(f.nodes().some(node=>node.type==='Modal'));assert.deepEqual(changed,[]);
  rejection=false;f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});await settle();f.render();assert.equal(f.nodes().filter(node=>node.props?.['aria-label']==='Delete room Living room').length,1);assert.match(f.text(),/Unassigned/);assert.match(f.text(),/hardware-dev-a/);assert.deepEqual(changed,['home-a']);
});

const status=f=>nodeText(f.nodes().find(node=>node.props?.className?.split(' ').includes('hm-status'))).trim();
const selectedDevices=f=>f.nodes().find(node=>node.type==='InviteMemberModal').props.devices;
const managementProps=()=>({homes:[home()],currentUserId:'owner',onClose(){},onHomeUpdated(){},onHomeDeleted(){}});

test('Home Management keeps receiving fresh reports while access is open and never invents a heartbeat from metadata',async context=>{
  context.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-04T10:00:00Z')});
  const initial={...device(),last_seen_at:new Date().toISOString(),switches:{1:false},power:5};
  const f=componentFixture('HomeManagementScreen',managementProps(),{getDevicesByHome:async()=>[initial]});await settle();f.render();assert.equal(status(f),'Online');
  context.mock.timers.tick(13000);
  f.emit(initial.device_id,{deviceId:initial.device_id,is_online:true,last_seen_at:new Date().toISOString(),switches:{1:true},switch_reported_at:{1:new Date().toISOString()},power:21});f.render();
  button(f,'Manage access').props.onClick();f.render();assert.equal(status(f),'Online');assert.equal(selectedDevices(f)[0].power,21);assert.equal(selectedDevices(f)[0].switches[1],true);
  const reported=selectedDevices(f)[0].last_seen_at;
  f.emit(initial.device_id,{is_online:true,last_seen_at:new Date(Date.now()-4000).toISOString(),power:0,switches:{1:false},switch_reported_at:{1:new Date(Date.now()-4000).toISOString()}});f.render();assert.equal(selectedDevices(f)[0].power,21);assert.equal(selectedDevices(f)[0].switches[1],true);
  context.mock.timers.tick(13000);f.tick();f.render();assert.equal(status(f),'Offline');
  f.emit(initial.device_id,{custom_name:'Updated display name',is_online:true});f.render();assert.equal(status(f),'Offline');assert.equal(selectedDevices(f)[0].last_seen_at,reported);assert.equal(selectedDevices(f)[0].custom_name,'Updated display name');
  f.unmount();assert.equal(f.frames.size,0);assert.equal(f.ready.size,0);assert.equal(f.timerCount(),0);
});

test('Home Management reconnect refresh merges slow snapshots with newer telemetry and keeps canonical metadata authoritative',async context=>{
  context.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-04T10:00:00Z')});
  const pending=deferred();let reads=0;const initial={...device(),last_seen_at:new Date(Date.now()-4000).toISOString(),switches:{1:false},switch_reported_at:{1:new Date(Date.now()-4000).toISOString()},power:5};
  const f=componentFixture('HomeManagementScreen',managementProps(),{getRooms:async()=>[room(),room('room-b')],getDevicesByHome:async()=>++reads===1?[initial]:pending.promise});await settle();f.render();
  f.reconnect();f.render();assert.equal(reads,2);
  f.emit(initial.device_id,{is_online:true,last_seen_at:new Date().toISOString(),switches:{1:true},switch_reported_at:{1:new Date().toISOString()},power:22});f.render();
  pending.resolve([{...initial,custom_name:'Canonical renamed device',room_id:'room-b',can_control:false}]);await settle();f.render();button(f,'Manage access').props.onClick();f.render();
  const saved=selectedDevices(f)[0];assert.equal(saved.custom_name,'Canonical renamed device');assert.equal(saved.room_id,'room-b');assert.equal(saved.can_control,false);assert.equal(saved.switches[1],true);assert.equal(saved.power,22);assert.equal(saved.last_seen_at,new Date().toISOString());assert.equal(status(f),'Online');
  f.unmount();
});

test('reconnect refresh waits for an open access editor and resumes after it closes without losing live status',async()=>{
  let reads=0;const initial={...device(),last_seen_at:new Date().toISOString()};
  const f=componentFixture('HomeManagementScreen',managementProps(),{getDevicesByHome:async()=>{reads++;return[initial];}});await settle();f.render();button(f,'Manage access').props.onClick();f.render();
  f.reconnect();f.render();assert.equal(reads,1);assert.ok(f.nodes().some(node=>node.type==='InviteMemberModal'));
  f.emit(initial.device_id,{is_online:true,last_seen_at:new Date().toISOString()});f.render();assert.equal(status(f),'Online');
  f.nodes().find(node=>node.type==='InviteMemberModal').props.onClose();f.render();f.render();await settle();f.render();assert.equal(reads,2);assert.equal(f.nodes().some(node=>node.type==='InviteMemberModal'),false);f.unmount();
});

test('telemetry subscriptions are isolated across home return, logout and unmount, with no leaked timers or ready callbacks',async()=>{
  const props={...managementProps(),homes:[home(),home('home-b')]};let reads=0;
  const f=componentFixture('HomeManagementScreen',props,{getDevicesByHome:async id=>{reads++;return[{...device('dev-'+id,id),is_online:false,last_seen_at:new Date(Date.now()-60000).toISOString()}];}});await settle();f.render();
  const oldFrame=[...f.frames][0],oldReady=[...f.ready][0];
  f.nodes().find(node=>node.type==='select').props.onChange({target:{value:'home-b'}});f.render();await settle();f.render();assert.equal(f.frames.size,1);assert.equal(f.ready.size,1);assert.equal(f.timerCount(),1);
  f.nodes().find(node=>node.type==='select').props.onChange({target:{value:'home-a'}});f.render();await settle();f.render();const count=reads;
  oldFrame('hardware-dev-home-a',{is_online:true,last_seen_at:new Date().toISOString()});oldReady();f.render();assert.equal(status(f),'Offline');assert.equal(reads,count);
  f.emit('hardware-dev-home-b',{is_online:true,last_seen_at:new Date().toISOString()});f.emit('hardware-dev-home-a',{home_id:'home-b',is_online:true,last_seen_at:new Date().toISOString()});f.render();assert.equal(status(f),'Offline');
  f.emit('hardware-dev-home-a',{is_online:true,last_seen_at:new Date().toISOString()});f.render();assert.equal(status(f),'Online');
  f.invalidate();f.emit('hardware-dev-home-a',{custom_name:'Private obsolete update',is_online:false,last_seen_at:new Date().toISOString()});f.reconnect();f.render();assert.doesNotMatch(f.text(),/Private obsolete update/);assert.equal(reads,count);
  f.unmount();assert.equal(f.frames.size,0);assert.equal(f.ready.size,0);assert.equal(f.timerCount(),0);
});

test('Manage device exposes whole-panel LED controls and protects rename and deletion during a group send', async () => {
  const panel = { ...device(), endpoints: [{ endpoint_index: 1, endpoint_type: 'RELAY' }], last_seen_at: new Date().toISOString() };
  const peers = [panel, device('panel-b')]; let renames = 0;
  const f = componentFixture('DeviceManagement', { device: panel, devices: peers, rooms: [], onSaved() {}, onRemoved() {} }, { updateDetails: async () => { renames++; } });
  const editor = f.nodes().find(node => node.type === 'SwitchDisplayConfigEditor');
  assert.ok(editor); assert.equal(editor.props.homeId, panel.home_id); assert.equal(editor.props.deviceId, panel.device_id);
  assert.equal(editor.props.devices, peers); assert.equal(editor.props.online, true);
  const capturedSubmit = f.nodes().find(node => node.type === 'form').props.onSubmit;
  editor.props.onBusyChange(true); f.render();
  assert.equal(button(f, 'Save changes').props.disabled, true); assert.equal(button(f, 'Delete device').props.disabled, true);
  await capturedSubmit({ preventDefault() {} }); assert.equal(renames, 0);
  f.nodes().find(node => node.type === 'SwitchDisplayConfigEditor').props.onBusyChange(false); f.render();
  assert.equal(button(f, 'Save changes').props.disabled, false); f.unmount();
  const unsupported = componentFixture('DeviceManagement', { device: { ...panel, model_code: 'GATE' }, rooms: [], onSaved() {}, onRemoved() {} });
  assert.equal(unsupported.nodes().some(node => node.type === 'SwitchDisplayConfigEditor'), false); unsupported.unmount();
});

test('TNK configuration locks metadata and deletion while sending, then clears levels that used the previous heights', async () => {
  const controller = { ...device(), model_code: 'TNK', water_levels: { tank_1: 78 }, water_level_reported_at: { tank_1: new Date().toISOString() } };
  let renames = 0; const saved = [], busy = [];
  const f = componentFixture('DeviceManagement', { device: controller, rooms: [], onSaved: value => saved.push(value), onRemoved() {}, onBusyChange: value => busy.push(value) },
    { updateDetails: async () => { renames++; } });
  const editor = () => f.nodes().find(node => node.type === 'WaterTankSettings');
  assert.ok(editor());
  const submit = f.nodes().find(node => node.type === 'form').props.onSubmit;
  const remove = button(f, 'Delete device').props.onClick;
  editor().props.onBusyChange(true); f.render();
  assert.equal(button(f, 'Save changes').props.disabled, true); assert.equal(button(f, 'Delete device').props.disabled, true);
  await submit({ preventDefault() {} }); remove(); f.render();
  assert.equal(renames, 0); assert.equal(f.nodes().some(node => node.type === 'Modal'), false);
  const config = { version: 1, vessels: [{ id: 'tank_1', kind: 'tank', name: 'Roof tank', height_cm: 220 }] };
  editor().props.onSaved(config); assert.equal(saved.length, 1); assert.equal(saved[0].water_tank_config, config);
  assert.deepEqual(Object.keys(saved[0].water_levels), []); assert.deepEqual(Object.keys(saved[0].water_level_reported_at), []);
  editor().props.onBusyChange(false); f.render(); assert.equal(button(f, 'Save changes').props.disabled, false); assert.deepEqual(busy, [true, false]);
  f.unmount();
});
