import type { RoutineAction } from '../services/routine';

type DraftDevice = { id: string; device_id?: string; custom_name: string };
export function matchesRoutineDraftAction(action: RoutineAction, device: DraftDevice, channel: number) {
  return action.channel === channel && (action.deviceId === device.id || !!device.device_id && action.deviceId === device.device_id);
}

/** Legacy hardware IDs and database IDs refer to the same physical channel. */
export function updateRoutineDraftAction(actions: RoutineAction[], device: DraftDevice, channel: number, switchName: string, value: 'skip' | 'on' | 'off'): RoutineAction[] {
  const retained = actions.filter(action => !matchesRoutineDraftAction(action, device, channel));
  return value === 'skip' ? retained : [...retained, { deviceId: device.id, deviceName: device.custom_name, channel, switchName, targetState: value === 'on' }];
}
