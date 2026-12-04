import { createHash } from 'node:crypto';
import { sourceTime,sourceTimestampKeys, type TelemetryMetadata } from '../devices/telemetry.js';

export const maximumEnergyDelayMs = 86400000;
export interface EnergyTiming { receivedAt: string; measuredAt: string | null; at: string; eventId?: string; futureClock: boolean }
export function energyTiming(data: Record<string, unknown>, metadata: TelemetryMetadata = {}, now = Date.now()): EnergyTiming | null {
  if (metadata.retained || metadata.duplicate || data.online !== undefined && typeof data.online !== 'boolean') return null;
  const received = metadata.receivedAt === undefined ? now : Date.parse(metadata.receivedAt);
  if (!Number.isFinite(received) || received < now - 12000 || received > now + 5000) return null;
  const key = sourceTimestampKeys.find(name => Object.hasOwn(data,name));
  const measured = key ? sourceTime(data[key]) : null;
  if (measured !== null && (!Number.isFinite(measured) || measured < now - maximumEnergyDelayMs || measured > now + 5000)) return null;
  const id = data.msgId ?? data.messageId ?? data.message_id;
  if (id !== undefined && (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id))) return null;
  const receivedAt = new Date(Math.min(received,now)).toISOString();
  return {receivedAt,measuredAt:measured === null ? null : new Date(measured).toISOString(),at:measured === null ? receivedAt : new Date(measured).toISOString(),
    ...(typeof id === 'string' ? {eventId:id} : {}),futureClock:measured !== null && measured > Math.min(received,now)};
}
export function energyEventKey(timing: EnergyTiming, counter: number) {
  // Receipt identity only coalesces identical server arrivals; it cannot prove a legacy event's age.
  const value = timing.eventId ? 'id:'+timing.eventId : timing.measuredAt ? 'measured:'+timing.measuredAt : 'receipt:'+timing.receivedAt+':'+counter;
  return createHash('sha256').update(value).digest('hex');
}
const amount = (value: unknown): number | null => value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Math.round(Number(value)*10000)/10000;
const date = (value: unknown) => value instanceof Date ? value.toISOString() : typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const day = (value: string) => new Date(Date.parse(value)+19800000).toISOString().slice(0,10);
export function energyDecision(stored: Record<string, any>, counter: number, timing: EnergyTiming) {
  counter = amount(counter)!;
  const previous = amount(stored.energy_counter_baseline ?? stored.energy_kwh);
  const startAt = date(stored.energy_counter_at);
  const previousTime = date(stored.energy_chronology_at);
  const outOfOrder = previousTime !== null && (timing.measuredAt ? Date.parse(timing.at) <= Date.parse(previousTime) : Date.parse(timing.at) < Date.parse(previousTime));
  const decreasing = previous !== null && counter < previous;
  const discontinuous = stored.energy_counter_discontinuous === true || decreasing;
  const delta = outOfOrder || previous === null ? 0 : Math.max(0,amount(counter-previous)!);
  let reason = outOfOrder ? 'out_of_order' : decreasing ? 'counter_decrease' : previous === null ? 'baseline' : discontinuous ? 'counter_discontinuity'
    : !startAt ? 'prior_time_missing' : !timing.measuredAt || stored.energy_counter_time_verified !== true ? 'missing_measurement_time'
    : timing.futureClock ? 'future_clock_skew' : day(startAt) !== day(timing.at) ? 'cross_day_interval' : 'measured_interval';
  const allocated = reason === 'measured_interval';
  return { counter,accepted:!outOfOrder,reason,startAt,endAt:timing.at,delta,allocatedKwh:allocated?delta:0,unallocatedKwh:allocated?0:delta,
    allocatedSamples:allocated?1:0,gaps:allocated||outOfOrder?0:1,discontinuous,
    baseline:previous === null?counter:Math.max(previous,counter),
    baselineAt:previous === null||counter>=previous?timing.at:startAt,
    baselineVerified:previous === null||counter>=previous?!!timing.measuredAt&&!timing.futureClock:stored.energy_counter_time_verified===true };
}
