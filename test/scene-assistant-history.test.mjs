import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { getControllableRelayChannels } from '../server/src/config/device-models.ts';
import { isDeviceOnline } from '../src/utils/deviceFreshness.ts';
import { VoiceInputController, voiceStateMessage } from '../src/utils/voiceInput.ts';
import * as commandStatus from '../src/utils/commandStatus.ts';
import { deviceReportSummary } from '../src/utils/deviceReportSummary.ts';

const sources = new Map(await Promise.all(['AiAssistantModal', 'HistoryPanel'].map(async name => {
  const source = await readFile(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8');
  const compiled = await transformWithOxc(source, name + '.tsx', { jsx: { runtime: 'classic', pragma: 'fixtureJsx', pragmaFrag: 'fixtureFragment' } });
  return [name, compiled.code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '')];
})));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));
const controlledDevice = (model_code = 'PN', extra = {}) => ({ id: 'record', device_id: 'panel', model_code, can_control: true, is_online: true, last_seen_at: new Date().toISOString(), endpoints: [{ endpoint_index: 1, endpoint_type: 'RELAY' }], ...extra });
const receipt = { success: true, delivery: 'broker_accepted', hardwareConfirmed: false };
const scene = (id, name, type = 'scene') => ({ id, name, type, isActive: true, actions: [], roomId: 'all', icon: 'sun' });
const action = (index, delivery, extra = {}) => ({ index, deviceId: 'panel-' + index, device: 'Panel ' + index, channel: index + 1, switchName: 'Light', target: 'on', sent: delivery === 'broker_accepted', delivery, hardwareConfirmed: false, ...extra });
const result = actions => ({ success: actions.every(row => row.sent), runId: 'run-a', requestId: 'request-a', outcome: 'partial', executedActions: actions.filter(row => row.sent).length, failedActions: actions.filter(row => !row.sent).length, results: actions, hardwareConfirmed: false, historySaved: true });

