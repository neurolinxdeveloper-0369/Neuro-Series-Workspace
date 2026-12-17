import { persistDeviceReport } from './telemetry-ingest.js';
import type { TelemetryMetadata } from './telemetry.js';
import { memberDeviceScope, findOwnedDevice } from '../homes/home.access.js';
import { emqxService, SwitchPublishError } from '../mqtt/emqx.client.js';
import { socketManager } from '../websocket/socket.server.js';
import { db } from '../../config/database.js';
import { GatePulseController, GatePulseError } from './gate-pulse.js';
import { deleteOwnedRecord, updateOwnedDevice } from '../homes/management.service.js';
import { ProvisioningError, provisioningFailure, validateProvisioningInput } from './provisioning.policy.js';
import { getDeviceModel, getRelayControl, getControllableRelayChannels, registeredEndpointProfile } from '../../config/device-models.js';
import { parseWaterTankConfig } from '../../config/water-tank.js';
import type { DeviceRecord, DeviceEndpointRecord, ProvisionDeviceDTO, SwitchDisplayConfig, SwitchDisplayConfigPatch } from './device.types.js';
import type { PoolClient } from 'pg';

export class SwitchDisplayConfigError extends Error {
  constructor(message: string, public status: number, public delivery: 'not_sent' | 'unconfirmed' = 'not_sent', public brokerAccepted = false) { super(message); }
}
export class SwitchCommandError extends Error {
  constructor(public code: string, public delivery: 'not_sent' | 'unconfirmed', message: string) { super(message); }
}
export class DeviceCommandError extends Error {
  constructor(message: string, public status: number, public code: string) { super(message); }
}

const defaultDisplayConfig: SwitchDisplayConfig = { color_on: '#33B5E5', color_off: '#FFFFFF', brightness: 100 };
const validDisplayColor = (value: unknown): value is string => typeof value === 'string' && value.length === 7 && /^#[0-9a-fA-F]{6}$/.test(value);

export function validateSwitchDisplayConfigPatch(value: unknown): SwitchDisplayConfigPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SwitchDisplayConfigError('Provide at least one device display setting.', 400);
  const values = value as Record<string, unknown>;
  const keys = Object.keys(values);
  if (!keys.length || keys.some(key => !['color_on', 'color_off', 'brightness'].includes(key))) throw new SwitchDisplayConfigError('Only color_on, color_off and brightness can be changed.', 400);
  const patch: SwitchDisplayConfigPatch = {};
  for (const key of keys) {
    if (key === 'brightness') {
      if (typeof values.brightness !== 'number' || !Number.isInteger(values.brightness) || values.brightness < 0 || values.brightness > 100) throw new SwitchDisplayConfigError('Brightness must be a whole number from 0 to 100.', 400);
      patch.brightness = values.brightness;
    } else {
      if (!validDisplayColor(values[key])) throw new SwitchDisplayConfigError('Choose colors in #RRGGBB format.', 400);
      patch[key as 'color_on' | 'color_off'] = values[key].toUpperCase();
    }
  }
  return patch;
}

export function validateGroupDisplayConfig(value: unknown): { deviceIds: string[]; patch: SwitchDisplayConfigPatch } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SwitchDisplayConfigError('Choose devices and at least one LED setting.', 400);
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some(key => !['deviceIds', 'colorOn', 'colorOff', 'brightness'].includes(key))) throw new SwitchDisplayConfigError('Only deviceIds, colorOn, colorOff and brightness can be provided.', 400);
  if (!Array.isArray(body.deviceIds) || body.deviceIds.length < 1 || body.deviceIds.length > 20 || body.deviceIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) || new Set(body.deviceIds).size !== body.deviceIds.length) throw new SwitchDisplayConfigError('Choose between 1 and 20 unique device IDs.', 400);
  const patch = validateSwitchDisplayConfigPatch({
    ...('colorOn' in body ? { color_on: body.colorOn } : {}),
    ...('colorOff' in body ? { color_off: body.colorOff } : {}),
    ...('brightness' in body ? { brightness: body.brightness } : {}),
  });
  return { deviceIds: body.deviceIds as string[], patch };
}

function savedSwitchDisplayConfig(value: unknown): SwitchDisplayConfig {
  const saved = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    color_on: validDisplayColor(saved.color_on) ? saved.color_on.toUpperCase() : defaultDisplayConfig.color_on,
    color_off: validDisplayColor(saved.color_off) ? saved.color_off.toUpperCase() : defaultDisplayConfig.color_off,
    brightness: typeof saved.brightness === 'number' && Number.isInteger(saved.brightness) && saved.brightness >= 0 && saved.brightness <= 100 ? saved.brightness : defaultDisplayConfig.brightness,
  };
}

type DisplayDevice = { id: string; device_id: string; model_code: string; is_online: boolean; last_seen_at: Date | string | null; display_config: unknown; endpoints: unknown };
const displayDeviceQuery = `SELECT d.id,d.display_config,d.device_id,d.model_code,d.is_online,d.last_seen_at,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('endpoint_index',e.endpoint_index,'endpoint_type',e.endpoint_type)) FROM device_endpoints e WHERE e.device_id=d.device_id),'[]'::jsonb) AS endpoints
  FROM devices d JOIN homes h ON h.id=d.home_id
  WHERE (d.device_id=$1 OR d.id::text=$1)
    AND (h.owner_id=$2 OR EXISTS (SELECT 1 FROM home_members m WHERE m.home_id=h.id AND m.user_id=$2
      AND ${memberDeviceScope} AND (NOT $3::boolean OR m.role='control')))`;

