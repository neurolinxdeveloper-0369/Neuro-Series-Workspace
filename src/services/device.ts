import { api, CLIENT_CONNECTIONS } from './api';
import { Capacitor } from '@capacitor/core';
import { ProvisioningFailure } from './provisioningFlow';
import { pairingMatchesEnvironment } from '../utils/connectionEnvironment';
import { parseWaterTankConfig, type WaterTankConfig, type WaterLevels } from '../../server/src/config/water-tank';
import { HARDWARE_ICONS } from '../utils/icons';

export type WaterTankConfigResult = CommandReceipt & { config: WaterTankConfig; deviceRecordId: string };

export interface DeviceDisplayConfig {
  color_on: string;
  color_off: string;
  brightness: number;
}

export type DeviceDisplayConfigPatch = Partial<DeviceDisplayConfig>;
export type SwitchDisplayConfig = DeviceDisplayConfig;
export type SwitchDisplayConfigPatch = DeviceDisplayConfigPatch;

export const DEFAULT_SWITCH_DISPLAY_CONFIG: Readonly<SwitchDisplayConfig> = {
  color_on: '#33B5E5',
  color_off: '#FFFFFF',
  brightness: 100,
};

export interface DeviceDisplayConfigResult {
  success: true;
  scope: 'device';
  deviceId: string;
  deviceRecordId: string;
  config: DeviceDisplayConfig;
  delivery: 'broker_accepted';
  hardwareConfirmed: false;
}
export type SwitchDisplayConfigResult = DeviceDisplayConfigResult;

export interface HomeDisplayConfigInput {
  deviceIds: string[];
  brightness?: number;
  colorOn?: string;
  colorOff?: string;
}
export interface HomeDisplayConfigDeviceResult {
  requestedId: string;
  deviceId: string;
  deviceRecordId: string;
  success: boolean;
  config?: DeviceDisplayConfig;
  delivery: 'broker_accepted' | 'unconfirmed' | 'not_sent';
  hardwareConfirmed: false;
  error?: string;
}
export interface HomeDisplayConfigResult {
  success: true;
  scope: 'home';
  homeId: string;
  results: HomeDisplayConfigDeviceResult[];
  accepted: number;
  failed: number;
}

export interface CommandReceipt {
  success: true;
  deviceId: string;
  delivery: 'broker_accepted';
  hardwareConfirmed: false;
}
export interface SwitchCommandReceipt extends CommandReceipt {
  channel: number;
  state: boolean;
  /** Last reported switches, never proof of this command's physical completion. */
  switches: Record<string, boolean>;
}
const recordValue = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
function validateReceipt(value: unknown, id: string): asserts value is CommandReceipt {
  const result = recordValue(value);
  if (result?.success !== true || !nonEmpty(result.deviceId) || !(result.deviceId === id || result.deviceRecordId === id) || result.delivery !== 'broker_accepted' || result.hardwareConfirmed !== false) throw new Error('Command acceptance is unavailable. Check device state before retrying.');
}
function validDisplayConfig(value: unknown): value is DeviceDisplayConfig {
  const config = recordValue(value);
  return !!config && typeof config.color_on === 'string' && /^#[0-9a-f]{6}$/i.test(config.color_on) && typeof config.color_off === 'string' && /^#[0-9a-f]{6}$/i.test(config.color_off) && Number.isInteger(config.brightness) && Number(config.brightness) >= 0 && Number(config.brightness) <= 100;
}
function validateDisplayResult(value: unknown, id: string): asserts value is DeviceDisplayConfigResult {
  const result = recordValue(value);
  if (result?.success !== true || result.scope !== 'device' || !nonEmpty(result.deviceId) || !nonEmpty(result.deviceRecordId) || !(result.deviceId === id || result.deviceRecordId === id) || !validDisplayConfig(result.config)) throw new Error('The server did not confirm this device’s saved LED appearance. Reload before sending changes.');
}
function validateDisplayPatch(patch: DeviceDisplayConfigPatch) {
  const values = recordValue(patch);
  if (!values || !Object.keys(values).length || Object.keys(values).some(key => !['color_on', 'color_off', 'brightness'].includes(key)) || !validDisplayConfig({ ...DEFAULT_SWITCH_DISPLAY_CONFIG, ...values })) throw new Error('Choose valid colors and a brightness from 0 to 100.');
}

