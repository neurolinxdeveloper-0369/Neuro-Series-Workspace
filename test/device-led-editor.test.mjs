import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';

const source = await readFile(new URL('../src/components/SwitchDisplayConfigEditor.tsx', import.meta.url), 'utf8');
const compiled = (await transformWithOxc(source, 'SwitchDisplayConfigEditor.tsx', { jsx: { runtime: 'classic', pragma: 'fixtureJsx', pragmaFrag: 'fixtureFragment' } })).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '');
const defaults = { color_on: '#33B5E5', color_off: '#FFFFFF', brightness: 100 };
const initial = { color_on: '#123456', color_off: '#AABBCC', brightness: 80 };
const receipt = (config = initial) => ({ success: true, scope: 'device', deviceId: 'hardware-panel', config, delivery: 'broker_accepted', hardwareConfirmed: false });
const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

function fixture(props = {}, operations = {}) {
  const values = { deviceId: 'registered-device', online: true, canControl: true, ...props };
  const calls = [], loads = [], hooks = [], listeners = new Map();
  let identity = 'session-a', tree, cursor = 0, effects = [], writes = 0;
  const changed = (before, after) => !before || after.some((value, index) => value !== before[index]);
  const react = {
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial; return [hooks[index], value => { writes++; hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef(value) { const index = cursor++; return hooks[index] ||= { current: value }; },
    useId() { const index = cursor++; return hooks[index] ||= 'led-fixture-' + index; },
    useCallback(callback, deps) { const index = cursor++; if (changed(hooks[index]?.deps, deps)) hooks[index] = { deps, callback }; return hooks[index].callback; },
    useEffect(callback, deps) { const index = cursor++; const previous = hooks[index]; if (changed(previous?.deps, deps)) effects.push(() => { previous?.cleanup?.(); hooks[index] = { deps, cleanup: callback() }; }); },
  };
  const fixtureJsx = (type, attributes, ...children) => ({ type, props: { ...attributes, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } });
  const navigator = { onLine: true };
  const context = vm.createContext({ ...react, fixtureJsx, fixtureFragment: 'Fragment', navigator,
    ...Object.fromEntries(['CheckCircle2', 'Palette', 'RefreshCw', 'Send', 'Sun'].map(name => [name, name])),
    DEFAULT_SWITCH_DISPLAY_CONFIG: defaults,
    authStorage: { getSessionIdentity: () => identity, isCurrentSession: expected => expected === identity },
    window: { addEventListener: (event, callback) => listeners.set(event, callback), removeEventListener: (event, callback) => { if (listeners.get(event) === callback) listeners.delete(event); } },
    deviceApi: {
      getDeviceDisplayConfig: (...args) => { loads.push(args); return operations.load ? operations.load(...args) : Promise.resolve({ ...initial }); },
      updateDeviceDisplayConfig: (...args) => { calls.push(args); return operations.send ? operations.send(...args) : Promise.resolve(receipt({ ...initial, ...args[1] })); },
    },
  });
  vm.runInContext(compiled + '\nglobalThis.Component = SwitchDisplayConfigEditor;', context);
  const render = () => { cursor = 0; effects = []; tree = context.Component(values); const pending = effects; effects = []; pending.forEach(effect => effect()); return tree; };
  const nodes = () => { const result = []; const visit = node => { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; if (node.type) result.push(node); visit(node.props?.children); }; visit(tree); return result; };
  const textOf = node => Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  const text = () => textOf(tree).replace(/\s+/g, ' ').trim();
  const button = label => nodes().find(node => node.type === 'button' && (node.props['aria-label'] === label || textOf(node).trim() === label));
  const input = field => nodes().find(node => node.type === 'input' && node.props.id?.endsWith('-' + field));
  render();
  return { props: values, calls, loads, nodes, text, render, button, input, get writes() { return writes; },
    async ready() { await settle(); render(); },
    edit(field, value) { const target = field === 'brightness' ? { valueAsNumber: value } : { value }; input(field).props.onChange({ target }); render(); },
    network(online) { navigator.onLine = online; listeners.get(online ? 'online' : 'offline')?.(); },
    logout() { identity = 'session-b'; }, unmount() { hooks.forEach(hook => hook?.cleanup?.()); },
  };
}

test('device LED editor loads one shared canonical config and clearly scopes it to every switch', async () => {
  const f = fixture({}, { load: async () => ({ color_on: '#abcdef', color_off: '#123abc', brightness: 0 }) });
  assert.match(f.text(), /Loading saved device LED settings/); await f.ready();
  assert.deepEqual(f.loads, [['registered-device']]);
  assert.match(f.text(), /Device LED appearance/); assert.match(f.text(), /Applies to every switch on this device/);
  assert.doesNotMatch(f.text(), /Switch \d|this switch|switch only/i);
  assert.equal(f.input('color_on').props.value, '#ABCDEF'); assert.equal(f.input('color_off').props.value, '#123ABC');
  assert.equal(f.input('brightness').props.value, 0); assert.ok(f.nodes().some(node => node.props.style?.opacity === 0));
  assert.equal(f.button('Send all three settings').props.disabled, false); f.unmount();
});

test('visible reset only restores the preview draft; saved settings and hardware remain unchanged until explicit Send',async()=>{
  const f=fixture();await f.ready();f.edit('color_on','#102030');
  f.button('Reset preview to defaults').props.onClick();f.render();
  assert.equal(f.input('color_on').props.value,defaults.color_on);assert.equal(f.input('color_off').props.value,defaults.color_off);assert.equal(f.input('brightness').props.value,defaults.brightness);
  assert.equal(f.calls.length,0);assert.match(f.text(),/Reset changes this preview only/);assert.match(f.text(),/Preview only/);
  f.button('Send all three settings').props.onClick();await settle();f.render();assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0][1])),defaults);f.unmount();
});
test('unloaded and failed GET settings label defaults as preview, never as saved server values',async()=>{
  const f=fixture({}, {load:async()=>{throw Object.assign(new Error('Not found'),{status:404});}});
  assert.match(f.text(),/Default preview \(not loaded\)/);assert.doesNotMatch(f.text(),/Saved on server/);
  await f.ready();assert.match(f.text(),/could not be loaded/);assert.match(f.text(),/Default preview \(not loaded\)/);assert.doesNotMatch(f.text(),/Saved on server/);
  assert.equal(f.input('color_on').props.value,defaults.color_on);assert.equal(f.button('Send all three settings').props.disabled,true);assert.equal(f.calls.length,0);f.unmount();
  const loaded=fixture();await loaded.ready();assert.match(loaded.text(),/Saved on server/);assert.doesNotMatch(loaded.text(),/Default preview \(not loaded\)/);loaded.unmount();
});

