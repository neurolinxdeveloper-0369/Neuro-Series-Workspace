import type { PoolClient } from 'pg';
import type { TelemetryTiming } from '../devices/telemetry.js';

export const relayEventSources = ['TOUCH', 'RELAY_IR', 'TOUCH_IR', 'APP', 'BOOT', 'OTHER'] as const;
export type RelayEventSource = typeof relayEventSources[number];
export interface RelayEvent { relay: number; state: boolean; source: RelayEventSource }

/** Only the firmware's explicit source is evidence; APP does not identify a voice assistant. */
export function normalizeRelayEvent(value: unknown, switches: Record<string, boolean>): RelayEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const event = value as Record<string, unknown>;
  if (typeof event.relay !== 'number' || !Number.isInteger(event.relay) || event.relay < 1 || event.relay > 12 ||
    typeof event.state !== 'boolean' || typeof event.source !== 'string' ||
    !relayEventSources.includes(event.source as RelayEventSource) || switches[String(event.relay)] !== event.state) return null;
  return { relay: event.relay, state: event.state, source: event.source as RelayEventSource };
}

const sourceLabels: Record<RelayEventSource, string> = {
  TOUCH: 'Touch', RELAY_IR: 'Relay IR', TOUCH_IR: 'Touch IR',
  APP: 'App / connected service', BOOT: 'Startup', OTHER: 'Other reported source',
};

/** Called while the device row is locked, inside the telemetry transaction. */
export async function recordRelayEvent(client: Pick<PoolClient, 'query'>,
  stored: { id: string; home_id: string; custom_name: string; switches?: Record<string, boolean> },
  value: unknown, switches: Record<string, boolean>, timing: TelemetryTiming) {
  const event = normalizeRelayEvent(value, switches);
  if (!event) return null;
  const eventKey = timing.messageId ? 'telemetry:id:' + timing.messageId : timing.sourceReportedAt
    ? `telemetry:time:${timing.sourceReportedAt}:${event.relay}:${event.state}:${event.source}` : null;
  if (eventKey && (await client.query('SELECT 1 FROM device_notifications WHERE device_id=$1 AND event_key=$2',
    [stored.id, eventKey])).rowCount) return 'replay' as const;
  // Legacy lastEvent has no event ID/time and is repeated in snapshots. Only a
  // corroborating state transition distinguishes a new event in that protocol.
  if (stored.switches?.[String(event.relay)] === event.state) return null;
  const inserted = await client.query(`
    INSERT INTO device_notifications(home_id,device_id,device_name,kind,detail,event_source,relay,state,event_key,created_at)
    VALUES($1,$2,$3,'relay',$4,$5,$6,$7,$8,$9::timestamptz)
    ON CONFLICT (device_id,event_key) DO NOTHING RETURNING id
  `, [stored.home_id, stored.id, stored.custom_name,
    `Switch ${event.relay} turned ${event.state ? 'on' : 'off'} · ${sourceLabels[event.source]}`,
    event.source, event.relay, event.state, eventKey, timing.reportedAt]);
  if (!inserted.rowCount) return 'replay' as const;
  await client.query('UPDATE devices SET last_event=$2::jsonb,last_event_reported_at=$3::timestamptz WHERE id=$1',
    [stored.id, JSON.stringify(event), timing.reportedAt]);
  return event;
}
