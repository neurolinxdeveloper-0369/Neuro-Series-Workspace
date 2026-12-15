export type NotificationSource = 'TOUCH' | 'RELAY_IR' | 'TOUCH_IR' | 'APP' | 'BOOT' | 'OTHER';

export interface DeviceNotification {
  id: string;
  device_name: string;
  home_name: string;
  home_id?: string;
  device_id?: string | null;
  detail?: string;
  kind: 'offline' | 'online' | 'alert' | 'relay';
  event_source?: NotificationSource | null;
  relay?: number | null;
  state?: boolean | null;
  created_at: string;
  read: boolean;
}

export function notificationId(value: unknown): bigint | null {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n ? BigInt(value) : null;
}

export function notificationSnapshot(value: unknown): DeviceNotification[] {
  if (!Array.isArray(value) || value.length > 50 || value.some(item => !item || typeof item !== 'object'
    || notificationId(item.id) === null || !['offline', 'online', 'alert', 'relay'].includes(item.kind)
    || typeof item.device_name !== 'string' || typeof item.home_name !== 'string' || typeof item.read !== 'boolean'
    || typeof item.created_at !== 'string' || !Number.isFinite(Date.parse(item.created_at))
    || item.detail !== undefined && item.detail !== null && typeof item.detail !== 'string'
    || item.event_source !== undefined && item.event_source !== null && !['TOUCH', 'RELAY_IR', 'TOUCH_IR', 'APP', 'BOOT', 'OTHER'].includes(item.event_source)
    || item.relay !== undefined && item.relay !== null && (!Number.isSafeInteger(item.relay) || item.relay < 1 || item.relay > 12)
    || item.state !== undefined && item.state !== null && typeof item.state !== 'boolean'
    || item.kind === 'relay' && (item.event_source == null || item.relay == null || typeof item.state !== 'boolean')
    || item.home_id !== undefined && (typeof item.home_id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.home_id))
    || item.device_id !== undefined && item.device_id !== null && (typeof item.device_id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.device_id)))) throw new Error('Invalid notification snapshot');
  return [...new Map(value.map(item => [item.id, item])).values()].sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at) || (BigInt(a.id) > BigInt(b.id) ? -1 : 1));
}

/** A high-water mark never moves backwards, including empty/replayed snapshots. */
export function notificationAdvance(items: DeviceNotification[], previous: bigint | null, now = Date.now()) {
  const latest = items.reduce((highest, item) => BigInt(item.id) > highest ? BigInt(item.id) : highest, previous ?? 0n);
  const hasRecentUnread = previous !== null && items.some(item => {
    const at = Date.parse(item.created_at);
    return !item.read && BigInt(item.id) > previous && at >= now - 120000 && at <= now + 5000;
  });
  return { latest, hasRecentUnread };
}
