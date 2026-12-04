export interface DeviceNotification {
  id: string;
  device_name: string;
  home_name: string;
  home_id?: string;
  device_id?: string | null;
  detail?: string;
  kind: 'offline' | 'online' | 'alert';
  created_at: string;
  read: boolean;
}

export function notificationId(value: unknown): bigint | null {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n ? BigInt(value) : null;
}

export function notificationSnapshot(value: unknown): DeviceNotification[] {
  if (!Array.isArray(value) || value.length > 50 || value.some(item => !item || typeof item !== 'object'
    || notificationId(item.id) === null || !['offline', 'online', 'alert'].includes(item.kind)
    || typeof item.device_name !== 'string' || typeof item.home_name !== 'string' || typeof item.read !== 'boolean'
    || typeof item.created_at !== 'string' || !Number.isFinite(Date.parse(item.created_at))
    || item.detail !== undefined && item.detail !== null && typeof item.detail !== 'string'
    || item.home_id !== undefined && (typeof item.home_id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.home_id))
    || item.device_id !== undefined && item.device_id !== null && (typeof item.device_id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.device_id)))) throw new Error('Invalid notification snapshot');
  return [...new Map(value.map(item => [item.id, item])).values()].sort((a, b) => BigInt(a.id) > BigInt(b.id) ? -1 : 1);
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
