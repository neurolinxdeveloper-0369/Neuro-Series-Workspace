import { getControllableRelayChannels } from '../../server/src/config/device-models.ts';
import { isDeviceOnline } from './deviceFreshness.ts';
import { commandStatusLabel, connectionStatusLabel } from './commandStatus.ts';

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const text = (value: unknown, fallback: string) => typeof value === 'string' && value.trim() ? value.trim() : fallback;

/** Read-only answers use registered channels and actual readings, never guessed defaults. */
export function deviceReportSummary(query: string, deviceValues: unknown[], roomValues: unknown[], homeName: string, routineCount = 0, now = Date.now()): string | undefined {
  const q = query.toLowerCase();
  if (/\b(?:support|complaint|problem|broken|help)\b/.test(q)) return;
  const devices = deviceValues.map(row), rooms = roomValues.map(row);
  const name = (device: Row) => text(device.custom_name, text(device.name, 'Device'));
  const connection = (device: Row) => connectionStatusLabel(isDeviceOnline(device, now));
  const roomName = (device: Row) => text(rooms.find(room => room.id === device.room_id)?.name, text(device.room_name, 'Unassigned'));
  if (/rssi|wi-?fi|signal|strength/.test(q)) {
    return !devices.length ? `No devices are registered in ${homeName}.` : `Wi-Fi reports for ${homeName}:\n` + devices.map(device => {
      const rssi = typeof device.rssi === 'number' && Number.isFinite(device.rssi) && device.rssi >= -127 && device.rssi <= 0 ? `${device.rssi} dBm` : 'Unavailable';
      return `${name(device)} · ${connection(device)} · RSSI: ${rssi}${!isDeviceOnline(device, now) && rssi !== 'Unavailable' ? ' (last known)' : ''}`;
    }).join('\n');
  }
  if (/group control|room control|\bgroups?\b|all switches in/.test(q)) {
    return `Use Devices to select a room, or create a scene in Routines for group controls. Only registered, online switches with control access can receive a request. ${commandStatusLabel('sent')} means a device report is still needed. No command was sent by this answer.`;
  }
  if (/location|profile|\brooms\b/.test(q)) {
    const names = rooms.map(room => text(room.name, 'Unnamed room'));
    return `${homeName}: ${devices.length} registered device(s), ${names.length} room(s), ${routineCount} saved routine(s).\n${names.length ? 'Rooms: ' + names.join(', ') : 'No rooms are configured.'}`;
  }
  if (/total devices?|how many devices?|devices count|all devices?|^devices$/.test(q)) {
    const online = devices.filter(device => isDeviceOnline(device, now)).length;
    return `${homeName}: ${devices.length} registered device(s) · ${online} Online · ${devices.length - online} Offline.\n` + devices.map(device => `${name(device)} · ${roomName(device)} · ${connection(device)}`).join('\n');
  }
  const mentions = rooms.flatMap(room => {
    const name = text(room.name, '').toLowerCase();
    if (!name) return [];
    const found: Array<{ room: Row; start: number; end: number }> = [];
    for (let start = q.indexOf(name); start !== -1; start = q.indexOf(name, start + 1)) {
      const end = start + name.length;
      if ((!start || !/[\p{L}\p{N}]/u.test(q[start - 1])) && (end === q.length || !/[\p{L}\p{N}]/u.test(q[end]))) found.push({ room, start, end });
    }
    return found;
  });
  // A longer room name owns its contained mention (Kitchen 2 vs Kitchen).
  // Separate mentions or duplicate names must not silently choose one room.
  const matches = mentions.filter(mention => !mentions.some(other => other.start <= mention.start && other.end >= mention.end && other.end - other.start > mention.end - mention.start));
  const matchingRooms = [...new Set(matches.map(match => match.room))];
  if (matchingRooms.length > 1) return 'More than one room matches. Open Devices and choose the specific room to review its switch states.';
  const selectedRoom = matchingRooms[0];
  if (!/switch|\bliving room\b|\bbedroom\b|\bkitchen\b|what are there/.test(q) && !selectedRoom) return;
  if (!selectedRoom && /\bliving room\b|\bbedroom\b|\bkitchen\b/.test(q)) return 'No matching room is configured. Open Devices to choose one of your rooms.';
  const selected = selectedRoom ? devices.filter(device => device.room_id === selectedRoom.id) : devices;
  const lines = selected.flatMap(device => getControllableRelayChannels(device.model_code, device.endpoints).map(control => {
    const value = row(device.switches)[String(control.channel)];
    const reports = row(device.switch_reported_at), rawStamp = reports[String(control.channel)];
    const stamp = typeof rawStamp === 'string' ? Date.parse(rawStamp) : NaN;
    const known = typeof value === 'boolean';
    const fresh = known && isDeviceOnline(device, now) && Number.isFinite(stamp) && stamp <= now + 5000 && stamp >= now - 12000;
    const state = !known ? 'State unavailable' : fresh ? `${commandStatusLabel('reported')}: ${value ? 'ON' : 'OFF'}` : `Last-known ${value ? 'ON' : 'OFF'}${Number.isFinite(stamp) && stamp <= now ? '' : ' (report time unavailable)'}`;
    return `${name(device)} · Switch ${control.channel} · ${connection(device)} · ${state}`;
  }));
  return `${selectedRoom ? text(selectedRoom.name, 'Selected room') : homeName}: ${lines.length} registered switch channel(s).\n${lines.length ? lines.join('\n') : 'No supported switch channels are registered in this selection.'}\nA request receipt does not confirm the physical switch state.`;
}
