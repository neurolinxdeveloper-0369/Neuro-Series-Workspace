import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MqttIngressDiagnostics } from '../dist/modules/mqtt/ingress-diagnostics.js';

test('read-only ingress diagnostics bound both device count and frames and return isolated copies', () => {
  const diagnostics = new MqttIngressDiagnostics(2, 2);
  const payload = { switches: { 1: true }, online: true };
  for (let i = 0; i < 4; i++) diagnostics.record('a', 'devices/a/heartbeat', 'heartbeat', payload, false, 1000 + i);
  assert.equal(diagnostics.get('a').length, 2); assert.equal(diagnostics.get('a')[0].receivedAt, new Date(1002).toISOString());
  payload.switches[1] = false; const copy = diagnostics.get('a'); copy[0].switches[1] = false; copy.pop();
  assert.equal(diagnostics.get('a').length, 2); assert.equal(diagnostics.get('a')[0].switches[1], true);
  diagnostics.record('b', 'devices/b/state', 'telemetry', {}, false, 2000);
  diagnostics.record('c', 'devices/c/state', 'telemetry', {}, false, 3000);
  assert.deepEqual(diagnostics.get('a'), []); assert.equal(diagnostics.get('b').length, 1);
  const single = new MqttIngressDiagnostics(1, 1);
  for (let i = 0; i < 4; i++) single.record('a', 'topic', 'telemetry', {}, false, i);
  assert.equal(single.get('a').length, 1);
});

test('ingress diagnostics retain only allowlisted types, values and metadata without secrets or arbitrary payloads', () => {
  const diagnostics = new MqttIngressDiagnostics();
  diagnostics.record('nta0-D4C9-GATE', 'devices/nta0-D4C9-GATE/heartbeat', 'heartbeat', { online: 'true', rssi: -65, uptime_sec: 123, relay: false, switches: { 1: true, 2: 'ON', 13: true }, password: 'do-not-store', nested: { token: 'secret' } }, true, 1000);
  const [frame] = diagnostics.get('nta0-D4C9-GATE');
  assert.equal(frame.onlineType, 'string'); assert.equal(frame.onlineValue, 'true'); assert.equal(frame.retained, true);
  assert.deepEqual(frame.switches, { 1: true }); assert.equal(frame.rssi, -65); assert.equal(frame.uptime, 123);
  assert.equal(frame.relay, false); assert.doesNotMatch(JSON.stringify(frame), /do-not-store|secret|password|nested/);
  diagnostics.record('a', 'x'.repeat(1000), 'heartbeat', { online: 'sensitive-arbitrary-string', rssi: NaN }, false);
  assert.equal(diagnostics.get('a')[0].onlineValue, null); assert.equal(diagnostics.get('a')[0].topic.length, 256); assert.equal(diagnostics.get('a')[0].rssi, undefined);
  for (const bad of ['bad/id', '', '../a', 'a'.repeat(65)]) diagnostics.record(bad, 'topic', 'heartbeat', {}, false);
  assert.deepEqual(diagnostics.get('bad/id'), []);
});
