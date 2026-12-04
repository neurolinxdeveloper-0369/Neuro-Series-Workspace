import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import * as commandStatus from '../src/utils/commandStatus.ts';
import { nextScheduleActionLabel } from '../src/utils/schedulePreview.ts';

// Evaluate actual component event handlers and JSX with inert hooks. There is no
// DOM, backend, broker or physical command available to these tests.
const sources = new Map(await Promise.all(['RoutinesScreen', 'SceneRunResults', 'QuickControls'].map(async name => [name,
  (await transformWithOxc(await readFile(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8'), name + '.tsx', { jsx: { runtime: 'classic', pragma: 'fixtureJsx', pragmaFrag: 'fixtureFragment' } })).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '')
])));
const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function fixture(name, props, dependencies = {}) {
  let tree; let cursor = 0; let effects = []; let valid = true; let updates = 0; const hooks = [];
  const react = {
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial; return [hooks[index], value => { updates++; hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef(value) { const index = cursor++; return hooks[index] ||= { current: value }; },
    useEffect(effect, deps) { const index = cursor++; const previous = hooks[index]; if (!previous || !deps || deps.some((value, key) => value !== previous.deps[key])) effects.push(() => { previous?.cleanup?.(); hooks[index] = { deps, cleanup: effect() }; }); },
  };
  const fixtureJsx = (type, attributes, ...children) => ({ type, props: { ...attributes, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } });
  const icons = Object.fromEntries(['CalendarDays','Clock3','Filter','House','Layers','LoaderCircle','Moon','MoreVertical','Play','Plus','Shield','Sparkles','Sun','Zap','CheckCircle2','CircleHelp','XCircle','ArrowRight','Power'].map(icon => [icon, icon]));
  const context = vm.createContext({ ...react, ...icons, ...commandStatus, nextScheduleActionLabel, fixtureJsx, fixtureFragment: 'Fragment', Modal: 'Modal', authStorage: { getSessionIdentity: () => 'fixture-session', isCurrentSession: () => valid }, formatScheduleTimeToIst: value => value, getOffTargets: () => dependencies.offTargets || [], deviceApi: { controlSwitch: dependencies.controlSwitch || (async () => { throw new Error('Unexpected device command'); }) } });
  vm.runInContext(sources.get(name === 'SceneRetryReview' ? 'SceneRunResults' : name) + `\nglobalThis.Component = ${name};`, context);
  const render = () => { cursor = 0; effects = []; tree = context.Component(props); const pending = effects; effects = []; pending.forEach(effect => effect()); };
  const nodes = () => { const result = []; function visit(node) { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== 'object') return; if (node.type) result.push(node); visit(node.props?.children); } visit(tree); return result; };
  const textOf = node => Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.props?.children) : typeof node === 'number' || typeof node === 'string' ? String(node) : '';
  render();
  return { render, nodes, text: () => textOf(tree), textOf, invalidate: () => { valid = false; }, updates: () => updates, unmount: () => { for (const hook of hooks) hook?.cleanup?.(); } };
}

const routine = (id, type = 'scene') => ({ id, name: id + ' routine', icon: 'sun', type, roomId: 'all', scheduleTime: '07:00', scheduleOffTime: '22:00', isActive: true, actions: [{ deviceId: 'fixture-panel', deviceName: 'Panel', channel: 1, switchName: 'Light', targetState: true }] });
const routineProps = overrides => ({ routines: [routine('first'), routine('second'), routine('schedule', 'schedule')], rooms: [], roomFilter: 'all', onRoomFilter() {}, canManage: true, onCreate() {}, onEdit() {}, onToggle: async () => {}, onRun: async () => {}, onHistory() {}, runningId: null, ...overrides });
const runButtons = f => f.nodes().filter(node => node.type === 'button' && node.props.className === 'routine-run-scene');

test('manual Run is visible only for scenes; schedules keep automatic-time guidance without a Run action', () => {
  const f = fixture('RoutinesScreen', routineProps()); assert.equal(runButtons(f).length, 2);
  f.nodes().find(node => node.props['aria-label'] === 'Options for schedule routine').props.onClick(); f.render();
  const modal = f.nodes().find(node => node.type === 'Modal'); assert.match(f.textOf(modal), /automatically at the saved ON\/OFF times/); assert.doesNotMatch(f.textOf(modal), /Run scene/);
});

test('a synchronous scene gate blocks repeated taps and every other manual Run until completion', async () => {
  const pending = deferred(); const calls = [];
  const f = fixture('RoutinesScreen', routineProps({ onRun: scene => { calls.push(scene.id); return pending.promise; } }));
  const buttons = runButtons(f); buttons[0].props.onClick(); buttons[0].props.onClick(); buttons[1].props.onClick();
  assert.deepEqual(calls, ['first']); f.render(); assert.ok(runButtons(f).every(button => button.props.disabled));
  pending.resolve(); await settle(); f.render(); assert.ok(runButtons(f).every(button => !button.props.disabled));
});

test('a globally running scene disables all manual scene actions even before a local request starts', () => {
  let calls = 0; const f = fixture('RoutinesScreen', routineProps({ runningId: 'outside-scene', onRun: async () => { calls++; } }));
  assert.ok(runButtons(f).every(button => button.props.disabled)); runButtons(f)[0].props.onClick(); assert.equal(calls, 0);
});

test('toggle double taps are synchronously coalesced and never manually run either scenes or schedules', async () => {
  const pending = deferred(); let toggles = 0; let runs = 0;
  const f = fixture('RoutinesScreen', routineProps({ onToggle: () => { toggles++; return pending.promise; }, onRun: async () => { runs++; } }));
  const toggle = f.nodes().find(node => node.props.role === 'switch'); toggle.props.onClick(); toggle.props.onClick();
  assert.equal(toggles, 1); assert.equal(runs, 0); f.render(); assert.equal(f.nodes().find(node => node.props.role === 'switch').props.disabled, true);
  pending.resolve(); await settle(); f.render(); assert.equal(f.nodes().find(node => node.props.role === 'switch').props.disabled, false);
});

test('shared read-only access hides Run/Edit/Create and rejects an old owner action after permission loss', () => {
  let calls = 0; const props = routineProps({ onRun: async () => { calls++; } }); const f = fixture('RoutinesScreen', props);
  const oldRun = runButtons(f)[0]; f.nodes().find(node => node.props['aria-label'] === 'Options for first routine').props.onClick(); f.render(); assert.ok(f.nodes().some(node => node.type === 'Modal'));
  props.canManage = false; f.render(); oldRun.props.onClick();
  assert.equal(calls, 0); assert.equal(runButtons(f).length, 0); assert.ok(!f.nodes().some(node => node.type === 'Modal')); assert.ok(f.nodes().filter(node => node.props.role === 'switch').every(node => node.props.disabled)); assert.doesNotMatch(f.text(), /Create Routine/);
});

test('removed records and expired sessions cannot run through captured stale button callbacks', () => {
  let calls = 0; const props = routineProps({ onRun: async () => { calls++; } }); const f = fixture('RoutinesScreen', props); const oldRun = runButtons(f)[0];
  props.routines = []; f.render(); oldRun.props.onClick(); assert.equal(calls, 0);
  props.routines = [routine('first')]; f.render(); f.invalidate(); runButtons(f)[0].props.onClick(); assert.equal(calls, 0);
});

test('an uncertain submission error uses safe activity guidance and does not auto-retry', async () => {
  let calls = 0; const f = fixture('RoutinesScreen', routineProps({ onRun: async () => { calls++; throw new Error('password=do-not-display'); } }));
  runButtons(f)[0].props.onClick(); await settle(); f.render();
  assert.match(f.text(), /Check device activity before trying again/); assert.doesNotMatch(f.text(), /do-not-display/); assert.equal(calls, 1); assert.ok(runButtons(f).every(button => !button.props.disabled));
});

test('a completed request does not update an unmounted routines screen', async () => {
  const pending = deferred(); const f = fixture('RoutinesScreen', routineProps({ onRun: () => pending.promise })); runButtons(f)[0].props.onClick(); f.unmount(); const updates = f.updates();
  pending.resolve(); await settle(); assert.equal(f.updates(), updates);
});

const action = (index, delivery = 'broker_accepted', extras = {}) => ({ index, deviceId: 'fixture-device-' + index, device: 'Device ' + index, channel: index + 1, switchName: 'Light ' + index, target: index % 2 ? 'off' : 'on', sent: delivery === 'broker_accepted', delivery, hardwareConfirmed: false, ...extras });
const report = results => ({ success: results.every(item => item.sent), runId: 'fixture-run', requestId: 'fixture-request', outcome: results.every(item => item.sent) ? 'sent' : results.some(item => item.sent) ? 'partial' : 'failed', executedActions: results.filter(item => item.sent).length, failedActions: results.filter(item => !item.sent).length, results, hardwareConfirmed: false, historySaved: true });
const resultFixture = (results, overrides = {}) => fixture('SceneRunResults', { sceneName: 'Evening scene', result: report(results), onClose() {}, ...overrides });
const count = (f, className) => f.textOf(f.nodes().find(node => node.props.className === className)).trim();

test('a single accepted command shows its exact device/switch/channel/target without claiming physical success', () => {
  const f = resultFixture([action(0)]);
  assert.match(f.text(), /Request sent/); assert.equal(count(f, 'scene-count-accepted'), '1 Request sent'); assert.match(f.text(), /Device 0/); assert.match(f.text(), /Light 0.*Channel.*1/); assert.match(f.text(), /fixture-device-0/); assert.match(f.text(), /ON/); assert.match(f.text(), /does not confirm a physical switch change/); assert.doesNotMatch(f.text(), /successfully turned|device confirmed|switched on/i);
});

test('mixed outcomes retain every action and separate accepted, not-sent and uncertain delivery counts', () => {
  const f = resultFixture([action(0, 'broker_accepted', { code: 'HISTORY_UNAVAILABLE' }), action(1, 'not_sent', { code: 'DEVICE_OFFLINE' }), action(2, 'unconfirmed', { code: 'COMMAND_UNCONFIRMED' }), action(3, 'not_sent', { code: 'DEVICE_UNAVAILABLE' })]);
  assert.equal(count(f, 'scene-count-accepted'), '1 Request sent'); assert.equal(count(f, 'scene-count-failed'), '2 Not sent'); assert.equal(count(f, 'scene-count-unconfirmed'), '1 Unconfirmed'); assert.equal(f.nodes().filter(node => node.type === 'li').length, 4);
  assert.match(f.text(), /Some requests sent/); assert.match(f.text(), /Device is offline/); assert.match(f.text(), /history could not be saved/); assert.match(f.text(), /may still reach the device/); assert.match(f.text(), /OFF/);
});

test('all-failed and all-unconfirmed reports preserve distinct truthful outcomes', () => {
  const failed = resultFixture([action(0, 'not_sent', { code: 'DEVICE_OFFLINE' }), action(1, 'not_sent', { code: 'INVALID_ACTION' })]);
  assert.match(failed.text(), /No requests sent/); assert.equal(count(failed, 'scene-count-failed'), '2 Not sent');
  const uncertain = resultFixture([action(0, 'unconfirmed')]); assert.match(uncertain.text(), /Unconfirmed/); assert.equal(count(uncertain, 'scene-count-unconfirmed'), '1 Unconfirmed'); assert.match(uncertain.text(), /Check its activity before deciding/);
});

test('history persistence failure warns globally even without a per-action history code', () => {
  const result = { ...report([action(0)]), historySaved: false };
  const f = resultFixture(result.results, { result }); assert.match(f.text(), /history could not be saved completely/); assert.match(f.text(), /could repeat commands/); assert.equal(count(f, 'scene-count-accepted'), '1 Request sent');
});

test('untrusted raw reasons stay hidden and contradictory acknowledgements remain unconfirmed', () => {
  const f = resultFixture([action(0, 'not_sent', { code: 'UNKNOWN', reason: 'token=do-not-render' }), action(1, 'broker_accepted', { sent: false })]);
  assert.doesNotMatch(f.text(), /do-not-render/); assert.match(f.text(), /This command was not sent/); assert.equal(count(f, 'scene-count-accepted'), '0 Request sent'); assert.equal(count(f, 'scene-count-unconfirmed'), '1 Unconfirmed');
});

test('unknown prototype-like codes and an unsupported physical-confirmation claim cannot become accepted action rows',()=>{
  const f=resultFixture([action(0,'not_sent',{code:'__proto__',reason:'private-untrusted-detail'}),action(1,'broker_accepted',{hardwareConfirmed:true})]);
  assert.equal(count(f,'scene-count-accepted'),'0 Request sent');assert.equal(count(f,'scene-count-unconfirmed'),'1 Unconfirmed');
  assert.match(f.text(),/This command was not sent/);assert.doesNotMatch(f.text(),/private-untrusted-detail/);
});

test('result actions only dismiss or open history; no automatic whole-scene retry is offered', () => {
  let closed = 0; let history = 0;
  const f = resultFixture([action(0, 'not_sent')], { onClose: () => { closed++; }, onHistory: () => { history++; } });
  f.nodes().find(node => node.props.className === 'scene-results-close').props.onClick(); f.nodes().find(node => node.props.className === 'scene-results-history').props.onClick();
  assert.equal(closed, 1); assert.equal(history, 1); assert.doesNotMatch(f.nodes().filter(node => node.type === 'button').map(f.textOf).join(' '), /run|retry/i);
});

test('a replayed result explicitly says it is a saved request without new scene commands', () => {
  const result = { ...report([action(0)]), replayed: true }; const f = resultFixture(result.results, { result });
  assert.match(f.text(), /saved results from the earlier request/); assert.match(f.text(), /No new scene commands were sent/);
});

const quickProps = overrides => ({ devices: [{ id: 'fixture-registration', device_id: 'fixture-panel', room_id: null, can_control: true }], roomId: null, roomName: 'All rooms', routines: [routine('first'), routine('second'), routine('schedule', 'schedule')], onSeeAll() {}, onRunScene: async () => report([action(0)]), runningId: null, canRunScenes: true, ...overrides });
const quickScene = (f, name = 'first routine') => f.nodes().find(node => node.type === 'button' && f.textOf(node).trim() === name);

test('QuickControls uses and awaits the shared scene callback, coalesces taps and reports mixed delivery truthfully', async () => {
  const pending = deferred(); const calls = [];
  const f = fixture('QuickControls', quickProps({ onRunScene: scene => { calls.push(scene.id); return pending.promise; } }));
  const button = quickScene(f); button.props.onClick(); button.props.onClick(); quickScene(f, 'second routine').props.onClick();
  assert.deepEqual(calls, ['first']); f.render(); assert.equal(quickScene(f).props.disabled, true); assert.match(f.text(), /Sending… first routine requests/);
  pending.resolve(report([action(0), action(1, 'not_sent', { code: 'DEVICE_OFFLINE' }), action(2, 'unconfirmed')])); await settle(); f.render();
  assert.match(f.text(), /1 request sent, 1 not sent, 1 unconfirmed/); assert.match(f.text(), /A device report is still needed/); assert.doesNotMatch(f.text(), /successfully|could not run completely/); assert.equal(quickScene(f).props.disabled, false);
});

test('QuickControls never exposes schedules as manual scenes and hides scene controls for shared read-only access', () => {
  let calls = 0; const props = quickProps({ onRunScene: async () => { calls++; return null; } }); const f = fixture('QuickControls', props);
  assert.equal(quickScene(f, 'schedule routine'), undefined); const old = quickScene(f); props.canRunScenes = false; f.render(); old.props.onClick();
  assert.equal(quickScene(f), undefined); assert.equal(calls, 0);
});

test('QuickControls rejects captured callbacks when another scene is running or its eligible scene was removed', () => {
  let calls = 0; const props = quickProps({ onRunScene: async () => { calls++; return null; } }); const f = fixture('QuickControls', props); const old = quickScene(f);
  props.runningId = 'other-scene'; f.render(); old.props.onClick(); assert.equal(calls, 0); assert.equal(quickScene(f).props.disabled, true);
  props.runningId = null; props.routines = []; f.render(); old.props.onClick(); assert.equal(calls, 0);
});

test('QuickControls keeps an uncertain error safe without auto-retry and ignores a response after unmount', async () => {
  let calls = 0; const f = fixture('QuickControls', quickProps({ onRunScene: async () => { calls++; throw new Error('broker-password=do-not-show'); } }));
  quickScene(f).props.onClick(); await settle(); f.render(); assert.equal(calls, 1); assert.match(f.text(), /Check routine history before trying again/); assert.doesNotMatch(f.text(), /do-not-show/);
  const pending = deferred(); const late = fixture('QuickControls', quickProps({ onRunScene: () => pending.promise })); quickScene(late).props.onClick(); late.unmount(); const before = late.updates(); pending.resolve(report([action(0)])); await settle(); assert.equal(late.updates(), before);
});

test('All Off shares the synchronous gate and cannot dispatch another old target after unmount', async () => {
  const pending = deferred(); let commands = 0;
  const f = fixture('QuickControls', quickProps(), { offTargets: Array.from({ length: 5 }, (_, index) => ({ deviceId: 'fixture-' + index, deviceName: 'Panel ' + index, channel: 1, online: true })), controlSwitch: () => { commands++; return pending.promise; } });
  const allOff = f.nodes().find(node => node.props['aria-label'] === 'Turn all devices off in All rooms'); allOff.props.onClick(); allOff.props.onClick();
  assert.equal(commands, 4); f.unmount(); pending.resolve({ success: true }); await settle(); assert.equal(commands, 4);
});

test('All Off rechecks current access, registration and online status before each queued command', async () => {
  const pending = deferred(); let commands = 0;
  const dependencies = { offTargets: Array.from({ length: 5 }, (_, index) => ({ deviceId: 'fixture-' + index, deviceName: 'Panel ' + index, channel: 1, online: true })), controlSwitch: () => { commands++; return pending.promise; } };
  const f = fixture('QuickControls', quickProps(), dependencies);
  f.nodes().find(node => node.props['aria-label'] === 'Turn all devices off in All rooms').props.onClick();
  assert.equal(commands, 4); dependencies.offTargets = []; f.render(); pending.resolve({ success: true }); await settle(); f.render();
  assert.equal(commands, 4); assert.match(f.text(), /access or registration changed/); assert.match(f.text(), /A device report is still needed/);
});

test('starting a new uncertain scene request requires explicit checked consent; history and cancellation send nothing', () => {
  let confirmed = 0; let closed = 0; let history = 0;
  const f = fixture('SceneRetryReview', { sceneName: 'Evening scene', onClose: () => { closed++; }, onConfirm: () => { confirmed++; }, onHistory: () => { history++; } });
  assert.match(f.text(), /may already have run or may still arrive/); assert.match(f.text(), /this new run may repeat commands/);
  const start = f.nodes().find(node => node.type === 'button' && node.props.children === 'Start new run'); assert.equal(start.props.disabled, true); start.props.onClick(); assert.equal(confirmed, 0);
  f.nodes().find(node => node.type === 'button' && node.props.children === 'View routine history').props.onClick(); f.nodes().find(node => node.type === 'button' && node.props.children === 'Cancel').props.onClick();
  assert.equal(history, 1); assert.equal(closed, 1); assert.equal(confirmed, 0);
  f.nodes().find(node => node.type === 'input').props.onChange({ target: { checked: true } }); f.render(); assert.equal(f.nodes().find(node => node.props.children === 'Start new run').props.disabled, false);
});

test('new scene request confirmation has a synchronous repeated-tap guard and no automatic dispatch', () => {
  let confirmed = 0; const f = fixture('SceneRetryReview', { sceneName: 'Evening scene', onClose() {}, onConfirm: () => { confirmed++; } });
  assert.equal(confirmed, 0); f.nodes().find(node => node.type === 'input').props.onChange({ target: { checked: true } }); f.render();
  const start = f.nodes().find(node => node.type === 'button' && node.props.children === 'Start new run'); start.props.onClick(); start.props.onClick(); assert.equal(confirmed, 1);
  f.render(); assert.equal(f.nodes().find(node => node.props.children === 'Start new run').props.disabled, true); assert.equal(f.nodes().find(node => node.type === 'input').props.disabled, true);
});