function requireDisplayDevice(row: DisplayDevice | undefined): DisplayDevice {
  if (!row || !getDeviceModel(row.model_code)?.supportsDisplayConfig || !getControllableRelayChannels(row.model_code, row.endpoints).length) throw new SwitchDisplayConfigError('Device not found or LED settings are not supported.', 404);
  return row;
}

function validateDisplayChannel(channel: number) {
  if (!Number.isInteger(channel) || channel < 1 || channel > 12) throw new SwitchDisplayConfigError('Choose a switch number from 1 to 12.', 400);
}

interface EndpointConfig {
  name: string;
  type: 'RELAY' | 'PHASE' | 'SENSOR';
}

class DeviceService {
  private gatePulses = new GatePulseController();

  public hasActiveGatePulse(deviceId: string): boolean {
    return this.gatePulses.isActive(deviceId) || emqxService.isGatePulsePending(deviceId);
  }

  public getGatePulseDiagnostics(deviceId: string) {
    return { activePulse: this.gatePulses.isActive(deviceId), cleanupPending: emqxService.isGatePulsePending(deviceId) };
  }

  public updateDevice(ownerId: string, identifier: string, value: unknown) {
    return updateOwnedDevice(ownerId, identifier, value);
  }

  public deleteDevice(ownerId: string, identifier: string) {
    return deleteOwnedRecord('device', ownerId, identifier, id => this.hasActiveGatePulse(id));
  }

  public async pulseGate(identifier: string, channel: number, actorId?: string) {
    if (channel !== 1) throw new GatePulseError('Gate pulses use switch 1.', 400);
    const result = await db.query(`SELECT d.id,d.device_id,d.model_code,d.is_online,d.last_seen_at FROM devices d
      JOIN device_endpoints e ON e.device_id=d.device_id AND e.endpoint_type='RELAY' AND e.endpoint_index=1
      WHERE (d.device_id=$1 OR d.id::text=$1) LIMIT 1`, [identifier]);
    const device = result.rows[0];
    if (!device || !getDeviceModel(device.model_code)?.gatePulse) throw new GatePulseError('A registered gate controller is required.', 400);
    const resultReceipt = await this.gatePulses.run(device.device_id, async () => {
      const seenAt = device.last_seen_at ? new Date(device.last_seen_at).getTime() : NaN;
      const now = Date.now();
      if (!device.is_online || !Number.isFinite(seenAt) || seenAt < now - 12000 || seenAt > now + 5000) throw new GatePulseError('Device offline.', 409);
      const activity = await db.query('INSERT INTO device_activity(device_id,channel,target) VALUES($1,1,true) RETURNING id', [device.id]);
      if (actorId && !await findOwnedDevice(actorId,device.id,true,true)) {
        await db.query("UPDATE device_activity SET status='failed',failure='Device access changed before publication' WHERE id=$1",[activity.rows[0].id]);
        throw new GatePulseError('Device control access is no longer available.',404);
      }
      const publish = emqxService.createGatePulsePublisher(device.device_id);
      return async state => {
        const entry = state ? Promise.resolve(activity.rows[0]) : db.query('INSERT INTO device_activity(device_id,channel,target) VALUES($1,1,false) RETURNING id', [device.id])
          .then(result => result.rows[0], () => undefined);
        try {
          await publish(state);
          const row = await entry;
          if (row) void db.query("UPDATE device_activity SET status='sent' WHERE id=$1", [row.id]).catch(() => console.error('Could not record gate pulse acceptance'));
        } catch (error) {
          const row = await entry;
          if (row) void db.query("UPDATE device_activity SET status='failed',failure='Broker confirmation unavailable' WHERE id=$1", [row.id]).catch(() => console.error('Could not record gate pulse failure'));
          throw error;
        }
      };
    });
    return { ...resultReceipt, deviceId: device.device_id, deviceRecordId: device.id };
  }

