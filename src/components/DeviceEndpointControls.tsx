import { useEffect, useRef, useState } from 'react';
import { getControllableRelayChannels, getRelayControl } from '../../server/src/config/device-models';
import { deviceApi, type Device } from '../services/device';
import { authStorage } from '../services/auth';
import { isDeviceOnline } from '../utils/deviceFreshness';
import { commandStatusLabel, commandStatusDescription } from '../utils/commandStatus';

type Pending = { channel: number; target: boolean; requestedAt: number; baseline: number; expiresAt: number; sequence: number };

export function DeviceEndpointControls({ device, online, readOnlyReason }: { device: Device; online: boolean; readOnlyReason?: string }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirm, setConfirm] = useState<{ channel: number; name: string; target: boolean } | null>(null);
  const [message, setMessage] = useState('');
  const [feedbackChannel, setFeedbackChannel] = useState<number | null>(null);
  const mounted = useRef(true);
  const session = useRef(authStorage.getSessionIdentity()).current;
  const latest = useRef({ device, online }); latest.current = { device, online };
  const active = useRef<Pending | null>(null);
  const sequence = useRef(0);
  const endpoints = Array.isArray(device.endpoints) ? device.endpoints.filter(endpoint => endpoint && typeof endpoint.id === 'string') : [];
  const controls = getControllableRelayChannels(device.model_code, endpoints);
  const available = online && isDeviceOnline(device);
  const canControl = device.can_control !== false && !readOnlyReason;
  const current = () => mounted.current && authStorage.isCurrentSession(session) && latest.current.device.id === device.id;
  const canSend = (channel: number) => current() && !readOnlyReason && latest.current.online && isDeviceOnline(latest.current.device) && latest.current.device.can_control !== false && navigator.onLine !== false && !!getRelayControl(latest.current.device.model_code, channel, latest.current.device.endpoints);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; active.current = null; }; }, []);
  useEffect(() => {
    active.current = null; setPending(null); setConfirm(null); setMessage(''); setFeedbackChannel(null);
  }, [device.id]);
  useEffect(() => {
    if (available && canControl) return;
    active.current = null; setPending(null); setConfirm(null);
  }, [available, canControl]);
  useEffect(() => {
    if (active.current && !getRelayControl(device.model_code, active.current.channel, device.endpoints)) { active.current = null; setPending(null); setConfirm(null); }
  }, [device.endpoints, device.model_code]);
  useEffect(() => {
    if (!pending || active.current !== pending) return;
    const stamp = Date.parse(device.switch_reported_at?.[String(pending.channel)] || '');
    const fresh = Number.isFinite(stamp) && stamp > pending.baseline && stamp >= pending.requestedAt && stamp <= Date.now() + 5000 && Date.now() - stamp <= 12000;
    if (fresh && device.switches?.[String(pending.channel)] === pending.target) {
      active.current = null; setPending(null); setMessage(commandStatusLabel('reported') + '. ' + commandStatusDescription('reported')); return;
    }
    const timer = setTimeout(() => {
      if (!current() || active.current !== pending) return;
      active.current = null; setPending(null); setMessage(commandStatusLabel('unconfirmed') + '. ' + commandStatusDescription('unconfirmed', 'report'));
    }, Math.max(0, pending.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [pending, device.switches, device.switch_reported_at]);

  async function send(channel: number, target: boolean) {
    if (active.current || !canSend(channel)) return;
    const request: Pending = { channel, target, requestedAt: Date.now(), baseline: Date.parse(device.switch_reported_at?.[String(channel)] || '') || -Infinity, expiresAt: Date.now() + 3000, sequence: ++sequence.current };
    active.current = request; setPending(request); setConfirm(null); setFeedbackChannel(channel); setMessage(commandStatusLabel('sending') + ' ' + commandStatusDescription('sending'));
    try {
      const result = await deviceApi.controlSwitch(device.device_id || device.id, channel, target ? 'on' : 'off');
      if (!current() || active.current !== request) return;
      if (!result.success) throw new Error('Not accepted');
      setMessage(commandStatusLabel('sent') + '. ' + commandStatusDescription('sent'));
    } catch {
      if (!current() || active.current !== request) return;
      active.current = null; setPending(null); setMessage(commandStatusLabel('unconfirmed') + '. ' + commandStatusDescription('unconfirmed'));
    }
  }

  return <section className="space-y-4 rounded-3xl bg-white p-4 text-slate-900 shadow-sm sm:p-6">
    <div><h2 className="text-lg font-bold">Controls and readings</h2><p className="mt-1 text-sm text-slate-600">{available ? 'Values update when the device reports them.' : 'Device offline. Any readings shown are the last reported values.'}</p>{readOnlyReason ? <p className="mt-2 text-sm text-slate-600">{readOnlyReason}</p> : !canControl && <p className="mt-2 text-sm text-slate-600">View-only access. Device controls are unavailable.</p>}{!controls.length && endpoints.some(endpoint => endpoint.endpoint_type === 'RELAY') && <p className="mt-2 text-sm text-slate-600">This model has no supported switch command for its registered endpoints.</p>}</div>
    {!endpoints.length && <p className="text-sm text-slate-600">No controls or sensors have been registered for this device.</p>}
    <ul className="divide-y divide-slate-200">{endpoints.map(endpoint => {
      const control = controls.find(item => item.endpointIndex === endpoint.endpoint_index);
      const state = control ? device.switches?.[String(control.channel)] : undefined;
      const reading = endpoint.state?.reading;
      const validReading = reading && (typeof reading.value === 'boolean' || typeof reading.value === 'number' && Number.isFinite(reading.value));
      const reportedAt = typeof reading?.reportedAt === 'string' ? new Date(reading.reportedAt) : null;
      return <li key={endpoint.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"><div><p className="font-semibold">{endpoint.name || 'Registered endpoint'}</p><p className="text-sm text-slate-600">{endpoint.endpoint_type === 'RELAY' ? typeof state === 'boolean' ? `Last reported ${state ? 'On' : 'Off'}` : 'State unknown' : validReading ? (typeof reading.value === 'boolean' ? reading.value ? 'Active' : 'Inactive' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(reading.value)) + (typeof reading.unit === 'string' && reading.unit ? ' ' + reading.unit : '') : 'No reading yet'}</p>{reportedAt && Number.isFinite(reportedAt.valueOf()) && reportedAt.valueOf() <= Date.now() + 5000 && <time className="text-xs text-slate-500" dateTime={reportedAt.toISOString()}>{reportedAt.toLocaleString()}</time>}</div>{control && canControl && <div className="flex gap-2">{[true, false].map(target => <button key={String(target)} type="button" aria-label={endpoint.name + (target ? ' on' : ' off')} disabled={!available || !!pending || state === target} className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold disabled:opacity-50" onClick={() => { if (canSend(control.channel) && !active.current) setConfirm({ channel: control.channel, name: endpoint.name, target }); }}>{target ? 'On' : 'Off'}</button>)}</div>}
        {confirm && control?.channel === confirm.channel && canControl && <div className="w-full rounded-xl bg-slate-100 p-3"><p className="text-sm">Request {confirm.name} {confirm.target ? 'on' : 'off'}?</p><div className="mt-2 flex gap-2"><button type="button" className="min-h-11 px-3 font-semibold" onClick={() => setConfirm(null)}>Cancel</button><button type="button" disabled={!available || !!pending || !getRelayControl(device.model_code, confirm.channel, endpoints)} className="min-h-11 rounded-xl bg-sky-700 px-3 font-semibold text-white disabled:opacity-50" onClick={() => void send(confirm.channel, confirm.target)}>Confirm</button></div></div>}
        {control?.channel === feedbackChannel && message && <div className="w-full rounded-xl bg-sky-50 p-3" role="status">{pending && <p className="text-sm">Requested {pending.target ? 'ON' : 'OFF'} on channel {pending.channel}. Waiting for a fresh device report.</p>}<p className="text-sm text-slate-700">{message}</p></div>}
      </li>;
    })}</ul>
  </section>;
}
