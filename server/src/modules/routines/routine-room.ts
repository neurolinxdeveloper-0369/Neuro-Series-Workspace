import type { PoolClient } from 'pg';
import { SceneExecutionError } from './scene-execution.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function routineHomeId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length !== 36 || !uuid.test(value)) throw new SceneExecutionError('Choose a valid routine home.',400,'INVALID_HOME');
  return value.toLowerCase();
}

export function routineRoomReference(value: unknown): string {
  if (value === undefined) return 'all';
  if (typeof value !== 'string' || value.length > 100 || /[\u0000-\u001f\u007f]/.test(value) || !value.trim()) {
    throw new SceneExecutionError('Choose All rooms or an existing room in this home.',400,'INVALID_ROOM');
  }
  return value.trim();
}

/** Every routine writer and room rename takes the home lock before any routine row lock. */
export async function lockRoutineHome(client: Pick<PoolClient,'query'>,homeId: string | null,userId: string | null) {
  if (!homeId) return;
  const home=await client.query('SELECT id FROM homes WHERE id=$1 AND ($2::uuid IS NULL OR owner_id=$2) FOR UPDATE',[homeId,userId]);
  if (!home.rowCount) throw new SceneExecutionError('Location not found.',404,'LOCATION_NOT_FOUND');
}

/** Caller holds the home lock; names are a compatibility input, never the stored association. */
export async function canonicalRoutineRoom(client: Pick<PoolClient,'query'>,homeId: string | null,reference: unknown): Promise<string> {
  const value=routineRoomReference(reference);
  if (value==='all') return value;
  if (!homeId) throw new SceneExecutionError('Choose a home before assigning a routine to a room.',400,'INVALID_ROOM');
  const isId=value.length===36&&uuid.test(value);
  const found=await client.query(`SELECT id FROM rooms WHERE home_id=$1 AND ${isId?'id=$2::uuid':'name=$2'} ORDER BY id LIMIT 2 FOR KEY SHARE`,[homeId,isId?value.toLowerCase():value]);
  if (!found.rows.length) throw new SceneExecutionError('Room not found in this location. Refresh and choose its current room.',404,'ROOM_NOT_FOUND');
  if (found.rows.length!==1) throw new SceneExecutionError('More than one room has this name. Choose the specific room.',409,'AMBIGUOUS_ROOM');
  return found.rows[0].id;
}
