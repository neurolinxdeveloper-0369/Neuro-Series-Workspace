import { dueScheduleTargets, parseScheduleTime, validateSchedule } from '../../server/src/modules/routines/schedule.ts';

interface SchedulePreview {
  type: string; isActive?: boolean; scheduleTime?: string | null; scheduleOffTime?: string | null; repeatDays?: string[];
}

/** Presentation only: candidate eligibility uses the same IST/day/overnight policy as dispatch. */
export function nextScheduleActionLabel(input: SchedulePreview, now = new Date()): string {
  if (input.type !== 'schedule') return 'Runs when you tap Run scene.';
  if (input.isActive === false) return 'Paused — no scheduled action will be requested.';
  if (!Number.isFinite(now.getTime()) || validateSchedule({ ...input, type: 'schedule' })) return 'Choose a valid ON or OFF time to preview the next action.';
  const on = parseScheduleTime(input.scheduleTime), off = parseScheduleTime(input.scheduleOffTime);
  const routine = { type: 'schedule', is_active: true, schedule_time: input.scheduleTime ?? null, schedule_off_time: input.scheduleOffTime ?? null, repeat_days: input.repeatDays ?? [] };
  const currentTargets = dueScheduleTargets(routine, now);
  const currentMinute = Math.floor(now.getTime() / 60000) * 60000;
  const currentNotice = currentTargets.length ? `Current scheduled minute: Turn ${currentTargets[0] ? 'ON' : 'OFF'} may still be requested. Check Routine history. ` : '';
  const offset = 330 * 60000, day = Math.floor((now.getTime() + offset) / 86400000);
  const candidates: Array<{ at: Date; target: boolean }> = [];
  for (let n = 0; n <= 8; n++) for (const minute of new Set([on, off])) {
    if (minute === null) continue;
    const at = new Date((day + n) * 86400000 - offset + minute * 60000);
    if (at.getTime() < now.getTime() || currentTargets.length && at.getTime() === currentMinute) continue;
    for (const target of dueScheduleTargets(routine, at)) candidates.push({ at, target });
  }
  const next = candidates.sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  if (!next) return currentNotice + 'No upcoming action matches these schedule settings.';
  const date = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short' }).format(next.at);
  const time = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }).format(next.at).toUpperCase();
  const overnight = !next.target && on !== null && off !== null && off < on;
  return currentNotice + `Next planned: Turn ${next.target ? 'ON' : 'OFF'} ${date} at ${time} IST.${overnight ? ' This OFF action follows the previous day’s ON schedule.' : ''}`;
}
