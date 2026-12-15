import { useEffect, useRef, useState } from 'react';
import type { useNotifications } from '../hooks/useNotifications';
import { Modal } from './Modal';

const messages = {
  offline: 'went offline',
  online: 'came online',
  alert: 'reported a protection alert',
};

const sourceLabels = {
  TOUCH: 'Touch panel',
  RELAY_IR: 'Relay IR remote',
  TOUCH_IR: 'Touch IR remote',
  APP: 'App or connected service',
  BOOT: 'Device startup',
  OTHER: 'Other device source',
};

export function NotificationCenter({ notifications, onClose, onOpenDevice, onOpenSettings }: { notifications: ReturnType<typeof useNotifications>; onClose: () => void;
  onOpenDevice?: (target: { homeId: string; deviceId: string }) => void; onOpenSettings?: () => void }) {
  const [clearReview, setClearReview] = useState<string | null>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const scopeKey = notifications.scopeKey;
  const reviewingClear = clearReview !== null && clearReview === scopeKey;
  useEffect(() => { if (reviewingClear) keepButton.current?.focus(); }, [reviewingClear]);
  const busy = !!notifications.clearing || !!notifications.markingAllRead || notifications.markingRead.length > 0;
  const closeClearReview = () => { setClearReview(null); clearButton.current?.focus(); };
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
      <p className="text-sm text-slate-600">Historical switch activity, connection changes and protection alerts from locations you can access. These events describe what was reported at the recorded time.</p>
      <p className="mt-2 text-xs text-slate-600">System alerts are best effort while the app is running in the background. A closed app cannot receive live push alerts in this version.</p>
      <div className="my-3 rounded-xl bg-sky-50 p-3 text-sm"><p><strong>System alerts:</strong> {systemState}</p><p className="mt-1 text-xs">Your in-app inbox remains available when system alerts are muted or blocked.</p>{onOpenSettings && <button type="button" className="mt-2 min-h-11 font-semibold text-sky-800" onClick={onOpenSettings}>Notification settings</button>}</div>
      <div className="my-3 flex flex-wrap gap-2">
        <button type="button" disabled={notifications.loading || busy} onClick={notifications.refresh} className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-semibold disabled:opacity-50">Refresh</button>
        <button type="button" disabled={!!notifications.loading || busy} onClick={() => void notifications.markAllRead()}
          className="min-h-11 rounded-xl bg-sky-700 px-3 text-sm font-semibold text-white disabled:opacity-50">{notifications.markingAllRead ? 'Marking all as read…' : 'Mark all as read'}</button>
        <button ref={clearButton} type="button" disabled={!notifications.items.length || busy} aria-expanded={reviewingClear} aria-controls="clear-notification-log-review" onClick={() => setClearReview(scopeKey)}
          className="min-h-11 rounded-xl bg-rose-50 px-3 text-sm font-semibold text-rose-800 disabled:opacity-50">Clear all logs</button>
      </div>
      {reviewingClear && <section id="clear-notification-log-review" role="group" aria-labelledby="clear-notification-log-title" aria-describedby="clear-notification-log-detail" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3">
        <h3 id="clear-notification-log-title" className="text-sm font-bold">Clear your notification log?</h3>
        <p id="clear-notification-log-detail" className="mt-1 text-sm text-slate-700">This removes all existing notifications from your account’s inbox, including older entries outside this list. Other members keep their notifications. This cannot be undone.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button ref={keepButton} type="button" disabled={busy} className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-semibold disabled:opacity-50" onClick={closeClearReview}>Keep logs</button>
          <button type="button" disabled={busy} className="min-h-11 rounded-xl bg-rose-800 px-3 text-sm font-semibold text-white disabled:opacity-50"
            onClick={() => { void notifications.clearAll().then(cleared => { if (cleared) setClearReview(previous => previous === scopeKey ? null : previous); }); }}>
            {notifications.clearing ? 'Clearing logs…' : 'Clear my notification log'}
          </button>
        </div>
      </section>}
      {notifications.error && <p role="alert" className="mb-3 text-sm text-rose-800">{notifications.error}</p>}
      {notifications.notice && <p role="status" className="mb-3 text-sm text-slate-700">{notifications.notice}</p>}
      {notifications.loading && <p role="status" className="py-2 text-sm">Refreshing notifications…</p>}
      {notifications.markingAllRead && <p role="status" className="py-2 text-sm">Marking notifications as read…</p>}
      {notifications.clearing && <p role="status" className="py-2 text-sm">Clearing your notification log…</p>}
      {!notifications.items.length && !notifications.error && !notifications.loading && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">No notifications yet.</p>}
      {[...groups.entries()].map(([key, group]) => <section key={key} aria-label={group.date+' · '+group.home} className="mt-4"><h3 className="border-b border-slate-200 pb-2 text-sm font-bold">{group.date} · {group.home}</h3><ul className="divide-y divide-slate-200">
        {group.items.map(item => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1 basis-40 break-words">
              <p className={item.read ? 'text-sm' : 'text-sm font-semibold'}>{item.device_name} {item.kind === 'relay' ? `reported switch ${item.relay} ${item.state ? 'ON' : 'OFF'}` : messages[item.kind]}</p>
              {item.event_source && <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">Source: {sourceLabels[item.event_source]}</span>}
              {item.kind !== 'relay' && item.detail && <p className="text-sm text-slate-700">{item.detail}</p>}
              <p className="mt-1 text-xs text-slate-600">{item.home_name} · Recorded <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time></p>
              {onOpenDevice && item.home_id && item.device_id && <button type="button" className="mt-1 min-h-11 text-sm font-semibold text-sky-800" onClick={() => onOpenDevice({ homeId: item.home_id!, deviceId: item.device_id! })}>Open device</button>}
            </div>
            {!item.read && (
              <button type="button" disabled={busy || notifications.markingRead.includes(item.id)} className="min-h-11 shrink-0 rounded-lg px-2 text-sm font-semibold text-sky-800 disabled:opacity-50"
                aria-label={'Mark notification from ' + item.device_name + ' as read'} onClick={() => void notifications.markRead([item.id])}>
                {notifications.markingRead.includes(item.id) ? 'Marking read…' : 'Mark read'}
              </button>
            )}
          </li>
        ))}
      </ul></section>)}
    </Modal>
  );
}
