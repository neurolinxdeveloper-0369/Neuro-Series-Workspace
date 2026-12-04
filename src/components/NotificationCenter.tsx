import type { useNotifications } from '../hooks/useNotifications';
import { Modal } from './Modal';

const messages = {
  offline: 'went offline',
  online: 'came online',
  alert: 'reported a protection alert',
};

export function NotificationCenter({ notifications, onClose, onOpenDevice, onOpenSettings }: { notifications: ReturnType<typeof useNotifications>; onClose: () => void;
  onOpenDevice?: (target: { homeId: string; deviceId: string }) => void; onOpenSettings?: () => void }) {
  const unread = notifications.items.filter(item => !item.read);
  const groups = new Map<string, { date: string; home: string; items: typeof notifications.items }>();
  for (const item of notifications.items) {
    const at = new Date(item.created_at), date = at.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
    const key = at.toDateString() + ':' + (item.home_id || item.home_name);
    if (!groups.has(key)) groups.set(key, { date, home: item.home_name, items: [] });
    groups.get(key)!.items.push(item);
  }
  const systemState = ['denied','unavailable'].includes(notifications.permission) ? 'Blocked or unavailable in system settings'
    : !notifications.enabled ? 'Muted in Neuro Touch' : notifications.permission === 'granted' ? 'Enabled while the app is running' : 'Permission needed';
  return (
    <Modal title="Notifications" onClose={onClose}>
      <p className="text-sm text-slate-600">Historical connection changes and protection alerts from locations you can access. These events do not describe a device’s current connection.</p>
      <p className="mt-2 text-xs text-slate-600">System alerts are best effort while the app is running in the background. A closed app cannot receive live push alerts in this version.</p>
      <div className="my-3 rounded-xl bg-sky-50 p-3 text-sm"><p><strong>System alerts:</strong> {systemState}</p><p className="mt-1 text-xs">Your in-app inbox remains available when system alerts are muted or blocked.</p>{onOpenSettings && <button type="button" className="mt-2 min-h-11 font-semibold text-sky-800" onClick={onOpenSettings}>Notification settings</button>}</div>
      <div className="my-3 flex flex-wrap gap-2">
        <button type="button" disabled={notifications.loading} onClick={notifications.refresh} className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-semibold disabled:opacity-50">Refresh</button>
        {!!unread.length && <button type="button" disabled={notifications.markingRead.length > 0} onClick={() => void notifications.markRead(unread.map(item => item.id))}
          className="min-h-11 rounded-xl bg-sky-700 px-3 text-sm font-semibold text-white">Mark all as read</button>}
      </div>
      {notifications.error && <p role="alert" className="mb-3 text-sm text-rose-800">{notifications.error}</p>}
      {notifications.notice && <p role="status" className="mb-3 text-sm text-slate-700">{notifications.notice}</p>}
      {notifications.loading && <p role="status" className="py-2 text-sm">Refreshing notifications…</p>}
      {!notifications.items.length && !notifications.error && !notifications.loading && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">No notifications yet.</p>}
      {[...groups.entries()].map(([key, group]) => <section key={key} aria-label={group.date+' · '+group.home} className="mt-4"><h3 className="border-b border-slate-200 pb-2 text-sm font-bold">{group.date} · {group.home}</h3><ul className="divide-y divide-slate-200">
        {group.items.map(item => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1 basis-40 break-words">
              <p className={item.read ? 'text-sm' : 'text-sm font-semibold'}>{item.device_name} {messages[item.kind]}</p>
              {item.detail && <p className="text-sm text-slate-700">{item.detail}</p>}
              <p className="mt-1 text-xs text-slate-600">{item.home_name} · Recorded <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time></p>
              {onOpenDevice && item.home_id && item.device_id && <button type="button" className="mt-1 min-h-11 text-sm font-semibold text-sky-800" onClick={() => onOpenDevice({ homeId: item.home_id!, deviceId: item.device_id! })}>Open device</button>}
            </div>
            {!item.read && (
              <button type="button" disabled={notifications.markingRead.includes(item.id)} className="min-h-11 shrink-0 rounded-lg px-2 text-sm font-semibold text-sky-800 disabled:opacity-50"
                aria-label={'Mark notification from ' + item.device_name + ' as read'} onClick={() => void notifications.markRead([item.id])}>
                Mark read
              </button>
            )}
          </li>
        ))}
      </ul></section>)}
    </Modal>
  );
}
