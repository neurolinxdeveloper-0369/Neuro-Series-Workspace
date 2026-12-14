import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { DEVICE_MODELS, getDeviceModel, getControllableRelayChannels, getRelayControl, registeredEndpointProfile } from '../server/src/config/device-models.ts';
import { isDeviceOnline } from '../src/utils/deviceFreshness.ts';
import * as commandStatus from '../src/utils/commandStatus.ts';
import { hardwareIconLabel, matchesHardwareIcon, HARDWARE_ICON_METADATA } from '../src/utils/iconLabels.ts';

const sources = new Map(await Promise.all(['DynamicDeviceLayout', 'DeviceEndpointControls'].map(async name => [name, (await transformWithOxc(await readFile(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8'), name + '.tsx', { jsx: { runtime: 'classic', pragma: 'fixtureJsx', pragmaFrag: 'fixtureFragment' } })).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '')])));
const commandSource = stripTypeScriptTypes(await readFile(new URL('../server/src/utils/switch-command-state.ts', import.meta.url), 'utf8')).replace(/^export /gm, '');
const epoch = Date.parse('2026-12-03T12:00:00.000Z');
const iso = (offset = 0) => new Date(epoch + offset).toISOString();
const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const receipt = () => ({ success: true, delivery: 'broker_accepted', hardwareConfirmed: false });

function device(code, extra = {}) {
  const model = getDeviceModel(code);
  return { id: 'fixture-registration', device_id: 'fixture-' + code, home_id: 'fixture-home', model_code: code, custom_name: code, room_id: null, can_control: true, is_online: true, last_seen_at: iso(), switch_reported_at: { '1': iso(-1000), '2': iso(-1000) }, switches: { '1': false, '2': false }, endpoints: (model?.endpoints || []).map((endpoint, index) => ({ id: 'endpoint-' + index, endpoint_index: index + 1, endpoint_type: endpoint.type, name: endpoint.name })), ...extra };
}

// Actual UI event handlers and the real shared command state run with inert JSX,
// explicit fake time and stubbed broker/API boundaries. No network is available.
function fixture(name, props, overrides = {}) {
  let clock = epoch; let valid = true; let tree; let cursor = 0; let effects = []; let dirty = false; let updates = 0; let nextTimer = 0;
  const hooks = []; const timers = new Map(); const subscribers = new Set(); const calls = [];
  const api = Object.fromEntries(['controlSwitch','pulseGate','resetEnergy','updateSwitchConfigs'].map(method => [method, (...args) => { calls.push({ method, args }); return overrides[method] ? overrides[method](...args) : Promise.resolve(receipt()); }]));
  const react = {
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial; return [hooks[index], value => { const next = typeof value === 'function' ? value(hooks[index]) : value; if (!Object.is(next, hooks[index])) { hooks[index] = next; dirty = true; updates++; } }]; },
    useRef(value) { const index = cursor++; return hooks[index] ||= { current: value }; },
    useEffect(effect, deps) { const index = cursor++; const previous = hooks[index]; if (!previous || !deps || deps.some((value, key) => value !== previous.deps[key])) effects.push(() => { previous?.cleanup?.(); hooks[index] = { deps, cleanup: effect() }; }); },
  };
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } }
  const navigator = { onLine: true, vibrate() {} };
  const icons = Object.fromEntries(['Zap','Gauge','Waves','Sliders','Power','Tv','Activity','Lightbulb','Wind','Sparkles','ShieldCheck','Check','RotateCw','X','Search','CheckCircle2','Info','AlertTriangle','ArrowLeft','RotateCcw','Settings','Wifi'].map(name => [name, name]));
  const context = vm.createContext({ ...react, ...icons, ...commandStatus, DEVICE_MODELS, getDeviceModel, getControllableRelayChannels, getRelayControl, registeredEndpointProfile, isDeviceOnline: value => isDeviceOnline(value, clock),
    Date: Clock, setTimeout: (handler, delay = 0) => { const id = ++nextTimer; timers.set(id, { handler, at: clock + delay }); return id; }, clearTimeout: id => timers.delete(id),
    fixtureJsx: (type, attributes, ...children) => ({ type, props: { ...attributes, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } }), fixtureFragment: 'Fragment',
    createPortal: node => node, document: { body: {} }, window: {}, navigator, localStorage: { getItem: () => null, setItem() {} },
    authStorage: { getSessionIdentity: () => 'fixture-session', isCurrentSession: () => valid, getUser: () => ({ id: 'fixture-owner' }) }, deviceCacheKey: (_account, key) => key,
    formatIstTime: () => '12:00:00', HARDWARE_ICONS: Object.keys(HARDWARE_ICON_METADATA), hardwareIconLabel, matchesHardwareIcon, ApplianceIcon: 'ApplianceIcon', DeviceEndpointControls: 'DeviceEndpointControls', WaterTankLayout: 'WaterTankLayout', SwitchDisplayConfigEditor: 'SwitchDisplayConfigEditor',
    deviceApi: api, realtimeSocket: { subscribe: handler => { subscribers.add(handler); return () => subscribers.delete(handler); } }, console: { warn() {}, error() {} },
  });
  vm.runInContext(commandSource, context);
  vm.runInContext(sources.get(name === 'DeviceEndpointControls' ? name : 'DynamicDeviceLayout') + `\nglobalThis.Component = ${name};`, context);
  const render = () => { let passes = 0; do { dirty = false; cursor = 0; effects = []; tree = context.Component(props); const pending = effects; effects = []; pending.forEach(effect => effect()); if (++passes > 12) throw new Error('Unstable mocked hook render'); } while (dirty); };
  const textOf = node => Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  const nodes = () => { const all = []; function visit(node) { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; if (node.type) all.push(node); visit(node.props?.children); } visit(tree); return all; };
  render();
  return { props, render, nodes, text: () => textOf(tree), textOf, calls, tree: () => tree, resolve: input => context.resolveDeviceFromSsid(input), updates: () => updates, invalidate: () => { valid = false; }, navigator,
    emit: state => { for (const handler of subscribers) handler(props.deviceId || props.device?.device_id, state); }, unmount: () => { for (const hook of hooks) hook?.cleanup?.(); },
    advance(ms) { clock += ms; let count = 0; while (true) { const entry = [...timers.entries()].find(([, timer]) => timer.at <= clock); if (!entry) break; timers.delete(entry[0]); entry[1].handler(); if (++count > 100) throw new Error('Timer loop'); } },
  };
}
const wrapper = code => { const record = device(code); return fixture('DynamicDeviceLayout', { modelCode: code, deviceId: record.device_id, device: record, initialSwitches: record.switches, isOnline: true }); };
const button = (f, label) => f.nodes().find(node => node.type === 'button' && node.props['aria-label'] === label);

test('Manage device opens settings beside All OFF without sending a command, including offline panels', () => {
  for (const isOnline of [true, false]) {
    let opens = 0;
    const props = { switchCount: 4, allowedChannels: [1,2,3,4], modelCode: 'TP4', deviceId: 'fixture-panel', initialSwitches: { '1': false }, isOnline, lastSeenAt: iso(), canControl: true, onManage: () => opens++ };
    const f = fixture('TouchPanelLayout', props);
    const settings = button(f, 'Manage device');
    assert.ok(settings); assert.notEqual(settings.props.disabled, true);
    settings.props.onClick(); assert.equal(opens, 1); assert.equal(f.calls.length, 0);
    f.invalidate(); settings.props.onClick(); assert.equal(opens, 1); assert.equal(f.calls.length, 0);
    const withoutAccess = fixture('TouchPanelLayout', { ...props, onManage: undefined });
    assert.equal(button(withoutAccess, 'Manage device'), undefined);
  }
  const f = wrapper('TP4');
  const onManage = () => {};
  f.props.onManage = onManage; f.render();
  assert.equal(f.tree().props.onManage, onManage);
});

test('the actual wrapper follows current catalog SN2/PN1 mappings and exact registered meter relay endpoints', () => {
  const sn = wrapper('SN').tree(); assert.equal(sn.props.switchCount, 2); assert.deepEqual([...sn.props.allowedChannels], [1,2]);
  const pn = wrapper('PN').tree(); assert.equal(pn.props.switchCount, 1); assert.deepEqual([...pn.props.allowedChannels], [1]);
  for (const code of ['EMS1','EMS3']) { const f = wrapper(code); assert.equal(f.tree().props.relayAllowed, true); f.props.device = { ...f.props.device, endpoints: f.props.device.endpoints.filter(endpoint => endpoint.endpoint_type !== 'RELAY') }; f.render(); assert.equal(f.tree().props.relayAllowed, false); }
  const unknown = wrapper('UNSUPPORTED'); assert.match(unknown.text(), /Unsupported device model/); assert.equal(unknown.nodes().filter(node => node.type === 'button').length, 0);
});

test('mismatched SN/PN wrappers expose the stored rows read-only without inferred switches or an LED editor', () => {
  for (const [code, count] of [['SN',1],['SN',3],['PN',2],['PN',0]]) {
    const f=wrapper(code);
    f.props.device={...f.props.device,endpoints:Array.from({length:count},(_,index)=>({id:'stored-'+index,endpoint_index:index+1,endpoint_type:'RELAY',name:'Stored '+(index+1)}))};f.render();
    assert.match(f.text(),/Registered endpoints need review/);assert.match(f.text(),/No endpoints have been added or removed/);
    const list=f.nodes().find(node=>node.type==='DeviceEndpointControls');assert.equal(list.props.device.endpoints.length,count);assert.match(list.props.readOnlyReason,/catalog/);
    assert.equal(f.nodes().some(node=>node.type==='SwitchDisplayConfigEditor'),false);assert.equal(f.calls.length,0);
  }
});

test('TNK uses the reported water-level layout while TNKP keeps its existing read-only endpoint layout', () => {
  const basic = wrapper('TNK');
  assert.equal(basic.tree().type, 'WaterTankLayout');
  assert.equal(basic.tree().props.device.device_id, 'fixture-TNK');
  assert.equal(basic.calls.length, 0);
  const pro = wrapper('TNKP');
  assert.equal(pro.tree().type, 'DeviceEndpointControls');
  assert.equal(pro.calls.length, 0);
});

test('unknown/prototype model identifiers never fall back to TP8 and the resolver uses shared catalog SN/PN counts', () => {
  for (const code of ['constructor','__proto__','NEURO-NOPE-AB12']) { const f = wrapper(code); assert.match(f.text(), /Unsupported/); }
  const f = wrapper('TP4'); assert.equal(f.resolve('NEURO-SN-AB12').switchCount, 2); assert.equal(f.resolve('PN-AB12').switchCount, 1);
  for (const malformed of [null, 123, {}, '{"ssid":{}}', '{"ssid":123}', '{"device_id":[]}', '?ssid=%bad%escape', '?device_id=%', 'constructor']) assert.equal(f.resolve(malformed).name, 'Unsupported device');
});

test('IR, curtain, motor, tank, sensor and hub placeholder relays remain read-only', () => {
  for (const code of ['IR1','IRP','CRT','CRTT','MTR','AQUA','TNK','TNKP','SHUB','MSEN','HUB','SHA','CONS','CUST','UNKNOWN']) {
    const f = fixture('DeviceEndpointControls', { device: device(code), online: true });
    assert.equal(f.nodes().filter(node => node.type === 'button').length, 0, code); assert.equal(f.calls.length, 0);
  }
});

test('missing/wrong relay rows and view-only or stale-online devices cannot dispatch endpoint controls', () => {
  const wrong = fixture('DeviceEndpointControls', { device: device('HP16', { endpoints: [{ id: 'bad', endpoint_type: 'RELAY', endpoint_index: 2, name: 'Wrong' }] }), online: true }); assert.equal(wrong.nodes().filter(node => node.type === 'button').length, 0);
  const readonly = fixture('DeviceEndpointControls', { device: device('HP16', { can_control: false }), online: true }); assert.equal(readonly.nodes().filter(node => node.type === 'button').length, 0);
  const stale = fixture('DeviceEndpointControls', { device: device('HP16', { last_seen_at: iso(-60000) }), online: true }); assert.ok(stale.nodes().filter(node => node.type === 'button').every(node => node.props.disabled));
});

test('endpoint confirmation checks current permission/endpoint and has a synchronous duplicate guard', async () => {
  const props = { device: device('HP16'), online: true }; const f = fixture('DeviceEndpointControls', props);
  button(f, 'Heavy Outlet 16A on').props.onClick(); f.render(); const confirm = f.nodes().find(node => node.type === 'button' && node.props.children === 'Confirm');
  props.device = { ...props.device, can_control: false }; f.render(); confirm.props.onClick(); assert.equal(f.calls.length, 0);
  props.device = device('HP16'); f.render(); button(f, 'Heavy Outlet 16A on').props.onClick(); f.render(); const valid = f.nodes().find(node => node.type === 'button' && node.props.children === 'Confirm'); valid.props.onClick(); valid.props.onClick();
  assert.equal(f.calls.length, 1); await settle(); f.render(); assert.match(f.text(), /Last reported Off/); assert.match(f.text(), /Request sent/);
});

test('fresh heartbeat plus retained switch value cannot confirm an endpoint request; only its channel report can', async () => {
  const props = { device: device('HP16'), online: true }; const f = fixture('DeviceEndpointControls', props);
  button(f, 'Heavy Outlet 16A on').props.onClick(); f.render(); f.nodes().find(node => node.props.children === 'Confirm').props.onClick(); await settle(); f.render();
  f.advance(500); props.device = { ...props.device, last_seen_at: iso(500), switches: { '1': true }, switch_reported_at: { '1': iso(-1000), '2': iso(500) } }; f.render(); assert.match(f.text(), /Waiting for a fresh device report/);
  props.device = { ...props.device, switch_reported_at: { '1': iso(500) } }; f.render(); assert.doesNotMatch(f.text(), /Requested ON/); assert.match(f.text(), /Device reported/);
});

test('endpoint timeout and uncertain transport errors never claim physical success or definite non-delivery', async () => {
  const f = fixture('DeviceEndpointControls', { device: device('HP16'), online: true }); button(f, 'Heavy Outlet 16A on').props.onClick(); f.render(); f.nodes().find(node => node.props.children === 'Confirm').props.onClick(); await settle(); f.render(); f.advance(3001); f.render(); assert.match(f.text(), /No matching device report/); assert.match(f.text(), /Last reported Off/);
  const failed = fixture('DeviceEndpointControls', { device: device('HP16'), online: true }, { controlSwitch: async () => { throw new Error('private transport data'); } }); button(failed, 'Heavy Outlet 16A on').props.onClick(); failed.render(); failed.nodes().find(node => node.props.children === 'Confirm').props.onClick(); await settle(); failed.render(); assert.match(failed.text(), /Delivery could not be confirmed/); assert.doesNotMatch(failed.text(), /private transport data|could not be sent/);
});

test('meter relay keeps reported OFF while an accepted ON request awaits a channel-specific report', async () => {
  const record = device('EMS1'); const props = { modelCode: 'EMS1', deviceId: record.device_id, device: record, isOnline: true, canControl: true, hasSwitch: true, relayAllowed: true, canResetEnergy: true, initialSwitches: record.switches };
  const f = fixture('EnergyMeterLayout', props); const toggle = f.nodes().find(node => node.type === 'button' && f.textOf(node).includes('Turn On')); toggle.props.onClick(); toggle.props.onClick(); assert.equal(f.calls.length, 1); await settle(); f.render(); assert.match(f.text(), /Device reported OFF/); assert.match(f.text(), /Requested ON/);
  f.advance(500); props.device = { ...record, switches: { '1': true }, last_seen_at: iso(500), switch_reported_at: record.switch_reported_at }; f.render(); assert.match(f.text(), /awaiting a fresh report/);
  props.device = { ...props.device, switch_reported_at: { '1': iso(500) } }; f.render(); assert.doesNotMatch(f.text(), /Requested ON/); assert.match(f.text(), /matching state/);
});

test('meter missing/unsupported/read-only relay controls cannot send through captured handlers', () => {
  for (const patch of [{ relayAllowed: false }, { canControl: false }, { isOnline: false }, { modelCode: 'EM1' }]) {
    const record = device('EMS1'); const f = fixture('EnergyMeterLayout', { modelCode: 'EMS1', deviceId: record.device_id, device: record, initialSwitches: record.switches, hasSwitch: true, relayAllowed: true, isOnline: true, canControl: true, ...patch });
    f.nodes().find(node => node.type === 'button' && f.textOf(node).includes('Turn On')).props.onClick(); assert.equal(f.calls.length, 0);
  }
});

test('meter reset is explicit, synchronous and never zeros readings on a broker receipt', async () => {
  const pending = deferred(); const record = device('EM1', { energy_kwh: 12.5 }); const f = fixture('EnergyMeterLayout', { modelCode: 'EM1', deviceId: record.device_id, device: record, isOnline: true, canControl: true, canResetEnergy: true }, { resetEnergy: () => pending.promise });
  f.nodes().find(node => node.type === 'button' && f.textOf(node).includes('Reset energy')).props.onClick(); f.render(); const confirm = f.nodes().find(node => node.type === 'button' && f.textOf(node).trim() === 'Confirm Reset'); confirm.props.onClick(); confirm.props.onClick(); assert.equal(f.calls.length, 1);
  pending.resolve(receipt()); await settle(); f.render(); assert.match(f.text(), /12\.5000/); assert.match(f.text(), /Waiting for the next meter reading/);
});

test('meter metrics distinguish missing or malformed values from real numeric zero on initial and refreshed snapshots', () => {
  for (const invalid of [undefined,null,'','  ',false,true,[],[0],{},Infinity,'Infinity','0x00']) {
    const record=device('EM1',{power:invalid,energy_kwh:invalid,energy_wh:invalid});
    const f=fixture('EnergyMeterLayout',{modelCode:'EM1',device:record});
    assert.doesNotMatch(f.text(),/(?<![\d.])0\.(?:0000|00)(?!\d)/,'invalid initial value '+String(invalid));
    f.props.device={...record,power:12.5,energy_kwh:12.5,energy_wh:12500};f.render();assert.match(f.text(),/12\.5000/);
    f.props.device={...record,power:invalid ?? null,energy_kwh:invalid ?? null,energy_wh:invalid ?? null};f.render();
    assert.doesNotMatch(f.text(),/(?<![\d.])0\.(?:0000|00)(?!\d)|12\.5000/,'invalid refreshed value '+String(invalid));f.unmount();
  }
  for(const value of [0,'0',' 0.00 ']) {
    const f=fixture('EnergyMeterLayout',{modelCode:'EM1',device:device('EM1',{power:value,energy_kwh:value,energy_wh:value})});
    assert.match(f.text(),/0\.0000/);assert.match(f.text(),/0\.00/);f.unmount();
  }
});

test('touch panel dispatches independent registered channels immediately and rejects unsupported/read-only targets', async () => {
  const pending = deferred(); const base = { switchCount: 4, modelCode: 'TP4', deviceId: 'fixture-TP4', initialSwitches: { '1': false, '2': false }, switchReportedAt: { '1': iso(-1000), '2': iso(-1000) }, lastSeenAt: iso(), allowedChannels: [1,2], isOnline: true, canControl: true };
  const f = fixture('TouchPanelLayout', base, { controlSwitch: () => pending.promise }); const old = button(f, 'Request Switch 1 on'); old.props.onClick(); button(f, 'Request Switch 2 on').props.onClick(); button(f, 'Request Switch 3 on').props.onClick(); assert.equal(f.calls.length, 2); assert.deepEqual(f.calls.map(call => call.args[1]), [1,2]);
  base.canControl = false; f.render(); old.props.onClick(); assert.equal(f.calls.length, 2); pending.resolve(receipt()); await settle(); f.unmount();
});

test('touch panel missing states remain unavailable and offline or view-only hints do not invite blocked controls', () => {
  const props={switchCount:4,modelCode:'TP4',deviceId:'fixture-TP4',initialSwitches:{1:true},allowedChannels:[1,2,3,4],isOnline:false,canControl:true};
  const f=fixture('TouchPanelLayout',props);
  assert.match(f.text(),/Last-known ON/);assert.equal((f.text().match(/State unavailable/g)||[]).length,3);
  assert.match(f.text(),/Controls unavailable while offline/);assert.doesNotMatch(f.text(),/Tap to request a change/);
  props.isOnline=true;props.canControl=false;f.render();assert.match(f.text(),/View-only access/);assert.doesNotMatch(f.text(),/Tap to request a change/);assert.equal(f.calls.length,0);f.unmount();
});

test('touch panel heartbeat/other-channel updates cannot acknowledge a pending channel', async () => {
  const props = { switchCount: 4, modelCode: 'TP4', deviceId: 'fixture-TP4', initialSwitches: { '1': false, '2': false }, switchReportedAt: { '1': iso(-1000), '2': iso(-1000) }, lastSeenAt: iso(), allowedChannels: [1,2], isOnline: true, canControl: true };
  const f = fixture('TouchPanelLayout', props); button(f, 'Request Switch 1 on').props.onClick(); await settle(); f.render();
  f.advance(500); props.initialSwitches = { '1': true, '2': true }; props.lastSeenAt = iso(500); props.switchReportedAt = { '1': iso(-1000), '2': iso(500) }; f.render(); f.advance(2501); f.render(); assert.match(f.text(), /3 seconds/);
  f.unmount();
});

test('gate exposes pulse only, guards repeated taps, and never turns a broker receipt into motor readiness', async () => {
  const pending = deferred(); const props = { modelCode: 'GATE', deviceId: 'fixture-GATE', initialSwitches: {}, switchReportedAt: {}, lastSeenAt: iso(), isOnline: true, canControl: true };
  const f = fixture('GateControllerLayout', props, { pulseGate: () => pending.promise }); assert.doesNotMatch(f.text(), /Manual Toggle|MOTOR READY|GPIO 13/); assert.match(f.text(), /STATE UNKNOWN/);
  const trigger = button(f, 'Gate Trigger Switch'); trigger.props.onClick(); trigger.props.onClick(); f.render(); assert.equal(f.calls.length, 1); assert.equal(f.calls[0].method, 'pulseGate'); assert.match(f.text(), /Sending…/); assert.doesNotMatch(f.text(), /Request sent|Device reported/);
  pending.resolve(receipt()); await settle(); f.render(); assert.match(f.text(), /Request sent/); assert.doesNotMatch(f.text(), /Sending…|Device reported/); assert.match(f.text(), /Gate position is not reported/);
  f.advance(3001); f.render(); assert.match(f.text(), /No matching device report/);
});

test('switch customization opens from its icon without visible Edit buttons or LED controls',()=>{
  const f=fixture('TouchPanelLayout',{switchCount:4,allowedChannels:[1,2,3,4],modelCode:'TP4',deviceId:'fixture-panel',configDeviceId:'fixture-registration',initialSwitches:{'1':false},switchReportedAt:{},isOnline:true,lastSeenAt:iso(),canControl:true});
  assert.equal(button(f,'Edit Switch 1'),undefined);assert.equal(f.nodes().some(node=>node.type==='button'&&f.textOf(node)==='Edit'),false);
  assert.doesNotMatch(f.text(),/Capacitive Touch Panel|long-press to customize|Long-press to edit/);
  const icon=button(f,'Request Switch 1 on');assert.ok(icon);icon.props.onContextMenu({preventDefault(){}});f.render();assert.equal(f.calls.length,0);
  assert.equal(f.nodes().some(node=>node.type==='SwitchDisplayConfigEditor'),false);assert.match(f.text(),/Switch Name/);
});

test('a 500ms switch long press opens name and icon editing without toggling on release',()=>{
  const f=fixture('TouchPanelLayout',{switchCount:4,allowedChannels:[1,2,3,4],modelCode:'TP4',deviceId:'fixture-panel',initialSwitches:{'1':false},isOnline:true,lastSeenAt:iso(),canControl:true});
  const icon=button(f,'Request Switch 1 on');icon.props.onTouchStart();f.advance(499);f.render();assert.doesNotMatch(f.text(),/Switch Name/);
  f.advance(1);f.render();assert.match(f.text(),/Switch Name/);assert.equal(f.nodes().some(node=>node.type==='SwitchDisplayConfigEditor'),false);
  icon.props.onTouchEnd();icon.props.onClick();assert.equal(f.calls.length,0);f.unmount();
});

test('offline switch taps never dispatch while long press and context menu retain name and icon editing',()=>{
  for(const action of ['long press','context menu']){
    const f=fixture('TouchPanelLayout',{switchCount:4,allowedChannels:[1,2,3,4],modelCode:'TP4',deviceId:'fixture-panel',initialSwitches:{'1':false},isOnline:false,lastSeenAt:iso(-60000),canControl:true});
    const icon=button(f,'Request Switch 1 on');assert.equal(icon.props.disabled,false);assert.equal(icon.props['aria-disabled'],true);
    icon.props.onClick();assert.equal(f.calls.length,0);
    if(action==='long press'){icon.props.onTouchStart();f.advance(500);icon.props.onTouchEnd();icon.props.onClick();}
    else icon.props.onContextMenu({preventDefault(){}});
    f.render();assert.match(f.text(),/Switch Name/,action);assert.equal(f.nodes().some(node=>node.type==='SwitchDisplayConfigEditor'),false);assert.equal(f.calls.length,0);f.unmount();
  }
});

test('Context Menu and Shift+F10 open switch customization without sending a command',()=>{
  for(const key of [{key:'ContextMenu',shiftKey:false},{key:'F10',shiftKey:true}]){
    const f=fixture('TouchPanelLayout',{switchCount:4,allowedChannels:[1,2,3,4],modelCode:'TP4',deviceId:'fixture-panel',initialSwitches:{'1':false},isOnline:true,lastSeenAt:iso(),canControl:true});
    let prevented=0;button(f,'Request Switch 1 on').props.onKeyDown({...key,preventDefault(){prevented++;}});f.render();
    assert.equal(prevented,1);assert.match(f.text(),/Switch Name/);assert.equal(f.calls.length,0);f.unmount();
  }
});

test('switch customization checks current session and channel permissions through captured interaction handlers',()=>{
  for(const revoke of ['view only','channel removed','session ended']){
    const props={switchCount:4,allowedChannels:[1,2,3,4],modelCode:'TP4',deviceId:'fixture-panel',initialSwitches:{'1':false},isOnline:true,lastSeenAt:iso(),canControl:true};
    const f=fixture('TouchPanelLayout',props);const icon=button(f,'Request Switch 1 on');icon.props.onTouchStart();
    if(revoke==='view only')props.canControl=false;
    else if(revoke==='channel removed')props.allowedChannels=[];
    else f.invalidate();
    f.render();f.advance(500);icon.props.onTouchEnd();icon.props.onContextMenu({preventDefault(){}});icon.props.onKeyDown({key:'ContextMenu',shiftKey:false,preventDefault(){}});icon.props.onClick();f.render();
    assert.doesNotMatch(f.text(),/Switch Name/,revoke);assert.equal(f.calls.length,0);f.unmount();
  }
});
test('actual icon search finds friendly fan artwork, reports counts and offers an explicit no-match state without counting the pinned reset',()=>{
  const f=fixture('TouchPanelLayout',{switchCount:4,allowedChannels:[1,2,3,4],modelCode:'TP4',deviceId:'fixture-panel',configDeviceId:'fixture-registration',initialSwitches:{'1':false},switchReportedAt:{},isOnline:true,lastSeenAt:iso(),canControl:true});
  button(f,'Request Switch 1 on').props.onContextMenu({preventDefault(){}});f.render();
  const search=()=>f.nodes().find(node=>node.type==='input'&&node.props['aria-label']==='Search appliance icons');
  const labels=new Set(Object.values(HARDWARE_ICON_METADATA).map(item=>item.label));
  const choices=()=>f.nodes().filter(node=>node.type==='button'&&labels.has(node.props['aria-label']));
  search().props.onChange({target:{value:'fan'}});f.render();assert.ok(choices().length>0);assert.ok(choices().every(node=>/fan/i.test(node.props['aria-label'])));
  assert.match(f.text(),new RegExp(choices().length+' matching appliance icons'));assert.ok(choices().every(node=>node.props.title===node.props['aria-label']&&!/Screenshot|\.png/i.test(node.props.title)));
  const first=choices()[0],image=first.props.children.find(child=>child?.type==='ApplianceIcon');assert.equal(image.props.alt,'');first.props.onClick();f.render();assert.ok(choices().some(node=>node.props['aria-pressed']===true));assert.equal(f.calls.length,0);
  search().props.onChange({target:{value:'unfindable-symbol-xyz'}});f.render();assert.equal(choices().length,0);assert.match(f.text(),/No appliance icons match/);assert.match(f.text(),/default power icon is a separate reset option/);
  const reset=button(f,'Use default power icon (reset)');assert.ok(reset);reset.props.onClick();f.render();assert.equal(button(f,'Use default power icon (reset)').props['aria-pressed'],true);assert.equal(f.calls.length,0);
  button(f,'Clear icon search').props.onClick();f.render();assert.equal(choices().length,Object.keys(HARDWARE_ICON_METADATA).length);assert.equal(search().props.value,'');
});
test('switch name has an associated visible label and an explicitly named Clear action',()=>{
  const f=fixture('TouchPanelLayout',{switchCount:4,allowedChannels:[1,2,3,4],modelCode:'TP4',deviceId:'fixture-panel',configDeviceId:'fixture-registration',initialSwitches:{},isOnline:true,lastSeenAt:iso(),canControl:true});
  button(f,'Request Switch 1 on').props.onContextMenu({preventDefault(){}});f.render();const input=()=>f.nodes().find(node=>node.type==='input'&&node.props['aria-label']==='Switch name');
  assert.ok(input().props.id);assert.ok(f.nodes().some(node=>node.type==='label'&&node.props.htmlFor===input().props.id));
  button(f,'Clear switch name').props.onClick();f.render();assert.equal(input().props.value,'');assert.equal(f.calls.length,0);
});
test('endpoint confirmation and delivery status stay inside the affected endpoint row',async()=>{
  const f=fixture('DeviceEndpointControls',{device:device('HP16'),online:true});button(f,'Heavy Outlet 16A on').props.onClick();f.render();
  let row=f.nodes().find(node=>node.type==='li');assert.match(f.textOf(row),/Heavy Outlet 16A.*Request.*on.*Confirm/);assert.equal(f.calls.length,0);
  f.nodes().find(node=>node.type==='button'&&node.props.children==='Confirm').props.onClick();await settle();f.render();row=f.nodes().find(node=>node.type==='li');assert.match(f.textOf(row),/Request sent/);assert.match(f.textOf(row),/Last reported Off/);
});
test('meter summary leads with power and energy, keeps a true zero, and labels missing/stale readings with technical Details',()=>{
  const record=device('EMS1',{power:0,energy_kwh:0,last_seen_at:iso(-60000)});
  const f=fixture('EnergyMeterLayout',{modelCode:'EMS1',deviceId:record.device_id,device:record,isOnline:false});
  const summary=f.nodes().find(node=>node.props['aria-label']==='Active power reading');assert.match(f.textOf(summary.props.children[1]),/0\.00.*W/);assert.doesNotMatch(f.textOf(summary.props.children[1]),/No data/);
  assert.match(f.text(),/Offline.*may be stale/);assert.ok(f.nodes().some(node=>node.type==='summary'&&f.textOf(node).includes('Details:')));
  f.props.device={...record,power:null,energy_kwh:null};f.render();assert.match(f.textOf(f.nodes().find(node=>node.props['aria-label']==='Active power reading')),/No data/);
});
test('missing Wh stays No data when a usable kWh counter exists; reported zero Wh remains numeric zero',()=>{
  const record=device('EMS1',{energy_kwh:2.5,energy_wh:undefined});
  const f=fixture('EnergyMeterLayout',{modelCode:'EMS1',deviceId:record.device_id,device:record,isOnline:true});
  assert.match(f.text(),/2\.5000/);assert.match(f.text(),/Reported:\s+No data/);assert.doesNotMatch(f.text(),/\?\s+Wh/);
  f.props.device={...record,energy_wh:0};f.render();assert.match(f.text(),/Reported:\s+0\.00 Wh/);
});

test('gate requires current access/fresh heartbeat and a new ON then OFF report rather than equal cached stamps', async () => {
  const props = { modelCode: 'GATE', deviceId: 'fixture-GATE', initialSwitches: { '1': false }, switchReportedAt: { '1': iso(-1000) }, lastSeenAt: iso(), isOnline: true, canControl: true };
  const f = fixture('GateControllerLayout', props); const trigger = button(f, 'Gate Trigger Switch'); trigger.props.onClick(); await settle(); f.render();
  f.emit({ switches: { '1': false }, last_seen_at: iso(500), switch_reported_at: { '1': iso(-1000) } }); f.render(); assert.match(f.text(), /Request sent/);
  f.advance(500); f.emit({ switches: { '1': true }, switch_reported_at: { '1': iso(500) } }); f.render(); f.advance(1500); f.emit({ switches: { '1': false }, switch_reported_at: { '1': iso(2000) } }); f.render(); assert.doesNotMatch(f.text(), /Sending…|Request sent/); assert.match(f.text(), /Reported OFF/);
  props.canControl = false; f.render(); trigger.props.onClick(); assert.equal(f.calls.length, 1);
});
