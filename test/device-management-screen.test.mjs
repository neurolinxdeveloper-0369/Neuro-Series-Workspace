import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';

const compiled = (await transformWithOxc(await readFile(new URL('../src/components/DeviceManagementScreen.tsx', import.meta.url), 'utf8'),
  'DeviceManagementScreen.tsx', { jsx: { runtime: 'classic', pragma: 'fixtureJsx' } })).code
  .replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '');

function fixture() {
  let cursor = 0, tree, closes = 0;
  const hooks = [], effects = [];
  const props = { device: { id: 'device-a', home_id: 'home-a', custom_name: 'Living room panel', room_id: null },
    rooms: [], devices: [], onSaved() {}, onRemoved() {}, onClose() { closes++; } };
  const context = vm.createContext({ Event, ArrowLeft: 'ArrowLeft', DeviceManagement: 'DeviceManagement',
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = initial;
      return [hooks[index], value => { hooks[index] = value; }]; },
    useRef(initial) { return hooks[cursor++] ||= { current: initial }; },
    useEffect(effect) { const index = cursor++; if (!(index in hooks)) { hooks[index] = true; effects.push(effect); } },
    fixtureJsx: (type, attributes, ...children) => ({ type, props: { ...attributes, children } }),
  });
  vm.runInContext(compiled + '\nglobalThis.Component = DeviceManagementScreen;', context);
  const render = () => { cursor = 0; tree = context.Component(props); for (const effect of effects.splice(0)) effect(); };
  const nodes = () => { const found = []; const walk = node => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    found.push(node); walk(node.props?.children);
  }; walk(tree); return found; };
  render();
  return { props, render, nodes, closes: () => closes,
    back: () => nodes().find(node => node.type === 'button'),
    form: () => nodes().find(node => node.type === 'DeviceManagement'),
    setDialog: dialog => { tree.props.ref.current = { querySelector: () => dialog }; },
  };
}

test('standalone management screen retains the existing form callbacks and returns to device controls', () => {
  const f = fixture();
  assert.equal(f.form().props.standalone, true);
  assert.equal(f.form().props.device, f.props.device);
  assert.equal(f.form().props.onSaved, f.props.onSaved);
  assert.equal(f.form().props.onRemoved, f.props.onRemoved);
  assert.equal(f.back().props['data-device-dismiss'], true);
  f.back().props.onClick();
  assert.equal(f.closes(), 1);
});

test('a busy save or LED update blocks even a captured back handler until the operation completes', () => {
  const f = fixture(); const capturedBack = f.back().props.onClick;
  f.form().props.onBusyChange(true);
  capturedBack(); assert.equal(f.closes(), 0);
  f.render(); assert.equal(f.back().props.disabled, true);
  f.form().props.onBusyChange(false);
  f.render(); assert.equal(f.back().props.disabled, false);
  capturedBack(); assert.equal(f.closes(), 1);
});

test('back closes deletion review first and never leaves the page or dismisses a pending deletion', () => {
  const f = fixture(); const events = [];
  f.setDialog({ dispatchEvent: event => events.push([event.type, event.cancelable]) });
  f.back().props.onClick();
  assert.deepEqual(events, [['cancel', true]]); assert.equal(f.closes(), 0);
  f.form().props.onBusyChange(true);
  f.back().props.onClick();
  assert.equal(events.length, 1); assert.equal(f.closes(), 0);
});
