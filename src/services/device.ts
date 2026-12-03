import { api } from './api';
import { Capacitor } from '@capacitor/core';
import { ProvisioningFailure } from './provisioningFlow';

export interface SwitchDisplayConfig {
  color_on: string;
  color_off: string;
  brightness: number;
}

export type SwitchDisplayConfigPatch = Partial<SwitchDisplayConfig>;

export const DEFAULT_SWITCH_DISPLAY_CONFIG: Readonly<SwitchDisplayConfig> = {
  color_on: '#33B5E5',
  color_off: '#FFFFFF',
  brightness: 100,
};

export interface SwitchDisplayConfigResult {
  success: boolean;
  channel: number;
  config: SwitchDisplayConfig;
  delivery: 'broker_accepted';
  hardwareConfirmed: false;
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
  switch_configs?: Array<{ index: number; name: string; iconPath?: string }>;
  endpoints?: DeviceEndpoint[];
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
}

export const deviceApi = {
  getPairingConfig: async (homeId: string): Promise<PairingConfig> => {
    const path = `/devices/home/${encodeURIComponent(homeId)}/pairing-config`;
    const config = await api.get<PairingConfig>(path);
    if (!config || typeof config.mqttHost !== 'string' || !config.mqttHost.trim() || !Number.isInteger(config.mqttPort) || config.mqttPort < 1 || config.mqttPort > 65535 || typeof config.mqttUsername !== 'string' || !config.mqttUsername || typeof config.mqttPassword !== 'string' || !config.mqttPassword) throw new ProvisioningFailure('setup-not-configured', 'stop');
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
    const res = await api.post<ProvisionResult>('/devices/provision', input);
    if (res.success !== true || typeof res.deviceId !== 'string' || (input.deviceId && res.deviceId !== input.deviceId) || !res.device || typeof res.device.id !== 'string' || res.device.device_id !== res.deviceId || res.device.home_id !== input.homeId || res.device.model_code !== input.modelCode.toUpperCase() || !Array.isArray(res.endpoints) || typeof res.verificationFrom !== 'string' || !Number.isFinite(Date.parse(res.verificationFrom))) {
      throw new ProvisioningFailure('invalid-response', 'stop');
    }
    return res;
  },

  getPairingStatus: async (id: string, after: string): Promise<{ online: boolean; lastSeenAt: string | null }> => {
    const path = `/devices/${encodeURIComponent(id)}/pairing-status?after=${encodeURIComponent(after)}`;
    return api.get<{ online: boolean; lastSeenAt: string | null }>(path, { timeoutMs: 2500 });
  },

  updateDetails: async (id: string, name: string, roomId: string | null): Promise<ManagedDevice> => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80 || /[\u0000-\u001f\u007f]/.test(trimmed)) throw new Error('Enter a device name of up to 80 characters.');
    const result = await api.patch<{ success: boolean; device: ManagedDevice }>(
      `/devices/${encodeURIComponent(id)}`, { name: trimmed, roomId }
    );
    if (result.success !== true || !result.device || !(result.device.id === id || result.device.device_id === id) || typeof result.device.id !== 'string' || typeof result.device.device_id !== 'string' || typeof result.device.home_id !== 'string' || typeof result.device.custom_name !== 'string' || !(result.device.room_id === null || typeof result.device.room_id === 'string')) throw new Error('The server did not confirm the updated device. Refresh and try again.');
    return result.device;
  },

  removeDevice: async (id: string): Promise<DeviceRemovalResult> => {
    const result = await api.del<DeviceRemovalResult>(`/devices/${encodeURIComponent(id)}`);
    if (result.success !== true || result.deleted?.kind !== 'device' || !(result.deleted.id === id || result.deleted.deviceId === id)) throw new Error('The server did not confirm device deletion. Refresh before trying again.');
    return result;
  },

  pulseGate: async (id: string): Promise<{ success: boolean; pulseMs: number; delivery: 'broker_accepted'; hardwareConfirmed: false }> => {
    return api.post(`/devices/${encodeURIComponent(id)}/action`, { channel: 1, action: 'pulse' });
  },

  controlSwitch: async (id: string, channel: number, action: 'on' | 'off' | 'toggle'): Promise<{
    success: boolean;
    deviceId: string;
    channel: number;
    state: boolean;
    switches: Record<string, boolean>;
  }> => {
    return api.post<{
      success: boolean;
      deviceId: string;
      channel: number;
      state: boolean;
      switches: Record<string, boolean>;
    }>(`/devices/${id}/action`, { channel, action });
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

  getSwitchDisplayConfig: async (id: string, channel: number): Promise<SwitchDisplayConfig> => {
    const result = await api.get<{ success: boolean; channel: number; config: SwitchDisplayConfig }>(
      `/devices/${encodeURIComponent(id)}/switches/${channel}/display-config`
    );
    if (!result.success || !result.config) throw new Error('Could not load the switch colors and brightness.');
    return result.config;
  },

  updateSwitchDisplayConfig: async (id: string, channel: number, patch: SwitchDisplayConfigPatch): Promise<SwitchDisplayConfigResult> => {
    const result = await api.patch<SwitchDisplayConfigResult>(
      `/devices/${encodeURIComponent(id)}/switches/${channel}/display-config`, patch
    );
    if (!result.success || !result.config) throw new Error('Could not send the switch colors and brightness.');
    return result;
  },

  resetEnergy: async (id: string): Promise<{ success: boolean; message: string }> => {
    return api.post<{ success: boolean; message: string }>(`/devices/${id}/reset-energy`, {});
  },
};
