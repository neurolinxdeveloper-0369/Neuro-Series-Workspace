import { db } from '../../config/database.js';
import { SwitchCommandError } from '../devices/device.service.js';
import type { PoolClient } from 'pg';
import type { RoutineRecord } from './routine.types.js';
import { dueScheduleTargets, sameScheduleMinute } from './schedule.js';
import { sceneReasons } from './scene-execution.js';

export function assertScheduledRevision(current: RoutineRecord | undefined, expected: RoutineRecord, scheduledAt: Date, target: boolean, now: Date) {
  if (!sameScheduleMinute(scheduledAt, now)) throw new SwitchCommandError('SCHEDULE_WINDOW_MISSED', 'not_sent', sceneReasons.SCHEDULE_WINDOW_MISSED);
  if (!current || !current.is_active || current.type !== 'schedule' || current.user_id !== expected.user_id || current.home_id !== expected.home_id
    || current.room_id !== expected.room_id || JSON.stringify(current.actions) !== JSON.stringify(expected.actions)
    || current.schedule_time !== expected.schedule_time || current.schedule_off_time !== expected.schedule_off_time
    || JSON.stringify(current.repeat_days) !== JSON.stringify(expected.repeat_days)
    || expected.schedule_revision !== undefined && current.schedule_revision !== expected.schedule_revision
    || new Date(current.updated_at).getTime() !== new Date(expected.updated_at).getTime()
    || !dueScheduleTargets(current, now).includes(target)) throw new SwitchCommandError('SCHEDULE_CHANGED', 'not_sent', sceneReasons.SCHEDULE_CHANGED);
}

/** The row lock and command audit use one connection, preventing cross-pool lock chains. */
export async function scheduledDispatch<T extends { delivery: 'broker_accepted'; historySaved: boolean }>(
  routine: RoutineRecord, scheduledAt: Date, target: boolean, clock: () => Date,
  send: (client: PoolClient, beforePublish: () => void) => Promise<T>
): Promise<T> {
  const client = await db.connect();
  let receipt: T | undefined;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'; SET LOCAL idle_in_transaction_session_timeout='12000ms'");
    const current = (await client.query<RoutineRecord>('SELECT *,updated_at::text AS schedule_revision FROM routines WHERE id=$1 FOR SHARE', [routine.id])).rows[0];
    const check = () => assertScheduledRevision(current, routine, scheduledAt, target, clock());
    check();
    receipt = await send(client, check);
    await client.query('COMMIT');
    return receipt;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    // Database failure after broker acceptance cannot revoke the hardware command.
    if (receipt) return { ...receipt, historySaved: false };
    throw error;
  } finally { client.release(); }
}
