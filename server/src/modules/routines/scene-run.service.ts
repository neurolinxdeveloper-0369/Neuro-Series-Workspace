import { randomUUID } from 'node:crypto';
import { db } from '../../config/database.js';
import { ownsHome } from '../homes/home.access.js';
import { SceneExecutionError, sceneFailure, sceneRequestId, validateManualActionShape, type SceneDispatchResult } from './scene-execution.js';
import type { RoutineRecord } from './routine.types.js';

let activeManualRuns = 0;
type SceneRunResult = SceneDispatchResult & { requestId: string; replayed?: boolean };
type ScenePipeline = {
  getRoutine: (id: string, userId: string) => Promise<RoutineRecord | null>;
  dispatch: (routine: RoutineRecord, override?: boolean, scheduledAt?: Date, runId?: string) => Promise<SceneDispatchResult>;
  prepare?: (routine: RoutineRecord) => Promise<void>;
};

export async function executeManualScene(id: string, userId: string, inputRequestId: unknown, pipeline: ScenePipeline): Promise<SceneRunResult> {
  id = sceneRequestId(id);
  const requestId = inputRequestId === undefined ? randomUUID() : sceneRequestId(inputRequestId);
  const routine = await pipeline.getRoutine(id, userId);
  if (!routine || (routine.home_id && !await ownsHome(userId, routine.home_id))) throw new SceneExecutionError('Routine not found.', 404, 'ROUTINE_NOT_FOUND');
  if (routine.type !== 'scene') throw new SceneExecutionError('Schedules run automatically at their assigned ON/OFF times. Enable the schedule instead of running it now.', 400, 'MANUAL_SCHEDULE_NOT_ALLOWED');
  validateManualActionShape(routine.actions);
  await pipeline.prepare?.(routine);
  if (activeManualRuns >= 4) throw new SceneExecutionError('Other scenes are still completing. Please wait.', 503, 'SCENE_UNAVAILABLE');
  activeManualRuns++;
  const client = await db.connect().catch(error => { activeManualRuns--; throw sceneFailure(error); });
  let locked = false;
  let unknownLockOwnership = false;
  try {
    const lockQuery = { text: 'SELECT pg_try_advisory_lock(hashtextextended($1, 902713)) AS locked', values: ['manual-scene:' + id], query_timeout: 5000 };
    let lock;
    try { lock = await client.query(lockQuery); }
    catch (error) { unknownLockOwnership = true; throw error; }
    locked = lock.rows[0]?.locked === true;
    if (!locked) throw new SceneExecutionError('This scene is already running. Wait for its results before trying again.', 409, 'SCENE_RUNNING');
    const previous = (await client.query('SELECT status,response FROM routine_manual_runs WHERE routine_id=$1 AND user_id=$2 AND request_id=$3', [id, userId, requestId])).rows[0];
    if (previous) {
      if (previous.status === 'completed' && previous.response) return { ...previous.response, replayed: true };
      // A process crash or failed result write may leave commands in flight. Reusing
      // this key must never issue them again, even after the advisory lock is gone.
      throw new SceneExecutionError('The previous request has no confirmed final results. Check the devices before starting a new request.', 409, 'SCENE_RUN_UNCONFIRMED');
    }
    const runId = randomUUID();
    await client.query('INSERT INTO routine_manual_runs(id,routine_id,user_id,request_id) VALUES($1,$2,$3,$4)', [runId, id, userId, requestId]);
    const outcome: SceneRunResult = { ...await pipeline.dispatch(routine, undefined, undefined, runId), requestId };
    try {
      const saved = await client.query("UPDATE routine_manual_runs SET status='completed',response=$2::jsonb,completed_at=clock_timestamp() WHERE id=$1", [runId, JSON.stringify(outcome)]);
      if (!saved.rowCount) return { ...outcome, historySaved: false };
    } catch { return { ...outcome, historySaved: false }; }
    return outcome;
  } catch (error) { throw sceneFailure(error); }
  finally {
    let unlockError: Error | undefined;
    if (locked) {
      try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 902713))', ['manual-scene:' + id]); }
      catch (error) { unlockError = error instanceof Error ? error : new Error('Scene lock could not be released'); }
    }
    client.release(unlockError ?? (unknownLockOwnership ? new Error('Scene lock ownership is unknown') : undefined));
    activeManualRuns--;
  }
}
