import type { PoolClient } from 'pg';
import { db } from '../../config/database.js';
import { ICON_ARTWORK } from '../../config/icon-artwork.js';
import type { UpdateHomeDTO } from './home.types.js';

export class ManagementError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const controls = /[\u0000-\u001f\u007f]/;
export function managementId(value: unknown, label = 'Location'): string {
  if (typeof value !== 'string' || value.length !== 36 || !uuid.test(value)) throw new ManagementError(`${label} ID is invalid.`, 400);
  return value.toLowerCase();
}
export function managementName(value: unknown, label: string, max = 100): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || controls.test(value)) {
    throw new ManagementError(`${label} must be between 1 and ${max} characters without control characters.`, 400);
  }
  return value.trim();
}
function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ManagementError('Provide the settings to change.', 400);
  return value as Record<string, unknown>;
}
export function validateHomeUpdate(value: unknown): UpdateHomeDTO {
  const body = objectBody(value);
  const allowed = ['name', 'property_type', 'floor_count', 'address_line', 'city', 'latitude', 'longitude', 'timezone', 'default_wifi_ssid', 'wifi_password'];
  if (!Object.keys(body).length || Object.keys(body).some(key => !allowed.includes(key))) throw new ManagementError('Choose valid location settings to change.', 400);
  const patch: Record<string, unknown> = { ...body };
  if ('name' in body) patch.name = managementName(body.name, 'Home name');
  if ('property_type' in body && (typeof body.property_type !== 'string' || !['Flat', 'Apartment', 'Villa', 'House', 'Office', 'Building'].includes(body.property_type))) throw new ManagementError('Choose a valid property type.', 400);
  if ('floor_count' in body && (typeof body.floor_count !== 'number' || !Number.isInteger(body.floor_count) || body.floor_count < 1 || body.floor_count > 2147483647)) throw new ManagementError('Floor count must be a positive whole number.', 400);
  for (const [key, max] of [['address_line', 10000], ['city', 100], ['timezone', 50]] as const) {
    if (key in body && (typeof body[key] !== 'string' || (body[key] as string).length > max || controls.test(body[key] as string))) throw new ManagementError(`Invalid ${key.replace('_', ' ')}.`, 400);
  }
  if ('timezone' in body) {
    try { new Intl.DateTimeFormat('en', { timeZone: body.timezone as string }); }
    catch { throw new ManagementError('Choose a valid time zone.', 400); }
  }
  for (const [key, limit] of [['latitude', 90], ['longitude', 180]] as const) {
    if (key in body && (typeof body[key] !== 'number' || !Number.isFinite(body[key]) || Math.abs(body[key] as number) > limit)) throw new ManagementError(`Invalid ${key}.`, 400);
  }
  if ('default_wifi_ssid' in body && (typeof body.default_wifi_ssid !== 'string' || !body.default_wifi_ssid.trim() || Buffer.byteLength(body.default_wifi_ssid, 'utf8') > 32 || body.default_wifi_ssid.includes('\0'))) throw new ManagementError('Wi-Fi name must be between 1 and 32 bytes.', 400);
  if ('wifi_password' in body && (typeof body.wifi_password !== 'string' || (body.wifi_password !== '' && !((body.wifi_password.length >= 8 && body.wifi_password.length <= 63) || /^[a-fA-F0-9]{64}$/.test(body.wifi_password))) || body.wifi_password.includes('\0'))) throw new ManagementError('Use an 8–63 character Wi-Fi password or a 64-digit hexadecimal key.', 400);
  return patch as UpdateHomeDTO;
}

export function managementFailure(error: unknown): ManagementError {
  if (error instanceof ManagementError) return error;
  if (['55P03', '40P01', '40001', '23503'].includes((error as { code?: string })?.code ?? '')) return new ManagementError('The location is busy or changed. Refresh and try again.', 409);
  return new ManagementError('Could not save these changes. Please try again.', 503);
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='3s'");
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw managementFailure(error);
  } finally { client.release(); }
}

