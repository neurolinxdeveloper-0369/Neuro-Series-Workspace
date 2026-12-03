import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = await readFile(new URL('../../src/components/DevicesToolbar.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const module = { exports: {} };
vm.runInNewContext(code, { module, exports: module.exports, require: name => name === './DevicesToolbar.css' ? {} : name === 'lucide-react' ? {} : require(name) });
const walk = node => Array.isArray(node) ? node.flatMap(walk) : node && typeof node === 'object' && node.props ? [node, ...walk(node.props.children)] : [];

test('duplicate room labels stay separately selectable using their stable IDs', () => {
  const selected = [];
  const tree = module.exports.DevicesToolbar({ rooms: [{ id: 'first-bedroom', name: 'Bedroom' }, { id: 'second-bedroom', name: 'Bedroom' }],
    room: 'second-bedroom', onRoom: id => selected.push(id), search: '', onSearch() {}, status: 'all', onStatus() {}, view: 'grid', onView() {} });
  const rooms = walk(tree).filter(node => node.type === 'button' && node.props.children === 'Bedroom');
  assert.equal(rooms.length, 2); assert.equal(rooms[0].props['aria-pressed'], false); assert.equal(rooms[1].props['aria-pressed'], true);
  rooms[0].props.onClick(); rooms[1].props.onClick();
  assert.deepEqual(selected, ['first-bedroom', 'second-bedroom']);
});
