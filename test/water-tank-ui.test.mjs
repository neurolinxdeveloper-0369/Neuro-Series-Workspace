import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';
import { MAX_WATER_VESSELS, parseWaterTankConfig } from '../server/src/config/water-tank.ts';
import { isDeviceOnline } from '../src/utils/deviceFreshness.ts';
import { createWaterTankDraft, buildWaterTankConfig } from '../src/utils/waterTankDraft.ts';

const compile = async name => (await transformWithOxc(await readFile(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8'), name + '.tsx',
  { jsx: { runtime: 'classic', pragma: 'fixtureJsx', pragmaFrag: 'fixtureFragment' } })).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '');
const sources = new Map(await Promise.all(['WaterTankLayout', 'WaterTankSettings', 'WaterTankConfigFields'].map(async name => [name, await compile(name)])));
const epoch = Date.parse('2026-12-14T06:00:00Z');
const iso = offset => new Date(epoch + offset).toISOString();
const tank = (id = 'tank_1', extra = {}) => ({ id, kind: id.startsWith('sump_') ? 'sump' : 'tank', name: id.startsWith('sump_') ? 'Ground sump' : 'Roof tank', height_cm: 180, ...extra });
const config = vessels => ({ version: 1, vessels });
const device = extra => ({ id: 'registration', device_id: 'ntaa-ABCD-TNK', model_code: 'TNK', home_id: 'home-a', room_id: null,
  custom_name: 'Water controller', is_online: true, last_seen_at: iso(0), can_control: true,
  water_tank_config: config([tank()]), water_levels: { tank_1: 35 }, water_level_reported_at: { tank_1: iso(0) }, ...extra });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));
const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
function fixture(name, props, overrides = {}) {
  let clock = epoch, cursor = 0, tree, valid = true, nextTimer = 0;
  const hooks = [], effects = [], timers = new Map(), calls = [];
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } }
  const api = Object.fromEntries(['requestWaterLevels', 'updateWaterTankConfig'].map(method => [method, (...args) => {
    calls.push({ method, args });
    return overrides[method] ? overrides[method](...args) : Promise.resolve({ success: true, config: args[1], delivery: 'broker_accepted', hardwareConfirmed: false });
  }]));
  const context = vm.createContext({ Date: Clock, Intl, MAX_WATER_VESSELS, parseWaterTankConfig, createWaterTankDraft, buildWaterTankConfig,
    Droplets: 'Droplets', RefreshCw: 'RefreshCw', Waves: 'Waves', Plus: 'Plus', Trash2: 'Trash2',
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks[index], value => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef(initial) { return hooks[cursor++] ||= { current: initial }; },
    useEffect(effect, deps) { const index = cursor++, previous = hooks[index]; if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
      effects.push(() => { previous?.cleanup?.(); hooks[index] = { deps, cleanup: effect() }; });
    } },
    setInterval(handler) { const id = ++nextTimer; timers.set(id, handler); return id; }, clearInterval(id) { timers.delete(id); },
    fixtureJsx: (type, attributes, ...children) => ({ type, props: { ...attributes, children } }), fixtureFragment: 'Fragment',
    isDeviceOnline: record => isDeviceOnline(record, clock), formatIstDateTime: value => value,
    authStorage: { getSessionIdentity: () => 'session-a', isCurrentSession: () => valid }, navigator: { onLine: true }, deviceApi: api,
  });
  context.useLayoutEffect = context.useEffect;
  context.WaterTankConfigFields = 'WaterTankConfigFields';
  vm.runInContext(sources.get(name) + '\nglobalThis.Component=' + name + ';', context);
  const render = () => { cursor = 0; tree = context.Component(props); for (const effect of effects.splice(0)) effect(); };
  const nodes = () => { const found = []; const walk = node => { if (Array.isArray(node)) return node.forEach(walk); if (!node || typeof node !== 'object') return; found.push(node); walk(node.props?.children); }; walk(tree); return found; };
  render();
  return { props, render, nodes, calls, context, text: () => text(tree), invalidate() { valid = false; },
    advance(ms) { clock += ms; for (const handler of timers.values()) handler(); },
    unmount() { for (const hook of hooks) hook?.cleanup?.(); },
  };
}
const vesselCards = f => f.nodes().filter(node => node.type === 'article');
const fillNodes = f => f.nodes().filter(node => typeof node.props?.className === 'string' && /^water-vessel-fill(?: |$)/.test(node.props.className));
const waveNodes = f => f.nodes().filter(node => typeof node.props?.className === 'string' && /^water-vessel-wave(?: |$)/.test(node.props.className));
const namedButton = (f, label) => f.nodes().find(node => node.type === 'button' && (node.props['aria-label'] === label || text(node).trim() === label));

test('hardware percentages remain exact, including empty, full and intermediate values', () => {
  for (const level of [0, 10, 15, 20, 25, 30, 35, 75, 78, 100]) {
    const f = fixture('WaterTankLayout', { device: device({ water_levels: { tank_1: level } }), online: true });
    assert.equal(fillNodes(f)[0].props.style.height, `${level}%`);
    assert.match(f.text(), new RegExp('(?:^|\\s)' + level + '\\s*%'));
    assert.equal(vesselCards(f)[0].props['data-live'], true);
    assert.equal(waveNodes(f).length, level > 0 && level < 100 ? 2 : 0, 'Empty and full tanks have no protruding surface wave');
    if (level > 0 && level < 100) assert.match(fillNodes(f)[0].props.className, /is-live/);
    f.unmount();
  }
});

