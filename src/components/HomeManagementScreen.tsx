import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowUpRight, Check, Cpu, DoorOpen, House, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { homeApi, type Home, type Room } from '../services/home';
import { deviceApi, type ManagedDevice } from '../services/device';
import { authStorage } from '../services/auth';
import { isDeviceOnline } from '../utils/deviceFreshness';
import { DeviceManagement, managementError } from './DeviceManagement';
import { Modal } from './Modal';
import './HomeManagementScreen.css';

export interface HomeManagementScreenProps {
  homes: Home[];
  initialHomeId?: string | null;
  currentUserId: string;
  onClose: () => void;
  onHomeUpdated: (home: Home) => void;
  onHomeDeleted: (homeId: string) => void;
  onDeviceUpdated?: (device: ManagedDevice) => void;
  onDeviceDeleted?: (deviceId: string) => void;
  onCreateHome?: () => void;
  onOpenHome?: (homeId: string) => void;
}

type HomeAction = { kind: 'rename' | 'delete'; home: Home };

export function HomeManagementScreen({ homes, initialHomeId, currentUserId, onClose, onHomeUpdated, onHomeDeleted, onDeviceUpdated, onDeviceDeleted, onCreateHome, onOpenHome }: HomeManagementScreenProps) {
  const [selectedId, setSelectedId] = useState(() => homes.find(home => home.id === initialHomeId)?.id || homes[0]?.id || '');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [devices, setDevices] = useState<ManagedDevice[]>([]);
  const [loading, setLoading] = useState(!!selectedId);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [roomFilter, setRoomFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [editingDevice, setEditingDevice] = useState<string | null>(null);
  const [action, setAction] = useState<HomeAction | null>(null);
  const [draftName, setDraftName] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const identity = useRef(authStorage.getSessionIdentity());
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const childBusy = useRef(false);
  const loadGeneration = useRef(0);
  const selectedRef = useRef(selectedId);
  const homesRef = useRef(homes);
  const closeButton = useRef<HTMLButtonElement>(null);
  selectedRef.current = selectedId; homesRef.current = homes;
  const selectedHome = homes.find(home => home.id === selectedId);
  const canManage = !!selectedHome && selectedHome.owner_id === currentUserId;
  const current = (homeId: string) => mounted.current && selectedRef.current === homeId && homesRef.current.some(home => home.id === homeId) && authStorage.isCurrentSession(identity.current);
  const pending = busy || deviceBusy;

  useEffect(() => {
    mounted.current = true;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus({ preventScroll: true });
    return () => { mounted.current = false; loadGeneration.current += 1; previous?.focus({ preventScroll: true }); };
  }, []);

  function chooseHome(id: string) {
    if (id === selectedRef.current || inFlight.current || childBusy.current) return;
    loadGeneration.current += 1; selectedRef.current = id;
    setSelectedId(id); setRooms([]); setDevices([]); setLoading(!!id); setLoadError('');
    setEditingDevice(null); setRoomFilter('all'); setSearch(''); setAction(null); setActionError(''); setNotice('');
  }

  useEffect(() => {
    if (!homes.some(home => home.id === selectedId)) {
      loadGeneration.current += 1;
      const next = homes[0]?.id || '';
      selectedRef.current = next; setSelectedId(next); setRooms([]); setDevices([]); setEditingDevice(null);
      setRoomFilter('all'); setAction(null); setLoadError(''); setLoading(!!next);
    }
  }, [homes, selectedId]);

  useEffect(() => {
    const generation = ++loadGeneration.current;
    const homeId = selectedId;
    const controller = new AbortController();
    setRooms([]); setDevices([]); setEditingDevice(null); setLoadError(''); setLoading(!!homeId);
    if (homeId && selectedHome) {
      void Promise.all([homeApi.getRooms(homeId, { signal: controller.signal }), deviceApi.getDevicesByHome(homeId, { signal: controller.signal })])
        .then(([nextRooms, nextDevices]) => {
          if (!current(homeId) || generation !== loadGeneration.current) return;
          setRooms(nextRooms); setDevices(nextDevices);
        }).catch(error => {
          if (current(homeId) && generation === loadGeneration.current && !controller.signal.aborted) setLoadError(managementError(error, 'Unable to load this home. Try again.'));
        }).finally(() => {
          if (current(homeId) && generation === loadGeneration.current) setLoading(false);
        });
    }
    return () => controller.abort();
  // A home name update must not discard an in-progress device form.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, reload]);

  useEffect(() => { if (!canManage) { setAction(null); setEditingDevice(null); } }, [canManage]);

  function openAction(kind: HomeAction['kind']) {
    if (!selectedHome || !canManage || inFlight.current || childBusy.current || !current(selectedHome.id)) return;
    setDraftName(selectedHome.name); setConfirmation(''); setActionError(''); setAction({ kind, home: selectedHome });
  }

  async function submitHome(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || inFlight.current || childBusy.current || !current(action.home.id) || !homesRef.current.some(home => home.id === action.home.id && home.owner_id === currentUserId)) return;
    if (action.kind === 'delete' && (loading || !!loadError || confirmation !== action.home.name)) return;
    const target = action;
    inFlight.current = true; setBusy(true); setActionError('');
    try {
      if (target.kind === 'rename') {
        const updated = await homeApi.updateHomeName(target.home.id, draftName);
        if (!current(target.home.id)) return;
        setAction(null); setNotice('Home name saved.'); onHomeUpdated(updated);
      } else {
        await homeApi.deleteHome(target.home.id);
        if (!current(target.home.id)) return;
        setAction(null); setRooms([]); setDevices([]); setEditingDevice(null);
        setNotice('Home deleted. Physical hardware has not been reset.'); onHomeDeleted(target.home.id);
      }
    } catch (error) {
      if (current(target.home.id)) setActionError(managementError(error, 'Unable to update this home. Try again.'));
    } finally {
      inFlight.current = false;
      if (mounted.current && authStorage.isCurrentSession(identity.current)) setBusy(false);
    }
  }

  const shownDevices = useMemo(() => {
    const query = search.trim().toLowerCase();
    return devices.filter(device => (roomFilter === 'all' || roomFilter === 'unassigned' ? roomFilter === 'all' || device.room_id === null : device.room_id === roomFilter)
      && (!query || [device.custom_name, device.device_id, device.model_code].some(value => value?.toLowerCase().includes(query))));
  }, [devices, roomFilter, search]);
  const validName = !!draftName.trim() && draftName.trim().length <= 100 && !/[\u0000-\u001f\u007f]/.test(draftName.trim());

  return <div className="home-management" role="dialog" aria-modal="true" aria-labelledby="home-management-title">
    <header className="hm-header"><div className="hm-header-inner">
      <button ref={closeButton} type="button" className="hm-icon-button" aria-label="Close Home Management" disabled={pending} onClick={onClose}><ArrowLeft aria-hidden="true" /></button>
      <div><h1 id="home-management-title">Home Management</h1><p>Homes, rooms and devices</p></div>
      {onCreateHome && <button type="button" className="hm-button hm-button-soft hm-create" aria-label="Add home" disabled={pending} onClick={onCreateHome}><Plus aria-hidden="true" /><span>Add home</span></button>}
    </div></header>
    <main className="hm-main">
      {notice && <p className="hm-notice" role="status"><Check aria-hidden="true" />{notice}</p>}
      {!homes.length ? <section className="hm-card hm-empty"><House aria-hidden="true" /><h2>No homes yet</h2><p>Create a home to organize rooms and devices. Homes shared with you will also appear here.</p>{onCreateHome && <button type="button" className="hm-button hm-button-primary" onClick={onCreateHome}>Create a home</button>}</section> : <>
        <section className="hm-card hm-home-picker">
          <label className="hm-field"><span>Your homes <span className="hm-count">{homes.length}</span></span><select value={selectedId} disabled={pending} onChange={event => chooseHome(event.target.value)}>{homes.map(home => <option key={home.id} value={home.id}>{home.name} · {home.owner_id === currentUserId ? 'Owner' : 'Shared'}</option>)}</select></label>
          {selectedHome && <div className="hm-home-summary"><span className="hm-home-icon"><House aria-hidden="true" /></span><div><h2>{selectedHome.name}</h2><p>{canManage ? 'You own this home' : 'Shared with you · owner manages changes'}</p></div>{onOpenHome && <button type="button" className="hm-button hm-button-soft" disabled={pending} onClick={() => onOpenHome(selectedHome.id)}>Open home<ArrowUpRight aria-hidden="true" /></button>}</div>}
          {canManage && <div className="hm-home-actions"><button type="button" className="hm-button hm-button-soft" disabled={pending} onClick={() => openAction('rename')}><Pencil aria-hidden="true" />Rename home</button><button type="button" className="hm-button hm-button-danger-soft" disabled={pending || loading || !!loadError} onClick={() => openAction('delete')}><Trash2 aria-hidden="true" />Delete home</button></div>}
        </section>
        {selectedHome && <section className="hm-card">
          <div className="hm-section-title"><div><h2>Rooms &amp; devices</h2><p>{canManage ? 'Rename devices or move them between rooms in this home.' : 'View the rooms and devices shared with your account.'}</p></div><button type="button" className="hm-icon-button hm-refresh" aria-label="Refresh rooms and devices" disabled={pending || loading} onClick={() => { setNotice(''); setReload(value => value + 1); }}><RefreshCw aria-hidden="true" /></button></div>
          {loading ? <p role="status" className="hm-state">Loading rooms and devices…</p> : loadError ? <div className="hm-state"><p role="alert" className="hm-error">{loadError}</p><button type="button" className="hm-button hm-button-soft" onClick={() => setReload(value => value + 1)}>Try again</button></div> : <>
            <div className="hm-room-summary"><DoorOpen aria-hidden="true" /><span>{rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}</span><span>·</span><span>{devices.length} {devices.length === 1 ? 'device' : 'devices'}</span>{!canManage && <span className="hm-shared-note">Visible to you</span>}</div>
            <div className="hm-filters"><label className="hm-field"><span>Room</span><select value={roomFilter} disabled={pending} onChange={event => { setEditingDevice(null); setRoomFilter(event.target.value); }}><option value="all">All rooms</option><option value="unassigned">Unassigned</option>{rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}</select></label><label className="hm-field hm-search"><span>Search devices</span><span className="hm-search-input"><Search aria-hidden="true" /><input value={search} maxLength={160} disabled={pending} placeholder="Name, device ID or model" onChange={event => { setEditingDevice(null); setSearch(event.target.value); }} /></span></label></div>
            {!shownDevices.length ? <div className="hm-state"><Cpu aria-hidden="true" /><p>{devices.length ? 'No devices match these filters.' : 'No registered devices are visible in this home.'}</p></div> : <div className="hm-devices">{shownDevices.map(device => <article className="hm-device" key={device.id}>
              <div className="hm-device-heading"><span className="hm-device-icon"><Cpu aria-hidden="true" /></span><div className="hm-device-copy"><h3>{device.custom_name || 'Unnamed device'}</h3><p>{device.device_id}</p></div><span className={`hm-status ${isDeviceOnline(device) ? 'is-online' : ''}`}>{isDeviceOnline(device) ? 'Online' : 'Offline'}</span></div>
              <div className="hm-device-meta"><span>{device.room_id ? rooms.find(room => room.id === device.room_id)?.name || 'Room unavailable' : 'Unassigned'}</span>{device.model_code && <span>{device.model_code}</span>}</div>
              {canManage && <>{editingDevice === device.id ? <><DeviceManagement expanded device={device} rooms={rooms} onBusyChange={value => { if (!mounted.current) return; childBusy.current = value; setDeviceBusy(value); }} onSaved={updated => { if (!current(selectedHome.id) || updated.home_id !== selectedHome.id) return; setDevices(previous => previous.map(item => item.id === updated.id ? { ...item, ...updated } : item)); onDeviceUpdated?.(updated); }} onRemoved={() => { if (!current(selectedHome.id)) return; setDevices(previous => previous.filter(item => item.id !== device.id)); setEditingDevice(null); setNotice('Device deleted. Physical hardware has not been reset.'); onDeviceDeleted?.(device.id); }} /><button type="button" className="hm-button hm-button-plain" disabled={pending} onClick={() => setEditingDevice(null)}>Close device settings</button></> : <button type="button" className="hm-button hm-button-soft hm-manage-device" disabled={pending} onClick={() => { setNotice(''); setEditingDevice(device.id); }}><Pencil aria-hidden="true" />Manage device</button>}</>}
            </article>)}</div>}
          </>}
        </section>}
      </>}
    </main>
    {action && canManage && <Modal title={action.kind === 'rename' ? 'Rename home' : 'Delete home?'} onClose={() => { if (!inFlight.current) { setAction(null); setActionError(''); } }}>
      <form onSubmit={event => void submitHome(event)} className="hm-action-form">
        {action.kind === 'rename' ? <><p>Update the name shown to everyone who has access to this home.</p><label className="hm-field"><span>Home name</span><input value={draftName} required maxLength={100} disabled={busy} onChange={event => setDraftName(event.target.value)} /></label></> : <>
          <div className="hm-delete-impact"><strong>{action.home.name}</strong><p>This permanently deletes this home, its {rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}, {devices.length} {devices.length === 1 ? 'device' : 'devices'}, saved history, routines, members and invitations. Routines elsewhere that use these devices will be disabled.</p><p>Physical hardware is not reset or switched off. Devices must be added again to use them in the app. Counts show the currently loaded records.</p></div>
          <label className="hm-field"><span>Type <strong>{action.home.name}</strong> to confirm</span><input value={confirmation} disabled={busy} autoComplete="off" spellCheck={false} onChange={event => setConfirmation(event.target.value)} /></label>
        </>}
        {actionError && <p role="alert" className="hm-error">{actionError}</p>}
        <div className="hm-dialog-actions"><button type="button" className="hm-button hm-button-soft" disabled={busy} onClick={() => { setAction(null); setActionError(''); }}>Cancel</button><button type="submit" className={`hm-button ${action.kind === 'delete' ? 'hm-button-danger' : 'hm-button-primary'}`} disabled={busy || (action.kind === 'rename' ? !validName : confirmation !== action.home.name || loading || !!loadError)}>{busy ? (action.kind === 'delete' ? 'Deleting…' : 'Saving…') : action.kind === 'delete' ? 'Delete home' : 'Save name'}</button></div>
      </form>
    </Modal>}
  </div>;
}
