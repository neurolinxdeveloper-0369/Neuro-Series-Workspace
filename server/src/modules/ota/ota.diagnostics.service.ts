import { db } from '../../config/database.js';
import { ENV } from '../../config/env.js';
import { getDeviceModel, getControllableRelayChannels } from '../../config/device-models.js';
import { deviceService } from '../devices/device.service.js';
import { normalizeSwitches } from '../devices/telemetry.js';
import { emqxService } from '../mqtt/emqx.client.js';
import { MQTT_TOPICS } from '../mqtt/emqx.topics.js';

export class OtaDiagnosticsError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
function timestamp(value: unknown): string | null {
  if (!(value instanceof Date) && (typeof value !== 'string' || value.length > 64)) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
function reportTimes(value: unknown) {
  const times: Record<string, string> = {};
  for (const [key, time] of Object.entries(record(value))) {
    if (!/^(?:[1-9]|1[0-2])$/.test(key)) continue;
    const valid = timestamp(time); if (valid) times[key] = valid;
  }
  return times;
}
function endpointState(value: unknown) {
  const state = record(value), reading = record(state.reading);
  return {
    ...(typeof state.status === 'string' && ['ON','OFF'].includes(state.status.toUpperCase()) ? { status: state.status.toUpperCase() } : {}),
    ...(typeof state.power === 'boolean' ? { power: state.power } : {}),
    ...(finite(reading.value) !== null || typeof reading.value === 'boolean' ? { reading: {
      value: reading.value, reportedAt: timestamp(reading.reportedAt),
    } } : {}),
  };
}
function displayConfig(value: unknown) {
  const config = record(value);
  return {
    ...(typeof config.color_on === 'string' && config.color_on.length === 7 && /^#[0-9a-fA-F]{6}$/.test(config.color_on) ? { color_on: config.color_on } : {}),
    ...(typeof config.color_off === 'string' && config.color_off.length === 7 && /^#[0-9a-fA-F]{6}$/.test(config.color_off) ? { color_off: config.color_off } : {}),
    ...(typeof config.brightness === 'number' && Number.isInteger(config.brightness) && config.brightness >= 0 && config.brightness <= 100 ? { brightness: config.brightness } : {}),
  };
}
function failureDetail(value: unknown): string | null {
  if (value == null || value === '') return null;
  const known: Record<string, string> = {
    'Device offline': 'Device offline',
    'The broker is unavailable. No command was sent.': 'The broker is unavailable. No command was sent.',
    'The broker did not accept the command': 'The broker did not accept the command',
    'The broker did not confirm the command. It may still reach the device.': 'The broker did not confirm the command. It may still reach the device.',
    'Broker confirmation unavailable': 'Broker confirmation unavailable',
  };
  return typeof value === 'string' && Object.hasOwn(known, value) ? known[value] : 'Failure detail is redacted in this diagnostic view.';
}

/** Exact-device, read-only administrator view. No credentials or arbitrary JSON are returned. */
export async function getOtaDeviceDiagnostics(input: unknown) {
  if (typeof input !== 'string' || input.length < 1 || input.length > 64 || /[^A-Za-z0-9_-]/.test(input)) throw new OtaDiagnosticsError('Use an exact hardware ID or device UUID of up to 64 characters.', 400);
  const client = await db.connect();
  let device;
  let endpointRows;
  let activityRows;
  let databaseTime;
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout='3s'");
    const result = await client.query(`SELECT id,device_id,model_code,firmware_version,is_online,last_seen_at,rssi,uptime_sec,
      switches,switch_reported_at,switches_reported_at,clock_timestamp() AS database_time
      FROM devices WHERE device_id=$1 OR id::text=$2 LIMIT 2`, [input, input.toLowerCase()]);
    if (!result.rows.length) throw new OtaDiagnosticsError('Device not found.', 404);
    if (result.rows.length > 1) throw new OtaDiagnosticsError('This identifier is ambiguous. Use the other exact device identifier.', 409);
    device = result.rows[0]; databaseTime = timestamp(device.database_time);
    endpointRows = (await client.query(`SELECT id,endpoint_index,name,endpoint_type,is_favorite,state,display_config,created_at
      FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index,id LIMIT 65`, [device.device_id])).rows;
    activityRows = (await client.query(`SELECT id::text,channel,target,status,failure,created_at,observed_at
      FROM device_activity WHERE device_id=$1 ORDER BY device_activity.id DESC LIMIT 20`, [device.id])).rows;
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
  const now = Date.now(), seenAt = device.last_seen_at ? new Date(device.last_seen_at).getTime() : NaN;
  const lastSeenValid = Number.isFinite(seenAt), ageMs = lastSeenValid ? now - seenAt : null;
  const onlineGuardPassed = device.is_online === true && lastSeenValid && seenAt >= now - 12000 && seenAt <= now + 5000;
  const endpointsTruncated = endpointRows.length > 64;
  endpointRows = endpointRows.slice(0, 64);
  const model = getDeviceModel(device.model_code), controls = getControllableRelayChannels(device.model_code, endpointRows);
  const registeredGateRelay = !endpointsTruncated && endpointRows.filter(endpoint => endpoint.endpoint_type === 'RELAY' && endpoint.endpoint_index === 1).length === 1;
  const supportsGatePulse = model?.gatePulse === true && registeredGateRelay;
  const pulse = deviceService.getGatePulseDiagnostics(device.device_id), broker = emqxService.getDiagnostics(device.device_id);
  const validHardwareId = typeof device.device_id === 'string' && device.device_id.length > 0 && device.device_id.length <= 64 && !/[^A-Za-z0-9_-]/.test(device.device_id);
  const pulseEligible = supportsGatePulse && onlineGuardPassed && validHardwareId && broker.connected && !pulse.activePulse && !pulse.cleanupPending;
  const topic = ENV.MQTT_USE_LEGACY_COMMAND_TOPICS ? MQTT_TOPICS.getLegacyCommandTopic(device.device_id) : MQTT_TOPICS.getCommandTopic(device.device_id);
  const envelope = (state: boolean) => ({ v: 1, ts: '<server-generated ISO timestamp>', msgId: state ? 'gatepulse_on_<generated UUID>' : 'gatepulse_off_<generated UUID>', payload: { 1: state } });
  return {
    success: true, serverTime: new Date(now).toISOString(), databaseTime,
    device: {
      id: device.id, device_id: device.device_id, model_code: device.model_code, firmware_version: device.firmware_version,
      is_online: device.is_online === true, last_seen_at: timestamp(device.last_seen_at), rssi: finite(device.rssi), uptime_sec: finite(device.uptime_sec),
      switches: normalizeSwitches(device.switches), switch_reported_at: reportTimes(device.switch_reported_at), switches_reported_at: timestamp(device.switches_reported_at),
    },
    endpointsTruncated, endpointLimit: 64,
    endpoints: endpointRows.map(endpoint => ({ id: endpoint.id, endpoint_index: endpoint.endpoint_index, name: endpoint.name, endpoint_type: endpoint.endpoint_type,
      is_favorite: endpoint.is_favorite === true, state: endpointState(endpoint.state), display_config: displayConfig(endpoint.display_config), created_at: timestamp(endpoint.created_at) })),
    activity: activityRows.map(activity => ({ id: activity.id, channel: activity.channel, target: activity.target === true,
      status: ['pending','sent','failed','unconfirmed','reported'].includes(activity.status) ? activity.status : 'unknown', failure: failureDetail(activity.failure),
      created_at: timestamp(activity.created_at), observed_at: timestamp(activity.observed_at) })),
    operations: {
      supportsGatePulse, registeredGateRelay, supportsOnOff: !endpointsTruncated && controls.length > 0, relayChannels: controls,
      supportsLedConfig: model?.supportsDisplayConfig === true && controls.length > 0, supportsEnergyReset: model?.energyReset === true,
      reportedOnline: device.is_online === true, lastSeenValid, lastSeenAgeMs: ageMs, onlineGuardPassed,
      maximumAgeMs: 12000, maximumFutureSkewMs: 5000, validHardwareId, ...pulse, pulseEligible,
      runtimeScope: 'current_server_process', eligibilityScope: 'device_and_transport_only',
      blockingReasons: [!supportsGatePulse ? 'GATE_PULSE_UNSUPPORTED' : '', !onlineGuardPassed ? 'DEVICE_OFFLINE_OR_STALE' : '',
        !validHardwareId ? 'INVALID_HARDWARE_ID' : '', !broker.connected ? 'BROKER_DISCONNECTED' : '', pulse.activePulse ? 'PULSE_ACTIVE' : '', pulse.cleanupPending ? 'OFF_CLEANUP_PENDING' : '', endpointsTruncated ? 'ENDPOINTS_TRUNCATED' : ''].filter(Boolean),
    },
    command: { previewOnly: true, topic, legacyTopic: ENV.MQTT_USE_LEGACY_COMMAND_TOPICS, qos: 1, retain: false,
      gatePulse: model?.gatePulse ? { channel: 1, pulseMs: 1500, onEnvelope: envelope(true), offEnvelope: envelope(false) } : null },
    broker,
  };
}
