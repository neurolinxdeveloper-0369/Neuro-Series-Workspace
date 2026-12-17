import { useEffect, useRef, useState, type FormEvent } from 'react';
import { deviceApi, type ManagedDevice, type Device } from '../services/device';
import { authStorage } from '../services/auth';
import { ApiError } from '../services/api';
import type { Room } from '../services/home';
import { Modal } from './Modal';
import { SwitchDisplayConfigEditor } from './SwitchDisplayConfigEditor';
import { WaterTankSettings } from './WaterTankSettings';
import { getDeviceModel, getControllableRelayChannels } from '../../server/src/config/device-models';
import { isDeviceOnline } from '../utils/deviceFreshness';
import { waterTankConfigId } from '../../server/src/config/water-tank';

export interface DeviceManagementProps {
  device: { id: string; custom_name: string; room_id: string | null; home_id?: string; device_id?: string } & Partial<Device>;
  rooms: Room[];
  devices?: ManagedDevice[];
  onSaved: (updated: ManagedDevice) => void;
  onRemoved: () => void;
  expanded?: boolean;
  standalone?: boolean;
  onBusyChange?: (busy: boolean) => void;
}

export function managementError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 403 || error.status === 404) return 'This record is unavailable or you no longer have permission to manage it. Refresh before trying again.';
    return error.message.replace(/^API Error \[\d+\]:\s*/, '');
  }
  return error instanceof Error ? error.message : fallback;
}

export function DeviceManagement(props: DeviceManagementProps) {
  return <DeviceManagementForm key={`${props.device.id}:${props.device.home_id || ''}`} {...props} />;
}