function fixture(name, props, exportName = name) {
  let tree, cursor = 0, identity = 'session-a', changes = 0, backendCalls = 0;
  const hooks = []; let effects = [];
  const react = {
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial; return [hooks[index], value => { changes++; hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef(initial) { const index = cursor++; return hooks[index] ||= { current: initial }; },
    useEffect(effect, deps) { const index = cursor++; const previous = hooks[index]; if (!previous || !deps || deps.some((value, key) => value !== previous.deps[key])) effects.push(() => { previous?.cleanup?.(); hooks[index] = { deps, cleanup: effect() }; }); },
  };
  const jsx = (type, props, ...children) => {
    const complete = { ...props, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) };
    return typeof type === 'function' ? type(complete) : { type, props: complete };
  };
  const icons = Object.fromEntries(['X', 'Send', 'Sparkles', 'RotateCcw', 'Mic', 'MicOff', 'CheckCircle2', 'ArrowRight', 'Cpu', 'ExternalLink'].map(key => [key, key]));
  const context = vm.createContext({ ...react, ...icons, fixtureJsx: jsx, fixtureFragment: 'Fragment', Modal: 'Modal',
    getAssetUrl: value => value, getControllableRelayChannels, isDeviceOnline, VoiceInputController, voiceStateMessage, ...commandStatus, deviceReportSummary,
    authStorage: { getSessionIdentity: () => identity, isCurrentSession: expected => expected === identity },
    aiApi: { getStatus: async () => ({ ollama: { available: false } }), chat: async () => { backendCalls++; throw new Error('Scene intents must not call a provider'); } },
    console: { warn() {} }, Date, setTimeout: () => 1, clearTimeout() {}, window: {},
  });
  vm.runInContext(sources.get(name) + '\nglobalThis.TestComponent = ' + exportName + ';', context);
  const render = () => { cursor = 0; effects = []; tree = context.TestComponent(props); const pending = effects; effects = []; pending.forEach(effect => effect()); return tree; };
  const nodes = () => { const all = []; const visit = node => { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; if (node.type) all.push(node); visit(node.props?.children); }; visit(tree); return all; };
  const text = () => { const content = node => Array.isArray(node) ? node.map(content).join(' ') : node && typeof node === 'object' ? content(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : ''; return content(tree).replace(/\s+/g, ' ').trim(); };
  render();
  return { render, nodes, text, props, browser: context.window, get changes() { return changes; }, get backendCalls() { return backendCalls; },
    send(query) { nodes().find(node => node.type === 'input').props.onChange({ target: { value: query } }); render(); return nodes().find(node => node.type === 'button' && node.props.title === 'Send message').props.onClick; },
    logout() { identity = 'session-b'; }, close() { hooks.forEach(hook => hook?.cleanup?.()); },
  };
}

test('read-only assistant answers use real registered reports without calling a provider or sending controls', async () => {
  let controls = 0;
  const now = new Date().toISOString();
  const f = fixture('AiAssistantModal', { isOpen: true, onClose() {}, currentHomeName: 'Fixture home',
    rooms: [{ id: 'living', name: 'Living room' }], devices: [controlledDevice('PN', { room_id: 'living', custom_name: 'Panel', switches: { 1: true }, switch_reported_at: { 1: now } })],
    onToggleSwitch: () => { controls++; },
  });
  await f.send('show living room switches')(); f.render();
  assert.match(f.text(), /1 registered switch channel/); assert.match(f.text(), /Device reported: ON/);
  await f.send('show Wi-Fi RSSI')(); f.render();
  assert.match(f.text(), /RSSI: Unavailable/); assert.doesNotMatch(f.text(), /-58 dBm/);
  assert.equal(f.backendCalls, 0); assert.equal(controls, 0); f.close();
});

test('sending or resetting a conversation cancels dictation before a late transcript can overwrite the draft', async () => {
  for (const action of ['send', 'reset']) {
    const pending = deferred(); let recognition;
    const f = fixture('AiAssistantModal', { isOpen: true, onClose() {}, devices: [controlledDevice()], onToggleSwitch: () => pending.promise });
    f.browser.SpeechRecognition = class { constructor() { recognition = this; } start() {} abort() { this.aborted = true; } };
    f.nodes().find(node => node.type === 'button' && node.props.title === 'Voice command').props.onClick();
    const late = recognition.onresult;
    const work = action === 'send' ? f.send('turn on light')() : f.nodes().find(node => node.type === 'button' && node.props.title === 'Reset conversation').props.onClick();
    assert.equal(recognition.aborted, true);
    late({ results: [[{ transcript: 'obsolete voice text' }]] });
    f.render(); assert.equal(f.nodes().find(node => node.type === 'input').props.value, '');
    pending.resolve(receipt); await work; f.close();
  }
});

test('device assistant awaits the broker receipt without provider fallback, duplicate sends or physical success claims', async () => {
  const pending = deferred(); const commands = [];
  const f = fixture('AiAssistantModal', { isOpen: true, homeId: 'home-a', onClose() {}, devices: [controlledDevice()], onToggleSwitch: (...args) => { commands.push(args); return pending.promise; } });
  const send = f.send('turn on light'); const work = send(); await send();
  assert.deepEqual(commands, [['panel', 0, true]]); assert.equal(f.backendCalls, 0);
  f.render(); assert.equal(f.nodes().find(node => node.type === 'input').props.disabled, true);
  assert.match(f.text(), /Waiting for device command delivery results\. Physical device state still requires telemetry\./);
  assert.ok(f.nodes().some(node => node.props.role === 'status' && node.props['aria-live'] === 'polite'));
  assert.doesNotMatch(f.text(), /Done!|command\(s\) accepted|Reviewed device commands/);
  pending.resolve(receipt); await work; f.render();
  assert.match(f.text(), /1 request sent/); assert.match(f.text(), /device report is still needed/);
  assert.doesNotMatch(f.text(), /Waiting for device command delivery results/);
  assert.doesNotMatch(f.text(), /Done!|Light Turned ON|All Off executed|have switched/); f.close();
});

test('closing or changing homes during a pending command reopens a usable assistant and old completion cannot clear newer work', async () => {
  for (const exit of ['close', 'home']) {
    const previous = deferred(), latest = deferred(), commands = [];
    const f = fixture('AiAssistantModal', { isOpen: true, homeId: 'home-a', onClose() {}, devices: [controlledDevice()], onToggleSwitch: (...args) => { commands.push(args); return commands.length === 1 ? previous.promise : latest.promise; } });
    const oldSend = f.send('turn on light'); const oldWork = oldSend(); f.render();
    if (exit === 'close') { f.props.isOpen = false; f.render(); f.props.isOpen = true; }
    else { f.props.homeId = 'home-b'; f.render(); f.props.homeId = 'home-a'; }
    f.render(); f.render();
    assert.equal(f.nodes().find(node => node.type === 'input').props.disabled, false, exit);
    assert.doesNotMatch(f.text(), /Waiting for device command delivery results/);
    await oldSend(); assert.equal(commands.length, 1, 'a captured old send callback stays invalid after scope returns');
    const newSend = f.send('turn on light'); const newWork = newSend(); f.render(); assert.equal(commands.length, 2);
    previous.resolve(receipt); await oldWork; f.render();
    assert.equal(f.nodes().find(node => node.type === 'input').props.disabled, true, 'old completion cannot clear the new busy state');
    assert.match(f.text(), /Waiting for device command delivery results/);
    assert.doesNotMatch(f.text(), /command\(s\) accepted|Reviewed device commands/);
    await newSend(); assert.equal(commands.length, 2, 'old finalizer cannot unlock duplicate submission');
    latest.resolve(receipt); await newWork; f.render();
    assert.equal(f.nodes().find(node => node.type === 'input').props.disabled, false);
    assert.doesNotMatch(f.text(), /Waiting for device command delivery results/);
    assert.equal(f.text().match(/1 request sent/g)?.length, 1); f.close();
  }
});

test('scope changes stop queued device actions and stale replies without waiting for old command promises to settle', async () => {
  for (const exit of ['close', 'home']) {
    const pending = deferred(), commands = [];
    const f = fixture('AiAssistantModal', { isOpen: true, homeId: 'home-a', onClose() {}, devices: Array.from({ length: 5 }, (_, index) => controlledDevice('PN', { device_id: 'panel-' + index })), onToggleSwitch: (...args) => { commands.push(args); return pending.promise; } });
    const work = f.send('turn off all')(); assert.equal(commands.length, 4);
    if (exit === 'close') f.props.isOpen = false; else f.props.homeId = 'home-b';
    f.render(); pending.resolve(receipt); await work; f.render();
    assert.equal(commands.length, 4); assert.doesNotMatch(f.text(), /command\(s\) accepted|Reviewed device commands/);
    f.props.isOpen = true; f.render(); f.render(); assert.equal(f.nodes().find(node => node.type === 'input').props.disabled, false); f.close();
  }
});

test('assistant excludes stale, read-only, unsupported and unregistered controls and maps meter switch1', async () => {
  const commands = [];
  const devices = [controlledDevice('IR1'), controlledDevice('GATE'), controlledDevice('MTR'), controlledDevice('PN', { can_control: false }), controlledDevice('PN', { last_seen_at: new Date(Date.now() - 30000).toISOString() }), controlledDevice('EMS3', { device_id: 'meter', endpoints: [{ endpoint_index: 4, endpoint_type: 'RELAY' }] })];
  const f = fixture('AiAssistantModal', { isOpen: true, onClose() {}, devices, onToggleSwitch: async (...args) => { commands.push(args); return receipt; } });
  await f.send('turn off all switches')(); f.render();
  assert.deepEqual(commands, [['meter', 0, false]]); assert.equal(f.backendCalls, 0); f.close();
});

test('assistant retains uncertain delivery without resend and requires an exact device before ambiguous ON', async () => {
  const commands = [];
  const f = fixture('AiAssistantModal', { isOpen: true, onClose() {}, devices: [controlledDevice()], onToggleSwitch: async (...args) => { commands.push(args); throw new Error('response lost'); } });
  await f.send('turn on light')(); f.render(); assert.equal(commands.length, 1); assert.equal(f.backendCalls, 0);
  assert.match(f.text(), /1 unconfirmed/); assert.match(f.text(), /before retrying/); f.close();
  const ambiguous = fixture('AiAssistantModal', { isOpen: true, onClose() {}, devices: [controlledDevice(), controlledDevice('PN', { device_id: 'other' })], onToggleSwitch: async (...args) => { commands.push(args); return receipt; } });
  await ambiguous.send('turn on light')(); ambiguous.render(); assert.match(ambiguous.text(), /Choose the exact device/); assert.equal(commands.length, 1); ambiguous.close();
});

test('assistant stops queued controls after access loss or session change and ignores late receipts', async () => {
  for (const exit of ['access', 'logout']) {
    const pending = deferred(); const commands = [];
    const devices = Array.from({ length: 5 }, (_, index) => controlledDevice('PN', { device_id: 'panel-' + index }));
    const f = fixture('AiAssistantModal', { isOpen: true, onClose() {}, devices, onToggleSwitch: (...args) => { commands.push(args); return pending.promise; } });
    const work = f.send('turn off all')(); assert.equal(commands.length, 4);
    if (exit === 'logout') f.logout(); else { f.props.devices = devices.map(device => ({ ...device, can_control: false })); f.render(); }
    const before = f.changes; pending.resolve(receipt); await work; await settle();
    assert.equal(commands.length, 4); if (exit === 'logout') assert.equal(f.changes, before);
    f.render(); if (exit === 'logout') assert.doesNotMatch(f.text(), /4 command\(s\) accepted/); f.close();
  }
});

test('named scene intent bypasses providers, waits for each delivery outcome and suppresses synchronous repeat taps', async () => {
  const pending = deferred(), runs = [];
  const f = fixture('AiAssistantModal', { isOpen: true, homeId: 'home-a', onClose() {}, routines: [scene('morning', 'Morning'), scene('evening', 'Evening'), scene('schedule', 'Evening', 'schedule')], onRunRoutine: async row => { runs.push(row.id); return pending.promise; } });
  const send = f.send('run Evening scene'); const first = send(); await send();
  assert.deepEqual(runs, ['evening']); assert.equal(f.backendCalls, 0); f.render();
  assert.match(f.text(), /Waiting for scene command delivery results\. Physical device state still requires telemetry\./);
  assert.doesNotMatch(f.text(), /Reviewed scene request|command\(s\) accepted/);
  pending.resolve(result([action(0, 'broker_accepted'), action(1, 'not_sent'), action(2, 'unconfirmed')]));
  await first; f.render();
  assert.doesNotMatch(f.text(), /Waiting for scene command delivery results/);
  assert.match(f.text(), /Evening: 1 request sent, 1 not sent, 1 unconfirmed/);
  assert.match(f.text(), /A device report is still needed/); assert.doesNotMatch(f.text(), /Ran Scene|scene executed/i);
  f.close();
});

test('read-only chat exposes an accessible preparing state without claiming pending device delivery', async () => {
  const f = fixture('AiAssistantModal', { isOpen: true, onClose() {} });
  const work = f.send('what can you help with')(); f.render();
  assert.match(f.text(), /Preparing a response/); assert.doesNotMatch(f.text(), /Waiting for .* command delivery/);
  assert.ok(f.nodes().some(node => node.props.role === 'status' && node.props['aria-live'] === 'polite'));
  await work; f.render(); assert.doesNotMatch(f.text(), /Preparing a response/); f.close();
});

test('unknown or ambiguous scene names never choose the first scene or a schedule', async () => {
  for (const [query, routines] of [
    ['run Unknown scene', [scene('a', 'Morning'), scene('b', 'Evening')]],
    ['run Evening scene', [scene('a', 'Evening'), scene('b', 'Evening')]],
    ['run Evening scene', [scene('a', 'Evening'), scene('b', 'Evening Scene')]],
    ['good morning', [scene('a', 'Morning downstairs'), scene('b', 'Morning upstairs')]],
    ['good morning', [scene('a', 'Morning'), scene('b', 'Morning upstairs')]],
    ['run Evening scene', [scene('a', 'Morning'), scene('b', 'Evening', 'schedule')]],
  ]) {
    const runs = []; const f = fixture('AiAssistantModal', { isOpen: true, homeId: 'home-a', onClose() {}, routines, onRunRoutine: async row => { runs.push(row.id); return null; } });
    await f.send(query)(); f.render(); assert.deepEqual(runs, [], query); assert.equal(f.backendCalls, 0);
    assert.match(f.text(), /could not identify one matching scene/); f.close();
  }
  let selected; const f = fixture('AiAssistantModal', { isOpen: true, onClose() {}, routines: [scene('a', 'Morning'), scene('b', 'Evening')], onRunRoutine: async row => { selected = row.id; return null; } });
  await f.send('good morning')(); assert.equal(selected, 'a'); f.close();
  const named = fixture('AiAssistantModal', { isOpen: true, onClose() {}, routines: [scene('a', 'Morning'), scene('b', 'Evening Scene')], onRunRoutine: async row => { selected = row.id; return null; } });
  await named.send('run "Evening Scene"')(); assert.equal(selected, 'b'); named.close();
});

test('a missing or rejected run acknowledgement stays unconfirmed without automatic retry', async () => {
  for (const outcome of ['null', 'throw']) {
    let runs = 0; const f = fixture('AiAssistantModal', { isOpen: true, onClose() {}, routines: [scene('a', 'Morning')], onRunRoutine: async () => { runs++; if (outcome === 'throw') throw new Error('response lost after publication'); return null; } });
    await f.send('run Morning scene')(); f.render();
    assert.equal(runs, 1); assert.match(f.text(), /Scene execution could not be confirmed/);
    assert.match(f.text(), /before running it again/); assert.doesNotMatch(f.text(), /request sent|Ran Scene|no commands/i); f.close();
  }
});

test('scene names containing generic control or room words never fall through to unrelated device actions', async () => {
  for (const name of ['All Off', 'Turn On Light', 'Living Room']) {
    const runs = [], controls = [];
    const f = fixture('AiAssistantModal', { isOpen: true, onClose() {}, routines: [scene('selected', name)], devices: [{ device_id: 'unrelated-panel', switches: [true, true] }], onToggleSwitch: (...args) => controls.push(args), onRunRoutine: async row => { runs.push(row.id); return null; } });
    await f.send('run ' + name + ' scene')(); f.render();
    assert.deepEqual(runs, ['selected'], name); assert.deepEqual(controls, [], name); assert.equal(f.backendCalls, 0); f.close();
  }
});

test('scene results cannot enter another session, home, or closed assistant', async () => {
  for (const exit of ['logout', 'home', 'close']) {
    const pending = deferred(); const f = fixture('AiAssistantModal', { isOpen: true, homeId: 'home-a', onClose() {}, routines: [scene('a', 'Morning')], onRunRoutine: () => pending.promise });
    const work = f.send('run Morning scene')();
    if (exit === 'home') { f.props.homeId = 'home-b'; f.render(); } else f[exit]();
    const changes = f.changes; pending.resolve(result([action(0, 'broker_accepted')])); await work; await settle();
    assert.equal(f.changes, changes, exit); f.close();
  }
});

test('routine history shows mixed deliveries and matches later telemetry by UUID or hardware ID without duplicate failure rows', () => {
  const f = fixture('HistoryPanel', { run: { results: [action(0, 'broker_accepted'), action(1, 'not_sent', { code: 'DEVICE_OFFLINE', reason: 'The device is offline.' }), action(2, 'unconfirmed', { reason: 'Broker acknowledgement timed out.' })], commands: [
    { id: '1', deviceId: 'database-id', hardwareId: 'panel-0', device: 'Renamed panel', channel: 1, target: true, outcome: 'observed', observed_at: '2026-12-03T10:00:00Z' },
    { id: '2', deviceId: 'panel-1', device: 'Panel 1', channel: 2, target: true, outcome: 'failed', failure: 'The device is offline.' },
  ] } }, 'RoutineRunDetails');
  assert.match(f.text(), /Request sent/); assert.match(f.text(), /Device reported/); assert.match(f.text(), /Not sent · DEVICE_OFFLINE/);
  assert.match(f.text(), /Unconfirmed/); assert.match(f.text(), /Switch 1 · Light ON/);
  assert.equal(f.text().match(/The device is offline\./g)?.length, 1); assert.doesNotMatch(f.text(), /Renamed panel|Switch 1 on|undefined/);
});

test('legacy failed results remain unconfirmed and a missing final history result does not invent success', () => {
  const legacy = fixture('HistoryPanel', { run: { results: [{ device: 'Old panel', channel: 1, sent: false, reason: 'Connection lost' }], commands: [] } }, 'RoutineRunDetails');
  assert.match(legacy.text(), /Unconfirmed/); assert.doesNotMatch(legacy.text(), /Not sent|Request sent/);
  const pending = fixture('HistoryPanel', { run: { results: null, commands: [{ id: '1', device: 'Panel', channel: 1, target: false, outcome: 'sent' }] } }, 'RoutineRunDetails');
  assert.match(pending.text(), /Request sent/); assert.match(pending.text(), /Run outcome has not been recorded yet/);
});

test('missed schedules, uncertain earlier claims and coverage gaps stay separate from physical action outcomes', () => {
  for (const [event_code, expected] of [['SCHEDULE_WINDOW_MISSED',/event was skipped/],['SCHEDULE_RESULT_UNCONFIRMED',/Some commands may have arrived/],['SCHEDULE_COVERAGE_GAP',/Earlier events or schedule revisions cannot be reconstructed/]]) {
    const f=fixture('HistoryPanel',{run:{event_code,event_detail:{from:'2026-11-20T01:30:00Z',to:'2026-11-20T01:31:00Z',actionCount:3},results:event_code==='SCHEDULE_RESULT_UNCONFIRMED'?null:[],commands:[]}},'RoutineRunDetails');
    assert.match(f.text(),expected);assert.doesNotMatch(f.text(),/Request sent|Device reported/);
    if(event_code==='SCHEDULE_WINDOW_MISSED')assert.match(f.text(),/3 configured switch command\(s\) skipped/);
  }
});

test('later matching telemetry does not rewrite an uncertain delivery result or imply a current physical state',()=>{
  const f=fixture('HistoryPanel',{run:{results:[action(0,'unconfirmed')],commands:[{id:'1',hardwareId:'panel-0',channel:1,target:true,outcome:'observed',observed_at:'2026-11-20T01:30:10Z'}]}},'RoutineRunDetails');
  assert.match(f.text(),/Unconfirmed/);assert.match(f.text(),/Device reported/);assert.match(f.text(),/Reported/);assert.doesNotMatch(f.text(),/physically on|now on|currently on/i);
});
