import assert from 'node:assert/strict';
import { test } from 'node:test';
import { telemetryTiming, finiteMetric, nextEnergyBaseline, normalizeSwitches, normalizeReadings } from '../dist/modules/devices/telemetry.js';
const now = Date.parse('2026-12-04T12:00:00Z');
test('source timestamps accept ISO/Unix timestamps and reject invalid/future/stale events', () => {
  for (const ts of [new Date(now).toISOString(), '2026-12-04T17:30:00+05:30', now, now / 1000, String(now)]) assert.equal(telemetryTiming({ ts }, {}, now).reportedAt, new Date(now).toISOString());
  for (const ts of ['bad', '2026-12-04T12:00:00', '2026-12-04', null, {}, now - 12001, now + 5001, 1234]) assert.equal(telemetryTiming({ ts }, {}, now), null);
  assert.equal(telemetryTiming({ online: true }, { retained: true }, now), null); assert.equal(telemetryTiming({ online: true }, { duplicate: true }, now), null);
  assert.equal(telemetryTiming({ online: true }, { receivedAt: new Date(now - 13000).toISOString() }, now), null);
  assert.equal(telemetryTiming({ online: true }, {}, now).sourceTimestamp, false);
  const ahead = telemetryTiming({ ts: now + 4000 }, { receivedAt: new Date(now - 1000).toISOString() }, now);
  assert.equal(ahead.reportedAt, new Date(now - 1000).toISOString()); assert.equal(ahead.sourceReportedAt, new Date(now + 4000).toISOString());
  for (const key of ['measured_at', 'measuredAt']) {
    assert.equal(telemetryTiming({ [key]: new Date(now - 30000).toISOString(), relay: true, power: 200 }, {}, now), null);
    assert.equal(telemetryTiming({ [key]: 'invalid' }, {}, now), null);
  }
});
test('invalid metrics never coerce into fabricated zero or overflow, and unverified decreases preserve the cumulative baseline', () => {
  for (const value of [NaN, Infinity, null, '0', -1, 100]) assert.equal(finiteMetric(value, 100), null);
  assert.equal(finiteMetric(0, 100), 0); assert.equal(finiteMetric(-10, 100, true), -10);
  assert.equal(nextEnergyBaseline(20, 2, false), 20); assert.equal(nextEnergyBaseline(20, 2, true), 20); assert.equal(nextEnergyBaseline(null, 2, false), 2);
  assert.deepEqual(normalizeSwitches([false, true]), {}); assert.deepEqual(normalizeReadings([null, { value: 23 }]), []);
});
