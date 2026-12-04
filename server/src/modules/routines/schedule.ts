export function parseScheduleTime(value?: string | null): number | null {
  if (typeof value !== 'string' || !value || value.length > 50) return null;
  const match = value.trim().replace(/\s+IST$/i, '').match(/^(\d{1,2}):(\d{2})(?::00)?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (minute > 59 || (match[3] ? hour < 1 || hour > 12 : hour > 23)) return null;
  if (match[3]) hour = hour % 12 + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  return hour * 60 + minute;
}

export function validateSchedule(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Provide a routine.';
  const data = input as Record<string, unknown>;
  if (data.type !== undefined && data.type !== 'scene' && data.type !== 'schedule') return 'Choose Scene or Schedule.';
  if (data.isActive !== undefined && typeof data.isActive !== 'boolean') return 'Choose whether this routine is enabled.';
  if (data.type !== 'schedule') return null;
  if ([data.scheduleTime,data.scheduleOffTime].some(value => value !== undefined && value !== null && typeof value !== 'string')) return 'Set a valid schedule time.';
  const on = parseScheduleTime(data.scheduleTime as string | null | undefined);
  const off = parseScheduleTime(data.scheduleOffTime as string | null | undefined);
  if ((data.scheduleTime && on === null) || (data.scheduleOffTime && off === null) || (on === null && off === null)) return 'Set a valid schedule time.';
  if (on !== null && on === off) return 'Choose different ON and OFF times.';
  if (data.repeatDays !== undefined && (!Array.isArray(data.repeatDays) || data.repeatDays.length > 7 || data.repeatDays.some(day => typeof day !== 'string' || !/^(sun(day)?|mon(day)?|tue(sday)?|wed(nesday)?|thu(rsday)?|fri(day)?|sat(urday)?)$/i.test(day)))) return 'Choose valid repeat days.';
  return null;
}

interface ScheduledRoutine {
  type: string; is_active: boolean; schedule_time: string | null; schedule_off_time: string | null; repeat_days: string[];
}

export const MISSED_SCHEDULE_LOOKBACK_MS = 7 * 86400000;

/** Enumerate expired windows only; never use these candidates to send commands. */
export function missedScheduleWindows(routine: ScheduledRoutine, from: Date, until: Date): Array<{ minute: Date; target: boolean }> {
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(until.getTime()) || from >= until) return [];
  const start = Math.max(from.getTime(), until.getTime() - MISSED_SCHEDULE_LOOKBACK_MS);
  const offset = 330 * 60000;
  const firstDay = Math.floor((start + offset) / 86400000);
  const lastDay = Math.floor((until.getTime() + offset) / 86400000);
  const on = parseScheduleTime(routine.schedule_time), off = parseScheduleTime(routine.schedule_off_time);
  const results: Array<{ minute: Date; target: boolean }> = [];
  for (let day = firstDay; day <= lastDay; day++) for (const value of new Set([on, off])) {
    if (value === null) continue;
    const at = day * 86400000 - offset + value * 60000;
    if (at < start || at >= until.getTime()) continue;
    const minute = new Date(at);
    for (const target of dueScheduleTargets(routine, minute)) results.push({ minute, target });
  }
  return results.sort((a, b) => a.minute.getTime() - b.minute.getTime());
}

export function dueScheduleTargets(routine: ScheduledRoutine, now: Date): boolean[] {
  if (routine.type !== 'schedule' || !routine.is_active || !Number.isFinite(now.getTime()) || validateSchedule({ type: routine.type,
    scheduleTime: routine.schedule_time, scheduleOffTime: routine.schedule_off_time, repeatDays: routine.repeat_days })) return [];
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const parts = formatter.formatToParts(now);
  const minute = Number(parts.find(part => part.type === 'hour')?.value) * 60 + Number(parts.find(part => part.type === 'minute')?.value);
  const day = parts.find(part => part.type === 'weekday')?.value.toLowerCase();
  const previousDay = formatter.formatToParts(new Date(now.getTime() - 86400000)).find(part => part.type === 'weekday')?.value.toLowerCase();
  const days = Array.isArray(routine.repeat_days) ? routine.repeat_days.map(value => typeof value === 'string' ? value.toLowerCase().slice(0, 3) : '') : [];
  const allowed = (value?: string) => !days.length || days.includes(value || '');
  const on = parseScheduleTime(routine.schedule_time);
  const off = parseScheduleTime(routine.schedule_off_time);
  // For an overnight interval, OFF belongs to the preceding day's ON event.
  const offDay = on !== null && off !== null && off < on ? previousDay : day;
  if (off === minute && allowed(offDay)) return [false];
  if (on === minute && allowed(day)) return [true];
  return [];
}

/** A missed minute is skipped; only the current minute is eligible for a claim/send. */
export function sameScheduleMinute(scheduledAt: Date, now: Date): boolean {
  return Number.isFinite(scheduledAt.getTime()) && Number.isFinite(now.getTime()) && Math.floor(scheduledAt.getTime() / 60000) === Math.floor(now.getTime() / 60000);
}
