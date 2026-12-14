export type WifiSignalLevel = 'strong' | 'medium' | 'weak' | 'unknown';

export interface WifiSignal {
  level: WifiSignalLevel;
  rssi: number | null;
}

/** Negative dBm values only: absent telemetry and firmware sentinel values are
 * not a measured signal. The range accommodates ESP RSSI down to -127 dBm. */
export function getWifiSignal(value: unknown): WifiSignal {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < -127 || value > -1) {
    return { level: 'unknown', rssi: null };
  }
  return { level: value >= -60 ? 'strong' : value >= -70 ? 'medium' : 'weak', rssi: value };
}