export interface DeviceReading {
  channel: number;
  value: number | boolean;
  unit?: string;
  reportedAt?: string;
}

export interface DeviceEndpoint {
  id: string;
  endpoint_index: number;
  name: string;
  endpoint_type: 'RELAY' | 'SENSOR' | 'PHASE';
  display_config?: SwitchDisplayConfig;
  state?: { reading?: DeviceReading };
}

export interface Device {
  can_control?: boolean;
  id: string;
  home_id: string;
  room_id: string | null;
  model_code: string;
  mac_4: string;
  custom_name: string;
  icon?: string;
  device_id: string;
  ip_address?: string;
  firmware_version?: string;
  is_online?: boolean;
  switches?: Record<string, boolean>;
  /** Timestamp of actual switch/relay telemetry; heartbeat time is separate. */
  switches_reported_at?: string | null;
  switch_reported_at?: Record<string, string>;
  switch_configs?: Array<{ index: number; name: string; iconPath?: string }>;
  endpoints?: DeviceEndpoint[];
  display_config?: DeviceDisplayConfig;
  water_tank_config?: WaterTankConfig | null;
  water_config_id?: string | null;
  water_levels?: WaterLevels;
  water_level_reported_at?: Record<string, string>;
  last_seen_at?: string;
  voltage?: number;
  current?: number;
  power?: number;
  apparent_power?: number;
  reactive_power?: number;
  power_factor?: number;
  frequency?: number;
  energy_kwh?: number;
  energy_wh?: number;
  relay?: boolean;
  rssi?: number;
  trip_reason?: string;
  alerts?: {
    message?: string;
    over_current?: boolean;
    under_voltage?: boolean;
    over_voltage?: boolean;
    low_pf?: boolean;
    freq_error?: boolean;
    reverse_power?: boolean;
  };
  energy_data?: any;
  created_at?: string;
  updated_at?: string;
}

export interface SmartDevice {
  id: string;
  name: string;
  room: string;
  type: 'switch' | 'light' | 'thermostat' | 'fan' | 'sensor';
  state: {
    power?: boolean;
    brightness?: number;
    colorTemperature?: number;
    targetTemperature?: number;
    currentTemperature?: number;
    humidity?: number;
    speed?: number;
    online?: boolean;
    [key: string]: unknown;
  };
  lastSeen?: string;
}

/** Canonical registration fields returned after a device rename or room move. */
export type ManagedDevice = Pick<Device, 'id' | 'device_id' | 'home_id' | 'room_id' | 'custom_name'> & Partial<Device>;
export interface DeviceRemovalResult {
  success: true;
  deleted: { kind: 'device'; id: string; deviceId: string; homeId: string };
  impact?: { devicesDeleted: number; routinesDisabled?: number; [key: string]: number | undefined };
}

export interface ProvisionInput {
  deviceId?: string;
  homeId: string;
  roomId?: string | null;
  modelCode: string;
  mac4: string;
  customName: string;
  icon?: string;
  wifiSsid: string;
  wifiPassword?: string;
  firmwareVersion?: string;
  ipAddress?: string;
  waterTankConfig?: WaterTankConfig;
}

export interface ProvisionResult {
  verificationFrom: string;
  success: boolean;
  deviceId: string;
  device: Device;
  endpoints: DeviceEndpoint[];
}

export interface PairingConfig {
  mqttHost: string;
  mqttPort: number;
  mqttUsername: string;
  mqttPassword: string;
  environment?: string;
  apiBaseUrl?: string;
}

