import { getControllableRelayChannels } from '../config/device-models.js';

interface ControlDevice {
  id: string;
  device_id: string;
  room_id: string | null;
  model_code: string;
  custom_name: string;
  is_online?: boolean;
  can_control?: boolean;
  endpoints?: { endpoint_type: string; endpoint_index: number }[];
}

export function getOffTargets(devices: ControlDevice[], roomId: string | null) {
  return devices.filter(device => (roomId === null || device.room_id === roomId) && device.can_control !== false)
    .flatMap(device => getControllableRelayChannels(device.model_code, device.endpoints)
      .map(control => ({ deviceId: device.device_id, deviceName: device.custom_name, channel: control.channel, online: device.is_online === true })));
}
