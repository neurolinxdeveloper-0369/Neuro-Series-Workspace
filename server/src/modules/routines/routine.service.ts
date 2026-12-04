import { dueScheduleTargets, validateSchedule } from './schedule.js';
import { findOwnedDevice, ownsHome } from '../homes/home.access.js';
import { db } from '../../config/database.js';
import { deviceService, SwitchCommandError } from '../devices/device.service.js';
import { GatePulseError } from '../devices/gate-pulse.js';
import { SceneExecutionError, sceneReasons, type SceneActionResult, type SceneDispatchResult } from './scene-execution.js';
import { executeManualScene } from './scene-run.service.js';
import { assertScheduledRevision, scheduledDispatch } from './scheduled-dispatch.js';
import { schedulerCheckpoint, auditExpiredSchedules, finishSchedulerAudit, scheduleRunId } from './scheduler-audit.js';
import type { RoutineRecord, CreateRoutineDTO, UpdateRoutineDTO } from './routine.types.js';
import { canonicalRoutineRoom,lockRoutineHome,routineHomeId } from './routine-room.js';

export const routineService = {
  /**
   * Ensures the `routines` table exists in PostgreSQL.
   * Runs automatically at application boot.
   */
  ensureTableExists: async (): Promise<void> => {
    const query = `
      CREATE TABLE IF NOT EXISTS routines (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          home_id UUID REFERENCES homes(id) ON DELETE CASCADE,
          user_id UUID REFERENCES users(id) ON DELETE CASCADE,
          name VARCHAR(255) NOT NULL,
          description TEXT,
          icon VARCHAR(50) DEFAULT 'sun',
          type VARCHAR(50) NOT NULL DEFAULT 'scene',
          room_id VARCHAR(100) DEFAULT 'all',
          schedule_time VARCHAR(50),
          schedule_off_time VARCHAR(50),
          repeat_days JSONB DEFAULT '[]',
          actions JSONB DEFAULT '[]',
          is_active BOOLEAN DEFAULT TRUE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS routine_executions (
        routine_id UUID NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
        scheduled_minute TIMESTAMPTZ NOT NULL,
        target_state BOOLEAN NOT NULL,
        PRIMARY KEY (routine_id, scheduled_minute, target_state)
      );
      ALTER TABLE routine_executions ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'claimed';
      ALTER TABLE routine_executions ADD COLUMN IF NOT EXISTS run_id UUID;
      ALTER TABLE routine_executions ADD COLUMN IF NOT EXISTS reason_code TEXT;
      CREATE TABLE IF NOT EXISTS routine_scheduler_checkpoint (
        singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK(singleton),
        last_checked_minute TIMESTAMPTZ NOT NULL,
        audited_through_minute TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_routines_home_id ON routines(home_id);
      CREATE INDEX IF NOT EXISTS idx_routines_user_id ON routines(user_id);
      CREATE TABLE IF NOT EXISTS routine_manual_runs (
        id UUID PRIMARY KEY,
        routine_id UUID NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        request_id UUID NOT NULL,
        status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed')),
        response JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        completed_at TIMESTAMPTZ,
        UNIQUE(routine_id,user_id,request_id)
      );
      ALTER TABLE routines ADD COLUMN IF NOT EXISTS schedule_off_time VARCHAR(50);
    `;
    try {
      await db.query(query);
      console.log('✅ Routines table initialized in PostgreSQL');
    } catch (error) {
      console.error('❌ Failed to verify routines table in PostgreSQL:', error);
      throw error;
    }
  },

  /**
   * Get all routines for a given home and/or user.
   * Returns empty array if no routines exist in the DB.
   */
  getRoutines: async (homeId?: string, userId?: string): Promise<RoutineRecord[]> => {
    let query = `SELECT * FROM routines WHERE 1=1`;
    const values: unknown[] = [];

    if (homeId) {
      values.push(homeId);
      query += ` AND home_id = $${values.length}`;
    }

    if (userId) {
      values.push(userId);
      query += ` AND user_id = $${values.length}`;
    }

    query += ` ORDER BY created_at DESC`;

    const result = await db.query(query, values);
    return result.rows;
  },

  /**
   * Get routine by ID
   */
  getRoutineById: async (id: string, userId?: string): Promise<RoutineRecord | null> => {
    const result = await db.query('SELECT *,updated_at::text AS schedule_revision FROM routines WHERE id::text = $1 AND ($2::uuid IS NULL OR user_id = $2)', [id, userId ?? null]);
    return result.rows[0] || null;
  },

  /**
   * Create a new routine (scene or scheduler)
   */
  createRoutine: async (userId: string, data: CreateRoutineDTO): Promise<RoutineRecord> => {
    const homeId=routineHomeId(data.homeId);
    const roomReference=data.roomId;
    const query = `
      INSERT INTO routines (
        home_id,
        user_id,
        name,
        description,
        icon,
        type,
        room_id,
        schedule_time,
        schedule_off_time,
        repeat_days,
        actions,
        is_active,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      RETURNING *;
    `;

    const isSchedule = data.type === 'schedule';
    const values = [
      homeId,
      userId || null,
      data.name,
      data.description || null,
      data.icon || (isSchedule ? 'clock' : 'sun'),
      data.type || 'scene',
      'all',
      isSchedule ? (data.scheduleTime || null) : null,
      isSchedule ? (data.scheduleOffTime || null) : null,
      JSON.stringify(isSchedule ? (data.repeatDays || []) : []),
      JSON.stringify(data.actions || []),
      data.isActive !== undefined ? data.isActive : true,
    ];

    const client=await db.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'");
      await lockRoutineHome(client,homeId,userId);
      values[6]=await canonicalRoutineRoom(client,homeId,roomReference);
      const result=await client.query(query,values);
      await client.query('COMMIT');
      return result.rows[0];
    } catch(error) {await client.query('ROLLBACK').catch(()=>{});throw error;}
    finally {client.release();}
  },

  /**
   * Update an existing routine
   */
  updateRoutine: async (id: string, updates: UpdateRoutineDTO, userId?: string): Promise<RoutineRecord | null> => {
    const fields: string[] = [];
    const values: unknown[] = [];
    let roomValueIndex: number | undefined;

    if (updates.name !== undefined) {
      values.push(updates.name);
      fields.push(`name = $${values.length}`);
    }
    if (updates.description !== undefined) {
      values.push(updates.description);
      fields.push(`description = $${values.length}`);
    }
    if (updates.icon !== undefined) {
      values.push(updates.icon);
      fields.push(`icon = $${values.length}`);
    }
    if (updates.type !== undefined) {
      values.push(updates.type);
      fields.push(`type = $${values.length}`);

      if (updates.type === 'scene') {
        if (updates.scheduleTime === undefined) {
          fields.push(`schedule_time = NULL`);
        }
        if (updates.scheduleOffTime === undefined) {
          fields.push(`schedule_off_time = NULL`);
        }
        if (updates.repeatDays === undefined) {
          fields.push(`repeat_days = '[]'::jsonb`);
        }
      }
    }
    if (updates.roomId !== undefined) {
      roomValueIndex=values.length;
      values.push(updates.roomId);
      fields.push(`room_id = $${values.length}`);
    }
    if (updates.scheduleTime !== undefined) {
      values.push(updates.scheduleTime || null);
      fields.push(`schedule_time = $${values.length}`);
    }
    if (updates.scheduleOffTime !== undefined) {
      values.push(updates.scheduleOffTime || null);
      fields.push(`schedule_off_time = $${values.length}`);
    }
    if (updates.repeatDays !== undefined) {
      values.push(JSON.stringify(updates.repeatDays));
      fields.push(`repeat_days = $${values.length}`);
    }
    if (updates.actions !== undefined) {
      values.push(JSON.stringify(updates.actions));
      fields.push(`actions = $${values.length}`);
    }
    if (updates.isActive !== undefined) {
      values.push(updates.isActive);
      fields.push(`is_active = $${values.length}`);
    }

    if (fields.length === 0) {
      return routineService.getRoutineById(id,userId);
    }

    values.push(id);
    const query = `
      UPDATE routines 
      SET ${fields.join(', ')}, updated_at = clock_timestamp()
      WHERE id = $${values.length}
      RETURNING *;
    `;

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'");
      // Discover the parent without taking a routine lock, then serialize with room renames.
      const parent=(await client.query<Pick<RoutineRecord,'home_id'|'user_id'>>('SELECT home_id,user_id FROM routines WHERE id::text=$1 AND ($2::uuid IS NULL OR user_id=$2)',[id,userId??null])).rows[0];
      if (!parent) {await client.query('COMMIT');return null;}
      await lockRoutineHome(client,parent.home_id,userId??parent.user_id);
      const current = (await client.query<RoutineRecord>('SELECT * FROM routines WHERE id=$1 AND ($2::uuid IS NULL OR user_id=$2) FOR UPDATE', [id,userId??null])).rows[0];
      if (!current) { await client.query('COMMIT'); return null; }
      if (current.home_id!==parent.home_id) throw new SceneExecutionError('The routine location changed. Refresh before editing.',409,'ROUTINE_CHANGED');
      if (roomValueIndex!==undefined) values[roomValueIndex]=await canonicalRoutineRoom(client,current.home_id,values[roomValueIndex]);
      // Validate the latest locked row, not only the controller's earlier read.
      const scheduleError = validateSchedule({ type: updates.type !== undefined ? updates.type : current.type,
        scheduleTime: updates.scheduleTime !== undefined ? updates.scheduleTime : current.schedule_time,
        scheduleOffTime: updates.scheduleOffTime !== undefined ? updates.scheduleOffTime : current.schedule_off_time,
        repeatDays: updates.repeatDays !== undefined ? updates.repeatDays : current.repeat_days, isActive: updates.isActive });
      if (scheduleError) throw new SceneExecutionError(scheduleError, 400, 'INVALID_SCHEDULE');
      const result = await client.query(query, values);
      await client.query('COMMIT');
      return result.rows[0] || null;
    } catch (error) { await client.query('ROLLBACK').catch(()=>{}); throw error; }
    finally { client.release(); }
  },

  /**
   * Delete a routine
   */
  deleteRoutine: async (id: string): Promise<boolean> => {
    try {
      const result = await db.query(`DELETE FROM routines WHERE id = $1`, [id]);
      return (result.rowCount ?? 0) > 0;
    } catch (error) {
      console.error('Error deleting routine:', error);
      return false;
    }
  },

  validateActions: async (userId: string, homeId: string | null, actions: CreateRoutineDTO['actions']) => {
    const devices = new Map<string, Awaited<ReturnType<typeof findOwnedDevice>>>();
    if (!actions) return devices;
    if (!Array.isArray(actions) || actions.length > 128) throw new SceneExecutionError('Choose up to 128 valid switch actions.', 400, 'INVALID_ACTION');
    const channels = new Set<string>();
    for (const action of actions) {
      if (!action || typeof action.deviceId !== 'string' || !Number.isInteger(action.channel) ||
          action.channel < 1 || action.channel > 12 || typeof action.targetState !== 'boolean') {
        throw new SceneExecutionError(sceneReasons.INVALID_ACTION, 400, 'INVALID_ACTION');
      }
      if (!devices.has(action.deviceId)) devices.set(action.deviceId, await findOwnedDevice(userId, action.deviceId));
      const device = devices.get(action.deviceId);
      if (!device || (homeId && device.home_id !== homeId)) throw new SceneExecutionError(sceneReasons.DEVICE_UNAVAILABLE, 404, 'DEVICE_UNAVAILABLE');
      const key = `${device.id ?? device.device_id}:${action.channel}`;
      if (channels.has(key)) throw new SceneExecutionError('Choose each physical switch only once in a scene.', 400, 'INVALID_ACTION');
      channels.add(key);
    }
    return devices;
  },

  dispatchActions: async (routine: RoutineRecord, override?: boolean, scheduledAt?: Date, requestedRunId?: string, clock: () => Date = () => new Date()): Promise<SceneDispatchResult> => {
    const actions = Array.isArray(routine.actions) ? routine.actions : [];
    const userId = routine.user_id;
    let executedActions = 0;
    let failedActions = 0;
    if (!userId || (routine.home_id && !await ownsHome(userId, routine.home_id))) {
      throw new SceneExecutionError('Routine not found.', 404, 'ROUTINE_NOT_FOUND');
    }
    const { rows } = await db.query(
      'INSERT INTO routine_history (id,home_id, user_id, name, scheduled_at) VALUES (COALESCE($5::uuid,gen_random_uuid()),$1, $2, $3, $4) RETURNING id',
      [routine.home_id, routine.user_id, routine.name, scheduledAt ?? null, requestedRunId ?? null]
    );
    const runId = rows[0].id;
    const execute = async (action: typeof actions[number], index: number): Promise<SceneActionResult> => {
      const target: 'on' | 'off' = (override ?? action?.targetState) === true ? 'on' : 'off';
      const base = { index, deviceId: typeof action?.deviceId === 'string' ? action.deviceId : '',
        device: typeof action?.deviceName === 'string' ? action.deviceName : 'Device', channel: Number.isInteger(action?.channel) ? action.channel : 0,
        switchName: typeof action?.switchName === 'string' ? action.switchName : `Switch ${action?.channel ?? '?'}`, target, hardwareConfirmed: false as const };
      let commandStarted = false;
      try {
        const requireCurrent = async () => {
          const current = await routineService.getRoutineById(routine.id, userId);
          if (scheduledAt) { assertScheduledRevision(current ?? undefined, routine, scheduledAt, override!, clock()); return; }
          if (!current || current.type !== 'scene' || current.is_active !== routine.is_active ||
              JSON.stringify(current.actions) !== JSON.stringify(routine.actions) ||
              current.room_id !== routine.room_id || current.home_id !== routine.home_id || current.user_id !== routine.user_id) {
            throw new SceneExecutionError(sceneReasons.ROUTINE_CHANGED, 409, 'ROUTINE_CHANGED');
          }
        };
        if (scheduledAt || routine.id) await requireCurrent();
        const resolved = await routineService.validateActions(userId, routine.home_id, [action]);
        if (scheduledAt) await requireCurrent();
        commandStarted = true;
        const identifier = resolved.get(action.deviceId)?.id ?? action.deviceId;
        const command = scheduledAt
          ? await scheduledDispatch(routine, scheduledAt, override!, clock, (client, guard) => deviceService.controlSwitch(identifier, action.channel, target, runId, userId, guard, client))
          : await deviceService.controlSwitch(identifier, action.channel, target, runId, userId);
        executedActions++;
        return { ...base, sent: true, delivery: 'broker_accepted', ...(command?.historySaved === false ? { code: 'HISTORY_UNAVAILABLE', reason: sceneReasons.HISTORY_UNAVAILABLE } : {}) };
      } catch (error) {
        failedActions++;
        const code = error instanceof SwitchCommandError || error instanceof SceneExecutionError ? error.code : error instanceof GatePulseError ? 'GATE_BUSY' : commandStarted ? 'COMMAND_UNCONFIRMED' : 'DATABASE_UNAVAILABLE';
        const delivery = error instanceof SwitchCommandError ? error.delivery : commandStarted && !(error instanceof GatePulseError) && !(error instanceof SceneExecutionError) ? 'unconfirmed' : 'not_sent';
        return { ...base, sent: false, delivery, code, reason: sceneReasons[code] ?? sceneReasons.COMMAND_UNCONFIRMED };
      }
    };
    // Manual scenes send independent switch targets together. Scheduler dispatch
    // keeps its previous sequential ordering and timing semantics.
    const results: SceneActionResult[] = [];
    if (scheduledAt) for (const [index, action] of actions.entries()) results.push(await execute(action, index));
    else results.push(...await Promise.all(actions.map(execute)));
    let historySaved = !results.some(result => result.code === 'HISTORY_UNAVAILABLE');
    try { await db.query('UPDATE routine_history SET results = $2::jsonb,event_code=NULL,event_detail=NULL WHERE id = $1', [runId, JSON.stringify(results)]); } catch { historySaved = false; }
    return { success: executedActions > 0 && failedActions === 0, runId, outcome: failedActions === 0 && executedActions > 0 ? 'sent' : executedActions > 0 ? 'partial' : 'failed',
      executedActions, failedActions, results, hardwareConfirmed: false, historySaved };
  },

  executeRoutine: (id: string, userId: string, requestId?: unknown) => executeManualScene(id, userId, requestId, {
    getRoutine: routineService.getRoutineById, dispatch: routineService.dispatchActions,
    prepare: async routine => {
      const seen = new Set<string>();
      const devices = new Map<string, Awaited<ReturnType<typeof findOwnedDevice>>>();
      for (const action of routine.actions) {
        if (!devices.has(action.deviceId)) devices.set(action.deviceId, await findOwnedDevice(userId, action.deviceId));
        const device = devices.get(action.deviceId);
        const key = `${device?.id ?? device?.device_id ?? action.deviceId}:${action.channel}`;
        if (seen.has(key)) throw new SceneExecutionError('Choose each physical switch only once in a scene.', 400, 'INVALID_ACTION');
        seen.add(key);
      }
    },
  }),

  /** One tick, also shared by restarted/parallel workers. Claimed minutes are never replayed. */
  runSchedulerTick: async (clock: () => Date = () => new Date()): Promise<void> => {
    const now = clock();
    if (!Number.isFinite(now.getTime())) return;
    const scheduledMinute = new Date(Math.floor(now.getTime() / 60000) * 60000);
    const checkpoint = await schedulerCheckpoint(scheduledMinute);
    if (checkpoint.clockRegressed) return;
    const result = await db.query<RoutineRecord>("SELECT *,updated_at::text AS schedule_revision FROM routines WHERE is_active = true AND type = 'schedule' ORDER BY id");
    for (const routine of result.rows) {
      for (const target of dueScheduleTargets(routine, now)) {
        const runId = scheduleRunId(routine.id, scheduledMinute, target);
        // Binding the claim to the selected revision closes edit/disable races
        // between the scan and claim. The durable key also spans process restarts.
        const claim = await db.query(`INSERT INTO routine_executions(routine_id,scheduled_minute,target_state,run_id)
          SELECT id,$2,$3,$12::uuid FROM routines WHERE id=$1 AND is_active=true AND type='schedule'
          AND updated_at::text=$4 AND schedule_time IS NOT DISTINCT FROM $5 AND schedule_off_time IS NOT DISTINCT FROM $6
          AND repeat_days=$7::jsonb AND actions=$8::jsonb AND room_id IS NOT DISTINCT FROM $9
          AND user_id IS NOT DISTINCT FROM $10::uuid AND home_id IS NOT DISTINCT FROM $11::uuid
          ON CONFLICT DO NOTHING`, [routine.id,scheduledMinute,target,routine.schedule_revision,routine.schedule_time,routine.schedule_off_time,
            JSON.stringify(routine.repeat_days),JSON.stringify(routine.actions),routine.room_id,routine.user_id,routine.home_id,runId]);
        if (!claim.rowCount) continue;
        try {
          const outcome = await routineService.dispatchActions(routine,target,scheduledMinute,runId,clock);
          await db.query('UPDATE routine_executions SET status=$4,reason_code=$5 WHERE routine_id=$1 AND scheduled_minute=$2 AND target_state=$3', [routine.id,scheduledMinute,target,outcome.historySaved ? 'completed' : 'unconfirmed',outcome.results.find(action => action.code?.startsWith('SCHEDULE_'))?.code ?? (outcome.historySaved ? null : 'HISTORY_UNAVAILABLE')]);
          if (!outcome.success) console.warn('Scheduled routine did not complete',routine.id,outcome.outcome);
        } catch {
          // The durable claim remains. It is never blindly replayed after a
          // failed result write or a process crash.
          console.warn('Scheduled routine result is unavailable',routine.id);
        }
      }
    }
    await auditExpiredSchedules(result.rows, checkpoint.auditedThrough, scheduledMinute);
    await finishSchedulerAudit(scheduledMinute);
  },

  startSchedulerEngine: (): void => {
    let running = false;
    let lastCleanup = 0;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        const now = new Date();
        if (now.getTime() - lastCleanup >= 86400000) {
          await db.query("DELETE FROM routine_executions WHERE scheduled_minute < NOW() - INTERVAL '7 days'");
          lastCleanup = now.getTime();
        }
        await routineService.runSchedulerTick();
      } catch (error) {
        console.error('Error running scheduler', error);
      } finally {
        running = false;
      }
    }, 10000).unref();
  },
};