test('sump is rendered only when configured, and five-plus independent sensor cards are supported', () => {
  const single = fixture('WaterTankLayout', { device: device({ water_levels: { tank_1: 15, sump_1: 78 } }), online: true });
  assert.equal(vesselCards(single).length, 1); assert.doesNotMatch(single.text(), /Ground sump/); single.unmount();
  const vessels = [tank(), tank('tank_2'), tank('tank_3'), tank('tank_4'), tank('sump_1'), tank('sump_2')];
  const levels = Object.fromEntries(vessels.map((vessel, i) => [vessel.id, i * 15]));
  const timestamps = Object.fromEntries(vessels.map(vessel => [vessel.id, iso(0)]));
  const f = fixture('WaterTankLayout', { device: device({ water_tank_config: config(vessels), water_levels: levels, water_level_reported_at: timestamps }), online: true });
  assert.equal(vesselCards(f).length, 6);
  assert.deepEqual(fillNodes(f).map(node => node.props.style.height), ['0%', '15%', '30%', '45%', '60%', '75%']);
  assert.equal(vesselCards(f).filter(node => node.props.className.includes('--sump')).length, 2); f.unmount();
});

test('missing, invalid and explicit failed-sensor values never appear as a measured zero', () => {
  for (const level of [undefined, null, -1, 101, NaN, Infinity, '35', false]) {
    const f = fixture('WaterTankLayout', { device: device({ water_levels: { tank_1: level } }), online: true });
    assert.match(f.text(), /No reading/); assert.doesNotMatch(f.text(), /Live level/);
    assert.equal(vesselCards(f)[0].props['data-live'], false);
    assert.equal(waveNodes(f).length, 0, 'Unavailable readings must not paint a water strip');
    assert.doesNotMatch(fillNodes(f)[0].props.className, /is-live/); f.unmount();
  }
  const legacy = fixture('WaterTankLayout', { device: device({ water_tank_config: null }), online: true });
  assert.match(legacy.text(), /Tank heights are not configured/); assert.equal(vesselCards(legacy).length, 0); legacy.unmount();
});

test('offline, stale or unverified readings remain last-known and stop wave motion', () => {
  for (const extra of [
    { is_online: false }, { last_seen_at: iso(-13000) },
    { water_level_reported_at: { tank_1: iso(-13000) } },
    { water_level_reported_at: {} }, { water_level_reported_at: { tank_1: iso(6000) } },
  ]) {
    const f = fixture('WaterTankLayout', { device: device(extra), online: true });
    assert.match(f.text(), /Last known/); assert.equal(fillNodes(f)[0].props.style.height, '35%');
    assert.doesNotMatch(fillNodes(f)[0].props.className, /is-live/); f.unmount();
  }
  const f = fixture('WaterTankLayout', { device: device({}), online: true });
  assert.match(fillNodes(f)[0].props.className, /is-live/); f.advance(13000); f.render();
  assert.doesNotMatch(fillNodes(f)[0].props.className, /is-live/); f.unmount();
});

test('refresh is a guarded read request; broker acceptance cannot update a level or its freshness', async () => {
  const pending = deferred(), props = { device: device({}), online: true };
  const f = fixture('WaterTankLayout', props, { requestWaterLevels: () => pending.promise });
  const refresh = namedButton(f, 'Refresh water levels');
  refresh.props.onClick(); refresh.props.onClick(); assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].method, 'requestWaterLevels');
  pending.resolve({ success: true, delivery: 'broker_accepted', hardwareConfirmed: false }); await settle(); f.render();
  assert.equal(fillNodes(f)[0].props.style.height, '35%'); assert.match(f.text(), /Waiting for the device/);
  const old = namedButton(f, 'Refresh water levels').props.onClick;
  props.online = false; f.render(); old(); assert.equal(f.calls.length, 1);
  props.online = true; f.render(); f.invalidate(); old(); assert.equal(f.calls.length, 1); f.unmount();
});

test('height settings validate before sending and serialize against duplicate, offline and revoked actions', async () => {
  const pending = deferred(), busy = [], saved = [];
  const props = { device: device({}), disabled: false, onBusyChange: value => busy.push(value), onSaved: value => saved.push(value) };
  const f = fixture('WaterTankSettings', props, { updateWaterTankConfig: () => pending.promise });
  const fields = () => f.nodes().find(node => node.type === 'WaterTankConfigFields');
  fields().props.onChange([{ id: 'tank_1', kind: 'tank', name: 'Roof tank', heightCm: '' }]); f.render();
  namedButton(f, 'Save tank configuration').props.onClick(); f.render(); assert.equal(f.calls.length, 0); assert.match(f.text(), /Enter a height/);
  fields().props.onChange([{ id: 'tank_1', kind: 'tank', name: 'Roof tank', heightCm: '220' }]); f.render();
  const save = namedButton(f, 'Save tank configuration').props.onClick;
  save(); save(); assert.equal(f.calls.length, 1); assert.deepEqual(busy, [true]);
  assert.equal(f.calls[0].args[1].vessels[0].height_cm, 220);
  pending.resolve({ config: config([tank('tank_1', { height_cm: 220 })]), hardwareConfirmed: false }); await settle(); f.render();
  assert.equal(saved.length, 1); assert.deepEqual(busy, [true, false]); assert.match(f.text(), /hardware application is not yet confirmed/);
  props.device = device({ can_control: false }); f.render(); save(); assert.equal(f.calls.length, 1);
  props.device = device({ is_online: false }); f.render(); save(); assert.equal(f.calls.length, 1);
  props.device = device({}); f.render(); props.disabled = true; f.render(); save(); assert.equal(f.calls.length, 1);
  props.disabled = false; f.render(); f.invalidate(); save(); assert.equal(f.calls.length, 1); f.unmount();
});