export async function updateOwnedDevice(ownerId: string, identifier: string, value: unknown) {
  const body = objectBody(value);
  const keys = Object.keys(body);
  if (!keys.length || keys.some(key => !['name', 'roomId', 'icon'].includes(key))) throw new ManagementError('Change the device name, icon or room.', 400);
  const name = 'name' in body ? managementName(body.name, 'Device name', 80) : undefined;
  const roomId = 'roomId' in body ? body.roomId === null ? null : managementId(body.roomId, 'Room') : undefined;
  const icon = 'icon' in body ? body.icon : undefined;
  if ('icon' in body && (typeof icon !== 'string' || (icon !== '' && !Object.hasOwn(ICON_ARTWORK, icon)))) throw new ManagementError('Choose an available device icon or reset to the default.', 400);
  return transaction(async client => {
    const device = (await client.query(`SELECT d.id,d.home_id FROM devices d JOIN homes h ON h.id=d.home_id
      WHERE (d.device_id=$1 OR d.id::text=$1) AND h.owner_id=$2 FOR UPDATE OF d FOR KEY SHARE OF h`, [identifier, ownerId])).rows[0];
    if (!device) throw new ManagementError('Device not found.', 404);
    if (roomId !== undefined && roomId !== null && !(await client.query('SELECT 1 FROM rooms WHERE id=$1 AND home_id=$2 FOR KEY SHARE', [roomId, device.home_id])).rowCount) throw new ManagementError('Room not found in this location.', 404);
    const result = await client.query(`UPDATE devices SET custom_name=CASE WHEN $2::boolean THEN $3 ELSE custom_name END,
      room_id=CASE WHEN $4::boolean THEN $5::uuid ELSE room_id END,
      icon=CASE WHEN $6::boolean THEN $7 ELSE icon END,updated_at=clock_timestamp() WHERE id=$1
      RETURNING id,device_id,home_id,room_id,custom_name,COALESCE(icon,'') AS icon,updated_at`, [device.id, name !== undefined, name ?? null, roomId !== undefined, roomId ?? null, 'icon' in body, icon ?? null]);
    return result.rows[0];
  });
}

type DeleteKind = 'home' | 'room' | 'device';
type GateBusy = (deviceId: string) => boolean;

