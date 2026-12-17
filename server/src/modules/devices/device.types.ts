import type { WaterTankConfig, WaterLevels } from '../../config/water-tank.js';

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

export interface DeviceRecord {
  id: string;
  home_id: string;
  room_id: string | null;
  device_id: string; // e.g. 'nt8k-BC88-TP8'
  mac_4: string;
  model_code: string;
  custom_name: string;
  icon?: string | null;
  wifi_ssid: string;
  rssi?: number | null;
  ip_address?: string | null;
  firmware_version?: string | null;
  switches?: Record<string, boolean>;
  switches_reported_at?: string | null;
  switch_reported_at?: Record<string, string>;
  switch_configs?: Array<{ index: number; name: string; iconPath?: string }>;
  display_config?: DeviceDisplayConfig;
  water_tank_config?: WaterTankConfig | null;
  water_levels?: WaterLevels;
  water_level_reported_at?: Record<string, string>;
  is_online: boolean;
  last_seen_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeviceDisplayConfig {
  color_on: string;
  color_off: string;
  brightness: number;
}
export type DeviceDisplayConfigPatch = Partial<DeviceDisplayConfig>;
/** Compatibility metadata. Appearance now applies to the entire device. */
export type SwitchDisplayConfig = DeviceDisplayConfig;
export type SwitchDisplayConfigPatch = DeviceDisplayConfigPatch;

export interface DeviceEndpointRecord {
  id: string;
  device_id: string;
  endpoint_index: number;
  name: string;
  icon?: string | null;
  endpoint_type: 'RELAY' | 'PHASE' | 'SENSOR';
  state: Record<string, unknown>;
  is_favorite: boolean;
  display_config: SwitchDisplayConfig;
  created_at: string;
}

export interface ProvisionDeviceDTO {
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
