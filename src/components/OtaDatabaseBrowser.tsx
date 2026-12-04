import { useEffect, useRef, useState } from 'react';
import { Cpu } from 'lucide-react';
import { otaApi } from '../services/ota';
import { getAssetUrl } from '../utils/assets';
import './OtaDatabaseBrowser.css';

type BrowseKind = 'users' | 'rooms' | 'devices';
type ContactFilter = 'all' | 'email' | 'phone';
interface BrowseUser { id: string; full_name: string | null; email: string | null; phone_number: string | null; homes: number; devices: number }
interface BrowseHome { id: string; name: string; rooms: number; devices: number }
interface BrowseRoom { id: string; name: string; devices: number }
interface BrowseDevice { id: string; device_id: string; custom_name: string; model_code: string; room_id: string | null; room_name: string | null; firmware_version: string | null; is_online: boolean }
const PAGE_SIZE = 50;
const count = (value: unknown) => Number(value || 0).toLocaleString();
const failureText = (value: unknown) => value instanceof Error ? value.message : 'Could not load these records.';
const labelForUser = (user: BrowseUser) => user.full_name || user.email || user.phone_number || 'User account';

function DevicePicture({ model }: { model: string }) {
  const [failed, setFailed] = useState(false);
  return /^TP[0-9]+$/.test(model) && !failed
    ? <img src={getAssetUrl('8S.png')} alt="" onError={() => setFailed(true)} />
    : <Cpu aria-hidden="true" />;
}