function DeviceManagementForm({ device, rooms, devices, onSaved, onRemoved, expanded, standalone = false, onBusyChange }: DeviceManagementProps) {
  const [name, setName] = useState(device.custom_name);
  const [room, setRoom] = useState(device.room_id ?? '');
  const [busy, setBusy] = useState(false);
  const [ledBusy, setLedBusy] = useState(false);
  const ledInFlight = useRef(false);
  const [tankBusy, setTankBusy] = useState(false);
  const tankInFlight = useRef(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const identity = useRef(authStorage.getSessionIdentity());
  const current = () => mounted.current && authStorage.isCurrentSession(identity.current);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const availableRooms = rooms.filter(item => !device.home_id || item.home_id === device.home_id);
  const roomValid = !room || availableRooms.some(item => item.id === room);
  const nameValid = !!name.trim() && name.trim().length <= 80 && !/[\u0000-\u001f\u007f]/.test(name.trim());
  const confirmationValue = device.custom_name || device.device_id || device.id;
  const locked = busy || ledBusy || tankBusy;
  const ledSupported = device.model_code && getDeviceModel(device.model_code)?.supportsDisplayConfig
    && getControllableRelayChannels(device.model_code, device.endpoints).length > 0;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || ledInFlight.current || tankInFlight.current || !current()) return;
    setError(''); setMessage('');
    if (!nameValid) { setError('Enter a device name of up to 80 characters.'); return; }
    if (!roomValid) { setError(device.model_code === 'TNK' ? 'The selected room is unavailable. Choose a room in this home or Home only (no room).' : 'The selected room is unavailable. Choose a room in this home or Unassigned.'); return; }
    inFlight.current = true; setBusy(true); onBusyChange?.(true);
    try {
      const updated = await deviceApi.updateDetails(device.id, name.trim(), room || null);
      if (!current()) return;
      if (device.home_id && updated.home_id !== device.home_id) throw new Error('The device location changed. Refresh before trying again.');
      setName(updated.custom_name); setRoom(updated.room_id ?? '');
      setMessage('Device details saved.'); onSaved(updated);
    } catch (failure) {
      if (current()) setError(managementError(failure, 'Unable to save changes. Try again.'));
    } finally {
      inFlight.current = false;
      onBusyChange?.(false);
      if (current()) setBusy(false);
    }
  }

  async function remove() {
    if (inFlight.current || ledInFlight.current || tankInFlight.current || !current() || confirmation !== confirmationValue) return;
    inFlight.current = true; setBusy(true); onBusyChange?.(true); setError(''); setMessage('');
    try {
      await deviceApi.removeDevice(device.id);
      if (!current()) return;
      setConfirmRemove(false); onRemoved();
    } catch (failure) {
      if (current()) setError(managementError(failure, 'Unable to delete the device. Try again.'));
    } finally {
      inFlight.current = false;
      onBusyChange?.(false);
      if (current()) setBusy(false);
    }
  }

  const Container = standalone ? 'section' : 'details';
  return (
    <Container {...(standalone ? { 'aria-label': 'Device settings' } : { open: expanded })}
      className={`${standalone ? '' : 'mt-4 '}rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm sm:p-5`}>
      {!standalone && <summary className="min-h-11 cursor-pointer font-semibold text-slate-900">Manage device</summary>}
      <form onSubmit={save} className={`${standalone ? '' : 'mt-3 '}grid gap-3`}>
        <label className="grid gap-1.5 font-medium text-slate-800">
          Device name
          <input value={name} onChange={event => setName(event.target.value)} required maxLength={80} disabled={locked}
            className="min-h-11 rounded-xl border border-slate-300 px-3 text-base disabled:opacity-60" />
        </label>
        <label className="grid gap-1.5 font-medium text-slate-800">
          {device.model_code === 'TNK' ? 'Room (optional)' : 'Move to room'}
          <select value={room} onChange={event => setRoom(event.target.value)} disabled={locked} aria-invalid={!roomValid}
            className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-base disabled:opacity-60">
            <option value="">{device.model_code === 'TNK' ? 'Home only (no room)' : 'Unassigned'}</option>
            {!roomValid && <option value={room} disabled>Current room unavailable — choose a destination</option>}
            {availableRooms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <p className="text-xs leading-relaxed text-slate-600">{device.model_code === 'TNK' ? 'Roof tanks and sumps do not need a room. Home only keeps this device in All devices for this home.' : 'Rooms belong to this home. Unassigned keeps the device in the home without a room.'}</p>
        <button type="submit" disabled={locked || !nameValid || !roomValid}
          className="min-h-11 rounded-xl bg-sky-700 px-4 font-semibold text-white disabled:opacity-50">
          {busy && !confirmRemove ? 'Saving…' : 'Save changes'}
        </button>
      </form>
      {device.model_code === 'TNK' && <WaterTankSettings key={`${device.id}:${device.home_id || ''}`}
        device={device} disabled={busy || ledBusy || confirmRemove}
        onBusyChange={value => { tankInFlight.current = value; if (mounted.current) setTankBusy(value); onBusyChange?.(value || inFlight.current || ledInFlight.current); }}
        onSaved={config => {
          if (!current() || !device.home_id || !device.device_id) return;
          onSaved({ id: device.id, home_id: device.home_id, device_id: device.device_id, room_id: device.room_id,
            custom_name: device.custom_name, water_tank_config: config,
            ...(waterTankConfigId(config) !== waterTankConfigId(device.water_tank_config) ? { water_levels: {}, water_level_reported_at: {} } : {}) });
        }} />}
      {ledSupported && <div className="mt-4 min-w-0 border-t border-slate-200 pt-4">
        <SwitchDisplayConfigEditor deviceId={device.device_id || device.id} homeId={device.home_id} devices={devices}
          online={isDeviceOnline(device)} canControl={!busy && !confirmRemove && device.can_control !== false}
          onBusyChange={value => { ledInFlight.current = value; if (mounted.current) setLedBusy(value); onBusyChange?.(value || inFlight.current || tankInFlight.current); }} />
      </div>}
      <div className="mt-4 border-t border-slate-200 pt-3">
        <button type="button" disabled={locked} onClick={() => { if (ledInFlight.current || tankInFlight.current) return; setError(''); setConfirmation(''); setConfirmRemove(true); }} className="min-h-11 font-semibold text-rose-700 disabled:opacity-50">Delete device</button>
      </div>
      {message && <p role="status" className="mt-2 text-emerald-800">{message}</p>}
      {error && !confirmRemove && <p role="alert" className="mt-2 text-rose-800">{error}</p>}
      {confirmRemove && <Modal title="Delete device?" onClose={() => { if (!inFlight.current) { setConfirmRemove(false); setError(''); } }}>
        <div className="grid gap-4 text-sm">
          <div className="rounded-2xl bg-rose-50 p-4 text-rose-950">
            <p className="break-words font-bold">{device.custom_name || 'Unnamed device'}</p>
            <p className="mt-1 break-all text-xs">{device.device_id || device.id}</p>
            <p className="mt-3 leading-relaxed">This permanently deletes this device’s registration and saved history. Routines that use it will be disabled and their actions for this device removed. Review them in Routines before enabling them again. Members will lose access to it.</p>
            <p className="mt-2 leading-relaxed">Physical hardware is not reset or switched off. It must be added again to use it in the app.</p>
          </div>
          <label className="grid gap-2 font-medium">Type <strong className="break-all">{confirmationValue}</strong> to confirm
            <input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" spellCheck={false} disabled={busy}
              className="min-h-11 rounded-xl border border-slate-300 px-3 text-base" />
          </label>
          {error && <p role="alert" className="text-rose-800">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => { setConfirmRemove(false); setError(''); }} className="min-h-11 rounded-xl bg-slate-100 px-4 font-semibold disabled:opacity-50">Cancel</button>
            <button type="button" disabled={busy || confirmation !== confirmationValue} onClick={() => void remove()} className="min-h-11 rounded-xl bg-rose-700 px-4 font-semibold text-white disabled:opacity-50">{busy ? 'Deleting…' : 'Delete device'}</button>
          </div>
        </div>
      </Modal>}
    </Container>
  );
}
