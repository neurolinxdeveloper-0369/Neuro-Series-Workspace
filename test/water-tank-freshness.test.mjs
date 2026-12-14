import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeDeviceTelemetry, mergeDeviceSnapshot } from '../src/utils/deviceFreshness.ts';
import { waterTankConfigId } from '../server/src/config/water-tank.ts';

const now = Date.parse('2026-12-14T10:00:00Z');
const at = offset => new Date(now + offset).toISOString();
const config = { version: 1, vessels: [
  { id: 'tank_1', kind: 'tank', name: 'Roof tank', height_cm: 200 },
  { id: 'sump_1', kind: 'sump', name: 'Sump', height_cm: 150 },
] };
const water_config_id = waterTankConfigId(config);
const device = extra => ({ id: 'water-registration', device_id: 'fixture-AB12-TNK', model_code: 'TNK', home_id: 'home-a',
  is_online: true, last_seen_at: at(-1000), water_tank_config: config,
  water_levels: { tank_1: 15, sump_1: 78 }, water_level_reported_at: { tank_1: at(-2000), sump_1: at(-2000) }, ...extra });

test('partial water telemetry preserves exact percentages, other sensors and per-sensor time', () => {
  const updated = mergeDeviceTelemetry(device(), { deviceId: 'fixture-AB12-TNK', last_seen_at: at(0), is_online: true,
    water_config_id, water_levels: { tank_1: 35 }, water_level_reported_at: { tank_1: at(0) } }, now);
  assert.deepEqual(updated.water_levels, { tank_1: 35, sump_1: 78 });
  assert.deepEqual(updated.water_level_reported_at, { tank_1: at(0), sump_1: at(-2000) });
  const heartbeat = mergeDeviceTelemetry(updated, { last_seen_at: at(1000), is_online: true }, now + 1000);
  assert.deepEqual(heartbeat.water_level_reported_at, updated.water_level_reported_at);
});

test('old, equal, future or missing level clocks never replace a newer measurement', () => {
  for (const stamp of [at(-3000), at(-2000), at(6000), undefined]) {
    const updated = mergeDeviceTelemetry(device(), { last_seen_at: at(0), water_config_id, water_levels: { tank_1: 99 },
      water_level_reported_at: { tank_1: stamp } }, now);
    assert.equal(updated.water_levels.tank_1, 15);
  }
  const foreign = mergeDeviceTelemetry(device(), { deviceId: 'another-TNK', last_seen_at: at(0), water_config_id, water_levels: { tank_1: 99 }, water_level_reported_at: { tank_1: at(0) } }, now);
  assert.equal(foreign.water_levels.tank_1, 15);
});

test('explicit sensor failure clears its reading while zero stays a real measurement', () => {
  for (const level of [null, 0]) {
    const updated = mergeDeviceTelemetry(device(), { last_seen_at: at(0), water_config_id, water_levels: { tank_1: level, tank_9: 50 },
      water_level_reported_at: { tank_1: at(0), tank_9: at(0) } }, now);
    assert.equal(updated.water_levels.tank_1, level);
    assert.equal(Object.hasOwn(updated.water_levels, 'tank_9'), false);
  }
  const invalid = mergeDeviceTelemetry(device(), { last_seen_at: at(0), water_config_id, water_levels: { tank_1: '0', sump_1: 101 },
    water_level_reported_at: { tank_1: at(0), sump_1: at(0) } }, now);
  assert.deepEqual(invalid.water_levels, device().water_levels);
});

test('a GET with a newer heartbeat cannot overwrite a more recent sensor measurement already received', () => {
  const previous = device({ water_levels: { tank_1: 35, sump_1: null }, water_level_reported_at: { tank_1: at(-500), sump_1: at(-500) } });
  const snapshot = device({ last_seen_at: at(0) });
  const result = mergeDeviceSnapshot(snapshot, previous, now);
  assert.deepEqual(result.water_levels, previous.water_levels);
  assert.equal(result.last_seen_at, at(0));
});

