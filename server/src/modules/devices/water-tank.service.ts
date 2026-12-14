import { randomUUID } from 'node:crypto';
import { db } from '../../config/database.js';
import { parseWaterTankConfig, parseWaterLevels, waterTankConfigId, type WaterTankConfig, type WaterLevels } from '../../config/water-tank.js';
import { memberDeviceScope } from '../homes/home.access.js';
import { emqxService } from '../mqtt/emqx.client.js';
import { socketManager } from '../websocket/socket.server.js';

export class WaterTankError extends Error {
  constructor(message: string, public status: number, public delivery: 'not_sent' | 'unconfirmed' = 'not_sent', public brokerAccepted = false) { super(message); }
}

type WaterDevice = { id: string; device_id: string; model_code: string; water_tank_config: unknown; water_levels: unknown; water_level_reported_at: unknown; is_online: boolean; last_seen_at: Date | string | null };
const waterDeviceQuery = `SELECT d.id,d.device_id,d.model_code,d.water_tank_config,d.water_levels,d.water_level_reported_at,d.is_online,d.last_seen_at
  FROM devices d JOIN homes h ON h.id=d.home_id
  LEFT JOIN home_members m ON m.home_id=h.id AND m.user_id=$2
  WHERE (d.id::text=$1 OR d.device_id=$1) AND (h.owner_id=$2 OR (NOT $3::boolean AND m.user_id IS NOT NULL AND ${memberDeviceScope}))`;
function requireWaterDevice(device: WaterDevice | undefined): WaterDevice {
  if (!device || device.model_code !== 'TNK') throw new WaterTankError('Smart Tank Control Basic is unavailable in this home.', 404);
  return device;
}
function requireOnline(device: WaterDevice) {
  const seen = device.last_seen_at ? new Date(device.last_seen_at).getTime() : NaN, now = Date.now();
  if (!device.is_online || !Number.isFinite(seen) || seen < now - 12000 || seen > now + 5000) throw new WaterTankError('The tank device is offline. Reconnect it before sending a request.', 409);
}
function requestConfig(value: unknown): WaterTankConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || !Object.hasOwn(value, 'config')) throw new WaterTankError('Provide only the tank configuration.', 400);
  const config = parseWaterTankConfig((value as { config: unknown }).config);
  if (!config) throw new WaterTankError('Provide valid tank and sump heights in centimetres.', 400);
  return config;
}
const timestamps = (value: unknown, ids: string[]): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(ids.flatMap(id => {
    const stamp = (value as Record<string, unknown>)[id];
    return typeof stamp === 'string' && Number.isFinite(Date.parse(stamp)) ? [[id, stamp]] : [];
  }));
};

class WaterTankService {
  public async getConfig(identifier: string, actorId: string) {
    const device = requireWaterDevice((await db.query<WaterDevice>(waterDeviceQuery, [identifier, actorId, false])).rows[0]);
    const config = parseWaterTankConfig(device.water_tank_config);
    const levels = config ? parseWaterLevels(device.water_levels, config) ?? {} : {};
    return { deviceId: device.device_id, deviceRecordId: device.id, config, water_config_id: config ? waterTankConfigId(config) : null,
      water_levels: levels, water_level_reported_at: timestamps(device.water_level_reported_at, Object.keys(levels)) };
  }

  public async updateConfig(identifier: string, input: unknown, actorId: string) {
    const config = requestConfig(input), requestId = randomUUID();
    const client = await db.connect();
    let brokerAccepted = false, deviceId = '', deviceRecordId = '';
    let levels: WaterLevels = {}, reportedAt: Record<string, string> = {};
    try {
      await client.query('BEGIN'); await client.query("SET LOCAL lock_timeout='3s'");
      requireWaterDevice((await client.query<WaterDevice>(waterDeviceQuery + ' FOR UPDATE OF d', [identifier, actorId, true])).rows[0]);
      const device = requireWaterDevice((await client.query<WaterDevice>(waterDeviceQuery, [identifier, actorId, true])).rows[0]);
      requireOnline(device);
      deviceId = device.device_id; deviceRecordId = device.id;
      const unchangedCalibration = waterTankConfigId(device.water_tank_config) === waterTankConfigId(config);
      if (unchangedCalibration) {
        levels = parseWaterLevels(device.water_levels, config) ?? {};
        reportedAt = timestamps(device.water_level_reported_at, Object.keys(levels));
      }
      try { await emqxService.sendWaterTankConfig(deviceId, config, requestId); }
      catch { throw new WaterTankError('The broker did not confirm the tank settings request. It may still reach the device; saved settings were not changed.', 503, 'unconfirmed'); }
      brokerAccepted = true;
      // Old percentages cannot be interpreted using newly changed vessel heights.
      await client.query('UPDATE devices SET water_tank_config=$1::jsonb,water_levels=$2::jsonb,water_level_reported_at=$3::jsonb,updated_at=clock_timestamp() WHERE id=$4',
        [JSON.stringify(config), JSON.stringify(levels), JSON.stringify(reportedAt), device.id]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (brokerAccepted) throw new WaterTankError('The broker accepted the settings, but they could not be saved. Reload before retrying. Hardware confirmation is unavailable.', 503, 'unconfirmed', true);
      if (['55P03', '40P01'].includes(String((error as { code?: string })?.code))) throw new WaterTankError('This device is being updated. Try again.', 409);
      throw error;
    } finally { client.release(); }
    try { socketManager.broadcastDeviceUpdate(deviceId, { deviceId, water_tank_config: config, water_config_id: waterTankConfigId(config), water_levels: levels, water_level_reported_at: reportedAt, hardwareConfirmed: false }); }
    catch { console.warn('Tank settings were saved, but the live view could not be notified.'); }
    return { config, water_config_id: waterTankConfigId(config), deviceId, deviceRecordId, requestId, delivery: 'broker_accepted' as const, hardwareConfirmed: false as const };
  }

  public async requestLevels(identifier: string, actorId: string) {
    const requestId = randomUUID(), client = await db.connect();
    let brokerAccepted = false, deviceId = '', deviceRecordId = '';
    try {
      await client.query('BEGIN'); await client.query("SET LOCAL lock_timeout='3s'");
      requireWaterDevice((await client.query<WaterDevice>(waterDeviceQuery + ' FOR UPDATE OF d', [identifier, actorId, false])).rows[0]);
      const device = requireWaterDevice((await client.query<WaterDevice>(waterDeviceQuery, [identifier, actorId, false])).rows[0]);
      requireOnline(device);
      if (!parseWaterTankConfig(device.water_tank_config)) throw new WaterTankError('Set the tank and sump heights before requesting levels.', 409);
      deviceId = device.device_id; deviceRecordId = device.id;
      try { await emqxService.requestWaterLevels(deviceId, requestId); }
      catch { throw new WaterTankError('The broker did not confirm the level request. Wait for a device report before retrying.', 503, 'unconfirmed'); }
      brokerAccepted = true;
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (brokerAccepted) throw new WaterTankError('The level request was accepted, but the operation could not finish. Wait for a device report before retrying.', 503, 'unconfirmed', true);
      throw error;
    } finally { client.release(); }
    return { deviceId, deviceRecordId, requestId, delivery: 'broker_accepted' as const, hardwareConfirmed: false as const };
  }
}

export const waterTankService = new WaterTankService();