test('each individual field, both colors and all-three sends use only the intended device-wide partial payload', async () => {
  const modes = [
    ['Send device ON color', { color_on: '#102030' }],
    ['Send device OFF color', { color_off: '#405060' }],
    ['Send brightness', { brightness: 0 }],
    ['Send both colors', { color_on: '#102030', color_off: '#405060' }],
    ['Send all three settings', { color_on: '#102030', color_off: '#405060', brightness: 0 }],
  ];
  for (const [label, patch] of modes) {
    const f = fixture(); await f.ready(); f.edit('color_on', '#102030'); f.edit('color_off', '#405060'); f.edit('brightness', 0);
    f.button(label).props.onClick(); await f.ready();
    assert.equal(f.calls.length, 1, label); assert.equal(f.calls[0][0], 'registered-device');
    assert.equal(JSON.stringify(f.calls[0][1]), JSON.stringify(patch), label); assert.equal(f.calls[0].length, 2);
    assert.match(f.text(), /broker accepted the command; the hardware has not confirmed the change/);
    // The fields not included in this request are still unsent edits.
    assert.equal(f.input('color_on').props.value, '#102030'); assert.equal(f.input('color_off').props.value, '#405060'); assert.equal(f.input('brightness').props.value, 0);
    f.unmount();
  }
});

test('saved device appearance is loaded again when the editor is opened for another switch', async () => {
  let persisted = { ...initial };
  const operations = { load: async () => ({ ...persisted }), send: async (_device, patch) => { persisted = { ...persisted, ...patch }; return receipt(persisted); } };
  const first = fixture({}, operations); await first.ready(); first.edit('color_on', '#112233'); first.edit('color_off', '#445566'); first.edit('brightness', 35);
  first.button('Send all three settings').props.onClick(); await first.ready(); first.unmount();
  const anotherSwitch = fixture({}, operations); await anotherSwitch.ready();
  assert.equal(anotherSwitch.input('color_on').props.value, '#112233'); assert.equal(anotherSwitch.input('color_off').props.value, '#445566'); assert.equal(anotherSwitch.input('brightness').props.value, 35); anotherSwitch.unmount();
});

test('loading and pending sends reject stale handlers and synchronous repeated taps', async () => {
  const load = deferred(), save = deferred(); const f = fixture({}, { load: () => load.promise, send: () => save.promise });
  f.button('Send all three settings').props.onClick(); assert.equal(f.calls.length, 0);
  load.resolve(initial); await f.ready();
  const send = f.button('Send both colors').props.onClick; send(); send(); f.button('Send brightness').props.onClick();
  assert.equal(f.calls.length, 1); f.render(); assert.equal(f.nodes().find(node => node.type === 'fieldset').props.disabled, true);
  save.resolve(receipt()); await f.ready(); assert.equal(f.button('Send brightness').props.disabled, false); f.unmount();
});

test('offline browser/device and view-only permission block sending, including a previously enabled event handler', async () => {
  const f = fixture(); await f.ready(); const old = f.button('Send brightness').props.onClick;
  f.network(false); old(); assert.equal(f.calls.length, 0); f.render(); assert.match(f.text(), /No internet connection/);
  f.network(true); f.props.online = false; f.render(); old(); assert.equal(f.calls.length, 0); assert.match(f.text(), /Device is offline/);
  f.props.online = true; f.props.canControl = false; f.render(); old(); assert.equal(f.calls.length, 0); assert.match(f.text(), /View only/);
  f.props.canControl = true; f.render(); f.button('Send brightness').props.onClick(); await f.ready(); assert.equal(f.calls.length, 1); f.unmount();
});

