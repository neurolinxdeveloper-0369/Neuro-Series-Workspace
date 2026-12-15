import { useEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { api, ApiError } from '../services/api';
import { deviceFeatures, isNativeDevice } from '../services/deviceFeatures';
import { authStorage } from '../services/auth';
import { notificationAdvance, notificationId, notificationSnapshot, type DeviceNotification } from '../utils/notificationState';
export type { DeviceNotification } from '../utils/notificationState';

const readPreference = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writePreference = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* session still works when storage is blocked */ } };
const bulkActionError = (problem: unknown, fallback: string) => problem instanceof ApiError && [404, 405].includes(problem.status)
  ? 'Server update required. Contact support to update the notification service before using this action.'
  : fallback;

export function useNotifications(account?: string) {
  const sessionIdentity = useRef(authStorage.getSessionIdentity()).current;
  const mounted = useRef(true);
  const scope = useRef({ account, revision: 0 });
  const scopeChanged = scope.current.account !== account;
  if (scopeChanged) scope.current = { account, revision: scope.current.revision + 1 };
  const scopeRevision = scope.current.revision;
  const current = () => mounted.current && !!account && scope.current.account === account && scope.current.revision === scopeRevision && authStorage.isCurrentSession(sessionIdentity);
  const permissionWork = useRef(0);
  const preferenceWork = useRef(0);
  const preferencePending = useRef(false);
  const readsInFlight = useRef(new Set<string>());
  const bulkWork = useRef<'read-all' | 'clear' | null>(null);
  const snapshotRevision = useRef(0);
  const readAcknowledgements = useRef<{ account?: string; ids: Set<string> }>({ ids: new Set() });
  const nativeActive = useRef(true);
  const nativeStateRevision = useRef(0);
  if (scopeChanged) { permissionWork.current++; preferenceWork.current++; preferencePending.current = false; readsInFlight.current = new Set(); bulkWork.current = null; snapshotRevision.current++; }
  const lastSeen = useRef<{ account: string; id: bigint | null } | null>(null);
  const [entries, setEntries] = useState<{ account?: string; items: DeviceNotification[] }>({ items: [] });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [markingRead, setMarkingRead] = useState<string[]>([]);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [systemBusy, setSystemBusy] = useState(false);
  const [permission, setPermission] = useState('prompt');
  const permissionRef = useRef(permission); permissionRef.current = permission;
  const prefKey = 'neuro_system_alerts:' + account;
  const [pref, setPref] = useState<{ account?: string; enabled: boolean }>();
  const enabled = !!account && (pref?.account === account ? !!pref.enabled : readPreference(prefKey) === 'on');
  const enabledRef = useRef(enabled); enabledRef.current = enabled;
  const visible = !!account && !scopeChanged && authStorage.isCurrentSession(sessionIdentity);
  const items = visible && entries.account === account ? entries.items : [];

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; permissionWork.current++; preferenceWork.current++; }; }, []);

  useEffect(() => {
    setError(''); setNotice(''); setMarkingRead([]); setMarkingAllRead(false); setClearing(false); setSystemBusy(false); setLoading(false);
    if (!account) return;
    let active = true;
    nativeActive.current = true;
    const nativeRevision = ++nativeStateRevision.current;
    async function checkPermission() {
      const work = ++permissionWork.current;
      try {
        const state = await deviceFeatures.notificationPermission();
        if (active && current() && work === permissionWork.current) {
          permissionRef.current = state; setPermission(state);
          if (enabledRef.current && state !== 'granted') setNotice('System alerts are blocked or unavailable. Activity remains available in this list.');
        }
      } catch { if (active && current() && work === permissionWork.current) { permissionRef.current = 'unavailable'; setPermission('unavailable'); } }
    }
    const resume = () => { if (current()) { void checkPermission(); setRefresh(value => value + 1); } };
    const visibility = () => { if (!document.hidden) resume(); };
    void checkPermission();
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', visibility);
    const listener = isNativeDevice ? NativeApp.addListener('appStateChange', state => {
      if (!active || !current()) return;
      nativeStateRevision.current++;
      nativeActive.current = state.isActive;
      if (state.isActive) resume();
    }) : null;
    if (isNativeDevice) void NativeApp.getState().then(state => { if (active && current() && nativeStateRevision.current === nativeRevision) nativeActive.current = state.isActive; }).catch(() => {});
    return () => { active = false; permissionWork.current++; window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', visibility); void listener?.then(handle => handle.remove()).catch(() => {}); };
  }, [account]);

  useEffect(() => {
    if (!account) return;
    let active = true;
    let busy = false;
    if (readAcknowledgements.current.account !== account) readAcknowledgements.current = { account, ids: new Set() };
    if (lastSeen.current?.account !== account) lastSeen.current = { account, id: notificationId(readPreference('neuro_notification_seen:' + account)) };
    async function load() {
      if (busy || !current() || bulkWork.current) return;
      busy = true;
      const revision = snapshotRevision.current;
      setLoading(true);
      try {
        const response = await api.get<{ notifications: DeviceNotification[] }>('/notifications?include=relay');
        if (!active || !current() || revision !== snapshotRevision.current) return;
        const incoming = notificationSnapshot(response.notifications).map(item => readAcknowledgements.current.account === account && readAcknowledgements.current.ids.has(item.id) ? { ...item, read: true } : item);
        const seen = lastSeen.current;
        const previous = seen?.account === account ? seen!.id : null;
        const update = notificationAdvance(incoming, previous);
        lastSeen.current = { account: account!, id: update.latest };
        if (update.latest > 0n) writePreference('neuro_notification_seen:' + account, String(update.latest));
        setEntries({ account, items: incoming });
        setError('');
        // Local alerts are a best-effort supplement while the app is running.
        // Foreground activity belongs in the in-app list; return-from-background
        // history must not generate a duplicate system alert.
        const background = isNativeDevice ? !nativeActive.current : document.hidden;
        if (background && enabledRef.current && permissionRef.current === 'granted' && update.hasRecentUnread && current()) {
          void deviceFeatures.showNotification().catch(() => { if (active && current()) setNotice('A system alert could not be displayed. Activity remains in this list.'); });
        }
      } catch { if (active && current() && revision === snapshotRevision.current) setError('Notifications could not be refreshed. Previously loaded activity may be out of date.'); }
      finally { busy = false; if (active && current()) setLoading(false); }
    }
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => { active = false; clearInterval(timer); };
  }, [account, refresh]);

  async function setSystemEnabled(value: boolean) {
    if (!current()) return;
    // Disabling supersedes a pending permission request immediately.
    if (value && preferencePending.current) return;
    const work = ++preferenceWork.current;
    preferencePending.current = value;
    setSystemBusy(value);
    setNotice('');
    if (!value) {
      enabledRef.current = false;
      writePreference(prefKey, 'off'); setPref({ account, enabled: false });
      return;
    }
    ++permissionWork.current;
    try {
      const state = await deviceFeatures.notificationPermission(true);
      if (!current() || work !== preferenceWork.current) return;
      permissionRef.current = state; setPermission(state);
      const checked = state === 'granted';
      enabledRef.current = checked;
      writePreference(prefKey, checked ? 'on' : 'off'); setPref({ account, enabled: checked });
      if (!checked) setNotice('System alerts are unavailable or disabled. Check notification permissions in system settings.');
    } catch { if (current() && work === preferenceWork.current) setNotice('Could not change system alerts. Check notification permissions in system settings.'); }
    finally { if (current() && work === preferenceWork.current) { preferencePending.current = false; setSystemBusy(false); } }
  }

  async function markRead(ids: string[]) {
    if (!current() || bulkWork.current) return;
    const flight = readsInFlight.current;
    const selected = [...new Set(ids)].filter(id => items.some(item => item.id === id && !item.read) && !flight.has(id)).slice(0, 50);
    if (!selected.length) return;
    selected.forEach(id => flight.add(id)); setMarkingRead([...flight]); setError(''); setNotice('');
    try {
      const response = await api.post<{ success: boolean }>('/notifications/read', { ids: selected });
      if (!current()) return;
      if (response.success !== true) throw new Error('Read acknowledgement missing');
      if (readAcknowledgements.current.account === account) {
        const acknowledgements = new Set([...readAcknowledgements.current.ids, ...selected]);
        readAcknowledgements.current.ids = new Set([...acknowledgements].slice(-200));
      }
      setEntries(previous => previous.account === account ? { ...previous, items: previous.items.map(item => selected.includes(item.id) ? { ...item, read: true } : item) } : previous);
      setNotice(selected.length === 1 ? 'Notification marked as read.' : 'Notifications marked as read.');
      setRefresh(value => value + 1);
    } catch { if (current()) setError('Could not mark notifications as read.'); }
    finally { selected.forEach(id => flight.delete(id)); if (current()) setMarkingRead([...flight]); }
  }

  async function markAllRead() {
    if (!current() || bulkWork.current || readsInFlight.current.size) return;
    bulkWork.current = 'read-all'; snapshotRevision.current++;
    let succeeded = false;
    setMarkingAllRead(true); setLoading(false); setError(''); setNotice('');
    try {
      const response = await api.post<{ success: boolean; readThroughId: string | null }>('/notifications/read-all');
      if (!current()) return;
      const through = notificationId(response.readThroughId);
      if (response.success !== true || response.readThroughId !== null && through === null) throw new Error('Read acknowledgement missing');
      const selected = items.filter(item => through !== null && BigInt(item.id) <= through).map(item => item.id);
      if (readAcknowledgements.current.account === account) {
        readAcknowledgements.current.ids = new Set([...readAcknowledgements.current.ids, ...selected].slice(-200));
      }
      setEntries(previous => previous.account === account ? { ...previous, items: previous.items.map(item => selected.includes(item.id) ? { ...item, read: true } : item) } : previous);
      setNotice('Notifications marked as read.');
      succeeded = true;
    } catch (problem) { if (current()) setError(bulkActionError(problem, 'Could not mark all notifications as read. Try again.')); }
    finally {
      if (current()) { bulkWork.current = null; setMarkingAllRead(false); if (succeeded) setRefresh(value => value + 1); }
    }
  }

  async function clearAll() {
    if (!current() || bulkWork.current || readsInFlight.current.size) return false;
    bulkWork.current = 'clear'; snapshotRevision.current++;
    let succeeded = false;
    setClearing(true); setLoading(false); setError(''); setNotice('');
    try {
      const response = await api.del<{ success: boolean; clearedThroughId: string | null }>('/notifications');
      if (!current()) return false;
      const through = notificationId(response.clearedThroughId);
      if (response.success !== true || response.clearedThroughId !== null && through === null) throw new Error('Clear acknowledgement missing');
      // Invalidate GETs begun before this action. Only remove acknowledged records
      // from this view; future access changes still use the authoritative inbox.
      setEntries(previous => previous.account === account ? { ...previous, items: previous.items.filter(item => through !== null && BigInt(item.id) > through) } : previous);
      setNotice('Notification log cleared for your account.');
      succeeded = true;
      return true;
    } catch (problem) { if (current()) setError(bulkActionError(problem, 'Could not clear the notification log. Try again.')); return false; }
    finally {
      if (current()) { bulkWork.current = null; setClearing(false); if (succeeded) setRefresh(value => value + 1); }
    }
  }

  return { items, unread: items.filter(item => !item.read).length, scopeKey: sessionIdentity + ':' + scopeRevision,
    error: visible ? error : '', notice: visible ? notice : '', enabled, permission,
    systemBusy: visible && systemBusy, loading: visible && loading, markingRead: visible ? markingRead : [],
    markingAllRead: visible && markingAllRead, clearing: visible && clearing,
    setSystemEnabled, markRead, markAllRead, clearAll,
    refresh: () => { if (current() && !bulkWork.current) setRefresh(value => value + 1); } };
}