  /**
   * Automatically initializes `devices` and `device_endpoints` tables in PostgreSQL
   */
  public async ensureTablesExist(): Promise<void> {
    const query = `
      CREATE TABLE IF NOT EXISTS devices (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          home_id UUID NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
          room_id UUID REFERENCES rooms(id) ON DELETE SET NULL,
          device_id VARCHAR(64) NOT NULL UNIQUE,
          mac_4 VARCHAR(4) NOT NULL,
          model_code VARCHAR(30) NOT NULL,
          custom_name VARCHAR(100) NOT NULL,
          wifi_ssid VARCHAR(64) NOT NULL,
          rssi INT DEFAULT NULL,
          ip_address VARCHAR(45),
          firmware_version VARCHAR(30),
          is_online BOOLEAN DEFAULT FALSE,
          last_seen_at TIMESTAMP WITH TIME ZONE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_devices_room_id ON devices(room_id);
      CREATE INDEX IF NOT EXISTS idx_devices_home_id ON devices(home_id);
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS icon VARCHAR(255);
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS switches JSONB DEFAULT '{}';
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS switches_reported_at TIMESTAMPTZ;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS switch_reported_at JSONB NOT NULL DEFAULT '{}'::jsonb;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_event JSONB;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_event_reported_at TIMESTAMPTZ;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS switch_configs JSONB DEFAULT '[]';
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS uptime_sec INT DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS water_tank_config JSONB;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS water_levels JSONB NOT NULL DEFAULT '{}'::jsonb;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS water_level_reported_at JSONB NOT NULL DEFAULT '{}'::jsonb;

      -- Single Phase & Three Phase Energy Meter Telemetry Fields
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS voltage NUMERIC(8,2) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS current NUMERIC(8,4) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS power NUMERIC(10,2) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS apparent_power NUMERIC(10,2) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS reactive_power NUMERIC(10,2) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS power_factor NUMERIC(6,3) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS frequency NUMERIC(6,2) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS energy_kwh NUMERIC(12,4) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS energy_wh NUMERIC(12,2) DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS relay BOOLEAN DEFAULT NULL;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS trip_reason VARCHAR(255) DEFAULT '';
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS alerts JSONB DEFAULT '{}';
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS energy_data JSONB DEFAULT '{}';
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS telemetry_reported_at TIMESTAMPTZ;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS telemetry_source_at JSONB NOT NULL DEFAULT '{}';
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS telemetry_stream_at JSONB NOT NULL DEFAULT '{}';
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS telemetry_recent_ids TEXT[] NOT NULL DEFAULT '{}';
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS energy_reported_at TIMESTAMPTZ;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS energy_time_verified BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS energy_counter_baseline NUMERIC(12,4);

      CREATE TABLE IF NOT EXISTS device_endpoints (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          device_id VARCHAR(64) NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
          endpoint_index INT NOT NULL,
          name VARCHAR(100) NOT NULL,
          icon VARCHAR(255) DEFAULT NULL,
          endpoint_type VARCHAR(20) NOT NULL CHECK (endpoint_type IN ('RELAY', 'PHASE', 'SENSOR')),
          state JSONB DEFAULT '{"status": "OFF"}',
          is_favorite BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(device_id, endpoint_index)
      );

      CREATE INDEX IF NOT EXISTS idx_endpoints_device_id ON device_endpoints(device_id);
      ALTER TABLE device_endpoints ADD COLUMN IF NOT EXISTS display_config JSONB NOT NULL
        DEFAULT '{"color_on":"#33B5E5","color_off":"#FFFFFF","brightness":100}'::jsonb;
      ALTER TABLE devices ADD COLUMN IF NOT EXISTS display_config JSONB;
      -- Legacy per-switch rows have no appearance-update timestamp. Adopt channel
      -- one's valid values deterministically; this migration never publishes MQTT.
      UPDATE devices d SET display_config=COALESCE((
        SELECT jsonb_build_object(
          'color_on',CASE WHEN length(e.display_config->>'color_on')=7 AND e.display_config->>'color_on' ~ '^#[0-9a-fA-F]{6}$' THEN upper(e.display_config->>'color_on') ELSE '#33B5E5' END,
          'color_off',CASE WHEN length(e.display_config->>'color_off')=7 AND e.display_config->>'color_off' ~ '^#[0-9a-fA-F]{6}$' THEN upper(e.display_config->>'color_off') ELSE '#FFFFFF' END,
          'brightness',CASE WHEN jsonb_typeof(e.display_config->'brightness')='number' AND e.display_config->>'brightness' ~ '^(0|[1-9][0-9]?|100)$' THEN (e.display_config->>'brightness')::integer ELSE 100 END)
        FROM device_endpoints e WHERE e.device_id=d.device_id AND e.endpoint_index=1
      ),'{"color_on":"#33B5E5","color_off":"#FFFFFF","brightness":100}'::jsonb) WHERE d.display_config IS NULL;
      ALTER TABLE devices ALTER COLUMN display_config SET DEFAULT '{"color_on":"#33B5E5","color_off":"#FFFFFF","brightness":100}'::jsonb;
      ALTER TABLE devices ALTER COLUMN display_config SET NOT NULL;
      UPDATE device_endpoints e SET display_config=d.display_config FROM devices d
        WHERE e.device_id=d.device_id AND e.display_config IS DISTINCT FROM d.display_config;
    `;
    try {
      await db.query(query);
      console.log('✅ Devices and Device Endpoints tables verified in PostgreSQL');

      // Register MQTT Handlers for incoming hardware telemetry & heartbeats
      emqxService.onTelemetry(async (deviceId, payload, metadata) => {
        await this.handleTelemetryUpdate(deviceId, payload, metadata);
      });

      emqxService.onHeartbeat(async (deviceId, payload, metadata) => {
        await this.handleHeartbeat(deviceId, payload, metadata);
      });

      // 12-second watchdog timer: If hardware hasn't sent RSSI/telemetry within 12 seconds, mark it offline
      setInterval(async () => {
        try {
          const timeoutResult = await db.query(
            `UPDATE devices 
             SET is_online = false, updated_at = CURRENT_TIMESTAMP 
             WHERE is_online = true AND (last_seen_at IS NULL OR last_seen_at < CURRENT_TIMESTAMP - INTERVAL '12 seconds')
             RETURNING device_id`
          );
          if (timeoutResult.rows.length > 0) {
            for (const row of timeoutResult.rows) {
              console.log(`⏱️ [DEVICE TIMEOUT (12s)] Device ${row.device_id} marked offline (no RSSI/heartbeat within 12s)`);
              socketManager.broadcastDeviceUpdate(row.device_id, {
                deviceId: row.device_id,
                is_online: false,
              });
            }
          }
        } catch {
          // ignore
        }
      }, 1000).unref();
    } catch (err) {
      console.error('❌ Failed to initialize devices tables:', err);
      throw err;
    }
  }

