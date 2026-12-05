import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowUpRight, Check, Cpu, DoorOpen, House, Pencil, Plus, RefreshCw, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { homeApi, type Home, type Room } from '../services/home';
import { deviceApi, type ManagedDevice } from '../services/device';
import { authStorage } from '../services/auth';
import { isDeviceOnline, mergeDeviceSnapshot, mergeDeviceTelemetry } from '../utils/deviceFreshness';
import { realtimeSocket } from '../services/socket';
import { connectionStatusLabel } from '../utils/commandStatus';
import { DeviceManagement, managementError } from './DeviceManagement';
import { Modal } from './Modal';
import { InviteMemberModal } from './InviteMemberModal';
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
  onRoomsChanged?: (homeId: string) => void;
}

type HomeAction = { kind: 'rename' | 'delete'; home: Home };
type RoomAction = { kind: 'create' | 'rename' | 'delete'; homeId: string; room?: Room };

export function HomeManagementScreen({ homes, initialHomeId, currentUserId, onClose, onHomeUpdated, onHomeDeleted, onDeviceUpdated, onDeviceDeleted, onCreateHome, onOpenHome, onRoomsChanged }: HomeManagementScreenProps) {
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
  const [roomAction, setRoomAction] = useState<RoomAction | null>(null);
  const [roomDraft, setRoomDraft] = useState('');
  const [roomConfirmation, setRoomConfirmation] = useState('');
  const [roomError, setRoomError] = useState('');
  const [accessOpen, setAccessOpen] = useState(false);
  const identity = useRef(authStorage.getSessionIdentity());
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const childBusy = useRef(false);
  const loadGeneration = useRef(0);
  const selectedRef = useRef(selectedId);
  const homesRef = useRef(homes);
  const closeButton = useRef<HTMLButtonElement>(null);
  const liveScopeRef = useRef({ homeId: selectedId });
  const liveScope = liveScopeRef.current;
  const queuedRefresh = useRef<typeof liveScope | null>(null);
  const editorOpen = useRef(false);
  selectedRef.current = selectedId; homesRef.current = homes;
  const selectedHome = homes.find(home => home.id === selectedId);
  const canManage = !!selectedHome && selectedHome.owner_id === currentUserId;
  const current = (homeId: string) => mounted.current && selectedRef.current === homeId && homesRef.current.some(home => home.id === homeId) && authStorage.isCurrentSession(identity.current);
  const pending = busy || deviceBusy;
  editorOpen.current = !!action || !!roomAction || !!editingDevice || accessOpen;

  useEffect(() => {
    mounted.current = true;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus({ preventScroll: true });
    return () => { mounted.current = false; loadGeneration.current += 1; previous?.focus({ preventScroll: true }); };
  }, []);

  function chooseHome(id: string) {
    if (id === selectedRef.current || inFlight.current || childBusy.current) return;
    liveScopeRef.current = { homeId: id }; queuedRefresh.current = null;
    loadGeneration.current += 1; selectedRef.current = id;
    setSelectedId(id); setRooms([]); setDevices([]); setLoading(!!id); setLoadError('');
    setEditingDevice(null); setRoomFilter('all'); setSearch(''); setAction(null); setActionError(''); setNotice('');
    setRoomAction(null); setRoomError(''); setAccessOpen(false);
  }

  useEffect(() => {
    if (!homes.some(home => home.id === selectedId)) {
      loadGeneration.current += 1;
      const next = homes[0]?.id || '';
      liveScopeRef.current = { homeId: next }; queuedRefresh.current = null;
      selectedRef.current = next; setSelectedId(next); setRooms([]); setDevices([]); setEditingDevice(null);
      setRoomFilter('all'); setAction(null); setLoadError(''); setLoading(!!next);
      setRoomAction(null); setAccessOpen(false);
    }
  }, [homes, selectedId]);

  useEffect(() => {
    if (inFlight.current || childBusy.current || editorOpen.current) {
      queuedRefresh.current = liveScopeRef.current;
      return;
    }
    const generation = ++loadGeneration.current;
    const homeId = selectedId;
    const controller = new AbortController();
    // A same-home refresh retains telemetry received while its GET is pending.
    // Home selection already clears descendants before changing their scope.
    setLoadError(''); setLoading(!!homeId);
    if (homeId && selectedHome) {
      void Promise.all([homeApi.getRooms(homeId, { signal: controller.signal }), deviceApi.getDevicesByHome(homeId, { signal: controller.signal })])
        .then(([nextRooms, nextDevices]) => {
          if (!current(homeId) || generation !== loadGeneration.current) return;
          setRooms(nextRooms);
          setDevices(previous => nextDevices.map(snapshot => mergeDeviceSnapshot(snapshot,
            previous.find(device => device.id === snapshot.id && device.home_id === homeId), Date.now())));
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

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    const homeId = selectedId, scope = liveScope;
    const valid = () => active && liveScopeRef.current === scope && current(homeId);
    const stopReady = realtimeSocket.onReady(() => {
      if (!valid()) return;
      if (inFlight.current || childBusy.current || editorOpen.current) queuedRefresh.current = scope;
      else setReload(value => value + 1);
    });
    const unsubscribe = realtimeSocket.subscribe((deviceId, telemetry) => {
      if (!valid()) return;
      setDevices(previous => previous.map(device => device.home_id === homeId && (device.id === deviceId || device.device_id === deviceId)
        ? mergeDeviceTelemetry(device, telemetry, Date.now()) : device));
    });
    const watchdog = window.setInterval(() => {
      if (!valid()) return;
      const now = Date.now();
      setDevices(previous => {
        let changed = false;
        const next = previous.map(device => {
          if (device.is_online === true && !isDeviceOnline(device, now)) { changed = true; return { ...device, is_online: false }; }
          return device;
        });
        return changed ? next : previous;
      });
    }, 1000);
    return () => { active = false; stopReady(); unsubscribe(); window.clearInterval(watchdog); };
  // Scope objects change on every home selection, including A -> B -> A.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, liveScope]);

  useEffect(() => {
    if (pending || editorOpen.current || queuedRefresh.current !== liveScope || !current(selectedId)) return;
    queuedRefresh.current = null;
    setReload(value => value + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, action, roomAction, editingDevice, accessOpen, selectedId, liveScope]);

  useEffect(() => { if (!canManage) { setAction(null); setRoomAction(null); setAccessOpen(false); setEditingDevice(null); } }, [canManage]);

  function openAction(kind: HomeAction['kind']) {
    if (!selectedHome || !canManage || inFlight.current || childBusy.current || !current(selectedHome.id)) return;
    setRoomAction(null); setAccessOpen(false);
    setDraftName(selectedHome.name); setConfirmation(''); setActionError(''); setAction({ kind, home: selectedHome });
  }

  const ownsCurrentHome = (homeId: string) => current(homeId) && homesRef.current.some(home => home.id === homeId && home.owner_id === currentUserId);
  function openRoomAction(kind: RoomAction['kind'], room?: Room) {
    if (!selectedHome || !ownsCurrentHome(selectedHome.id) || inFlight.current || childBusy.current || loading || loadError) return;
    if (kind !== 'create' && (!room || room.home_id !== selectedHome.id || !rooms.some(item => item.id === room.id))) return;
    setAction(null); setAccessOpen(false); setEditingDevice(null);
    setRoomDraft(room?.name || ''); setRoomConfirmation(''); setRoomError(''); setRoomAction({ kind, homeId: selectedHome.id, room });
  }

  async function submitRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!roomAction || inFlight.current || childBusy.current || loading || loadError || !ownsCurrentHome(roomAction.homeId)) return;
    const target = roomAction, generation = loadGeneration.current;
    if (target.kind !== 'create' && (!target.room || !rooms.some(item => item.id === target.room!.id))) return;
    if (target.kind === 'delete' ? roomConfirmation !== target.room?.name : !roomDraft.trim() || roomDraft.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(roomDraft.trim())) return;
    const valid = () => ownsCurrentHome(target.homeId) && loadGeneration.current === generation;
    inFlight.current = true; setBusy(true); setRoomError('');
    try {
      if (target.kind === 'delete') {
        await homeApi.deleteRoom(target.homeId, target.room!.id);
        if (!valid()) return;
        setRooms(previous => previous.filter(room => room.id !== target.room!.id));
        setDevices(previous => previous.map(device => device.room_id === target.room!.id ? { ...device, room_id: null } : device));
        if (roomFilter === target.room!.id) setRoomFilter('all');
        setNotice('Room deleted. Its devices are now unassigned in this home.');
      } else {
        const saved = target.kind === 'create' ? await homeApi.createRoom(target.homeId, roomDraft) : await homeApi.updateRoomName(target.homeId, target.room!.id, roomDraft);
        if (!valid()) return;
        setRooms(previous => [...previous.filter(room => room.id !== saved.id), saved]);
        setNotice(target.kind === 'create' ? 'Room created.' : 'Room name saved.');
      }
      setRoomAction(null); onRoomsChanged?.(target.homeId);
    } catch (error) {
      if (valid()) setRoomError(managementError(error, 'Unable to update this room. Try again.'));
    } finally {
      inFlight.current = false;
      if (mounted.current && authStorage.isCurrentSession(identity.current)) setBusy(false);
    }
  }

  function openAccess() {
    if (!selectedHome || !ownsCurrentHome(selectedHome.id) || inFlight.current || childBusy.current || loading || loadError) return;
    setAction(null); setRoomAction(null); setEditingDevice(null); setAccessOpen(true);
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
          {canManage && <div className="hm-home-actions"><button type="button" className="hm-button hm-button-soft" disabled={pending} onClick={() => openAction('rename')}><Pencil aria-hidden="true" />Rename home</button><button type="button" className="hm-button hm-button-soft" disabled={pending || loading || !!loadError} onClick={openAccess}><ShieldCheck aria-hidden="true" />Manage access</button><button type="button" className="hm-button hm-button-danger-soft" disabled={pending || loading || !!loadError} onClick={() => openAction('delete')}><Trash2 aria-hidden="true" />Delete home</button></div>}
        </section>
        {selectedHome && <section className="hm-card">
          <div className="hm-section-title"><div><h2>Rooms &amp; devices</h2><p>{canManage ? 'Rename devices or move them between rooms in this home.' : 'View the rooms and devices shared with your account.'}</p></div><button type="button" className="hm-icon-button hm-refresh" aria-label="Refresh rooms and devices" disabled={pending || loading} onClick={() => { setNotice(''); setReload(value => value + 1); }}><RefreshCw aria-hidden="true" /></button></div>
          {loading ? <p role="status" className="hm-state">Loading rooms and devices…</p> : loadError ? <div className="hm-state"><p role="alert" className="hm-error">{loadError}</p><button type="button" className="hm-button hm-button-soft" onClick={() => setReload(value => value + 1)}>Try again</button></div> : <>
            <div className="hm-room-summary"><DoorOpen aria-hidden="true" /><span>{rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}</span><span>·</span><span>{devices.length} {devices.length === 1 ? 'device' : 'devices'}</span>{!canManage && <span className="hm-shared-note">Visible to you</span>}</div>
            {canManage && <section className="hm-rooms" aria-label="Manage rooms">
              <div className="hm-rooms-title"><h3>Manage rooms</h3><button type="button" className="hm-button hm-button-soft" disabled={pending} onClick={() => openRoomAction('create')}><Plus aria-hidden="true" />Add room</button></div>
              {!rooms.length ? <p className="hm-room-empty">No rooms yet. Add one to organize devices in this home.</p> : <ul>{rooms.map(room => <li key={room.id}>
                <div className="hm-room-copy"><strong>{room.name}</strong><span>{devices.filter(device => device.room_id === room.id).length} devices</span></div>
                <div className="hm-room-actions"><button type="button" className="hm-icon-button" aria-label={`Rename room ${room.name}`} disabled={pending} onClick={() => openRoomAction('rename', room)}><Pencil aria-hidden="true" /></button><button type="button" className="hm-icon-button hm-room-delete" aria-label={`Delete room ${room.name}`} disabled={pending} onClick={() => openRoomAction('delete', room)}><Trash2 aria-hidden="true" /></button></div>
              </li>)}</ul>}
            </section>}
            <div className="hm-filters"><label className="hm-field"><span>Room</span><select value={roomFilter} disabled={pending} onChange={event => { setEditingDevice(null); setRoomFilter(event.target.value); }}><option value="all">All rooms</option><option value="unassigned">Unassigned</option>{rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}</select></label><label className="hm-field hm-search"><span>Search devices</span><span className="hm-search-input"><Search aria-hidden="true" /><input value={search} maxLength={160} disabled={pending} placeholder="Name, device ID or model" onChange={event => { setEditingDevice(null); setSearch(event.target.value); }} /></span></label></div>
            {!shownDevices.length ? <div className="hm-state"><Cpu aria-hidden="true" /><p>{devices.length ? 'No devices match these filters.' : 'No registered devices are visible in this home.'}</p></div> : <div className="hm-devices">{shownDevices.map(device => <article className="hm-device" key={device.id}>
              <div className="hm-device-heading"><span className="hm-device-icon"><Cpu aria-hidden="true" /></span><div className="hm-device-copy"><h3>{device.custom_name || 'Unnamed device'}</h3><p>{device.device_id}</p></div><span className={`hm-status ${isDeviceOnline(device) ? 'is-online' : ''}`}>{connectionStatusLabel(isDeviceOnline(device))}</span></div>
              <div className="hm-device-meta"><span>{device.room_id ? rooms.find(room => room.id === device.room_id)?.name || 'Room unavailable' : 'Unassigned'}</span>{device.model_code && <span>{device.model_code}</span>}</div>
              {canManage && <>{editingDevice === device.id ? <><DeviceManagement expanded device={device} rooms={rooms} devices={devices} onBusyChange={value => { if (!mounted.current) return; childBusy.current = value; setDeviceBusy(value); }} onSaved={updated => { if (!current(selectedHome.id) || updated.home_id !== selectedHome.id) return; setDevices(previous => previous.map(item => item.id === updated.id ? { ...item, ...updated } : item)); onDeviceUpdated?.(updated); }} onRemoved={() => { if (!current(selectedHome.id)) return; setDevices(previous => previous.filter(item => item.id !== device.id)); setEditingDevice(null); setNotice('Device deleted. Physical hardware has not been reset.'); onDeviceDeleted?.(device.id); }} /><button type="button" className="hm-button hm-button-plain" disabled={pending} onClick={() => setEditingDevice(null)}>Close device settings</button></> : <button type="button" className="hm-button hm-button-soft hm-manage-device" disabled={pending} onClick={() => { setNotice(''); setEditingDevice(device.id); }}><Pencil aria-hidden="true" />Manage device</button>}</>}
            </article>)}</div>}
          </>}
        </section>}
      </>}
    </main>
    {accessOpen && canManage && selectedHome && <InviteMemberModal key={identity.current + ':' + selectedHome.id} managementOnly home={selectedHome} rooms={rooms} devices={devices} onClose={() => setAccessOpen(false)} />}
    {roomAction && canManage && <Modal title={roomAction.kind === 'create' ? 'Add room' : roomAction.kind === 'rename' ? 'Rename room' : 'Delete room?'} onClose={() => { if (!inFlight.current) setRoomAction(null); }}>
      <form className="hm-action-form" onSubmit={event => void submitRoom(event)}>
        {roomAction.kind === 'delete' ? <>
          <div className="hm-delete-impact"><strong>{roomAction.room?.name}</strong><p>Devices stay registered in this home and become unassigned. Routines for this room will be disabled, and room-scoped sharing will be updated.</p></div>
          <label className="hm-field"><span>Type <strong>{roomAction.room?.name}</strong> to confirm</span><input value={roomConfirmation} disabled={busy} autoComplete="off" spellCheck={false} onChange={event => setRoomConfirmation(event.target.value)} /></label>
        </> : <label className="hm-field"><span>Room name</span><input value={roomDraft} maxLength={100} required disabled={busy} autoFocus onChange={event => setRoomDraft(event.target.value)} /></label>}
        {roomError && <p role="alert" className="hm-error">{roomError}</p>}
        <div className="hm-dialog-actions"><button type="button" className="hm-button hm-button-soft" disabled={busy} onClick={() => setRoomAction(null)}>Cancel</button><button type="submit" className={`hm-button ${roomAction.kind === 'delete' ? 'hm-button-danger' : 'hm-button-primary'}`} disabled={busy || (roomAction.kind === 'delete' ? roomConfirmation !== roomAction.room?.name : !roomDraft.trim() || roomDraft.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(roomDraft.trim()))}>{busy ? 'Saving…' : roomAction.kind === 'delete' ? 'Delete room' : roomAction.kind === 'create' ? 'Create room' : 'Save room name'}</button></div>
      </form>
    </Modal>}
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
