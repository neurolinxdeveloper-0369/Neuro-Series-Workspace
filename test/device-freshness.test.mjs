import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeviceOnline, mergeDeviceSnapshot, mergeDeviceTelemetry } from '../src/utils/deviceFreshness.ts';

const now = Date.parse('2026-12-03T12:00:00Z');
const at = offset => new Date(now + offset).toISOString();
const base = (overrides = {}) => ({ id: 'registered-panel', device_id: 'hardware-panel', home_id: 'home-a', model_code: 'TP4',
  custom_name: 'Panel', room_id: 'room-a', can_control: true, is_online: true, last_seen_at: at(-1000),
  switches: { '1': true, '2': false }, voltage: 230, ...overrides });

test('online status requires a true flag and a valid heartbeat within12seconds, allowing at most5seconds future skew', () => {
  assert.equal(isDeviceOnline(base(), now), true);
  assert.equal(isDeviceOnline(base({ last_seen_at: at(-12000) }), now), true);
  assert.equal(isDeviceOnline(base({ last_seen_at: at(-12001) }), now), false);
  assert.equal(isDeviceOnline(base({ last_seen_at: at(5000) }), now), true);
  for (const value of [undefined, null, '', 'invalid', at(5001), 'Infinity']) assert.equal(isDeviceOnline(base({ last_seen_at: value }), now), false, String(value));
  assert.equal(isDeviceOnline(base({ is_online: false }), now), false);
  assert.equal(isDeviceOnline(base({ is_online: 'true' }), now), false);
  assert.equal(isDeviceOnline(null, now), false);
});

test('metadata-only config changes never invent or advance a heartbeat, including a config frame with a timestamp', () => {
  const previous = base({ is_online: true, last_seen_at: at(-30000) });
  const result = mergeDeviceTelemetry(previous, { deviceId: previous.device_id, switchConfigs: [{ index: 0, name: 'New switch' }] }, now);
  assert.equal(result.last_seen_at, previous.last_seen_at); assert.equal(result.is_online, false);
  assert.equal(result.switch_configs[0].name, 'New switch');
  const stamped = mergeDeviceTelemetry(previous, { last_seen_at: at(0), switchConfigs: [] }, now);
  assert.equal(stamped.last_seen_at, previous.last_seen_at); assert.equal(stamped.is_online, false);
  const falseOnline = mergeDeviceTelemetry(previous, { is_online: true, switches: { '1': false } }, now);
  assert.equal(falseOnline.is_online, false); assert.equal(falseOnline.switches['1'], true);
});

test('out-of-order, invalid and implausible-future telemetry cannot replace newer verified measurements', () => {
  const previous = base();
  for (const stamp of [at(-2000), 'invalid', at(6000)]) {
    const result = mergeDeviceTelemetry(previous, { deviceId: previous.device_id, last_seen_at: stamp, switches: { '1': false }, voltage: 10, is_online: true }, now);
    assert.equal(result.last_seen_at, previous.last_seen_at); assert.equal(result.switches['1'], true); assert.equal(result.voltage, 230);
  }
  assert.equal(previous.switches['1'], true);
});

test('fresh partial telemetry preserves other channels and real zero/false/null values without changing device metadata', () => {
  const previous = base();
  const result = mergeDeviceTelemetry(previous, { deviceId: previous.device_id, last_seen_at: at(0), is_online: true,
    switches: { '1': false, bad: true, '3': 'on' }, voltage: 0, current: null, relay: false, alerts: {}, rssi: null }, now);
  assert.deepEqual(result.switches, { '1': false, '2': false }); assert.equal(result.voltage, 0); assert.equal(result.current, null);
  assert.equal(result.relay, false); assert.deepEqual(result.alerts, {}); assert.equal(result.is_online, true);
  assert.equal(result.custom_name, previous.custom_name); assert.equal(previous.voltage, 230);
  const offline = mergeDeviceTelemetry(result, { is_online: false }, now);
  assert.equal(offline.is_online, false); assert.equal(offline.last_seen_at, result.last_seen_at); assert.equal(offline.voltage, 0);
});

