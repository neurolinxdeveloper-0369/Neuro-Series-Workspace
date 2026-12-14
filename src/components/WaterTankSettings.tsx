import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parseWaterTankConfig, type WaterTankConfig } from '../../server/src/config/water-tank';
import { WaterTankConfigFields } from './WaterTankConfigFields';
import { createWaterTankDraft, buildWaterTankConfig } from '../utils/waterTankDraft';
import { deviceApi, type Device } from '../services/device';
import { authStorage } from '../services/auth';
import { isDeviceOnline } from '../utils/deviceFreshness';

export function WaterTankSettings({ device, disabled = false, onBusyChange, onSaved }: {
  device: Pick<Device, 'id'> & Partial<Device>;
  disabled?: boolean;
  onBusyChange: (busy: boolean) => void;
  onSaved: (config: WaterTankConfig) => void;
}) {
  const [draft, setDraft] = useState(() => createWaterTankDraft(parseWaterTankConfig(device.water_tank_config)));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const [session] = useState(() => authStorage.getSessionIdentity());
  const latest = useRef({ device, disabled });
  useLayoutEffect(() => { latest.current = { device, disabled }; }, [device, disabled]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && authStorage.isCurrentSession(session) && latest.current.device.id === device.id
    && latest.current.device.home_id === device.home_id;
  const canSend = () => current() && !latest.current.disabled && latest.current.device.model_code === 'TNK'
    && latest.current.device.can_control !== false && isDeviceOnline(latest.current.device) && navigator.onLine !== false;

  async function save() {
    if (inFlight.current || !canSend()) return;
    const result = buildWaterTankConfig(draft);
    if (!result.config) { setError(result.error || 'Enter valid tank heights.'); return; }
    inFlight.current = true; setBusy(true); onBusyChange(true); setError(''); setMessage('');
    try {
      const receipt = await deviceApi.updateWaterTankConfig(device.id, result.config);
      if (!current()) return;
      setDraft(createWaterTankDraft(receipt.config));
      onSaved(receipt.config);
      setMessage('Configuration saved. Request sent to the device; hardware application is not yet confirmed.');
    } catch {
      if (current()) setError('The configuration request could not be confirmed. Check the connection and try again.');
    } finally {
      inFlight.current = false; onBusyChange(false);
      if (current()) setBusy(false);
    }
  }

  return <section aria-label="Tank height configuration" className="mt-4 min-w-0 border-t border-slate-200 pt-4">
    <h2 className="text-base font-bold text-slate-900">Tanks and sumps</h2>
    <p className="mt-1 mb-4 text-xs leading-relaxed text-slate-600">Set each sensor's full water height in centimetres. Leave an optional sump height blank to show only tanks.</p>
    <WaterTankConfigFields value={draft} onChange={setDraft} disabled={disabled || busy} />
    <button type="button" onClick={() => void save()} disabled={disabled || busy || !isDeviceOnline(device) || device.can_control === false}
      className="mt-4 min-h-11 w-full rounded-xl bg-sky-700 px-4 font-semibold text-white disabled:opacity-50">
      {busy ? 'Sending configuration…' : 'Save tank configuration'}
    </button>
    {!isDeviceOnline(device) && <p className="mt-2 text-xs text-slate-600">Reconnect the device before sending height changes.</p>}
    {message && <p role="status" className="mt-3 rounded-xl bg-sky-50 p-3 text-xs leading-relaxed text-sky-900">{message}</p>}
    {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs leading-relaxed text-rose-900">{error}</p>}
  </section>;
}
