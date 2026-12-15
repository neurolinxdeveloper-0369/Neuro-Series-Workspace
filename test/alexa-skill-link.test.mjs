import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { transformWithOxc } from 'vite';
import { getAlexaSkillLink } from '../src/utils/alexaSkillLink.ts';

const asin = 'B0TEST1234'; // Fictional fixture, never a production configuration.
const url = `https://www.amazon.in/dp/${asin}`;
test('app defaults to the published Neuro Touch skill without requiring deployment variables', () => {
  assert.equal(getAlexaSkillLink(), 'https://www.amazon.in/dp/B0HC1D19TH');
});

test('Alexa public ASIN and IN/US store links resolve to the specific skill, stripping tracking', () => {
  assert.equal(getAlexaSkillLink({ VITE_ALEXA_SKILL_ASIN: ' b0test1234 ' }), url);
  assert.equal(getAlexaSkillLink({ VITE_ALEXA_SKILL_URL: `https://www.amazon.in/Neuro-Touch/dp/${asin}?ref=fixture` }), url);
  assert.equal(getAlexaSkillLink({ VITE_ALEXA_SKILL_URL: `https://www.amazon.com/dp/${asin}` }), `https://www.amazon.com/dp/${asin}`);
  const deep = `https://alexa.amazon.com/spa/index.html#skills/dp/${asin}`;
  assert.equal(getAlexaSkillLink({ VITE_ALEXA_SKILL_URL: deep }), deep);
});
test('missing links, developer Skill IDs and unrelated/unsafe URLs cannot become enable-skill links', () => {
  for (const value of ['', 'amzn1.ask.skill.dfa5bfdc-b51f-4c97-b1d5-032b0fd8630c', 'not-an-asin', 'B0TOOSHORTORLONG']) assert.equal(getAlexaSkillLink({ VITE_ALEXA_SKILL_ASIN: value }), null);
  for (const value of ['javascript:alert(1)', `http://www.amazon.in/dp/${asin}`, `https://www.amazon.in.evil.test/dp/${asin}`,
    `https://evil.test/amazon.in/dp/${asin}`, `https://user:password@www.amazon.in/dp/${asin}`, `https://www.amazon.in:444/dp/${asin}`,
    'https://www.amazon.in/ap/signin', 'https://www.amazon.in/s?k=Neuro+Touch', 'https://developer.amazon.com/alexa/console/ask',
    `https://alexa.amazon.com/spa/index.html#settings`, `https://www.amazon.in/dp/amzn1.ask.skill.fake`]) {
    assert.equal(getAlexaSkillLink({ VITE_ALEXA_SKILL_URL: value, VITE_ALEXA_SKILL_ASIN: asin }), null, value);
  }
  assert.equal(getAlexaSkillLink({}), null);
});

const openerSource = (await readFile(new URL('../src/services/alexaSkill.ts', import.meta.url), 'utf8'));
function openerFixture(native, options = {}) {
  const calls = [], popup = { opener: 'original' };
  const context = vm.createContext({ getAlexaSkillLink, Capacitor: { isNativePlatform: () => native },
    Browser: { open: async args => { calls.push(['native', args]); if (options.fail) throw new Error('Unavailable'); } },
    window: { open: (...args) => { calls.push(['web', args]); return options.blocked ? null : popup; } } });
  vm.runInContext(stripTypeScriptTypes(openerSource).replace(/^import [^\n]*\r?\n/gm, '').replace(/^export /gm, '') + '\nglobalThis.openSkill = openAlexaSkillLink;', context);
  return { open: context.openSkill, calls, popup };
}
test('web skill action opens the skill page once and removes opener access; blocked popups are actionable', async () => {
  const f = openerFixture(false); await f.open(url); assert.deepEqual(f.calls, [['web', [url, '_blank']]]); assert.equal(f.popup.opener, null);
  const blocked = openerFixture(false, { blocked: true }); await assert.rejects(blocked.open(url), /Allow the Amazon skill page/);
});
test('native skill action uses the existing browser plugin and rejects invalid links before navigation', async () => {
  const f = openerFixture(true); await f.open(url); assert.deepEqual(JSON.parse(JSON.stringify(f.calls)), [['native', { url }]]);
  await assert.rejects(f.open('https://evil.test'), /not available yet/); assert.equal(f.calls.length, 1);
  const failed = openerFixture(true, { fail: true }); await assert.rejects(failed.open(url), /Could not open Alexa/);
});

