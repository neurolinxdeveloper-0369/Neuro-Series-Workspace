import { parseScheduleTime } from '../../server/src/modules/routines/schedule.ts';
import { formatScheduleTimeToIst } from './time.ts';

/** Native time inputs require HH:mm, never a stored AM/PM display string. */
export function scheduleTimeInputValue(value?: string | null): string {
  const minutes = parseScheduleTime(value);
  return minutes === null ? '' : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** An empty optional time is an explicit removal, not an omitted update field. */
export function scheduleEditorPayload(type: 'scene' | 'schedule', onTime: string, offTime: string) {
  const serialize = (value: string) => {
    if (!value.trim()) return null;
    const normalized = scheduleTimeInputValue(value);
    if (!normalized) throw new Error('Set a valid schedule time.');
    return formatScheduleTimeToIst(normalized);
  };
  return {
    scheduleTime: type === 'schedule' ? serialize(onTime) : null,
    scheduleOffTime: type === 'schedule' ? serialize(offTime) : null,
  };
}
