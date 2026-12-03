export interface FreshnessDevice {
  id?: string;
  device_id?: string;
  home_id?: string;
  model_code?: string;
  is_online?: boolean;
  last_seen_at?: string | null;
  switches_reported_at?: string | null;
  switch_reported_at?: Record<string, string>;
}

const lifetime = 12000;
const clockSkew = 5000;
const meterFields = ['voltage', 'current', 'power', 'apparent_power', 'reactive_power', 'power_factor',
  'frequency', 'energy_kwh', 'energy_wh', 'relay', 'trip_reason', 'alerts', 'energy_data'] as const;
const record = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const owns = (value: Record<string, unknown>, field: string) => Object.prototype.hasOwnProperty.call(value, field);

function timestamp(value: unknown, now: number): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return;
  const result = Date.parse(value);
  if (Number.isFinite(result) && result <= now + clockSkew) return result;
}

export function isDeviceOnline(device: FreshnessDevice | null | undefined, now = Date.now()): boolean {
  const seen = timestamp(device?.last_seen_at, now);
  return device?.is_online === true && seen !== undefined && now - seen <= lifetime;
}

function sameDevice(first: FreshnessDevice, second: FreshnessDevice) {
  return !(['id', 'device_id', 'home_id', 'model_code'] as const).some(field => first[field] && second[field] && first[field] !== second[field]);
}

function switchValues(value: unknown): Record<string, boolean> {
  const values = record(value);
  const result: Record<string, boolean> = {};
  if (values) for (const [channel, state] of Object.entries(values)) if (/^(?:[1-9]|1[0-2])$/.test(channel) && typeof state === 'boolean') result[channel] = state;
  return result;
}

function mergeReadings(endpoints: unknown, readings: unknown, reportedAt: string, now: number) {
  if (!Array.isArray(endpoints) || !Array.isArray(readings)) return endpoints;
  return endpoints.map(endpoint => {
    const item = record(endpoint);
    if (!item || item.endpoint_type === 'RELAY') return endpoint;
    const reading = readings.map(record).find(candidate => candidate && candidate.channel === item.endpoint_index
      && (typeof candidate.value === 'boolean' || typeof candidate.value === 'number' && Number.isFinite(candidate.value)));
    if (!reading) return endpoint;
    const previous = record(record(item.state)?.reading);
    const previousTime = timestamp(previous?.reportedAt, now);
    const incomingTime = timestamp(reading.reportedAt, now) ?? timestamp(reportedAt, now)!;
    if (previousTime !== undefined && previousTime > incomingTime) return endpoint;
    return { ...item, state: { ...record(item.state), reading: { ...reading, reportedAt: new Date(incomingTime).toISOString() } } };
  });
}

function mergeEndpointSnapshots(snapshot: unknown, previous: unknown, preserveState: boolean, now: number) {
  if (!Array.isArray(snapshot) || !Array.isArray(previous)) return snapshot;
  return snapshot.map(endpoint => {
    const item = record(endpoint);
    if (!item) return endpoint;
    const old = previous.map(record).find(candidate => candidate && candidate.endpoint_index === item.endpoint_index
      && (!candidate.id || !item.id || candidate.id === item.id)
      && (!candidate.endpoint_type || !item.endpoint_type || candidate.endpoint_type === item.endpoint_type));
    if (!old) return endpoint;
    const oldState = record(old.state), freshState = record(item.state);
    const oldReading = record(oldState?.reading), freshReading = record(freshState?.reading);
    const oldTime = timestamp(oldReading?.reportedAt, now), freshTime = timestamp(freshReading?.reportedAt, now);
    const reading = oldTime !== undefined && (freshTime === undefined || oldTime > freshTime) ? oldReading : freshReading;
    if (!preserveState && reading === freshReading) return endpoint;
    return { ...item, state: { ...freshState, ...(preserveState ? oldState : {}), ...(reading ? { reading } : {}) } };
  });
}

