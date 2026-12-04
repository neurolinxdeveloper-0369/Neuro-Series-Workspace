import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';

const apiSource = stripTypeScriptTypes(await readFile(new URL('../src/services/profile.ts', import.meta.url), 'utf8')).replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, '');
const uiSource = (await transformWithOxc(await readFile(new URL('../src/components/ProfileEditor.tsx', import.meta.url), 'utf8'), 'ProfileEditor.tsx', { jsx: { runtime: 'classic', pragma: 'jsx' } })).code.replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, '');
const profile = (id = 'account-a', name = 'Original') => ({ id, full_name: name, email: null, phone_number: null, avatar_url: null });
const deferred = () => { let resolve, reject; const promise = new Promise((yes,no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));

test('profile name API sends only validated name and publishes the canonical same-account profile', async () => {
  const calls = [], updates = []; let reply = { success: true, user: profile('account-a', 'New name') }, valid = true;
  const context = vm.createContext({ api: { patch: async (...args) => { calls.push(args); return reply; } }, authStorage: { getSessionIdentity: () => 'session-a', getAccountId: () => 'account-a', isCurrentSession: () => valid }, sessionStore: { updateProfile: (...args) => { updates.push(args); return true; } } });
  vm.runInContext(apiSource + '\nglobalThis.subject = profileApi;', context);
  const result = await context.subject.updateName(' New name '); assert.equal(result.full_name, 'New name');
  assert.equal(JSON.stringify(calls[0]), JSON.stringify(['/auth/me', { fullName: 'New name' }])); assert.equal(updates.length, 1);
  for (const name of ['', '  ', 'x'.repeat(81), 'bad\nname']) await assert.rejects(context.subject.updateName(name)); assert.equal(calls.length, 1);
  for (const value of [{ success: false, user: profile() }, { success: true, user: profile('another', 'New name') }, { success: true, user: profile('account-a', 'Old name') }]) { reply = value; await assert.rejects(context.subject.updateName('New name')); }
  assert.equal(updates.length, 1); valid = false; await assert.rejects(context.subject.updateName('New name'));
});

test('a late profile response cannot update a replacement session', async () => {
  const pending = deferred(), updates = []; let valid = true;
  const context = vm.createContext({ api: { patch: () => pending.promise }, authStorage: { getSessionIdentity: () => 'session-a', getAccountId: () => 'account-a', isCurrentSession: () => valid }, sessionStore: { updateProfile: (...args) => { updates.push(args); return true; } } });
  vm.runInContext(apiSource + '\nglobalThis.subject = profileApi;', context);
  const work = context.subject.updateName('New name'); valid = false; pending.resolve({ success: true, user: profile('account-a', 'New name') });
  await assert.rejects(work, /session changed/); assert.equal(updates.length, 0);
});

function uiFixture(updateName) {
  const props = { user: profile(), onSaved: value => saved.push(value) }, hooks = [], saved = [], calls = []; let cursor = 0, tree, effects = [], valid = true, identity = 'session-a', updates = 0;
  const context = vm.createContext({
    jsx: (type, props, ...children) => ({ type, props: { ...props, children: children.length === 1 ? children[0] : children } }),
    useState: initial => { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial; return [hooks[index], value => { updates++; hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef: initial => { const index = cursor++; return hooks[index] ||= { current: initial }; }, useId: () => 'fixture-name',
    useEffect: (effect,deps) => { const index = cursor++; if (!hooks[index] || deps.some((value,i) => value !== hooks[index].deps[i])) effects.push(() => { hooks[index]?.cleanup?.(); hooks[index] = { deps, cleanup: effect() }; }); },
    authStorage: { getSessionIdentity: () => identity, isCurrentSession: expected => valid && expected === identity },
    profileName: value => { const name = value.trim(); if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('Invalid name'); return name; },
    profileApi: { updateName: value => { calls.push(value); return updateName(value); } },
  });
  vm.runInContext(uiSource + '\nglobalThis.Component = ProfileEditor;', context);
  const render = () => { cursor = 0; effects = []; tree = context.Component(props); effects.forEach(effect => effect()); };
  const nodes = () => { const found = []; function visit(node) { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; found.push(node); visit(node.props?.children); } visit(tree); return found; };
  render();
  return { props, calls, saved, render, nodes, edit: name => { nodes().find(node => node.type === 'input').props.onChange({ target: { value: name } }); render(); }, submit: () => nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }), switchAccount: () => { identity = 'session-b'; props.user = profile('account-b', 'Second'); render(); }, invalidate: () => { valid = false; }, unmount: () => hooks.forEach(hook => hook?.cleanup?.()), updates: () => updates };
}

test('profile form coalesces repeated saves, retains draft on failure and does not show stale account data', async () => {
  const pending = deferred(); const f = uiFixture(() => pending.promise); f.edit('Draft name'); const oldSubmit = f.submit;
  oldSubmit(); oldSubmit(); assert.deepEqual(f.calls, ['Draft name']); pending.reject(new Error('offline')); await settle(); f.render();
  assert.equal(f.nodes().find(node => node.type === 'input').props.value, 'Draft name'); assert.ok(f.nodes().some(node => node.props?.role === 'alert')); assert.equal(f.saved.length, 0);
  f.switchAccount(); assert.equal(f.nodes().find(node => node.type === 'input').props.value, 'Second'); f.unmount();
});

test('a completed old profile save cannot clear a new account save gate or invoke its saved callback', async () => {
  const first = deferred(), second = deferred(); let count = 0; const f = uiFixture(() => ++count === 1 ? first.promise : second.promise);
  f.edit('First edit'); f.submit(); f.switchAccount(); f.edit('Second edit'); f.submit(); first.resolve(profile('account-a','First edit')); await settle(); f.render(); f.submit();
  assert.equal(f.calls.length, 2); assert.equal(f.saved.length, 0); second.resolve(profile('account-b','Second edit')); await settle(); f.render(); assert.equal(f.saved[0].id, 'account-b'); f.unmount();
});

test('profile results after unmount never write component state or notify its parent', async () => {
  const pending = deferred(); const f = uiFixture(() => pending.promise); f.edit('Saved'); f.submit(); f.unmount(); const before = f.updates(); pending.resolve(profile('account-a','Saved')); await settle(); assert.equal(f.updates(), before); assert.equal(f.saved.length, 0);
});
