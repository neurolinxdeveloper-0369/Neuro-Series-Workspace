export function normalizeSwitches(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([channel, state]) =>
    /^(?:[1-9]|1[0-2])$/.test(channel) && typeof state === 'boolean'
  ));
}

export function normalizeReadings(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value).flatMap(([channel, entry]) => {
    if (!/^(?:[1-9]|1[0-2])$/.test(channel) || !entry || typeof entry !== 'object') return [];
    const { value: reading, unit } = entry as { value?: unknown; unit?: unknown };
    if (typeof reading !== 'boolean' && !(typeof reading === 'number' && Number.isFinite(reading))) return [];
    return [{ channel: Number(channel), value: reading, unit: typeof unit === 'string' ? unit.trim().slice(0, 16) : '' }];
  });
}

export interface TelemetryMetadata {
  retained?: boolean;
  duplicate?: boolean;
  receivedAt?: string;
}

export interface TelemetryTiming {
  reportedAt: string;
  sourceTimestamp: boolean;
  sourceReportedAt?: string;
  messageId?: string;
}

/** Unix seconds/milliseconds or an ISO date with an explicit timezone, never device-local time or uptime. */
export function sourceTime(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value;
  if (typeof value === 'string' && /^\d{10}(?:\d{3})?$/.test(value)) return sourceTime(Number(value));
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}

/** Timestamp-free legacy firmware uses receipt time; it cannot prove event age. */
export const sourceTimestampKeys = ['measured_at','measuredAt','ts','timestamp','reportedAt','reported_at'] as const;
export function telemetryTiming(value: unknown, metadata: TelemetryMetadata = {}, now = Date.now()): TelemetryTiming | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || metadata.retained || metadata.duplicate) return null;
  const data = value as Record<string, unknown>;
  if (data.online !== undefined && typeof data.online !== 'boolean') return null;
  const received = metadata.receivedAt === undefined ? now : Date.parse(metadata.receivedAt);
  if (!Number.isFinite(received) || received < now - 12000 || received > now + 5000) return null;
  const key = sourceTimestampKeys.find(name => Object.prototype.hasOwnProperty.call(data, name));
  const stamp = key ? sourceTime(data[key]) : received;
  if (!Number.isFinite(stamp) || stamp < now - 12000 || stamp > now + 5000) return null;
  const id = data.msgId ?? data.messageId ?? data.message_id;
  if (id !== undefined && (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id))) return null;
  return { reportedAt: new Date(Math.min(stamp, received, now)).toISOString(), sourceTimestamp: !!key,
    ...(key ? { sourceReportedAt: new Date(stamp).toISOString() } : {}), ...(typeof id === 'string' ? { messageId: id } : {}) };
}

/** Bounded to the database field's range; invalid metrics never become a zero reading. */
export function finiteMetric(value: unknown, limit: number, signed = false): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value < limit && value >= (signed ? -limit : 0) ? value : null;
}

/** A timestamp is not reset evidence. Every counter rollback preserves the high-water mark. */
export function nextEnergyBaseline(previous: unknown, reading: number, _sourceTimestamp: boolean): number {
  const baseline = previous === null || previous === undefined ? NaN : Number(previous);
  return !Number.isFinite(baseline) || reading >= baseline ? reading : baseline;
}
