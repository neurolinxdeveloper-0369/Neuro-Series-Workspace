import { getDeviceModel } from '../../server/src/config/device-models.ts';

/** Read only the setup network identity; QR Wi-Fi passwords never enter home Wi-Fi fields. */
export function setupNetworkFromInput(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 2048) return null;
  let value = input.trim();
  if (/^WIFI:/i.test(value)) {
    const match = value.match(/(?:^WIFI:|;)S:([^;]+)/i);
    if (!match) return null;
    value = match[1].trim();
  } else if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value);
      value = typeof parsed?.ssid === 'string' ? parsed.ssid.trim()
        : typeof parsed?.device_id === 'string' ? parsed.device_id.trim()
        : typeof parsed?.modelCode === 'string' && typeof parsed?.mac4 === 'string' ? `NEURO-${parsed.modelCode}-${parsed.mac4}` : '';
    } catch { return null; }
  } else if (/^https:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.origin !== 'https://neurolinx.in' || url.username || url.password) return null;
      const keys = ['ssid','device_id'].filter(key => url.searchParams.has(key));
      if (keys.length !== 1 || url.searchParams.getAll(keys[0]).length !== 1) return null;
      value = url.searchParams.get(keys[0])!.trim();
    } catch { return null; }
  }
  const match = value.match(/^(?:NEURO[-_](?:BLE[-_])?)?([A-Z0-9]+)[-_]([A-F0-9]{4})$/i);
  return match && getDeviceModel(match[1].toUpperCase()) ? value : null;
}