/** Cloud registration removal only. Never publishes commands or resets physical hardware. */
export async function deleteOwnedRecord(kind: DeleteKind, ownerId: string, identifier: string, gateBusy: GateBusy, homeId?: string) {
  if (kind !== 'device') identifier = managementId(identifier, kind === 'home' ? 'Location' : 'Room');
  if (homeId !== undefined) homeId = managementId(homeId);
  return transaction(async client => {
    // Match the OTA administrator's lock order. This also blocks new routine actions,
    // activity and OTA jobs from being inserted between the impact query and delete.
    await client.query(`LOCK TABLE homes,rooms,devices,routines,home_members,home_invitations,routine_history,device_activity,device_endpoints,
      device_notifications,notification_reads,energy_usage,energy_thresholds,ota_jobs,routine_executions IN SHARE ROW EXCLUSIVE MODE`);
    const record = kind === 'home'
      ? (await client.query('SELECT id FROM homes WHERE id=$1 AND owner_id=$2', [identifier, ownerId])).rows[0]
      : kind === 'room'
        ? (await client.query('SELECT r.id,r.home_id,r.name FROM rooms r JOIN homes h ON h.id=r.home_id WHERE r.id=$1 AND r.home_id=$3 AND h.owner_id=$2', [identifier, ownerId, homeId])).rows[0]
        : (await client.query('SELECT d.id,d.home_id,d.device_id FROM devices d JOIN homes h ON h.id=d.home_id WHERE (d.device_id=$1 OR d.id::text=$1) AND h.owner_id=$2', [identifier, ownerId])).rows[0];
    if (!record) throw new ManagementError(`${kind === 'home' ? 'Location' : kind === 'room' ? 'Room' : 'Device'} not found.`, 404);
    const removedHome = kind === 'home' ? record.id : null;
    const rooms = kind === 'home' ? (await client.query('SELECT id,name FROM rooms WHERE home_id=$1', [record.id])).rows : kind === 'room' ? [record] : [];
    const roomIds: string[] = rooms.map(room => room.id);
    const roomNames: string[] = rooms.map(room => room.name).filter(name => name !== 'all');
    const affected = kind === 'device' ? [record] : (await client.query(`SELECT id,device_id FROM devices WHERE ${kind === 'home' ? 'home_id' : 'room_id'}=$1`, [record.id])).rows;
    const affectedIds = affected.map(device => device.id);
    if (affected.some(device => gateBusy(device.device_id))) throw new ManagementError('A gate pulse is still completing. Wait before deleting.', 409);
    if (affectedIds.length && (await client.query(`SELECT 1 FROM ota_jobs WHERE device_id=ANY($1::uuid[]) AND
      (status IN ('queued','downloading') OR (status='unconfirmed' AND download_expires_at>clock_timestamp())) LIMIT 1`, [affectedIds])).rowCount) throw new ManagementError('A firmware update is active or awaiting confirmation. Wait before deleting.', 409);
    const deletedDevices = kind === 'room' ? [] : affected;
    const deviceIds: string[] = deletedDevices.map(device => device.id);
    const deviceIdentifiers: string[] = deletedDevices.flatMap(device => [device.id, device.device_id]);
    const routines = (await client.query(`SELECT id,actions,room_id,home_id FROM routines WHERE
      (home_id IS DISTINCT FROM $1::uuid OR $1::uuid IS NULL) AND (
        room_id=ANY($3::text[]) OR (home_id=$2::uuid AND room_id=ANY($4::text[])) OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(actions)='array' THEN actions ELSE '[]'::jsonb END) a
          WHERE a->>'deviceId'=ANY($5::text[])))`, [removedHome, kind === 'room' ? record.home_id : removedHome, roomIds, roomNames, deviceIdentifiers])).rows;
    let actionsRemoved = 0;
    for (const routine of routines) {
      const actions = Array.isArray(routine.actions) ? routine.actions.filter((action: { deviceId?: string }) => !deviceIdentifiers.includes(String(action?.deviceId))) : [];
      actionsRemoved += (Array.isArray(routine.actions) ? routine.actions.length : 0) - actions.length;
      const clearRoom = roomIds.includes(routine.room_id) || (routine.home_id === (kind === 'room' ? record.home_id : removedHome) && roomNames.includes(routine.room_id));
      await client.query(`UPDATE routines SET actions=$2::jsonb,is_active=false,room_id=CASE WHEN $3 THEN 'all' ELSE room_id END,updated_at=clock_timestamp() WHERE id=$1`, [routine.id, JSON.stringify(actions), clearRoom]);
    }
    for (const table of ['home_members', 'home_invitations']) {
      // [] means restricted access to nothing; NULL means access to the whole home.
      await client.query(`UPDATE ${table} SET room_ids=CASE WHEN room_ids IS NULL THEN NULL ELSE ARRAY(SELECT unnest(room_ids) EXCEPT SELECT unnest($1::uuid[])) END,
        device_ids=CASE WHEN device_ids IS NULL THEN NULL ELSE ARRAY(SELECT unnest(device_ids) EXCEPT SELECT unnest($2::uuid[])) END
        WHERE room_ids && $1::uuid[] OR device_ids && $2::uuid[]`, [roomIds, deviceIds]);
    }
    const routinesDeleted = removedHome ? Number((await client.query('SELECT count(*) FROM routines WHERE home_id=$1', [removedHome])).rows[0].count) : 0;
    const notifications = deviceIds.length ? await client.query('DELETE FROM device_notifications WHERE device_id=ANY($1::uuid[])', [deviceIds]) : null;
    if (kind === 'home') await client.query('DELETE FROM homes WHERE id=$1', [record.id]);
    else if (kind === 'room') await client.query('DELETE FROM rooms WHERE id=$1', [record.id]);
    else await client.query('DELETE FROM devices WHERE id=$1', [record.id]);
    return {
      deleted: { kind, id: record.id, ...(kind === 'device' ? { deviceId: record.device_id, homeId: record.home_id } : {}) },
      impact: { roomsDeleted: roomIds.length, devicesDeleted: deviceIds.length, devicesUnassigned: kind === 'room' ? affected.length : 0,
        routinesDeleted, routinesDisabled: routines.length, actionsRemoved, deviceNotificationsDeleted: notifications?.rowCount ?? 0 },
    };
  });
}