test('invalid drafts, missing devices and malformed loaded config never send substituted defaults', async () => {
  const f = fixture(); await f.ready();
  for (const color of ['', '#abc', '#GGGGGG']) { f.edit('color_on', color); assert.equal(f.button('Send device ON color').props.disabled, true); f.button('Send device ON color').props.onClick(); }
  for (const brightness of [-1, 101, 0.5, NaN]) { f.edit('brightness', brightness); assert.equal(f.button('Send brightness').props.disabled, true); f.button('Send brightness').props.onClick(); }
  assert.equal(f.calls.length, 0); f.unmount();
  for (const value of [null, {}, { ...initial, brightness: 101 }, { ...initial, color_off: '#abc' }]) {
    const malformed = fixture({}, { load: async () => value }); await malformed.ready();
    assert.match(malformed.text(), /could not be loaded/); assert.equal(malformed.button('Send all three settings').props.disabled, true); malformed.button('Send all three settings').props.onClick(); assert.equal(malformed.calls.length, 0); malformed.unmount();
  }
  const missing = fixture({ deviceId: undefined }); await missing.ready(); assert.match(missing.text(), /This device is unavailable/); assert.equal(missing.loads.length, 0); missing.unmount();
});

test('unconfirmed or malformed receipts retain drafts and saved state without success claims or secret errors', async () => {
  const invalid = [null, { ...receipt(), success: false }, { ...receipt(), scope: 'switch' }, { ...receipt(), delivery: 'unconfirmed' }, { ...receipt(), hardwareConfirmed: true }, { ...receipt(), config: { ...initial, color_on: 'bad' } }, new Error('PRIVATE SQL password=secret')];
  for (const response of invalid) {
    const f = fixture({}, { send: async () => { if (response instanceof Error) throw response; return response; } }); await f.ready(); f.edit('color_on', '#334455');
    f.button('Send device ON color').props.onClick(); await f.ready();
    assert.equal(f.input('color_on').props.value, '#334455'); assert.match(f.text(), /Saved on server: #123456/);
    assert.match(f.text(), /command result could not be confirmed/); assert.doesNotMatch(f.text(), /saved for this device|hardware has not confirmed|PRIVATE|password=secret/);
    assert.ok(f.button('Reload saved settings')); assert.equal(f.calls.length, 1); f.unmount();
  }
});

test('late load and save results cannot cross device A→B→A, logout or unmount', async () => {
  const a = deferred(), b = deferred(); const f = fixture({}, { load: id => id === 'registered-device' ? a.promise : b.promise });
  f.props.deviceId = 'device-b'; f.render(); b.resolve({ ...initial, color_on: '#BBBBBB' }); await f.ready();
  a.resolve({ ...initial, color_on: '#AAAAAA' }); await f.ready(); assert.equal(f.input('color_on').props.value, '#BBBBBB'); f.unmount();
  for (const exit of ['logout', 'unmount', 'another-device', 'return-to-a']) {
    const save = deferred(); const h = fixture({}, { send: () => save.promise }); await h.ready(); h.edit('color_on', '#999999'); h.button('Send device ON color').props.onClick();
    if (exit === 'another-device' || exit === 'return-to-a') { h.props.deviceId = 'device-b'; h.render(); await h.ready(); if (exit === 'return-to-a') { h.props.deviceId = 'registered-device'; h.render(); await h.ready(); } }
    else h[exit]();
    const writes = h.writes; save.resolve(receipt({ ...initial, color_on: '#999999' })); await settle();
    assert.equal(h.writes, writes, exit); h.render(); assert.doesNotMatch(h.text(), /saved for this device/, exit); h.unmount();
  }
});

test('an old finalizer cannot release a newer device send guard and an explicit reload recovers from a failed load', async () => {
  const old = deferred(), next = deferred(); const f = fixture({}, { send: id => id === 'registered-device' ? old.promise : next.promise });
  await f.ready(); f.button('Send brightness').props.onClick(); f.props.deviceId = 'device-b'; f.render(); await f.ready();
  const send = f.button('Send brightness').props.onClick; send(); assert.equal(f.calls.length, 2);
  old.resolve(receipt()); await settle(); send(); assert.equal(f.calls.length, 2);
  next.resolve(receipt()); await f.ready(); send(); assert.equal(f.calls.length, 3); await f.ready(); f.unmount();
  let failed = true; const retry = fixture({}, { load: async () => { if (failed) throw new Error('network'); return initial; } }); await retry.ready();
  assert.match(retry.text(), /could not be loaded/); failed = false; retry.button('Retry loading').props.onClick(); await retry.ready();
  assert.equal(retry.button('Send brightness').props.disabled, false); retry.unmount();
});
