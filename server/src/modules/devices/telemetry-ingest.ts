import { db } from '../../config/database.js';
import { getDeviceModel } from '../../config/device-models.js';
import { markObserved } from '../history/history.service.js';
import { socketManager } from '../websocket/socket.server.js';
import { energyTiming,maximumEnergyDelayMs } from '../history/energy-policy.js';
import { persistEnergyReading } from '../history/energy-ingest.js';
import { recordRelayEvent } from '../notifications/relay-event.js';
import { finiteMetric, normalizeReadings, normalizeSwitches, telemetryTiming, type TelemetryMetadata } from './telemetry.js';
import { parseWaterTankConfig, parseWaterLevels, waterTankConfigId } from '../../config/water-tank.js';

/** Reports are serialized across connections and replicas, including their history. */
export async function persistDeviceReport(deviceId: string, data: Record<string, any>, kind: 'heartbeat' | 'telemetry', metadata: TelemetryMetadata = {}) {
  const timing = telemetryTiming(data, metadata);
  const meterTiming = kind === 'telemetry' ? energyTiming(data,metadata) : null;
  if ((!timing && !meterTiming) || !/^[A-Za-z0-9_-]{1,64}$/.test(deviceId)) return;
  const switches = kind === 'telemetry' ? normalizeSwitches(data.switches ?? data.payload ?? data.state ?? data) : {};
  const readings = kind === 'telemetry' ? normalizeReadings(data.readings) : [];
  const metrics: Record<string, number> = {};
  if (kind === 'telemetry') {
    for (const [key, limit, signed] of [
      ['voltage', 1e6, false], ['current', 1e4, false], ['power', 1e8, true],
      ['apparent_power', 1e8, false], ['reactive_power', 1e8, true], ['power_factor', 1e3, true],
      ['frequency', 1e4, false], ['energy_kwh', 1e8, false], ['energy_wh', 1e10, false],
    ] as const) {
      const value = finiteMetric(data[key], limit, signed);
      if (value !== null) metrics[key] = value;
    }
    if (metrics.energy_kwh === undefined && metrics.energy_wh !== undefined) metrics.energy_kwh = metrics.energy_wh / 1000;
    if (typeof data.relay === 'boolean' && switches['1'] === undefined) switches['1'] = data.relay;
  }
  const energyCounter = metrics.energy_kwh,energyWh=metrics.energy_wh;
  delete metrics.energy_kwh;delete metrics.energy_wh;
  const rssi = finiteMetric(data.rssi, 256, true);
  const uptime = finiteMetric(data.uptime_sec, 2147483647);
  const tripReason = kind === 'telemetry' && typeof data.trip_reason === 'string' && data.trip_reason.length <= 255 ? data.trip_reason : null;
  const alerts = kind === 'telemetry' && data.alerts && typeof data.alerts === 'object' && !Array.isArray(data.alerts)
    ? Object.fromEntries(Object.entries(data.alerts).filter(([key, value]) => /^[A-Za-z0-9_-]{1,64}$/.test(key) && typeof value === 'boolean').slice(0, 64)) : null;
  const waterCandidate = kind === 'telemetry' && data.water_levels && typeof data.water_levels === 'object' && !Array.isArray(data.water_levels) && Object.keys(data.water_levels).length > 0;
  const otherReport = !!Object.keys(switches).length || !!readings.length || !!Object.keys(metrics).length || energyCounter !== undefined || typeof data.online === 'boolean' || rssi !== null || uptime !== null || tripReason !== null || !!Object.keys(alerts ?? {}).length;
  if ((!timing && (energyCounter === undefined || !meterTiming)) || !otherReport && !waterCandidate) return;
  const client = await db.connect();
  let broadcast: Record<string, unknown> | undefined;
  try {
    await client.query('BEGIN');
    const stored = (await client.query('SELECT * FROM devices WHERE device_id=$1 FOR UPDATE', [deviceId])).rows[0];
    if (!stored) { await client.query('ROLLBACK'); return; }
    const waterConfig = stored.model_code === 'TNK' ? parseWaterTankConfig(stored.water_tank_config) : null;
    const waterConfigId = waterConfig ? waterTankConfigId(waterConfig) : null;
    const waterLevels = waterCandidate && waterConfig && data.water_config_id === waterConfigId ? parseWaterLevels(data.water_levels, waterConfig) : null;
    if (!otherReport && !waterLevels) { await client.query('ROLLBACK'); return; }
    const meter = ['EM1','EMS1','EM3','EMS3'].includes(stored.model_code) && energyCounter !== undefined && meterTiming && Date.parse(meterTiming.at) >= Date.now()-maximumEnergyDelayMs
      ? await persistEnergyReading(client,stored,energyCounter,energyWh,meterTiming) : null;
    const sourceTimes = stored.telemetry_source_at ?? {};
    const streamTimes = stored.telemetry_stream_at ?? {};
    const previousSource = Date.parse(sourceTimes[kind] ?? '');
    const eventTime = timing ? Date.parse(timing.reportedAt) : NaN;
    const sourceTime = timing ? Date.parse(timing.sourceReportedAt ?? timing.reportedAt) : NaN;
    const recent: string[] = Array.isArray(stored.telemetry_recent_ids) ? stored.telemetry_recent_ids : [];
    const identity = timing?.messageId ? kind + ':' + timing.messageId : undefined;
    // An explicitly old event must not refresh liveness, counters, history or alerts.
    const live = timing && !(eventTime < Date.now() - 12000 || eventTime < Date.parse(streamTimes[kind] ?? '') || timing.sourceTimestamp && sourceTime <= previousSource || identity && recent.includes(identity));
    if (live) {
    if (timing.sourceTimestamp) sourceTimes[kind] = timing.sourceReportedAt;
    streamTimes[kind] = timing.reportedAt;
    const ids = identity ? [...recent, identity].slice(-128) : recent;
    const reportSwitches = Object.fromEntries(Object.entries(switches).filter(([channel]) => getDeviceModel(stored.model_code)?.relayControls.some(control => control.channel === Number(channel)) || stored.model_code === 'GATE' && channel === '1'));
    const hasSwitchReport = Object.keys(reportSwitches).length > 0;
    const relayEvent = kind === 'telemetry' ? await recordRelayEvent(client, stored, data.lastEvent, reportSwitches, timing) : null;
    if (relayEvent === 'replay') { await client.query('ROLLBACK'); return; }
    const isOnline = eventTime < new Date(stored.last_seen_at ?? 0).getTime() ? stored.is_online === true : typeof data.online === 'boolean' ? data.online : true;
    const report = (await client.query(
      `UPDATE devices SET switches=COALESCE(switches,'{}'::jsonb)||$2::jsonb,
        switches_reported_at=CASE WHEN $3 THEN $4::timestamptz ELSE switches_reported_at END,
        switch_reported_at=CASE WHEN $3 THEN COALESCE(switch_reported_at,'{}'::jsonb)||
          (SELECT jsonb_object_agg(key,to_jsonb($4::timestamptz)) FROM jsonb_each($2::jsonb)) ELSE switch_reported_at END,
        is_online=$5,rssi=COALESCE($6,rssi),uptime_sec=COALESCE($7,uptime_sec),
        voltage=COALESCE(($8::jsonb->>'voltage')::numeric,voltage),current=COALESCE(($8::jsonb->>'current')::numeric,current),
        power=COALESCE(($8::jsonb->>'power')::numeric,power),apparent_power=COALESCE(($8::jsonb->>'apparent_power')::numeric,apparent_power),
        reactive_power=COALESCE(($8::jsonb->>'reactive_power')::numeric,reactive_power),power_factor=COALESCE(($8::jsonb->>'power_factor')::numeric,power_factor),
        frequency=COALESCE(($8::jsonb->>'frequency')::numeric,frequency),energy_kwh=COALESCE(($8::jsonb->>'energy_kwh')::numeric,energy_kwh),
        energy_wh=COALESCE(($8::jsonb->>'energy_wh')::numeric,energy_wh),
        relay=COALESCE(($2::jsonb->>'1')::boolean,relay),trip_reason=COALESCE($9,trip_reason),alerts=COALESCE($10::jsonb,alerts),
        energy_data=COALESCE(energy_data,'{}'::jsonb)||$8::jsonb,
        telemetry_reported_at=CASE WHEN $11='telemetry' THEN $4::timestamptz ELSE telemetry_reported_at END,
        telemetry_source_at=$12::jsonb,telemetry_recent_ids=$13::text[],telemetry_stream_at=$14::jsonb,
        water_levels=COALESCE(water_levels,'{}'::jsonb)||$15::jsonb,
        water_level_reported_at=COALESCE(water_level_reported_at,'{}'::jsonb)||
          COALESCE((SELECT jsonb_object_agg(key,to_jsonb($4::timestamptz)) FROM jsonb_each($15::jsonb)),'{}'::jsonb),
        last_seen_at=GREATEST(last_seen_at,$4::timestamptz),updated_at=clock_timestamp()
        WHERE id=$1 RETURNING last_seen_at,switches_reported_at,switch_reported_at,energy_reported_at,energy_time_verified`,
      [stored.id, JSON.stringify(reportSwitches), hasSwitchReport, timing.reportedAt, isOnline, rssi, uptime === null ? null : Math.floor(uptime), JSON.stringify(metrics), tripReason, alerts === null ? null : JSON.stringify(alerts), kind, JSON.stringify(sourceTimes), ids, JSON.stringify(streamTimes), JSON.stringify(waterLevels ?? {})]
    )).rows[0];
    for (const [channel, state] of Object.entries(reportSwitches)) {
      const mapping = getDeviceModel(stored.model_code)?.relayControls.find(control => control.channel === Number(channel));
      const index = mapping?.endpointIndex ?? (stored.model_code === 'GATE' && channel === '1' ? 1 : undefined);
      if (index) await client.query("UPDATE device_endpoints SET state=state||$1::jsonb WHERE device_id=$2 AND endpoint_index=$3 AND endpoint_type='RELAY'", [JSON.stringify({ status: state ? 'ON' : 'OFF', power: state }), deviceId, index]);
    }
    if (readings.length) await client.query(
      `UPDATE device_endpoints e SET state=e.state||jsonb_build_object('reading',to_jsonb(r)||jsonb_build_object('reportedAt',$3::timestamptz))
       FROM jsonb_to_recordset($2::jsonb) AS r(channel int,value jsonb,unit text)
       WHERE e.device_id=$1 AND e.endpoint_index=r.channel AND e.endpoint_type IN ('SENSOR','PHASE')`, [deviceId, JSON.stringify(readings), timing.reportedAt]);
    if (hasSwitchReport) await markObserved(deviceId, reportSwitches, timing.reportedAt, client);
    broadcast = { deviceId, switches: reportSwitches, readings, is_online: isOnline, last_seen_at: report.last_seen_at,
      ...(rssi !== null ? { rssi } : {}), ...(uptime !== null ? { uptime_sec: uptime } : {}),
      ...(hasSwitchReport ? { switches_reported_at: report.switches_reported_at, switch_reported_at: report.switch_reported_at, relay: reportSwitches['1'] } : {}),
      ...metrics,...meter,
      ...(relayEvent ? { last_event: relayEvent, last_event_reported_at: timing.reportedAt } : {}),
      ...(waterLevels ? { water_config_id: waterConfigId, water_levels: waterLevels, water_level_reported_at: Object.fromEntries(Object.keys(waterLevels).map(id => [id, timing.reportedAt])) } : {}),
      ...(tripReason !== null ? { trip_reason: tripReason } : {}), ...(alerts !== null ? { alerts } : {}) };
    } else if (meter) {
      // An old measurement updates history/counters only, never live power, liveness or command evidence.
      broadcast = {deviceId,last_seen_at:stored.last_seen_at,is_online:stored.is_online === true,...meter};
    }
    await client.query('COMMIT');
  } catch {
    broadcast = undefined;
    await client.query('ROLLBACK').catch(() => {});
    console.error('Could not persist device report.');
  } finally { client.release(); }
  if (broadcast) socketManager.broadcastDeviceUpdate(deviceId, broadcast);
}
