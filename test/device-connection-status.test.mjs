import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';
import { getWifiSignal } from '../src/utils/wifiSignal.ts';

const code = (await transformWithOxc(
  await readFile(new URL('../src/components/DeviceConnectionStatus.tsx', import.meta.url), 'utf8'),
  'DeviceConnectionStatus.tsx', { jsx: { runtime: 'classic', pragma: 'jsx' } },
)).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '');
const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object'
  ? text(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
function render(props) {
  const context = vm.createContext({ getWifiSignal, Wifi: 'Wifi', WifiHigh: 'WifiHigh', WifiLow: 'WifiLow', WifiOff: 'WifiOff', WifiZero: 'WifiZero',
    jsx: (type, attributes, ...children) => ({ type, props: { ...attributes, children } }) });
  vm.runInContext(code + '\nglobalThis.subject = DeviceConnectionStatus;', context);
  const tree = context.subject(props);
  return { tree, text: text(tree), icon: tree.props.children[0].props.children[0].type };
}

test('Wi-Fi bands preserve strong, medium and weak boundary measurements', () => {
  for (const [rssi, level] of [[-1, 'strong'], [-55, 'strong'], [-60, 'strong'], [-60.1, 'medium'], [-61, 'medium'], [-70, 'medium'], [-70.1, 'weak'], [-85, 'weak'], [-127, 'weak']]) {
    assert.deepEqual(getWifiSignal(rssi), { level, rssi });
  }
});

test('absent and invalid RSSI never become an invented zero or strong signal', () => {
  for (const rssi of [undefined, null, '', '-55', 0, 1, -128, Infinity, -Infinity, NaN, {}, []]) {
    assert.deepEqual(getWifiSignal(rssi), { level: 'unknown', rssi: null });
  }
});

test('online header communicates signal level and RSSI with distinct Wi-Fi icons', () => {
  for (const [rssi, icon, name] of [[-55, 'Wifi', 'Strong'], [-65, 'WifiHigh', 'Medium'], [-82, 'WifiLow', 'Weak']]) {
    const view = render({ online: true, rssi });
    assert.equal(view.icon, icon);
    assert.match(view.text, /Online/);
    assert.ok(view.text.includes(`${rssi} dBm`));
    assert.equal(view.tree.props['aria-label'], `Online · ${name} Wi-Fi signal · ${rssi} dBm`);
  }
});

test('offline header suppresses the last saved RSSI and has no live signal bars', () => {
  const view = render({ online: false, rssi: -45 });
  assert.equal(view.icon, 'WifiOff');
  assert.equal(view.tree.props['aria-label'], 'Offline');
  assert.match(view.text, /Offline/);
  assert.doesNotMatch(view.text, /-45|dBm|Online/);
});

test('online device without RSSI remains online with an explicit unknown signal', () => {
  const view = render({ online: true, rssi: null });
  assert.equal(view.icon, 'WifiZero');
  assert.equal(view.tree.props['aria-label'], 'Online · Wi-Fi signal strength unavailable');
  assert.match(view.text, /Online/);
  assert.match(view.text, /— dBm/);
  assert.doesNotMatch(view.text, /0 dBm/);
});
