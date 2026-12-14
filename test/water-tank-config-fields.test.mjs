import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';
import { MAX_WATER_VESSELS } from '../server/src/config/water-tank.ts';
import { createWaterTankDraft, buildWaterTankConfig } from '../src/utils/waterTankDraft.ts';

const source = (await transformWithOxc(await readFile(new URL('../src/components/WaterTankConfigFields.tsx', import.meta.url), 'utf8'), 'WaterTankConfigFields.tsx', { jsx: { runtime: 'classic', pragma: 'jsx' } })).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '');
function fixture(config) {
  const refs = []; let cursor = 0, tree, rows;
  const context = vm.createContext({ MAX_WATER_VESSELS, Plus: 'Plus', Trash2: 'Trash2', useRef: initial => refs[cursor++] ||= { current: initial }, jsx: (type, props, ...children) => ({ type, props: { ...props, children } }) });
  vm.runInContext(source + '\nglobalThis.subject={WaterTankConfigFields};', context);
  rows = createWaterTankDraft(config);
  const render = (disabled = false) => { cursor = 0; tree = context.subject.WaterTankConfigFields({ value: rows, onChange: value => { rows = value; }, disabled }); };
  const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  const nodes = () => { const out = []; const walk = node => { if (Array.isArray(node)) return node.forEach(walk); if (!node || typeof node !== 'object') return; out.push(node); walk(node.props?.children); }; walk(tree); return out; };
  render();
  return { render, nodes, text: () => text(tree), rows: () => rows, setRows: value => { rows = value; }, build: () => buildWaterTankConfig(rows), button: label => nodes().find(node => node.type === 'button' && (node.props['aria-label'] === label || text(node).trim() === label)) };
}

test('TNK setup starts with one required tank and one optional sump; an unused sump is omitted rather than given a fake height', () => {
  const f = fixture(); assert.equal(f.rows().length, 2); assert.equal(f.build().config, null);
  f.setRows(f.rows().map(row => row.kind === 'tank' ? { ...row, heightCm: '200' } : row));
  const built = f.build(); assert.equal(built.error, null); assert.equal(built.config.vessels.length, 1); assert.equal(built.config.vessels[0].height_cm, 200);
  f.setRows(f.rows().map(row => row.kind === 'sump' ? { ...row, heightCm: '135.5' } : row));
  assert.equal(f.build().config.vessels[1].height_cm, 135.5);
});

test('draft heights reject blank tanks, nondecimal input, nonfinite and out-of-range values without converting them to zero', () => {
  for (const heightCm of ['', '0', '-1', '.5', '10001', 'NaN', 'Infinity', '0x10', '1e3']) {
    const f = fixture(); f.setRows([{ id: 'tank_1', kind: 'tank', name: 'Tank 1', heightCm }]);
    assert.equal(f.build().config, null, heightCm); assert.ok(f.build().error, heightCm);
  }
  const f = fixture(); f.setRows([{ id: 'tank_1', kind: 'tank', name: '', heightCm: '200' }]); assert.equal(f.build().config, null);
});

test('the controlled editor supports more than five containers, caps rows at16 and keeps IDs stable after removing and adding', () => {
  const f = fixture();
  while (f.rows().length < MAX_WATER_VESSELS) { f.button('Add tank').props.onClick(); f.render(); }
  assert.equal(f.rows().length, 16); assert.equal(f.button('Add sump').props.disabled, true);
  f.button('Add tank').props.onClick(); assert.equal(f.rows().length, 16);
  const removedId = f.rows().at(-1).id;
  f.button(`Remove ${f.rows().at(-1).name}`).props.onClick(); f.render();
  f.button('Add tank').props.onClick(); f.render(); assert.notEqual(f.rows().at(-1).id, removedId);
  f.setRows(f.rows().map(row => ({ ...row, heightCm: '150' }))); assert.equal(f.build().config.vessels.length, 16);
});

test('at least one tank remains and disabled setup cannot alter saved or in-flight configuration', () => {
  const f = fixture(); assert.equal(f.button('Remove Tank 1').props.disabled, true); f.button('Remove Tank 1').props.onClick(); assert.equal(f.rows().length, 2);
  f.render(true); const before = JSON.stringify(f.rows()); f.button('Add tank').props.onClick(); f.button('Remove Sump 1').props.onClick();
  f.nodes().find(node => node.type === 'input').props.onChange({ target: { value: 'Changed' } }); assert.equal(JSON.stringify(f.rows()), before);
});

test('saved configuration restores exact container IDs, names and heights without inventing another sump', () => {
  const config = { version: 1, vessels: [{ id: 'tank_7', kind: 'tank', name: 'Roof tank', height_cm: 240 }] };
  const f = fixture(config); assert.equal(f.rows().length, 1); assert.equal(f.rows()[0].id, 'tank_7'); assert.equal(JSON.stringify(f.build().config), JSON.stringify(config));
  f.button('Add tank').props.onClick(); assert.equal(f.rows()[1].id, 'tank_8');
});