export function OtaDatabaseBrowser({ isActive, revision, deletionBusy, onReviewDelete }: {
  isActive: boolean; revision: number; deletionBusy: boolean;
  onReviewDelete: (kind: BrowseKind, record: { id: string }) => void;
}) {
  const [contact, setContact] = useState<ContactFilter>('all');
  const [search, setSearch] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [users, setUsers] = useState<BrowseUser[]>([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userLoading, setUserLoading] = useState(true);
  const [userError, setUserError] = useState('');
  const [selectedUser, setSelectedUser] = useState<BrowseUser | null>(null);
  const [homes, setHomes] = useState<BrowseHome[]>([]);
  const [selectedHome, setSelectedHome] = useState<BrowseHome | null>(null);
  const [homeLoading, setHomeLoading] = useState(false);
  const [homeError, setHomeError] = useState('');
  const [rooms, setRooms] = useState<BrowseRoom[]>([]);
  const [unassigned, setUnassigned] = useState(0);
  const [roomId, setRoomId] = useState('all');
  const [roomLoading, setRoomLoading] = useState(false);
  const [roomError, setRoomError] = useState('');
  const [devicePage, setDevicePage] = useState(1);
  const [devices, setDevices] = useState<BrowseDevice[]>([]);
  const [deviceTotal, setDeviceTotal] = useState(0);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [deviceError, setDeviceError] = useState('');
  const selection = useRef({ user: '', home: '', room: 'all' });
  const currentUserId = selectedUser?.id || '';
  const currentHomeId = selectedHome?.id || '';

  const chooseUser = (user: BrowseUser | null) => {
    if (user && selection.current.user === user.id) return;
    selection.current = { user: user?.id || '', home: '', room: 'all' };
    setSelectedUser(user); setSelectedHome(null); setHomes([]); setRooms([]); setUnassigned(0);
    setRoomId('all'); setDevicePage(1); setDevices([]); setDeviceTotal(0);
    setHomeError(''); setRoomError(''); setDeviceError('');
    setHomeLoading(!!user); setRoomLoading(false); setDeviceLoading(false);
  };
  const chooseHome = (home: BrowseHome | null) => {
    if (home && selection.current.home === home.id) return;
    selection.current = { user: selection.current.user, home: home?.id || '', room: 'all' };
    setSelectedHome(home); setRooms([]); setUnassigned(0); setRoomId('all');
    setDevicePage(1); setDevices([]); setDeviceTotal(0); setRoomError(''); setDeviceError('');
    setRoomLoading(!!home); setDeviceLoading(!!home);
  };
  const chooseRoom = (next: string) => {
    if (selection.current.room === next) return;
    selection.current.room = next;
    setRoomId(next); setDevicePage(1); setDevices([]); setDeviceTotal(0); setDeviceError('');
    setDeviceLoading(true);
  };

  useEffect(() => {
    if (!isActive) return;
    const controller = new AbortController();
    setUserLoading(true); setUserError('');
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search, contact, page: String(userPage), pageSize: String(PAGE_SIZE) });
      void otaApi.request<{ users: BrowseUser[]; total: number }>(`/ota/database/browse/users?${params}`, undefined, { signal: controller.signal }).then(result => {
        if (controller.signal.aborted) return;
        const pages = Math.max(1, Math.ceil(Number(result.total) / PAGE_SIZE));
        if (userPage > pages) { setUserPage(pages); return; }
        setUsers(result.users); setUserTotal(Number(result.total));
        const selectedId = selection.current.user;
        if (selectedId && !result.users.some(user => user.id === selectedId)) chooseUser(null);
        else if (selectedId) setSelectedUser(result.users.find(user => user.id === selectedId) || null);
      }).catch(error => { if (!controller.signal.aborted) setUserError(failureText(error)); })
        .finally(() => { if (!controller.signal.aborted) setUserLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [isActive, search, contact, userPage, revision]);

  useEffect(() => {
    if (!isActive || !currentUserId) { setHomeLoading(false); return; }
    const controller = new AbortController();
    setHomeLoading(true); setHomeError('');
    void otaApi.request<{ homes: BrowseHome[] }>(`/ota/database/browse/users/${encodeURIComponent(currentUserId)}/homes`, undefined, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted || selection.current.user !== currentUserId) return;
      setHomes(result.homes);
      const selected = result.homes.find(home => home.id === selection.current.home);
      if (selected) setSelectedHome(selected);
      else chooseHome(result.homes[0] || null);
    }).catch(error => { if (!controller.signal.aborted && selection.current.user === currentUserId) setHomeError(failureText(error)); })
      .finally(() => { if (!controller.signal.aborted) setHomeLoading(false); });
    return () => controller.abort();
  }, [isActive, currentUserId, revision]);

  useEffect(() => {
    if (!isActive || !currentUserId || !currentHomeId) { setRoomLoading(false); return; }
    const controller = new AbortController();
    setRoomLoading(true); setRoomError('');
    void otaApi.request<{ rooms: BrowseRoom[]; unassignedDevices: number }>(`/ota/database/browse/users/${encodeURIComponent(currentUserId)}/homes/${encodeURIComponent(currentHomeId)}/rooms`, undefined, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted || selection.current.user !== currentUserId || selection.current.home !== currentHomeId) return;
      setRooms(result.rooms); setUnassigned(Number(result.unassignedDevices));
      const selected = selection.current.room;
      if (selected !== 'all' && selected !== 'unassigned' && !result.rooms.some(room => room.id === selected)) chooseRoom('all');
    }).catch(error => { if (!controller.signal.aborted && selection.current.user === currentUserId && selection.current.home === currentHomeId) setRoomError(failureText(error)); })
      .finally(() => { if (!controller.signal.aborted) setRoomLoading(false); });
    return () => controller.abort();
  }, [isActive, currentUserId, currentHomeId, revision]);

  useEffect(() => {
    if (!isActive || !currentUserId || !currentHomeId) { setDeviceLoading(false); return; }
    const controller = new AbortController();
    setDeviceLoading(true); setDeviceError('');
    const params = new URLSearchParams({ roomId, page: String(devicePage), pageSize: String(PAGE_SIZE) });
    const matchesSelection = () => selection.current.user === currentUserId && selection.current.home === currentHomeId && selection.current.room === roomId;
    void otaApi.request<{ devices: BrowseDevice[]; total: number }>(`/ota/database/browse/users/${encodeURIComponent(currentUserId)}/homes/${encodeURIComponent(currentHomeId)}/devices?${params}`, undefined, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted || !matchesSelection()) return;
      const pages = Math.max(1, Math.ceil(Number(result.total) / PAGE_SIZE));
      if (devicePage > pages) { setDevicePage(pages); return; }
      setDevices(result.devices); setDeviceTotal(Number(result.total));
    }).catch(error => { if (!controller.signal.aborted && matchesSelection()) setDeviceError(failureText(error)); })
      .finally(() => { if (!controller.signal.aborted) setDeviceLoading(false); });
    return () => controller.abort();
  }, [isActive, currentUserId, currentHomeId, roomId, devicePage, revision]);

  const selectedRoom = rooms.find(room => room.id === roomId);
  const roomLabel = roomId === 'all' ? 'All rooms' : roomId === 'unassigned' ? 'Unassigned devices' : selectedRoom?.name || 'Room';
  const userPages = Math.max(1, Math.ceil(userTotal / PAGE_SIZE));
  const devicePages = Math.max(1, Math.ceil(deviceTotal / PAGE_SIZE));
  const changeUserFilter = () => { chooseUser(null); setUsers([]); setUserTotal(0); setUserPage(1); };
  const pagination = (label: string, page: number, pages: number, total: number, loading: boolean, onPage: (value: number) => void) => <nav className="ota-db-pagination" aria-label={`${label} pages`}>
    <span>{count(total)} {label.toLowerCase()} · Page {count(page)} of {count(pages)}</span>
    <button type="button" disabled={loading || deletionBusy || page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
    <button type="button" disabled={loading || deletionBusy || page >= pages} onClick={() => onPage(page + 1)}>Next</button>
  </nav>;
  return <div className="ota-browser">
    <section className="ota-browser-users" aria-labelledby="ota-browse-users">
      <div className="ota-heading"><h3 id="ota-browse-users">Choose a user</h3><span className="ota-muted">Users are listed before you choose a home or room.</span></div>
      <div className="ota-browser-filters"><label>Filter users by<select value={contact} disabled={deletionBusy} onChange={event => { setContact(event.target.value as ContactFilter); changeUserFilter(); }}><option value="all">All users</option><option value="email">Email address</option><option value="phone">Phone number</option></select></label>
        <label>{contact === 'email' ? 'Find by email address' : contact === 'phone' ? 'Find by phone number' : 'Find a user'}<input type="search" value={search} maxLength={160} disabled={deletionBusy} placeholder={contact === 'email' ? 'Email address' : contact === 'phone' ? 'Phone number' : 'Name, email, phone number or user ID'} onChange={event => { setSearch(event.target.value); changeUserFilter(); }} /></label></div>
      {userError && <p role="alert" className="ota-error">{userError}</p>}
      {userLoading ? <p role="status">Loading users…</p> : <div className="ota-browser-user-list" role="group" aria-label="Users">{users.map(user => <button type="button" key={user.id} aria-pressed={selectedUser?.id === user.id} disabled={deletionBusy} onClick={() => chooseUser(user)}>
        <strong>{labelForUser(user)}</strong><span>{user.email || 'No email address'}</span><span>{user.phone_number || 'No phone number'}</span><small>{count(user.homes)} owned homes · {count(user.devices)} devices</small>
      </button>)}{!users.length && !userError && <p>No users match this filter.</p>}</div>}
      {pagination('Users', userPage, userPages, userTotal, userLoading, next => { chooseUser(null); setUserPage(next); setUsers([]); })}
    </section>

    <div className="ota-browser-layout">
      <section className="ota-browser-devices" aria-labelledby="ota-browse-devices">
        <div className="ota-heading"><div><h3 id="ota-browse-devices">Devices {selectedHome && `(${count(deviceTotal)})`}</h3><p className="ota-muted">{selectedHome ? `${selectedHome.name} / ${roomLabel}` : 'Select a user, then an owned home and room.'}</p></div></div>
        {!selectedUser ? <div className="ota-browser-empty"><Cpu aria-hidden="true" /><p>Choose a user above to browse their devices.</p></div> : homeLoading ? <p role="status">Loading owned homes…</p> : homeError ? <p>Owned homes could not be loaded. Refresh the database to retry.</p> : !selectedHome ? <p>This user has no owned homes. They may still be a member of another owner’s home; shared membership is not shown in this tree.</p> : <>
          {deviceError && <p role="alert" className="ota-error">{deviceError}</p>}
          {deviceLoading ? <p role="status">Loading devices…</p> : <div className="ota-browser-device-grid">{devices.map(device => <article className="ota-browser-device" key={device.id}>
            <div className="ota-heading"><span className="ota-browser-model">{device.model_code}</span><span className={device.is_online ? 'ota-online' : 'ota-muted'}>{device.is_online ? 'Online' : 'Offline'}</span></div>
            <div className="ota-browser-device-picture"><DevicePicture model={device.model_code} /></div>
            <h4>{device.custom_name}</h4><p>{device.room_name || 'Unassigned'}</p><small>{device.device_id}</small><p className="ota-muted">Firmware: {device.firmware_version || 'Not reported'}</p>
            <button type="button" className="ota-db-delete-link" disabled={deletionBusy} onClick={() => onReviewDelete('devices', device)} aria-label={`Review deletion of ${device.custom_name}`}>Review deletion</button>
          </article>)}{!devices.length && !deviceError && <p>No devices in this {roomId === 'all' ? 'home' : 'room'}.</p>}</div>}
          {pagination('Devices', devicePage, devicePages, deviceTotal, deviceLoading, next => { setDevicePage(next); setDevices([]); })}
        </>}
      </section>

      <aside className="ota-browser-navigation" aria-label="User, owned home and room selection">
        <h3>User, home &amp; room</h3>
        {!selectedUser ? <p className="ota-muted">Choose a user from the list above.</p> : <>
          <div className="ota-browser-selected-user"><strong>{labelForUser(selectedUser)}</strong><span>{selectedUser.email || 'No email address'}</span><span>{selectedUser.phone_number || 'No phone number'}</span>
            <button type="button" className="ota-db-delete-link" disabled={deletionBusy} onClick={() => onReviewDelete('users', selectedUser)}>Review user deletion</button></div>
          {homeError && <p role="alert" className="ota-error">{homeError}</p>}
          <label>Owned home<select value={currentHomeId} disabled={deletionBusy || homeLoading || !homes.length} onChange={event => chooseHome(homes.find(home => home.id === event.target.value) || null)}>
            {!homes.length && <option value="">{homeLoading ? 'Loading homes…' : homeError ? 'Could not load homes' : 'No owned homes'}</option>}{homes.map(home => <option key={home.id} value={home.id}>{home.name} · {count(home.devices)} devices</option>)}
          </select></label>
          {selectedHome && <><p className="ota-muted">{count(selectedHome.rooms)} rooms · {count(selectedHome.devices)} devices</p>
            <h4>Rooms</h4>{roomError && <p role="alert" className="ota-error">{roomError}</p>}
            {roomLoading ? <p role="status">Loading rooms…</p> : <div className="ota-browser-room-list">
              <button type="button" aria-pressed={roomId === 'all'} disabled={deletionBusy} onClick={() => chooseRoom('all')}><span>All rooms</span><span>{count(selectedHome.devices)}</span></button>
              <button type="button" aria-pressed={roomId === 'unassigned'} disabled={deletionBusy} onClick={() => chooseRoom('unassigned')}><span>Unassigned devices</span><span>{count(unassigned)}</span></button>
              {rooms.map(room => <div key={room.id} className="ota-browser-room-row"><button type="button" aria-pressed={roomId === room.id} disabled={deletionBusy} onClick={() => chooseRoom(room.id)}><span>{room.name}</span><span>{count(room.devices)}</span></button>
                <button type="button" className="ota-db-delete-link ota-browser-room-delete" disabled={deletionBusy} onClick={() => onReviewDelete('rooms', room)} aria-label={`Review deletion of ${room.name}`}>Review deletion</button></div>)}
              {!rooms.length && !roomError && <p className="ota-muted">No rooms created in this home.</p>}
            </div>}
          </>}
        </>}
      </aside>
    </div>
  </div>;
}
