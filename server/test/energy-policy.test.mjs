import assert from 'node:assert/strict';
import { test } from 'node:test';
import { energyTiming, energyDecision, energyEventKey, maximumEnergyDelayMs } from '../dist/modules/history/energy-policy.js';
import { telemetryTiming } from '../dist/modules/devices/telemetry.js';

const now = Date.parse('2026-01-02T00:00:00Z');
const stamp = value => new Date(value).toISOString();
const timing = at => energyTiming({ measured_at: at }, {}, now);
const advance = (stored, counter, event) => {
  const decision = energyDecision(stored, counter, event);
  if (decision.accepted) Object.assign(stored, { energy_counter_baseline: decision.baseline, energy_counter_at: decision.baselineAt,
    energy_counter_time_verified: decision.baselineVerified, energy_counter_discontinuous: decision.discontinuous, energy_chronology_at: decision.endAt });
  return decision;
};

test('bounded delayed energy uses all measurement aliases without creating fresh telemetry evidence', () => {
  for (const key of ['measured_at','measuredAt','ts','timestamp','reportedAt','reported_at']) {
    const data = { [key]: stamp(now - 3600000), power: 200, relay: true, online: true };
    assert.equal(energyTiming(data, {}, now).measuredAt, stamp(now - 3600000));
    assert.equal(telemetryTiming(data, {}, now), null);
    assert.equal(energyTiming({ [key]: 'invalid' }, {}, now), null);
  }
  for (const data of [{ ts: now-maximumEnergyDelayMs-1 }, { ts: now+5001 }, { ts: null }, { ts:'2026-01-02T00:00:00' }, { online:'true' }, { msgId: {} }]) assert.equal(energyTiming(data, {}, now), null);
  assert.equal(energyTiming({ts:'2026-01-02T05:30:00+05:30'}, {}, now).measuredAt,stamp(now));
  assert.ok(energyTiming({ ts: now-maximumEnergyDelayMs }, {}, now));
  assert.equal(energyTiming({ ts: now }, { retained:true }, now), null);
  assert.equal(energyTiming({ ts: now }, { duplicate:true }, now), null);
});

test('midnight IST intervals remain unallocated; the next bounded same-day interval is allocated', () => {
  const stored = {};
  assert.equal(advance(stored, 10, timing('2026-01-01T18:29:59Z')).reason, 'baseline');
  const crossing = advance(stored, 11, timing('2026-01-01T18:30:01Z'));
  assert.equal(crossing.reason, 'cross_day_interval'); assert.equal(crossing.allocatedKwh, 0); assert.equal(crossing.unallocatedKwh, 1);
  assert.equal(crossing.startAt, '2026-01-01T18:29:59.000Z');
  const next = advance(stored, 12, timing('2026-01-01T19:00:00Z'));
  assert.equal(next.reason, 'measured_interval'); assert.equal(next.allocatedKwh, 1); assert.equal(next.unallocatedKwh, 0);
});

test('decreases never imply a physical reset, including timestamped readings and their later recovery', () => {
  const stored = {};
  const results = [10,11,2,10,11,12].map((counter,index) => advance(stored,counter,timing(stamp(now-3600000+index*1000))));
  assert.equal(results.reduce((sum,result)=>sum+result.allocatedKwh,0),1);
  assert.equal(results.reduce((sum,result)=>sum+result.unallocatedKwh,0),1);
  assert.equal(stored.energy_counter_baseline,12); assert.equal(stored.energy_counter_discontinuous,true);
  assert.equal(results[2].reason,'counter_decrease'); assert.equal(results[5].reason,'counter_discontinuity');
  const before = {...stored}; const olderDecrease=advance(stored,1,timing(stamp(now-7200000)));
  assert.equal(olderDecrease.accepted,false); assert.deepEqual(stored,before);
});

test('legacy counters, missing prior time and future clocks cannot produce an allocated billing interval', () => {
  const stored={}; const legacy=energyTiming({}, {}, now);
  assert.equal(advance(stored,0,legacy).reason,'baseline');
  const rise=advance(stored,1,energyTiming({}, {}, now+1));
  assert.equal(rise.reason,'missing_measurement_time'); assert.equal(rise.unallocatedKwh,1); assert.equal(rise.allocatedKwh,0);
  assert.equal(energyDecision({energy_kwh:7},8,timing(stamp(now-1000))).reason,'prior_time_missing');
  const future=energyDecision({energy_counter_baseline:8,energy_counter_at:stamp(now-1000),energy_counter_time_verified:true},9,timing(stamp(now+1000)));
  assert.equal(future.reason,'future_clock_skew'); assert.equal(future.unallocatedKwh,1);
  const zero=energyDecision({energy_counter_baseline:0,energy_counter_at:stamp(now-1000),energy_counter_time_verified:true},0,timing(stamp(now)));
  assert.equal(zero.allocatedKwh,0); assert.equal(zero.allocatedSamples,1); assert.equal(zero.reason,'measured_interval');
});

test('source/event identities deduplicate independently from receipt; legacy receipt keys make no source-identity claim', () => {
  const first=energyTiming({msgId:'stable-1',ts:now-2000},{},now);
  assert.equal(energyEventKey(first,10),energyEventKey(energyTiming({msgId:'stable-1',ts:now-1000},{},now),11));
  assert.equal(energyEventKey(timing(stamp(now-1000)),10),energyEventKey({...timing(stamp(now-1000)),receivedAt:stamp(now+1)},10));
  assert.notEqual(energyEventKey(energyTiming({}, {}, now),10),energyEventKey(energyTiming({}, {}, now+1),10));
});
