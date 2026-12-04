import { createHash } from 'node:crypto';
import { db } from '../../config/database.js';
import type { RoutineRecord } from './routine.types.js';
import { MISSED_SCHEDULE_LOOKBACK_MS, missedScheduleWindows } from './schedule.js';

function stableId(value: string) {
  const hash = createHash('sha256').update(value).digest('hex').slice(0, 32).split(''); hash[12] = '5'; hash[16] = '8';
  const text = hash.join(''); return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}
export const scheduleRunId = (routineId: string, minute: Date, target: boolean) => stableId(JSON.stringify(['schedule', routineId, minute.toISOString(), target]));

/** A tiny transaction checkpoints scans; unfinished audits remain recoverable. */
export async function schedulerCheckpoint(minute: Date) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'");
    await client.query('INSERT INTO routine_scheduler_checkpoint(singleton,last_checked_minute,audited_through_minute) VALUES(true,$1,$1) ON CONFLICT DO NOTHING', [minute]);
    const previous = (await client.query('SELECT last_checked_minute,audited_through_minute FROM routine_scheduler_checkpoint WHERE singleton=true FOR UPDATE')).rows[0];
    await client.query('UPDATE routine_scheduler_checkpoint SET last_checked_minute=GREATEST(last_checked_minute,$1) WHERE singleton=true', [minute]);
    await client.query('COMMIT');
    return { auditedThrough: new Date(previous.audited_through_minute), clockRegressed: new Date(previous.last_checked_minute).getTime() > minute.getTime() };
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client.release(); }
}

export async function finishSchedulerAudit(minute: Date) {
  await db.query('UPDATE routine_scheduler_checkpoint SET audited_through_minute=GREATEST(audited_through_minute,$1) WHERE singleton=true', [minute]);
}

async function recordEvent(routine: RoutineRecord, id: string, code: string, from: Date, to: Date, target?: boolean, unknown = false) {
  if (!routine.home_id || !routine.user_id) return;
  const detail = { from: from.toISOString(), to: to.toISOString(), recordedAt: new Date().toISOString(),
    ...(target !== undefined ? { target: target ? 'on' : 'off', actionCount: Array.isArray(routine.actions) ? routine.actions.length : 0 } : {}) };
  await db.query(`INSERT INTO routine_history(id,home_id,user_id,name,scheduled_at,results,event_code,event_detail)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb)
    ON CONFLICT(id) DO UPDATE SET event_code=EXCLUDED.event_code,event_detail=EXCLUDED.event_detail
      WHERE routine_history.results IS NULL`, [id,routine.home_id,routine.user_id,routine.name,from,unknown ? null : '[]',code,JSON.stringify(detail)]);
}

/** Never dispatch these historical candidates. Missing revisions are coverage notices. */
export async function auditExpiredSchedules(routines: RoutineRecord[], from: Date, until: Date) {
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(until.getTime())) return;
  const coverage = new Date(Math.max(from.getTime(), until.getTime() - MISSED_SCHEDULE_LOOKBACK_MS));
  for (const routine of routines) {
    const created = new Date(routine.created_at).getTime(), revised = new Date(routine.updated_at).getTime();
    if (!Number.isFinite(created) || !Number.isFinite(revised) || created >= until.getTime()) continue;
    const unknownFrom = new Date(Math.max(from.getTime(), created));
    const knownFrom = new Date(Math.max(coverage.getTime(), Math.ceil(Math.max(created, revised) / 60000) * 60000));
    const unknownTo = new Date(Math.min(knownFrom.getTime(), until.getTime()));
    if (unknownFrom < unknownTo) await recordEvent(routine, stableId(JSON.stringify(['schedule-gap',routine.id,unknownFrom.toISOString(),unknownTo.toISOString()])), 'SCHEDULE_COVERAGE_GAP', unknownFrom, unknownTo);
    for (const event of missedScheduleWindows(routine, knownFrom, until)) {
      const id = scheduleRunId(routine.id, event.minute, event.target);
      const claim = await db.query(`INSERT INTO routine_executions(routine_id,scheduled_minute,target_state,status,run_id,reason_code)
        SELECT id,$2,$3,'skipped',$4,'SCHEDULE_WINDOW_MISSED' FROM routines
        WHERE id=$1 AND updated_at::text=$5 AND is_active=true AND type='schedule'
        ON CONFLICT DO NOTHING RETURNING routine_id`, [routine.id,event.minute,event.target,id,routine.schedule_revision]);
      if (claim.rowCount) await recordEvent(routine,id,'SCHEDULE_WINDOW_MISSED',event.minute,new Date(event.minute.getTime()+60000),event.target);
    }
  }
  // A claim from an earlier process can represent actual publication. Its
  // missing result is uncertainty, never evidence that it is safe to resend.
  const repairCoverage = new Date(until.getTime() - MISSED_SCHEDULE_LOOKBACK_MS);
  const abandoned = await db.query(`SELECT r.*,e.scheduled_minute,e.target_state,e.run_id,h.results AS saved_results
    FROM routine_executions e JOIN routines r ON r.id=e.routine_id
    LEFT JOIN routine_history h ON h.id=e.run_id
    WHERE e.status IN ('claimed','unconfirmed') AND e.scheduled_minute<$1 AND e.scheduled_minute>=$2`, [until,repairCoverage]);
  for (const row of abandoned.rows) {
    const minute = new Date(row.scheduled_minute), id = row.run_id ?? scheduleRunId(row.id,minute,row.target_state);
    if (row.saved_results !== null && row.saved_results !== undefined) {
      await db.query("UPDATE routine_executions SET status='completed' WHERE routine_id=$1 AND scheduled_minute=$2 AND target_state=$3 AND status IN ('claimed','unconfirmed')",[row.id,minute,row.target_state]);
      continue;
    }
    await recordEvent(row,id,'SCHEDULE_RESULT_UNCONFIRMED',minute,new Date(minute.getTime()+60000),row.target_state,true);
    await db.query("UPDATE routine_executions SET status='unconfirmed',run_id=$4,reason_code='SCHEDULE_RESULT_UNCONFIRMED' WHERE routine_id=$1 AND scheduled_minute=$2 AND target_state=$3 AND status IN ('claimed','unconfirmed')",[row.id,minute,row.target_state,id]);
  }
  // Repair a crash between the durable skipped claim and its history insert.
  const missingSkips = await db.query(`SELECT r.*,e.scheduled_minute,e.target_state,e.run_id
    FROM routine_executions e JOIN routines r ON r.id=e.routine_id LEFT JOIN routine_history h ON h.id=e.run_id
    WHERE e.status='skipped' AND h.id IS NULL AND e.scheduled_minute<$1 AND e.scheduled_minute>=$2`,[until,repairCoverage]);
  for (const row of missingSkips.rows) {
    const minute = new Date(row.scheduled_minute), id = row.run_id ?? scheduleRunId(row.id,minute,row.target_state);
    await recordEvent(row,id,'SCHEDULE_WINDOW_MISSED',minute,new Date(minute.getTime()+60000),row.target_state);
    await db.query("UPDATE routine_executions SET run_id=$4 WHERE routine_id=$1 AND scheduled_minute=$2 AND target_state=$3 AND status='skipped'",[row.id,minute,row.target_state,id]);
  }
}