const panelSource = await readFile(new URL('../src/components/VoiceIntegrationPanel.tsx', import.meta.url), 'utf8');
const compiled = (await transformWithOxc(panelSource, 'VoiceIntegrationPanel.tsx', { jsx: { runtime: 'classic', pragma: 'fixtureJsx' } })).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '');
const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function panelFixture(skillUrl, action = async () => {}) {
  const hooks = [], calls = []; let cursor = 0, tree, effects = [], writes = 0;
  const context = vm.createContext({ ArrowUpRight: 'ArrowUpRight', getAssetUrl: value => '/neuro-series/' + value,
    useState: initial => { const i = cursor++; if (!(i in hooks)) hooks[i] = initial; return [hooks[i], value => { writes++; hooks[i] = value; }]; },
    useRef: initial => hooks[cursor++] ||= { current: initial },
    useEffect: (fn, deps) => { const i = cursor++; if (!hooks[i]) effects.push(() => { hooks[i] = { deps, cleanup: fn() }; }); },
    fixtureJsx: (type, props, ...children) => ({ type, props: { ...props, children } }),
  });
  vm.runInContext(compiled + '\nglobalThis.Panel = VoiceIntegrationPanel;', context);
  const render = () => { cursor = 0; effects = []; tree = context.Panel({ skillUrl, onOpenSkill: async value => { calls.push(value); return action(value); } }); effects.forEach(fn => fn()); };
  const nodes = () => { const result = []; const visit = n => { if (Array.isArray(n)) return n.forEach(visit); if (!n || typeof n !== 'object') return; if (n.type) result.push(n); visit(n.props?.children); }; visit(tree); return result; };
  const textOf = n => Array.isArray(n) ? n.map(textOf).join(' ') : n && typeof n === 'object' ? textOf(n.props?.children) : typeof n === 'string' ? n : '';
  render(); return { render, nodes, calls, text: () => textOf(tree), button: () => nodes().find(n => n.type === 'button'), get writes() { return writes; }, unmount() { hooks.forEach(h => h?.cleanup?.()); } };
}
test('Voice Integration with no published link stays unavailable and never claims Alexa is connected', async () => {
  const f = panelFixture(null); assert.equal(f.button().props.disabled, true); f.button().props.onClick(); await settle();
  assert.equal(f.calls.length, 0); assert.match(f.text(), /Skill link not available yet/); assert.doesNotMatch(f.text(), /successfully linked|connected successfully|connected to Alexa/i); f.unmount();
});
test('Voice Integration sends one explicit open request, guards repeated taps and describes enablement truthfully', async () => {
  const pending = deferred(), f = panelFixture(url, () => pending.promise); const click = f.button().props.onClick;
  click(); click(); f.render(); assert.equal(f.calls.length, 1); assert.equal(f.calls[0], url); assert.equal(f.button().props.disabled, true);
  assert.match(f.text(), /Enable to Use/); assert.match(f.text(), /does not confirm that your account is linked/);
  pending.resolve(); await settle(); f.render(); assert.equal(f.button().props.disabled, false); f.unmount();
});

test('voice providers use local brand artwork and Google Home has no account-link action', () => {
  const f = panelFixture(url);
  assert.deepEqual(f.nodes().filter(n => n.type === 'img').map(n => n.props.src), ['/neuro-series/brands/alexa.svg', '/neuro-series/brands/google-home.svg']);
  assert.match(f.text(), /Google Home.*Not yet available.*Google Home account linking is not available in Neuro Touch yet/);
  assert.equal(f.nodes().filter(n => n.type === 'button').length, 1);
  assert.equal(f.button().props['aria-label'], 'Open Neuro Touch skill in Alexa');
  assert.deepEqual(f.calls, []); f.unmount();
});
test('failed opens can be retried and late completions cannot change a closed panel', async () => {
  const f = panelFixture(url, async () => { throw new Error('Failed'); }); f.button().props.onClick(); await settle(); f.render();
  assert.match(f.text(), /Could not open the Alexa skill page/); assert.equal(f.button().props.disabled, false);
  f.button().props.onClick(); await settle(); assert.equal(f.calls.length, 2); f.unmount();
  const pending = deferred(), closed = panelFixture(url, () => pending.promise); closed.button().props.onClick(); closed.unmount(); const writes = closed.writes;
  pending.reject(new Error('Late failure')); await settle(); assert.equal(closed.writes, writes);
});
test('blocked popups explain the next step without displaying arbitrary callback errors', async () => {
  const f = panelFixture(url, async () => { throw { code: 'ALEXA_POPUP_BLOCKED', message: 'private URL must not be displayed' }; });
  f.button().props.onClick(); await settle(); f.render(); assert.match(f.text(), /Allow the Amazon skill page/); assert.doesNotMatch(f.text(), /private URL/); f.unmount();
});
