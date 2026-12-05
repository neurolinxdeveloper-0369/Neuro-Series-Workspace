import { useEffect, useRef, useState } from 'react';
import { ArrowRight, LoaderCircle, Power, Sparkles, Zap } from 'lucide-react';
import { deviceApi, type Device } from '../services/device';
import type { SceneRunResult, SmartRoutine } from '../services/routine';
import { authStorage } from '../services/auth';
import { getOffTargets } from '../../server/src/utils/quick-controls';
import { commandStatusLabel, deliverySummary } from '../utils/commandStatus';

export function QuickControls({ devices, roomId, roomName, routines, onSeeAll, onRunScene, runningId, canRunScenes }: {
  devices: Device[]; roomId: string | null; roomName: string;
  routines: SmartRoutine[]; onSeeAll: () => void;
  onRunScene: (scene: SmartRoutine) => Promise<SceneRunResult | null>;
  runningId: string | null; canRunScenes: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const operationInFlight = useRef(false);
  const mounted = useRef(true);
  const identity = useRef(authStorage.getSessionIdentity());
  const permission = useRef(canRunScenes); permission.current = canRunScenes;
  const globalRunning = useRef(runningId); globalRunning.current = runningId;
  const current = () => mounted.current && authStorage.isCurrentSession(identity.current);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const targets = getOffTargets(devices, roomId);
  const liveTargets = useRef(targets); liveTargets.current = targets;
  const scenes = routines.filter(scene => canRunScenes && scene.type === 'scene' && scene.isActive !== false &&
    (roomId === null || scene.roomId === roomId) && scene.actions.length > 0 && scene.actions.every(action =>
      devices.some(device => (device.device_id === action.deviceId || device.id === action.deviceId) &&
        device.can_control !== false && (roomId === null || device.room_id === roomId))));
  const currentScenes = useRef(scenes); currentScenes.current = scenes;

  const allOff = async () => {
    if (operationInFlight.current || globalRunning.current !== null || !current() || !liveTargets.current.length) return;
    const requestedTargets = [...liveTargets.current];
    operationInFlight.current = true;
    setBusy('all-off'); setMessage(commandStatusLabel('sending') + ' OFF requests.');
    let sent = 0, notSent = 0, unconfirmed = 0;
    const failures = new Set<string>();
    // Keep a bounded number of requests in flight; never queue offline commands.
    let next = 0;
    try { await Promise.all(Array.from({ length: Math.min(4, requestedTargets.length) }, async () => {
      while (next < requestedTargets.length) {
        if (!current()) return;
        const requested = requestedTargets[next++];
        const target = liveTargets.current.find(item => item.deviceId === requested.deviceId && item.channel === requested.channel);
        if (!target) { notSent++; failures.add(requested.deviceName + ' (access or registration changed)'); continue; }
        if (!target.online) { notSent++; failures.add(target.deviceName + ' (offline)'); continue; }
        try {
          const result = await deviceApi.controlSwitch(target.deviceId, target.channel, 'off');
          if (!current()) return;
          if (!result.success) throw new Error('Command failed');
          sent++;
        } catch { unconfirmed++; failures.add(target.deviceName); }
      }
    }));
    if (current()) setMessage(`OFF: ${deliverySummary({ sent, notSent, unconfirmed })} A device report is still needed.${failures.size ? ' Check before retrying: ' + [...failures].join(', ') + '.' : ''}`);
    } finally { operationInFlight.current = false; if (current()) setBusy(null); }
  };

  const runScene = async (scene: SmartRoutine) => {
    if (operationInFlight.current || globalRunning.current !== null || !permission.current || !current() || scene.type !== 'scene') return;
    const selected = currentScenes.current.find(item => item.id === scene.id);
    if (!selected) return;
    operationInFlight.current = true; setBusy(selected.id); setMessage(commandStatusLabel('sending') + ' ' + selected.name + ' requests.');
    try {
      const result = await onRunScene(selected);
      if (!current() || !permission.current) return;
      if (!result) { setMessage('Scene results are unavailable. Check routine history before trying again.'); return; }
      const accepted = result.results.filter(action => action.delivery === 'broker_accepted').length;
      const notSent = result.results.filter(action => action.delivery === 'not_sent').length;
      const unconfirmed = result.results.length - accepted - notSent;
      setMessage(`${selected.name}: ${deliverySummary({ sent: accepted, notSent, unconfirmed })} A device report is still needed.`);
    } catch {
      if (current() && permission.current) setMessage('Scene results are unavailable. Check routine history before trying again.');
    } finally { operationInFlight.current = false; if (current()) setBusy(null); }
  };

  return <section aria-label={`Quick controls for ${roomName}`} className="quick-controls-panel w-full rounded-3xl bg-white/35 p-3 sm:p-4">
    <header className="mb-3 flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><Zap className="size-5 text-slate-500" />Quick Controls</h2>
      {scenes.length > 0 && <button type="button" onClick={onSeeAll} className="flex min-h-11 items-center gap-1 text-xs font-semibold text-slate-500">See all<ArrowRight className="size-3.5" /></button>}
    </header>
    <p className="mb-3 text-xs leading-relaxed text-slate-600">All Off requests changes in {roomId === null ? 'all rooms in this home' : roomName}. Open a device card to view its controls.</p>
    {!targets.length && <p className="mb-3 text-xs text-slate-600">No supported switches are available for All Off here. Check the device’s registration and your control access.</p>}
    <div className="quick-controls-grid grid grid-cols-3 gap-2 sm:grid-cols-5">
      <button type="button" onClick={() => void allOff()} disabled={busy !== null || runningId !== null || targets.length === 0}
        aria-label={`Turn all devices off in ${roomName}`} className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-3xl border border-white bg-white/80 px-2 py-3 text-xs font-semibold text-slate-600 shadow-sm disabled:opacity-50">
        {busy === 'all-off' ? <LoaderCircle className="size-6 animate-spin" /> : <Power className="size-6" />}All Off
      </button>
      {scenes.slice(0, 4).map(scene => <button key={scene.id} type="button" disabled={busy !== null || runningId !== null}
        onClick={() => void runScene(scene)} className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-3xl border border-white bg-white/80 px-2 py-3 text-xs font-semibold text-slate-600 shadow-sm disabled:opacity-50">
        {busy === scene.id ? <LoaderCircle className="size-6 animate-spin" /> : <Sparkles className="size-6" />}<span className="break-words text-center">{scene.name}</span>
      </button>)}
    </div>
    {message && <p role="status" className="mt-3 text-xs leading-relaxed text-slate-600">{message}</p>}
  </section>;
}