test('slow GET merges keep newer live values while the GET owns name, room, permission and endpoint configuration', () => {
  const oldEndpoint = { id: 'sensor', endpoint_index: 1, endpoint_type: 'SENSOR', name: 'Old sensor', display_config: { brightness: 10 },
    state: { reading: { channel: 1, value: 27, reportedAt: at(-1000) } } };
  const live = base({ endpoints: [oldEndpoint], voltage: 240, power: 0, rssi: -42 });
  const snapshot = base({ custom_name: 'Renamed', room_id: 'room-b', can_control: false, is_online: false, last_seen_at: at(-3000),
    voltage: 210, power: 5, switches: { '1': false, '3': true }, switch_configs: [{ index: 0, name: 'Saved name' }],
    endpoints: [{ ...oldEndpoint, name: 'Saved sensor', display_config: { brightness: 80 }, state: { reading: { channel: 1, value: 22, reportedAt: at(-3000) } } }] });
  const result = mergeDeviceSnapshot(snapshot, live, now);
  assert.equal(result.last_seen_at, live.last_seen_at); assert.equal(result.is_online, true); assert.equal(result.voltage, 240); assert.equal(result.power, 0);
  assert.deepEqual(result.switches, { '1': true, '2': false, '3': true });
  assert.equal(result.custom_name, 'Renamed'); assert.equal(result.room_id, 'room-b'); assert.equal(result.can_control, false);
  assert.equal(result.switch_configs[0].name, 'Saved name'); assert.equal(result.endpoints[0].name, 'Saved sensor');
  assert.equal(result.endpoints[0].display_config.brightness, 80); assert.equal(result.endpoints[0].state.reading.value, 27);
});

test('endpoint readings order independently of heartbeat time and removed/replaced endpoints stay removed/replaced', () => {
  const old = base({ endpoints: [{ id: 'sensor-a', endpoint_index: 1, endpoint_type: 'SENSOR', state: { reading: { channel: 1, value: 25, reportedAt: at(-1000) } } },
    { id: 'removed-sensor', endpoint_index: 2, endpoint_type: 'SENSOR', state: { reading: { value: 99, reportedAt: at(-1000) } } }] });
  const snapshot = base({ last_seen_at: at(0), endpoints: [{ id: 'sensor-a', endpoint_index: 1, endpoint_type: 'SENSOR', name: 'New name',
    state: { reading: { channel: 1, value: 20, reportedAt: at(-3000) } } }] });
  const result = mergeDeviceSnapshot(snapshot, old, now);
  assert.equal(result.endpoints.length, 1); assert.equal(result.endpoints[0].state.reading.value, 25); assert.equal(result.last_seen_at, at(0));
  const replacement = mergeDeviceSnapshot({ ...snapshot, endpoints: [{ ...snapshot.endpoints[0], id: 'replacement-sensor' }] }, old, now);
  assert.equal(replacement.endpoints[0].state.reading.value, 20);
  const telemetry = mergeDeviceTelemetry(result, { last_seen_at: at(0), is_online: true, readings: [{ channel: 1, value: 0 }] }, now);
  assert.equal(telemetry.endpoints[0].state.reading.value, 0); assert.equal(telemetry.endpoints[0].state.reading.reportedAt, at(0));
});

test('different home, registered ID, hardware ID or model prevents cross-scope snapshot and telemetry merges', () => {
  const live = base({ last_seen_at: at(0), voltage: 999 });
  for (const field of ['home_id', 'id', 'device_id', 'model_code']) {
    const snapshot = base({ [field]: 'other', last_seen_at: at(-1000), voltage: 123 });
    assert.equal(mergeDeviceSnapshot(snapshot, live, now).voltage, 123, field);
    assert.deepEqual(mergeDeviceTelemetry(snapshot, { ...live, switches: { '1': false } }, now), snapshot, field);
  }
  assert.deepEqual(mergeDeviceTelemetry(live, { deviceId: 'unrelated', last_seen_at: at(0), voltage: 10 }, now), live);
});

test('saved switch display metadata updates its channel while leaving stale device and meter values last known', () => {
  const previous = base({ last_seen_at: at(-30000), endpoints: [{ endpoint_index: 1, display_config: { brightness: 50, color_on: '#123456' } },
    { endpoint_index: 2, display_config: { brightness: 10 } }] });
  const result = mergeDeviceTelemetry(previous, { switchDisplayConfig: { channel: 1, config: { brightness: 0 } } }, now);
  assert.equal(result.endpoints[0].display_config.brightness, 0); assert.equal(result.endpoints[0].display_config.color_on, '#123456');
  assert.equal(result.endpoints[1].display_config.brightness, 10); assert.equal(result.last_seen_at, previous.last_seen_at); assert.equal(result.is_online, false);
  assert.equal(result.voltage, 230);
});
