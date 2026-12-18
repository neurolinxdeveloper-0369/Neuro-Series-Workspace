import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';
import { hardwareIconLabel, matchesHardwareIcon } from '../src/utils/iconLabels.ts';

const HARDWARE_ICONS = [...(await readFile(new URL('../src/utils/icons.ts', import.meta.url), 'utf8')).matchAll(/"([^"\n]+\.png)"/g)].map(match => match[1]);
const source = (await transformWithOxc(await readFile(new URL('../src/components/AssignmentIconPicker.tsx', import.meta.url), 'utf8'), 'AssignmentIconPicker.tsx', {
  jsx: { runtime: 'classic', pragma: 'jsx' },
})).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '');
let fixtureId = 0;
function fixture(value = '') {
  let cursor = 0, tree;
  const hooks = [], changes = [];
  const id = `picker-${fixtureId++}`;
  const props = { label: 'Device', value, disabled: false, onChange(next) { changes.push(next); props.value = next; } };
  const context = vm.createContext({
    HARDWARE_ICONS, hardwareIconLabel, matchesHardwareIcon,
    ChevronDown: 'ChevronDown', Power: 'Power', Search: 'Search', ApplianceIcon: 'ApplianceIcon',
    useId() { return id; },
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = initial; return [hooks[index], next => { hooks[index] = typeof next === 'function' ? next(hooks[index]) : next; }]; },
    jsx(type, attributes, ...children) { return { type, props: { ...attributes, children } }; },
  });
  vm.runInContext(source + '\nglobalThis.Component=AssignmentIconPicker;', context);
  const render = () => { cursor = 0; tree = context.Component(props); };
  const textOf = node => Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  const nodes = () => { const result = []; const visit = node => { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; result.push(node); visit(node.props?.children); }; visit(tree); return result; };
  const button = label => nodes().find(node => node.type === 'button' && (node.props['aria-label'] === label || textOf(node).trim() === label));
  render();
  return { props, changes, render, nodes, button, text: () => textOf(tree), search: () => nodes().find(node => node.type === 'input'), choices: () => nodes().filter(node => node.type === 'button' && node.props['aria-label']?.startsWith('Select ')) };
}

test('assignment icon picker stays collapsed until requested and labels bundled lazy artwork accessibly', () => {
  const f = fixture();
  assert.equal(f.button('Choose icon for Device').props['aria-expanded'], false);
  assert.equal(f.nodes().some(node => node.type === 'ApplianceIcon'), false);
  f.button('Choose icon for Device').props.onClick(); f.render();
  const toggle = f.button('Choose icon for Device'), region = f.nodes().find(node => node.props?.role === 'region');
  assert.equal(toggle.props['aria-expanded'], true); assert.equal(toggle.props['aria-controls'], region.props.id);
  assert.equal(region.props['aria-label'], 'Icons for Device'); assert.equal(f.search().props['aria-label'], 'Search icons for Device');
  assert.equal(f.choices().length, HARDWARE_ICONS.length);
  for (const icon of f.nodes().filter(node => node.type === 'ApplianceIcon')) { assert.equal(icon.props.white, false); assert.equal(icon.props.lazy, true); assert.ok(HARDWARE_ICONS.includes(icon.props.filename)); }
  assert.equal(f.choices().some(node => node.props['aria-label'].includes('Screenshot_')), false);
});

test('actual picker search uses reviewed names and sends only a chosen built-in filename', () => {
  const f = fixture(); f.button('Choose icon for Device').props.onClick(); f.render();
  f.search().props.onChange({ target: { value: 'fan' } }); f.render();
  const expected = HARDWARE_ICONS.filter(filename => matchesHardwareIcon(filename, 'fan'));
  assert.ok(expected.length > 0); assert.equal(f.choices().length, expected.length);
  assert.deepEqual(f.nodes().filter(node => node.type === 'ApplianceIcon').map(node => node.props.filename), expected);
  f.choices()[0].props.onClick(); f.render();
  assert.deepEqual(f.changes, [expected[0]]); assert.equal(f.button('Choose icon for Device').props['aria-expanded'], false);
  assert.ok(f.text().includes(hardwareIconLabel(expected[0])));
  f.button('Choose icon for Device').props.onClick(); f.render();
  f.search().props.onChange({ target: { value: 'zzzz-no-fixture-icon' } }); f.render();
  assert.equal(f.choices().length, 0); assert.match(f.text(), /No icons match/);
});

test('unknown stored values never become image paths and clearing restores the model icon', () => {
  const f = fixture('https://untrusted.example.test/private.png');
  assert.equal(f.nodes().some(node => node.type === 'ApplianceIcon'), false); assert.match(f.text(), /Default model icon/);
  f.props.value = HARDWARE_ICONS[0]; f.render(); assert.equal(f.nodes().find(node => node.type === 'ApplianceIcon').props.filename, HARDWARE_ICONS[0]);
  f.button('Choose icon for Device').props.onClick(); f.render();
  f.button('Use default model icon').props.onClick(); f.render();
  assert.deepEqual(f.changes, ['']); assert.match(f.text(), /Default model icon/); assert.equal(f.nodes().some(node => node.type === 'ApplianceIcon'), false);
});

test('disabled assignment preserves the selected icon and search draft without invoking a change', () => {
  const f = fixture(HARDWARE_ICONS[0]); f.props.disabled = true; f.render();
  f.button('Choose icon for Device').props.onClick(); f.render(); assert.equal(f.search(), undefined);
  f.props.disabled = false; f.render(); f.button('Choose icon for Device').props.onClick(); f.render();
  f.search().props.onChange({ target: { value: 'fan' } }); f.render();
  f.props.disabled = true; f.render(); f.search().props.onChange({ target: { value: 'light' } });
  f.choices()[0].props.onClick(); f.button('Use default model icon').props.onClick(); f.render();
  assert.equal(f.search().props.value, 'fan'); assert.deepEqual(f.changes, []); assert.equal(f.props.value, HARDWARE_ICONS[0]);
  assert.equal(f.choices().every(node => node.props.disabled), true);
});