export const deviceApi = {
  getPairingConfig: async (homeId: string): Promise<PairingConfig> => {
    const path = `/devices/home/${encodeURIComponent(homeId)}/pairing-config`;
    const config = await api.get<PairingConfig>(path);
    if (!config || typeof config.mqttHost !== 'string' || !config.mqttHost.trim() || !Number.isInteger(config.mqttPort) || config.mqttPort < 1 || config.mqttPort > 65535 || typeof config.mqttUsername !== 'string' || !config.mqttUsername || typeof config.mqttPassword !== 'string' || !config.mqttPassword) throw new ProvisioningFailure('setup-not-configured', 'stop');
    if (!pairingMatchesEnvironment(config, CLIENT_CONNECTIONS)) throw new ProvisioningFailure('setup-not-configured', 'stop');
    return config;
  },

  getDevices: async (): Promise<SmartDevice[]> => {
    const res = await api.get<{ success: boolean; devices: SmartDevice[] }>('/devices');
    if (res.success !== true || !Array.isArray(res.devices)) throw new Error('Could not load devices. Refresh and try again.');
    return res.devices;
  },

  getDevicesByHome: async (homeId: string, options: { signal?: AbortSignal } = {}): Promise<ManagedDevice[]> => {
    const res = await api.get<{ success: boolean; devices: ManagedDevice[] }>(`/devices/home/${encodeURIComponent(homeId)}`, options);
    if (res.success !== true || !Array.isArray(res.devices) || res.devices.some(device => !device || typeof device.id !== 'string' || typeof device.device_id !== 'string' || device.home_id !== homeId || typeof device.custom_name !== 'string' || !(device.room_id === null || typeof device.room_id === 'string'))) throw new Error('Could not load devices. Refresh and try again.');
    return res.devices;
  },

  provisionDevice: async (input: ProvisionInput): Promise<ProvisionResult> => {
    if (!Capacitor.isNativePlatform()) {
      throw new Error('Use the installed Neuro Touch app to add devices.');
    }
    if (input.waterTankConfig !== undefined && (input.modelCode.toUpperCase() !== 'TNK' || !parseWaterTankConfig(input.waterTankConfig))) {
      throw new Error('Choose valid TNK tank and sump heights before continuing.');
    }
    const res = await api.post<ProvisionResult>('/devices/provision', input);
    if (res.success !== true || typeof res.deviceId !== 'string' || (input.deviceId && res.deviceId !== input.deviceId) || !res.device || typeof res.device.id !== 'string' || res.device.device_id !== res.deviceId || res.device.home_id !== input.homeId || res.device.model_code !== input.modelCode.toUpperCase() || !Array.isArray(res.endpoints) || typeof res.verificationFrom !== 'string' || !Number.isFinite(Date.parse(res.verificationFrom))) {
      throw new ProvisioningFailure('invalid-response', 'stop');
    }
    if (input.waterTankConfig && JSON.stringify(parseWaterTankConfig(res.device.water_tank_config)) !== JSON.stringify(parseWaterTankConfig(input.waterTankConfig))) {
      throw new ProvisioningFailure('invalid-response', 'stop');
    }
    return res;
  },

  updateWaterTankConfig: async (id: string, config: WaterTankConfig): Promise<WaterTankConfigResult> => {
    const valid = parseWaterTankConfig(config);
    if (!valid) throw new Error('Choose valid tank and sump names and heights before sending.');
    const result = await api.post<WaterTankConfigResult>(`/devices/${encodeURIComponent(id)}/water-tank-config`, { config: valid });
    validateReceipt(result, id);
    const saved = parseWaterTankConfig(result.config);
    if (!saved || !nonEmpty(result.deviceRecordId) || JSON.stringify(saved) !== JSON.stringify(valid)) {
      throw new Error('The server did not confirm these tank settings. Refresh before sending again.');
    }
    return { ...result, config: saved };
  },

  requestWaterLevels: async (id: string): Promise<CommandReceipt> => {
    const result = await api.post<CommandReceipt>(`/devices/${encodeURIComponent(id)}/water-levels/request`, {});
    validateReceipt(result, id);
    return result;
  },

  getPairingStatus: async (id: string, after: string): Promise<{ online: boolean; lastSeenAt: string | null }> => {
    const path = `/devices/${encodeURIComponent(id)}/pairing-status?after=${encodeURIComponent(after)}`;
    return api.get<{ online: boolean; lastSeenAt: string | null }>(path, { timeoutMs: 2500 });
  },

  updateDetails: async (id: string, name: string, roomId: string | null, icon?: string): Promise<ManagedDevice> => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80 || /[\u0000-\u001f\u007f]/.test(trimmed)) throw new Error('Enter a device name of up to 80 characters.');
    if (icon !== undefined && icon !== '' && !HARDWARE_ICONS.includes(icon)) throw new Error('Choose a device icon from the list.');
    const result = await api.patch<{ success: boolean; device: ManagedDevice }>(
      `/devices/${encodeURIComponent(id)}`, { name: trimmed, roomId, ...(icon !== undefined ? { icon } : {}) }
    );
    if (result.success !== true || !result.device || !(result.device.id === id || result.device.device_id === id) || typeof result.device.id !== 'string' || typeof result.device.device_id !== 'string' || typeof result.device.home_id !== 'string' || typeof result.device.custom_name !== 'string' || !(result.device.room_id === null || typeof result.device.room_id === 'string')) throw new Error('The server did not confirm the updated device. Refresh and try again.');
    if (icon !== undefined && (result.device.icon ?? '') !== icon) throw new Error('The server did not confirm the device icon. Save again.');
    return result.device;
  },

  removeDevice: async (id: string): Promise<DeviceRemovalResult> => {
    const result = await api.del<DeviceRemovalResult>(`/devices/${encodeURIComponent(id)}`);
    if (result.success !== true || result.deleted?.kind !== 'device' || !(result.deleted.id === id || result.deleted.deviceId === id)) throw new Error('The server did not confirm device deletion. Refresh before trying again.');
    return result;
  },

  pulseGate: async (id: string): Promise<CommandReceipt & { pulseMs: number }> => {
    const result = await api.post<CommandReceipt & { pulseMs: number }>(`/devices/${encodeURIComponent(id)}/action`, { channel: 1, action: 'pulse' });
    validateReceipt(result, id);
    if (result.pulseMs !== 1500) throw new Error('Gate pulse acceptance is unavailable. Check the gate before retrying.');
    return result;
  },

  controlSwitch: async (id: string, channel: number, action: 'on' | 'off' | 'toggle'): Promise<SwitchCommandReceipt> => {
    if (!Number.isInteger(channel) || channel < 1 || channel > 12 || !['on', 'off', 'toggle'].includes(action)) throw new Error('Choose a supported switch action.');
    const result = await api.post<SwitchCommandReceipt>(`/devices/${encodeURIComponent(id)}/action`, { channel, action });
    validateReceipt(result, id);
    if (result.channel !== channel || typeof result.state !== 'boolean' || (action !== 'toggle' && result.state !== (action === 'on')) || !recordValue(result.switches) || Object.values(result.switches).some(value => typeof value !== 'boolean')) throw new Error('Switch command acceptance is unavailable. Check device state before retrying.');
    return result;
  },

  updateSwitchConfigs: async (id: string, configs: Array<{ index: number; name: string; iconPath?: string }>): Promise<{
    success: boolean;
    deviceId: string;
    switchConfigs: Array<{ index: number; name: string; iconPath?: string }>;
  }> => {
    return api.put<{
      success: boolean;
      deviceId: string;
      switchConfigs: Array<{ index: number; name: string; iconPath?: string }>;
    }>(`/devices/${id}/switches/config`, { configs });
  },

  getDeviceDisplayConfig: async (id: string): Promise<DeviceDisplayConfig> => {
    const result = await api.get<DeviceDisplayConfigResult>(`/devices/${encodeURIComponent(id)}/display-config`);
    validateDisplayResult(result, id);
    return result.config;
  },

  updateDeviceDisplayConfig: async (id: string, patch: DeviceDisplayConfigPatch): Promise<DeviceDisplayConfigResult> => {
    validateDisplayPatch(patch);
    const result = await api.patch<DeviceDisplayConfigResult>(`/devices/${encodeURIComponent(id)}/display-config`, patch);
    validateDisplayResult(result, id); validateReceipt(result, id);
    if (Object.entries(patch).some(([key, value]) => result.config[key as keyof DeviceDisplayConfig].toString().toUpperCase() !== String(value).toUpperCase())) throw new Error('The server did not confirm the requested LED appearance. Reload before retrying.');
    return result;
  },

  updateHomeDisplayConfig: async (homeId: string, input: HomeDisplayConfigInput): Promise<HomeDisplayConfigResult> => {
    const values = recordValue(input);
    if (!nonEmpty(homeId) || !values || Object.keys(values).some(key => !['deviceIds', 'colorOn', 'colorOff', 'brightness'].includes(key))
      || !Array.isArray(input.deviceIds) || input.deviceIds.length < 1 || input.deviceIds.length > 20
      || input.deviceIds.some(id => !nonEmpty(id) || id !== id.trim() || id.length > 64 || /[\u0000-\u001f\u007f]/.test(id))
      || new Set(input.deviceIds).size !== input.deviceIds.length) throw new Error('Choose between 1 and 20 different devices in this home.');
    const patch: DeviceDisplayConfigPatch = {};
    if (Object.hasOwn(input, 'colorOn')) patch.color_on = input.colorOn;
    if (Object.hasOwn(input, 'colorOff')) patch.color_off = input.colorOff;
    if (Object.hasOwn(input, 'brightness')) patch.brightness = input.brightness;
    validateDisplayPatch(patch);
    const result = await api.post<HomeDisplayConfigResult>(`/v1/homes/${encodeURIComponent(homeId)}/devices/config`, input, { timeoutMs: 60000 });
    const invalid = () => new Error('The server did not confirm all requested device LED results. Reload saved settings before retrying.');
    if (result?.success !== true || result.scope !== 'home' || result.homeId !== homeId || !Array.isArray(result.results)
      || result.results.length !== input.deviceIds.length) throw invalid();
    const seen = new Set<string>(), canonical = new Set<string>();
    for (const item of result.results) {
      if (!item || !input.deviceIds.includes(item.requestedId) || seen.has(item.requestedId)
        || !nonEmpty(item.deviceId) || !nonEmpty(item.deviceRecordId) || canonical.has(item.deviceRecordId)
        || !(item.requestedId === item.deviceId || item.requestedId === item.deviceRecordId)
        || item.hardwareConfirmed !== false || typeof item.success !== 'boolean') throw invalid();
      seen.add(item.requestedId); canonical.add(item.deviceRecordId);
      if (item.success) {
        if (item.delivery !== 'broker_accepted' || !validDisplayConfig(item.config)
          || Object.entries(patch).some(([key, value]) => String(item.config![key as keyof DeviceDisplayConfig]).toUpperCase() !== String(value).toUpperCase())) throw invalid();
      } else if (!['not_sent', 'unconfirmed'].includes(item.delivery) || !nonEmpty(item.error)) throw invalid();
    }
    const accepted = result.results.filter(item => item.success).length;
    if (result.accepted !== accepted || result.failed !== result.results.length - accepted) throw invalid();
    return result;
  },

  resetEnergy: async (id: string): Promise<CommandReceipt> => {
    const result = await api.post<CommandReceipt>(`/devices/${encodeURIComponent(id)}/reset-energy`, {});
    validateReceipt(result, id);
    return result;
  },
};