/** Merge a server-stamped heartbeat/telemetry frame without inventing a heartbeat. */
export function mergeDeviceTelemetry<T extends FreshnessDevice>(device: T, value: unknown, now = Date.now()): T {
  const incoming = record(value);
  if (!incoming) return { ...device, is_online: isDeviceOnline(device, now) };
  if (!sameDevice(device, incoming as FreshnessDevice)) return device;
  const identifier = incoming.deviceId;
  if (typeof identifier === 'string' && (device.id || device.device_id) && identifier !== device.id && identifier !== device.device_id) return device;
  const seen = timestamp(incoming.last_seen_at, now), previousSeen = timestamp(device.last_seen_at, now);
  if (seen !== undefined && previousSeen !== undefined && seen < previousSeen) return { ...device, is_online: isDeviceOnline(device, now) };
  const next = { ...device } as Record<string, unknown>;
  // Configuration broadcasts are useful while offline, but never imply liveness.
  for (const field of ['custom_name', 'room_id', 'icon']) if (owns(incoming, field)) next[field] = incoming[field];
  const configs = incoming.switchConfigs ?? incoming.switch_configs;
  if (Array.isArray(configs)) next.switch_configs = configs;
  const display = record(incoming.displayConfig);
  if (incoming.displayConfigScope === 'device' && display && typeof display.color_on === 'string' && /^#[0-9a-f]{6}$/i.test(display.color_on)
    && typeof display.color_off === 'string' && /^#[0-9a-f]{6}$/i.test(display.color_off) && Number.isInteger(display.brightness) && Number(display.brightness) >= 0 && Number(display.brightness) <= 100) {
    const config = { color_on: display.color_on, color_off: display.color_off, brightness: display.brightness };
    next.display_config = config;
    if (Array.isArray(next.endpoints)) next.endpoints = next.endpoints.map(endpoint => {
      const item = record(endpoint);
      return item ? { ...item, display_config: { ...config } } : endpoint;
    });
  }
  const heartbeat = typeof incoming.is_online === 'boolean' || owns(incoming, 'switches') || owns(incoming, 'readings')
    || meterFields.some(field => owns(incoming, field)) || typeof incoming.rssi === 'number' || typeof incoming.uptime_sec === 'number';
  if (seen !== undefined && heartbeat) {
    next.last_seen_at = incoming.last_seen_at;
    next.is_online = typeof incoming.is_online === 'boolean' ? incoming.is_online : device.is_online;
    for (const field of meterFields) if (field !== 'relay' && owns(incoming, field)) next[field] = incoming[field];
    for (const field of ['rssi', 'uptime_sec']) if (typeof incoming[field] === 'number' && Number.isFinite(incoming[field])) next[field] = incoming[field];
    const switches = switchValues(next.switches), reported = { ...record(next.switch_reported_at) };
    const incomingReports = record(incoming.switch_reported_at);
    const values = switchValues(incoming.switches);
    if (typeof incoming.relay === 'boolean' && !owns(values, '1')) values['1'] = incoming.relay;
    for (const [channel, state] of Object.entries(values)) {
      const stamp = timestamp(incomingReports?.[channel], now), previous = timestamp(reported[channel], now);
      if (stamp !== undefined && (previous === undefined || stamp >= previous)) {
        switches[channel] = state; reported[channel] = incomingReports![channel];
        if (channel === '1' && typeof incoming.relay === 'boolean') next.relay = incoming.relay;
      } else if (stamp === undefined && previous === undefined) {
        // Legacy values stay last-known readings; they cannot acknowledge a command.
        switches[channel] = state;
        if (channel === '1' && typeof incoming.relay === 'boolean') next.relay = incoming.relay;
      }
    }
    if (Object.keys(values).length) { next.switches = switches; next.switch_reported_at = reported; }
    if (Object.keys(values).length && timestamp(incoming.switches_reported_at, now) !== undefined) next.switches_reported_at = incoming.switches_reported_at;
    next.endpoints = mergeReadings(next.endpoints, incoming.readings, String(incoming.last_seen_at), now);
  } else if (incoming.is_online === false) next.is_online = false;
  next.is_online = isDeviceOnline(next as FreshnessDevice, now);
  return next as T;
}

/** Keep GET metadata authoritative while retaining telemetry received after it. */
export function mergeDeviceSnapshot<T extends FreshnessDevice>(snapshot: T, previous: T | undefined, now = Date.now()): T {
  if (!previous || !sameDevice(snapshot, previous)) return { ...snapshot, is_online: isDeviceOnline(snapshot, now) };
  const fresh = snapshot as Record<string, unknown>, old = previous as Record<string, unknown>;
  const oldTime = timestamp(previous.last_seen_at, now), freshTime = timestamp(snapshot.last_seen_at, now);
  const preserve = oldTime !== undefined && (freshTime === undefined || oldTime > freshTime);
  const next: Record<string, unknown> = { ...fresh };
  if (preserve) {
    for (const field of [...meterFields, 'rssi', 'uptime_sec', 'last_seen_at', 'is_online']) if (field !== 'relay' && owns(old, field)) next[field] = old[field];
  }
  const switches = switchValues(fresh.switches), reported = { ...record(fresh.switch_reported_at) };
  const oldReports = record(old.switch_reported_at);
  for (const [channel, state] of Object.entries(switchValues(old.switches))) {
    const oldStamp = timestamp(oldReports?.[channel], now), freshStamp = timestamp(reported[channel], now);
    if (oldStamp !== undefined && (freshStamp === undefined || oldStamp > freshStamp) || oldStamp === undefined && freshStamp === undefined && preserve) {
      switches[channel] = state;
      if (oldStamp !== undefined) reported[channel] = oldReports![channel];
    }
  }
  if (owns(fresh, 'switches') || owns(old, 'switches')) { next.switches = switches; next.switch_reported_at = reported; }
  const oldRelayStamp = timestamp(oldReports?.['1'], now), freshRelayStamp = timestamp(record(fresh.switch_reported_at)?.['1'], now);
  if ((oldRelayStamp !== undefined && (freshRelayStamp === undefined || oldRelayStamp > freshRelayStamp) || oldRelayStamp === undefined && freshRelayStamp === undefined && preserve) && owns(old, 'relay')) next.relay = old.relay;
  next.endpoints = mergeEndpointSnapshots(fresh.endpoints, old.endpoints, preserve, now);
  next.is_online = isDeviceOnline(next as FreshnessDevice, now);
  return next as T;
}