  /**
   * Generates a device ID in format: ntxx-mac4-Code
   * Example: nt8k-BC88-TP8
   */
  public generateDeviceId(mac4: string, modelCode: string): string {
    const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
    const xx1 = chars[Math.floor(Math.random() * chars.length)];
    const xx2 = chars[Math.floor(Math.random() * chars.length)];
    const cleanMac = (mac4 || '0000').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-4);
    const cleanCode = (modelCode || 'DEV').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return `nt${xx1}${xx2}-${cleanMac}-${cleanCode}`;
  }

  /**
   * Defines endpoints based on model code
   */
  public getEndpointsForModel(modelCode: string): EndpointConfig[] {
    const model = getDeviceModel(modelCode);
    if (!model) throw new ProvisioningError('Choose a supported device model.', 400, 'INVALID_PROVISIONING_INPUT');
    return model.endpoints.map(endpoint => ({ ...endpoint }));
  }

  /**
   * Provisions a physical device, creates parent record and child endpoints
   */
  public async provisionDevice(dto: ProvisionDeviceDTO, ownerId?: string): Promise<{
    device: DeviceRecord;
    endpoints: DeviceEndpointRecord[];
    deviceId: string;
    verificationFrom: string;
  }> {
    dto = validateProvisioningInput(dto);
    const { mac4, modelCode } = dto;
    const deviceId = dto.deviceId ?? this.generateDeviceId(mac4, modelCode);

    const client = await db.connect().catch(error => { throw provisioningFailure(error); });
    let deviceRecord: DeviceRecord;
    let verificationFrom: string;
    const endpoints: DeviceEndpointRecord[] = [];
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='3s'");
      const targetHomeId = dto.homeId;
      // Follow management deletion's table order before taking home/device row locks.
      await client.query('LOCK TABLE homes IN ROW EXCLUSIVE MODE');
      const home = await client.query('SELECT id FROM homes WHERE id=$1 AND ($2::uuid IS NULL OR owner_id=$2) FOR UPDATE', [targetHomeId, ownerId ?? null]);
      if (!home.rowCount) throw new ProvisioningError('Location not found.', 404, 'LOCATION_NOT_FOUND');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 741903))', [deviceId]);
      const existing = (await client.query('SELECT id,home_id,room_id,model_code,water_tank_config FROM devices WHERE device_id=$1 FOR UPDATE', [deviceId])).rows[0];
      if (existing && existing.home_id !== targetHomeId) throw new ProvisioningError('This device is already registered to another location. Remove its existing registration before moving it.', 409, 'DEVICE_REGISTRATION_CONFLICT');
      if (existing && existing.model_code !== modelCode) throw new ProvisioningError('The selected model does not match this device registration. Choose the original model before retrying.', 409, 'DEVICE_MODEL_CONFLICT');
      if (existing?.water_tank_config != null && dto.waterTankConfig && JSON.stringify(parseWaterTankConfig(existing.water_tank_config)) !== JSON.stringify(dto.waterTankConfig)) {
        throw new ProvisioningError('The registered tank configuration differs. Open the device settings to change heights; a setup retry does not replace its saved configuration.', 409, 'DEVICE_WATER_CONFIG_CONFLICT');
      }
      if (existing) {
        const storedEndpoints = (await client.query('SELECT endpoint_index,endpoint_type FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index FOR UPDATE', [deviceId])).rows;
        if (!registeredEndpointProfile(modelCode, storedEndpoints).consistent) throw new ProvisioningError('The registered endpoints differ from the catalog. Review the device model and hardware before retrying; existing endpoints were not changed.', 409, 'DEVICE_ENDPOINT_CONFLICT');
      }

      // Verify a supplied room belongs to the selected location.
      let targetRoomId = dto.roomId ?? existing?.room_id ?? null;
      if (targetRoomId) {
        const roomCheck = await client.query(`SELECT id FROM rooms WHERE id=$1 AND home_id=$2 FOR KEY SHARE`, [targetRoomId, targetHomeId]);
        if (roomCheck.rows.length === 0) {
          throw new ProvisioningError('Room not found in this location.', 404, 'ROOM_NOT_FOUND');
        }
      }

      if (!targetRoomId && !existing && modelCode !== 'TNK') {
        // Tanks can belong directly to the home; other models retain their default room.
        // Check if a default 'Living room' exists or create it
        const defaultRoom = await client.query(
          `SELECT id FROM rooms WHERE home_id = $1 AND LOWER(name) = 'living room' ORDER BY created_at,id LIMIT 1 FOR KEY SHARE`,
          [targetHomeId]
        );
        if (defaultRoom.rows.length > 0) {
          targetRoomId = defaultRoom.rows[0].id;
        } else {
          const createdRoom = await client.query(
            `INSERT INTO rooms (home_id, name) VALUES ($1, 'Living room') RETURNING id`,
            [targetHomeId]
          );
          targetRoomId = createdRoom.rows[0].id;
        }
      }

      // 1. Insert or Update Parent Device Record
      const deviceQuery = `
        INSERT INTO devices (
          home_id, room_id, device_id, mac_4, model_code, custom_name, icon, wifi_ssid, ip_address, firmware_version, water_tank_config, is_online
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, false)
        ON CONFLICT (device_id) DO UPDATE SET
          room_id = EXCLUDED.room_id,
          custom_name = EXCLUDED.custom_name,
          icon = COALESCE(EXCLUDED.icon, devices.icon),
          wifi_ssid = EXCLUDED.wifi_ssid,
          ip_address = COALESCE(EXCLUDED.ip_address, devices.ip_address),
          water_tank_config = COALESCE(devices.water_tank_config, EXCLUDED.water_tank_config),
          updated_at = CURRENT_TIMESTAMP
        WHERE devices.home_id = EXCLUDED.home_id AND devices.model_code = EXCLUDED.model_code
        RETURNING *;
      `;
      const deviceValues = [
        targetHomeId,
        targetRoomId,
        deviceId,
        mac4,
        modelCode,
        dto.customName.trim(),
        dto.icon || null,
        dto.wifiSsid,
        dto.ipAddress || null,
        dto.firmwareVersion || 'v1.2.4-neuro',
        dto.waterTankConfig ? JSON.stringify(dto.waterTankConfig) : null,
      ];

      const deviceResult = await client.query(deviceQuery, deviceValues);
      deviceRecord = deviceResult.rows[0];
      if (!deviceRecord) throw new ProvisioningError('The device registration changed. Check its location and model before retrying.', 409, 'DEVICE_REGISTRATION_CONFLICT');

      // 2. Insert Child Endpoints
      const endpointConfigs = this.getEndpointsForModel(modelCode);

      for (let i = 0; !existing && i < endpointConfigs.length; i++) {
        const ep = endpointConfigs[i];
        const epQuery = `
          INSERT INTO device_endpoints (
            device_id, endpoint_index, name, endpoint_type, state, is_favorite
          ) VALUES ($1, $2, $3, $4, $5, false)
          ON CONFLICT (device_id, endpoint_index) DO NOTHING;
        `;
        await client.query(epQuery, [
          deviceId,
          i + 1,
          ep.name,
          ep.type,
          JSON.stringify({ status: 'OFF' }),
        ]);
      }
      endpoints.push(...(await client.query('SELECT * FROM device_endpoints WHERE device_id=$1 ORDER BY endpoint_index', [deviceId])).rows);
      // Freshness starts after registration and any lock wait, without clearing
      // real telemetry/state. Only a later hardware report can confirm this attempt.
      // Round upward to the JSON/JavaScript millisecond precision, so a report
      // a few microseconds before registration cannot appear newer after parsing.
      const cutoff = (await client.query("SELECT date_trunc('milliseconds', clock_timestamp()) + INTERVAL '1 millisecond' AS started_at")).rows[0].started_at;
      verificationFrom = new Date(cutoff).toISOString();
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw provisioningFailure(error);
    } finally {
      client.release();
    }

    return {
      device: deviceRecord,
      endpoints,
      deviceId,
      verificationFrom,
    };
  }

  public async getDevicesByHome(homeId: string, userId?: string): Promise<Array<DeviceRecord & { endpoints: DeviceEndpointRecord[] }>> {
    // Automatically mark devices offline if last_seen_at is older than 12 seconds
    await db.query(
      `UPDATE devices 
       SET is_online = false 
       WHERE is_online = true AND (last_seen_at IS NULL OR last_seen_at < CURRENT_TIMESTAMP - INTERVAL '12 seconds')`
    ).catch(() => {});

    const devQuery = `SELECT d.*, ($2::uuid IS NULL OR h.owner_id = $2 OR m.role = 'control') AS can_control
      FROM devices d JOIN homes h ON h.id = d.home_id
      LEFT JOIN home_members m ON m.home_id = h.id AND m.user_id = $2
      WHERE d.home_id = $1 AND ($2::uuid IS NULL OR h.owner_id = $2 OR (m.user_id IS NOT NULL AND ${memberDeviceScope}))
      ORDER BY d.created_at DESC`;
    const devResult = await db.query(devQuery, [homeId, userId ?? null]);
    const devices: DeviceRecord[] = devResult.rows;

    const list = [];
    for (const dev of devices) {
      const epResult = await db.query(
        `SELECT * FROM device_endpoints WHERE device_id = $1 ORDER BY endpoint_index ASC`,
        [dev.device_id]
      );
      list.push({
        ...dev,
        endpoints: epResult.rows,
      });
    }
    return list;
  }

  /**
   * Processes incoming hardware telemetry published on nt/v1/{deviceId}/stat/telemetry
   * Example payload:
   * {
   *   "deviceId": "{deviceId}",
   *   "type": "switch_8",
   *   "online": true,
   *   "rssi": -55,
   *   "switches": { "1": false, "2": true, ... }
   * }
   */
  public async handleTelemetryUpdate(deviceId: string, data: Record<string, any>, metadata: TelemetryMetadata = {}): Promise<void> {
    await persistDeviceReport(deviceId, data, 'telemetry', metadata);
  }

  public async resetEnergy(identifier: string, actorId?: string) {
    const result = await db.query(
      'SELECT id,device_id,model_code,is_online,last_seen_at FROM devices WHERE (id::text=$1 OR device_id=$1)',
      [identifier]
    );
    const device = result.rows[0];
    if (!device || !getDeviceModel(device.model_code)?.energyReset) throw new DeviceCommandError('A supported energy meter is required.', 404, 'DEVICE_UNAVAILABLE');
    const seenAt = device.last_seen_at ? new Date(device.last_seen_at).getTime() : NaN;
    const now = Date.now();
    if (!device.is_online || !Number.isFinite(seenAt) || seenAt < now - 12000 || seenAt > now + 5000) throw new DeviceCommandError('The energy meter is offline.', 409, 'DEVICE_OFFLINE');
    if (actorId && !await findOwnedDevice(actorId,device.id,true,true)) throw new DeviceCommandError('Device control access is no longer available.',404,'DEVICE_UNAVAILABLE');
    try { await emqxService.sendEnergyResetCommand(device.device_id); }
    catch { throw new DeviceCommandError('The broker did not confirm the reset command. It may still reach the meter; check its readings before retrying.', 503, 'COMMAND_UNCONFIRMED'); }
    return { deviceId: device.device_id, deviceRecordId: device.id, delivery: 'broker_accepted' as const, hardwareConfirmed: false as const };
  }

  /**
   * Processes incoming hardware heartbeat published on devices/{deviceId}/heartbeat
   */
  public async handleHeartbeat(deviceId: string, data: Record<string, any>, metadata: TelemetryMetadata = {}): Promise<void> {
    await persistDeviceReport(deviceId, data, 'heartbeat', metadata);
  }

  /**
   * Reads one device-wide appearance configuration. Firmware has no channel selector.
   */
  public async getDeviceDisplayConfig(identifier: string, userId: string) {
    const result = await db.query<DisplayDevice>(displayDeviceQuery, [identifier, userId, false]);
    const device = requireDisplayDevice(result.rows[0]);
    return { scope: 'device' as const, deviceId: device.device_id, deviceRecordId: device.id, config: savedSwitchDisplayConfig(device.display_config) };
  }

  public async updateDeviceDisplayConfig(identifier: string, input: unknown, userId: string, expectedHomeId?: string) {
    const patch = validateSwitchDisplayConfigPatch(input);
    const client = await db.connect();
    let brokerAccepted = false;
    let deviceId = '';
    let deviceRecordId = '';
    let config: SwitchDisplayConfig;
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='3s'");
      const params = expectedHomeId ? [identifier, userId, true, expectedHomeId] : [identifier, userId, true];
      const scopedQuery = displayDeviceQuery + (expectedHomeId ? ' AND d.home_id::text=$4' : '');
      const locked = await client.query<DisplayDevice>(scopedQuery + ' FOR UPDATE OF d', params);
      requireDisplayDevice(locked.rows[0]);
      // Recheck scope and liveness after acquiring the lock, including after any wait.
      const current = await client.query<DisplayDevice>(scopedQuery, params);
      const device = requireDisplayDevice(current.rows[0]);
      const seenAt = device.last_seen_at ? new Date(device.last_seen_at).getTime() : NaN;
      const now = Date.now();
      if (!device.is_online || !Number.isFinite(seenAt) || seenAt < now - 12000 || seenAt > now + 5000) throw new SwitchDisplayConfigError('Device is offline. Reconnect it before sending LED settings.', 409);
      deviceId = device.device_id;
      deviceRecordId = device.id;
      config = { ...savedSwitchDisplayConfig(device.display_config), ...patch };
      try { await emqxService.sendDeviceDisplayConfig(deviceId, patch); }
      catch { throw new SwitchDisplayConfigError('The broker did not confirm the LED command. It may still reach the device; saved settings were not changed.', 503, 'unconfirmed'); }
      brokerAccepted = true;
      await client.query('UPDATE devices SET display_config=$1::jsonb,updated_at=clock_timestamp() WHERE id=$2', [JSON.stringify(config), device.id]);
      await client.query('UPDATE device_endpoints SET display_config=$1::jsonb WHERE device_id=$2', [JSON.stringify(config), deviceId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      if (brokerAccepted) throw new SwitchDisplayConfigError('The broker accepted the command, but settings could not be saved. Reload before retrying. Hardware confirmation is unavailable.', 503, 'unconfirmed', true);
      if (error && typeof error === 'object' && 'code' in error && ['55P03','40P01'].includes(String(error.code))) throw new SwitchDisplayConfigError('This device is being updated. Please try again.', 409);
      throw error;
    } finally { client.release(); }
    socketManager.broadcastDeviceUpdate(deviceId, { deviceId, displayConfig: config, displayConfigScope: 'device', hardwareConfirmed: false });
    return { scope: 'device' as const, deviceId, deviceRecordId, config, delivery: 'broker_accepted' as const, hardwareConfirmed: false as const };
  }

  /** All targets must be controllable in this home before any hardware publication. */
  public async updateHomeDisplayConfig(homeId: string, input: unknown, userId: string) {
    const { deviceIds, patch } = validateGroupDisplayConfig(input);
    const targets: { requestedId: string; device: DisplayDevice }[] = [];
    for (const requestedId of deviceIds) {
      const result = await db.query<DisplayDevice>(displayDeviceQuery + ' AND d.home_id::text=$4', [requestedId, userId, true, homeId]);
      if (result.rows.length !== 1) throw new SwitchDisplayConfigError('One or more devices are unavailable or outside your control in this home.', 404);
      targets.push({ requestedId, device: requireDisplayDevice(result.rows[0]) });
    }
    if (new Set(targets.map(target => target.device.id)).size !== targets.length) throw new SwitchDisplayConfigError('The same device cannot be selected more than once.', 400);
    // Leave pool capacity for telemetry, sessions and permission checks while up
    // to four independent device transactions await broker acknowledgements.
    const update = async ({ requestedId, device }: typeof targets[number]) => {
      try {
        const result = await this.updateDeviceDisplayConfig(device.id, patch, userId, homeId);
        return { ...result, requestedId, success: true as const, persisted: true, brokerAccepted: true };
      } catch (error) {
        return { requestedId, deviceId: device.device_id, deviceRecordId: device.id, success: false as const,
          delivery: error instanceof SwitchDisplayConfigError ? error.delivery : 'not_sent' as const,
          hardwareConfirmed: false as const, persisted: false, brokerAccepted: error instanceof SwitchDisplayConfigError && error.brokerAccepted,
          error: error instanceof SwitchDisplayConfigError ? error.message : 'Could not send or save LED settings. Reload before retrying.' };
      }
    };
    const results: Awaited<ReturnType<typeof update>>[] = new Array(targets.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, async () => {
      while (next < targets.length) {
        const index = next++;
        results[index] = await update(targets[index]);
      }
    }));
    const accepted = results.filter(result => result.success).length;
    return { scope: 'home' as const, homeId, results, accepted, failed: results.length - accepted };
  }

  private async requireLegacyDisplayChannel(identifier: string, channel: number, userId: string) {
    validateDisplayChannel(channel);
    const result = await db.query<DisplayDevice>(displayDeviceQuery, [identifier, userId, false]);
    const device = requireDisplayDevice(result.rows[0]);
    if (!getRelayControl(device.model_code, channel, device.endpoints)) throw new SwitchDisplayConfigError('Switch not found.', 404);
    return device.id;
  }

  /** Compatibility URL only: every switch reads or changes the same whole-device config. */
  public async getSwitchDisplayConfig(identifier: string, channel: number, userId: string) {
    const id = await this.requireLegacyDisplayChannel(identifier, channel, userId);
    return { ...await this.getDeviceDisplayConfig(id, userId), channel };
  }
  public async updateSwitchDisplayConfig(identifier: string, channel: number, input: unknown, userId: string) {
    const id = await this.requireLegacyDisplayChannel(identifier, channel, userId);
    return { ...await this.updateDeviceDisplayConfig(id, input, userId), channel };
  }

  /** Publishes a relay command; firmware telemetry confirms the resulting state. */
  public async controlSwitch(
    identifier: string,
    channel: number,
    action: 'on' | 'off' | 'toggle',
    runId?: string,
    actorId?: string,
    beforePublish?: () => void,
    queryable: Pick<PoolClient, 'query'> = db
  ): Promise<{
    deviceId: string;
    deviceRecordId: string;
    channel: number;
    state: boolean;
    switches: Record<string, boolean>;
    delivery: 'broker_accepted';
    hardwareConfirmed: false;
    historySaved: boolean;
  }> {
    if (!Number.isInteger(channel) || channel < 1 || !['on', 'off', 'toggle'].includes(action)) {
      throw new SwitchCommandError('INVALID_ACTION', 'not_sent', 'Invalid switch command');
    }
    // 1. Resolve the control channel from the registered device capabilities.
    const devRes = await queryable.query(
      `SELECT d.id,d.device_id,d.model_code,d.switches,d.is_online,d.last_seen_at,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('endpoint_index',e.endpoint_index,'endpoint_type',e.endpoint_type)) FROM device_endpoints e WHERE e.device_id=d.device_id),'[]'::jsonb) AS endpoints
       FROM devices d WHERE (d.id::text=$1 OR d.device_id=$1) LIMIT 1`,
      [identifier]
    ).catch(() => { throw new SwitchCommandError('DATABASE_UNAVAILABLE', 'not_sent', 'The command could not be prepared. Please try again.'); });
    if (devRes.rows.length === 0) {
      throw new SwitchCommandError('DEVICE_UNAVAILABLE', 'not_sent', 'Device or switch is unavailable in this location.');
    }

    const device = devRes.rows[0];
    if (device.model_code === 'GATE' && (this.gatePulses.isActive(device.device_id) || emqxService.isGatePulsePending(device.device_id))) {
      throw new GatePulseError('The previous gate pulse must finish before another command.', 409);
    }
    if (!getRelayControl(device.model_code, channel, device.endpoints)) throw new SwitchCommandError('DEVICE_UNAVAILABLE', 'not_sent', 'This model does not support that switch command.');
    const seenAt = device.last_seen_at ? new Date(device.last_seen_at).getTime() : NaN;
    const now = Date.now();
    const isOnline = device.is_online && Number.isFinite(seenAt) && seenAt >= now - 12000 && seenAt <= now + 5000;
    const deviceId = device.device_id;
    const currentSwitches = (device.switches as Record<string, boolean>) || {};
    const currentVal = Boolean(currentSwitches[String(channel)]);

    // Determine target boolean state
    let targetState = false;
    if (action === 'on') targetState = true;
    else if (action === 'off') targetState = false;
    else targetState = !currentVal;

    // 2. Publish to EMQX MQTT using official hardware specification
    const { rows } = await queryable.query(
      'INSERT INTO device_activity (device_id, run_id, channel, target) VALUES ($1, $2, $3, $4) RETURNING id',
      [device.id, runId ?? null, channel, targetState]
    ).catch(() => { throw new SwitchCommandError('DATABASE_UNAVAILABLE', 'not_sent', 'The command could not be prepared. Please try again.'); });
    try {
      if (!isOnline) throw new Error('Device offline');
      if (actorId) {
        const allowed = await findOwnedDevice(actorId,device.id,true,true,queryable)
          .catch(() => { throw new SwitchCommandError('DATABASE_UNAVAILABLE','not_sent','Device access could not be checked before publication.'); });
        if (!allowed) throw new SwitchCommandError('DEVICE_UNAVAILABLE','not_sent','Device control access is no longer available.');
      }
      beforePublish?.();
      await emqxService.sendSwitchCommand(deviceId, channel, targetState);
    } catch (error) {
      const delivery = error instanceof SwitchCommandError ? error.delivery : !isOnline ? 'not_sent' : error instanceof SwitchPublishError ? error.delivery : 'unconfirmed';
      const code = error instanceof SwitchCommandError ? error.code : !isOnline ? 'DEVICE_OFFLINE' : delivery === 'not_sent' ? 'BROKER_UNAVAILABLE' : 'COMMAND_UNCONFIRMED';
      const reason = error instanceof SwitchCommandError ? error.message : !isOnline ? 'Device offline' : delivery === 'not_sent' ? 'The broker is unavailable. No command was sent.' : 'The broker did not confirm the command. It may still reach the device.';
      try { await queryable.query('UPDATE device_activity SET status=$3,failure=$2 WHERE id=$1', [rows[0].id, reason, delivery === 'unconfirmed' ? 'unconfirmed' : 'failed']); } catch { /* preserve delivery uncertainty even if audit storage fails */ }
      throw new SwitchCommandError(code, delivery, reason);
    }
    let historySaved = true;
    try { await queryable.query("UPDATE device_activity SET status = 'sent' WHERE id = $1", [rows[0].id]); } catch { historySaved = false; }

    // Confirmed state comes from firmware telemetry. This response describes the requested command.
    const updatedSwitches = { ...currentSwitches };

    return {
      deviceId,
      deviceRecordId: device.id,
      channel,
      state: targetState,
      switches: updatedSwitches,
      delivery: 'broker_accepted',
      hardwareConfirmed: false,
      historySaved,
    };
  }

  /**
   * Updates switch names and icons across PostgreSQL and broadcasts to all clients
   */
  public async updateSwitchConfigs(
    deviceId: string,
    configs: Array<{ index: number; name: string; iconPath?: string }>
  ): Promise<any> {
    const client = await db.connect();
    let hardwareId = '';
    try {
      await client.query('BEGIN'); await client.query("SET LOCAL lock_timeout='3s'");
      const result = await client.query(`SELECT d.id,d.device_id,d.model_code,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('endpoint_index',e.endpoint_index,'endpoint_type',e.endpoint_type)) FROM device_endpoints e WHERE e.device_id=d.device_id),'[]'::jsonb) AS endpoints
        FROM devices d WHERE d.id::text=$1 OR d.device_id=$1 FOR UPDATE OF d`, [deviceId]);
      const device = result.rows[0];
      if (!device) throw new DeviceCommandError('Device not found.', 404, 'DEVICE_UNAVAILABLE');
      hardwareId = device.device_id;
      if (!Array.isArray(configs) || configs.length > 12) throw new DeviceCommandError('Provide valid switch names and icons.', 400, 'INVALID_ACTION');
      const seen = new Set<number>();
      for (const item of configs) {
        const control = item && getRelayControl(device.model_code, item.index + 1, device.endpoints);
        if (!item || !Number.isInteger(item.index) || item.index < 0 || seen.has(item.index) || !control || typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(item.name) ||
          (item.iconPath !== undefined && (typeof item.iconPath !== 'string' || item.iconPath.length > 2048 || item.iconPath.includes('\0')))) throw new DeviceCommandError('Choose a registered switch with a valid name and icon.', 400, 'INVALID_ACTION');
        seen.add(item.index);
        await client.query(`UPDATE device_endpoints SET name=$1,icon=CASE WHEN $2::boolean THEN $3 ELSE icon END
          WHERE device_id=$4 AND endpoint_index=$5 AND endpoint_type='RELAY'`, [item.name.trim(), item.iconPath !== undefined, item.iconPath || null, hardwareId, control.endpointIndex]);
      }
      await client.query('UPDATE devices SET switch_configs=$1::jsonb,updated_at=clock_timestamp() WHERE id=$2', [JSON.stringify(configs), device.id]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally { client.release(); }
    socketManager.broadcastDeviceUpdate(hardwareId, { deviceId: hardwareId, switchConfigs: configs });
    return { deviceId: hardwareId, switchConfigs: configs };
  }
}

export const deviceService = new DeviceService();
