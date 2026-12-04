import type { MemberAccess, Room } from '../services/home';

export type AccessPreviewDevice = { id: string; custom_name: string; room_id?: string | null };
export const accessRoleLabel = (role: MemberAccess['role']) => role === 'view' ? 'View only' : 'View and control';
export function accessSummary(access: MemberAccess, rooms: Room[], devices: AccessPreviewDevice[]) {
  if (access.roomIds === null && access.deviceIds === null) return { summary: `${accessRoleLabel(access.role)} · All rooms and devices`, details: ['Entire home'] };
  const roomIds = new Set(access.roomIds || []), deviceIds = new Set(access.deviceIds || []);
  const roomNames = rooms.filter(room => roomIds.has(room.id)).map(room => room.name);
  const deviceNames = devices.filter(device => deviceIds.has(device.id) || device.room_id && roomIds.has(device.room_id)).map(device => device.custom_name);
  const missing = [...roomIds].some(id => !rooms.some(room => room.id === id)) || [...deviceIds].some(id => !devices.some(device => device.id === id));
  return { summary: `${accessRoleLabel(access.role)} · ${roomIds.size} rooms + ${deviceIds.size} individual devices`,
    details: [...roomNames.map(name => 'Room: ' + name), ...deviceNames.map(name => 'Device: ' + name), ...(missing ? ['Some selected records are unavailable; refresh before changing access.'] : []), ...(!roomIds.size && !deviceIds.size ? ['No rooms or devices selected.'] : [])] };
}
