import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { test } from 'node:test';
import * as deviceModels from '../dist/config/device-models.js';
import * as waterTank from '../dist/config/water-tank.js';

const cacheModule = { exports: {} };
const cacheSource = await readFile(new URL('../../src/utils/deviceCache.ts', import.meta.url), 'utf8');
vm.runInNewContext(ts.transpileModule(cacheSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module: cacheModule, exports: cacheModule.exports });
const { clearPrivateDeviceCaches, deviceCacheKey } = cacheModule.exports;
const freshnessModule = { exports: {} };
const voiceModule = { exports: {} };
const voiceSource = await readFile(new URL('../../src/utils/voiceInput.ts', import.meta.url), 'utf8');
vm.runInNewContext(ts.transpileModule(voiceSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: voiceModule, exports: voiceModule.exports, setTimeout, clearTimeout });
const freshnessSource = await readFile(new URL('../../src/utils/deviceFreshness.ts', import.meta.url), 'utf8');
vm.runInNewContext(ts.transpileModule(freshnessSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: freshnessModule, exports: freshnessModule.exports,
  require: id => { assert.equal(id, '../../server/src/config/water-tank.ts'); return waterTank; } });
async function frontendUtility(name, dependencies = {}) {
  const module = { exports: {} };
  const utilitySource = await readFile(new URL('../../src/utils/' + name + '.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(utilitySource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, require: id => { assert.ok(id in dependencies, id); return dependencies[id]; } });
  return module.exports;
}
const commandStatus = await frontendUtility('commandStatus');
const reportSummary = await frontendUtility('deviceReportSummary', {
  '../../server/src/config/device-models.ts': deviceModels, './deviceFreshness.ts': freshnessModule.exports, './commandStatus.ts': commandStatus,
});
const source = await readFile(new URL('../../src/components/AiAssistantModal.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const notificationSource = await readFile(new URL('../../src/hooks/useNotifications.ts', import.meta.url), 'utf8');
const notificationCode = ts.transpileModule(notificationSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const notificationStateModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(await readFile(new URL('../../src/utils/notificationState.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: notificationStateModule, exports: notificationStateModule.exports, Date, BigInt });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function fixture() {
  const response = deferred(), effects = [], commands = [], writes = [], timers = new Map();
  let identity = 'session-a', recognition, chatCalls = 0;
  class Recognition { constructor() { recognition = this; } start() {} abort() { this.aborted = true; } }
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: { useState: value => [value, next => writes.push(next)], useRef: value => ({ current: value }), useEffect: callback => { const cleanup = callback(); if (cleanup) effects.push(cleanup); } },
    'lucide-react': new Proxy({}, { get: () => 'icon' }),
    '../utils/assets': { getAssetUrl: path => path },
    '../services/ai': { aiApi: { getStatus: async () => ({ ollama: { available: false } }), chat: () => { chatCalls++; return response.promise; } } },
    '../services/auth': { authStorage: { getSessionIdentity: () => identity, isCurrentSession: expected => expected === identity } },
    '../../server/src/config/device-models': deviceModels,
    '../utils/deviceFreshness': freshnessModule.exports,
    '../utils/voiceInput': voiceModule.exports,
    '../utils/commandStatus': commandStatus,
    '../utils/deviceReportSummary': reportSummary,
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; },
    console: { warn() {} }, window: { SpeechRecognition: Recognition },
    setTimeout: callback => { const id = timers.size + 1; timers.set(id, callback); return id; }, clearTimeout: id => timers.delete(id), Date,
  });
  const tree = module.exports.AiAssistantModal({ isOpen: true, homeId: 'home-a', onClose() {}, devices: [{ device_id: 'panel-a', model_code: 'PN', switches: { 1: true }, is_online: true, last_seen_at: new Date().toISOString(), endpoints: [{ endpoint_index: 1, endpoint_type: 'RELAY' }] }], onToggleSwitch: async (...args) => { commands.push(args); return { delivery: 'broker_accepted', hardwareConfirmed: false, deviceId: args[0], channel: args[1] + 1, state: args[2], switches: { 1: true } }; } });
  const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '';
  function find(predicate, node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.map(child => find(predicate, child)).find(Boolean);
    if (predicate(node)) return node;
    return node.props?.children === undefined ? undefined : find(predicate, node.props.children);
  }
  return { response, commands, writes, logout: () => { identity = 'session-b'; }, close: () => effects.forEach(cleanup => cleanup()),
    send: () => find(node => node.type === 'button' && text(node).includes('Raise Complaint'), tree).props.onClick(),
    report: () => find(node => node.type === 'button' && text(node).includes('Living Room Switches'), tree).props.onClick(),
    control: () => find(node => node.type === 'button' && text(node).includes('Turn off all'), tree).props.onClick(),
    mic: () => find(node => node.type === 'button' && node.props.title === 'Voice command', tree)?.props.onClick(),
    get recognition() { return recognition; }, get chatCalls() { return chatCalls; },
  };
}

test('a late failed AI request cannot run local device actions after logout or modal disposal', async () => {
  for (const exit of ['logout', 'close']) {
    const h = fixture(); const work = h.send();
    assert.equal(h.chatCalls, 1);
    h[exit](); h.response.reject(new Error('request completed after exit'));
    await work;
    assert.deepEqual(h.commands, [], exit);
  }
});

test('read-only AI reports and explicit controls use the validated local path without a provider', async () => {
  const h = fixture(); await h.report();
  assert.deepEqual(h.commands, []); assert.equal(h.chatCalls, 0);
  await h.control(); assert.deepEqual(h.commands, [['panel-a', 0, false]]); assert.equal(h.chatCalls, 0); h.close();
});

test('a delayed AI reply and an obsolete voice callback cannot enter a later session', async () => {
  const h = fixture(); const work = h.send(); const writes = h.writes.length;
  h.logout(); h.response.resolve({ reply: 'private old-home response', provider: 'ollama' });
  await work; assert.equal(h.writes.length, writes); h.close();
  const voice = fixture(); voice.mic(); assert.ok(voice.recognition);
  voice.logout(); voice.recognition.onresult({ results: [[{ transcript: 'turn off all' }]] });
  assert.equal(voice.chatCalls, 0); voice.close(); assert.equal(voice.recognition.aborted, true);
});

test('private device snapshots are isolated and logout removes legacy snapshots without deleting preferences', () => {
  const values = new Map([
    [deviceCacheKey('account-a', 'switches:panel'), 'private a'], [deviceCacheKey('account-b', 'switches:panel'), 'private b'],
    ['neuro_switch_configs_panel', 'legacy name'], ['neuro_touch_panel_TP8_8', 'legacy name'], ['neuro_gate_triggers_gate', '12'],
    ['neuro_biometrics:account-a', 'enabled'], ['neuro_sign_in_identifier', 'remembered'], ['neuro_ota_admin_token', 'unrelated admin'],
  ]);
  assert.equal(values.get(deviceCacheKey(undefined, 'switches:panel')), undefined);
  assert.equal(values.get(deviceCacheKey('account-a', 'switches:panel')), 'private a');
  assert.notEqual(deviceCacheKey('a:b', 'x'), deviceCacheKey('a', 'b:x'));
  clearPrivateDeviceCaches({ get length() { return values.size; }, key: index => [...values.keys()][index] ?? null, removeItem: key => values.delete(key) });
  assert.deepEqual([...values.keys()].sort(), ['neuro_biometrics:account-a', 'neuro_sign_in_identifier', 'neuro_ota_admin_token'].sort());
});

function notificationFixture() {
  const load = deferred(), permission = deferred(), read = deferred(), writes = [], effects = [], storage = new Map();
  let identity = 'session-a';
  const module = { exports: {} };
  const dependencies = {
    react: { useState: value => [value, next => writes.push(next)], useRef: value => ({ current: value }), useEffect: callback => { const cleanup = callback(); if (cleanup) effects.push(cleanup); } },
    '../services/api': { api: { get: () => load.promise, post: () => read.promise } },
    '../services/auth': { authStorage: { getSessionIdentity: () => identity, isCurrentSession: expected => expected === identity } },
    '../services/deviceFeatures': { isNativeDevice: false, deviceFeatures: { notificationPermission: request => request ? permission.promise : Promise.resolve('prompt'), showNotification: async () => { throw new Error('Old-session alert must not run'); } } },
    '../utils/notificationState': notificationStateModule.exports,
    '@capacitor/app': { App: {} },
  };
  vm.runInNewContext(notificationCode, { module, exports: module.exports, require: name => dependencies[name],
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    window: { setInterval: () => 1, addEventListener() {}, removeEventListener() {} },
    document: { hidden: false, addEventListener() {}, removeEventListener() {} }, clearInterval() {}, BigInt, Date,
  });
  const hook = module.exports.useNotifications('account-a');
  return { hook, load, permission, read, writes, storage, logout: () => { identity = 'session-b'; }, close: () => effects.forEach(cleanup => cleanup()) };
}

test('notification responses and permission results do not update another login session', async () => {
  const h = notificationFixture(); const update = h.hook.setSystemEnabled(true);
  await Promise.resolve(); const before = h.writes.length;
  h.logout(); h.permission.resolve('granted'); h.load.resolve({ notifications: [{ id: '1', detail: 'Private account A' }] });
  await update; await Promise.resolve();
  assert.equal(h.storage.size, 0); assert.equal(h.writes.length, before); h.close();
  const read = notificationFixture(); const mark = read.hook.markRead(['1']);
  await Promise.resolve(); const writes = read.writes.length;
  read.logout(); read.read.resolve({}); await mark;
  assert.equal(read.writes.length, writes); read.close();
});