test('removing the optional sump prunes its readings without turning configuration into liveness', () => {
  const previous = device({ is_online: false, last_seen_at: at(-60000) });
  const result = mergeDeviceTelemetry(previous, { water_tank_config: { version: 1, vessels: [config.vessels[0]] } }, now);
  assert.deepEqual(result.water_levels, {});
  assert.equal(result.is_online, false);
  assert.equal(result.last_seen_at, previous.last_seen_at);
  const unknown = mergeDeviceSnapshot(device({ water_tank_config: null }), undefined, now);
  assert.deepEqual(unknown.water_levels, {});
});

test('new vessel heights clear readings measured against the previous configuration', () => {
  const changed = { version: 1, vessels: config.vessels.map(vessel => ({ ...vessel, height_cm: 300 })) };
  const result = mergeDeviceTelemetry(device(), { water_tank_config: changed, water_levels: {}, water_level_reported_at: {} }, now);
  assert.deepEqual(result.water_levels, {});
  const snapshot = mergeDeviceSnapshot(device({ water_tank_config: changed, water_levels: {}, water_level_reported_at: {} }), device(), now);
  assert.deepEqual(snapshot.water_levels, {});
  const renamed = { version: 1, vessels: config.vessels.map(vessel => ({ ...vessel, name: 'Renamed ' + vessel.name })) };
  assert.deepEqual(mergeDeviceTelemetry(device(), { water_tank_config: renamed }, now).water_levels, device().water_levels);
});

test('queued telemetry cannot restore old-calibration readings after height changes', () => {
  const changed = { version: 1, vessels: config.vessels.map(vessel => ({ ...vessel, height_cm: 300 })) };
  const afterSettings = mergeDeviceTelemetry(device(), { water_tank_config: changed,
    water_config_id: waterTankConfigId(changed), water_levels: {}, water_level_reported_at: {} }, now);
  for (const calibration of [water_config_id, undefined]) {
    const delayed = mergeDeviceTelemetry(afterSettings, { deviceId: 'fixture-AB12-TNK', last_seen_at: at(0), is_online: true,
      water_config_id: calibration, water_levels: { tank_1: 99 }, water_level_reported_at: { tank_1: at(0) } }, now);
    assert.deepEqual(delayed.water_levels, {});
    assert.deepEqual(delayed.water_level_reported_at, {});
    assert.equal(delayed.last_seen_at, at(0), 'A valid heartbeat still updates connectivity');
  }
  const current = mergeDeviceTelemetry(afterSettings, { last_seen_at: at(0), water_config_id: waterTankConfigId(changed),
    water_levels: { tank_1: 35 }, water_level_reported_at: { tank_1: at(0) } }, now);
  assert.deepEqual(current.water_levels, { tank_1: 35 });
});

test('name-only changes preserve calibration while telemetry without its identity is ignored', () => {
  const renamed = { version: 1, vessels: config.vessels.map(vessel => ({ ...vessel, name: 'Renamed ' + vessel.name })) };
  const afterSettings = mergeDeviceTelemetry(device(), { water_tank_config: renamed, water_config_id }, now);
  const current = mergeDeviceTelemetry(afterSettings, { last_seen_at: at(0), water_config_id,
    water_levels: { tank_1: 35 }, water_level_reported_at: { tank_1: at(0) } }, now);
  assert.equal(current.water_levels.tank_1, 35);
  for (const calibration of [undefined, 'tnk1:tank_1=999']) {
    const invalid = mergeDeviceTelemetry(current, { last_seen_at: at(1000), water_config_id: calibration,
      water_levels: { tank_1: 99 }, water_level_reported_at: { tank_1: at(1000) } }, now + 1000);
    assert.deepEqual(invalid.water_levels, current.water_levels);
    assert.deepEqual(invalid.water_level_reported_at, current.water_level_reported_at);
  }
});
