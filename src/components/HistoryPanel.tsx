import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../services/api';
import { authStorage } from '../services/auth';
import { Modal } from './Modal';
import { commandStatusLabel, deliveryStatus } from '../utils/commandStatus';

type Outcome = 'sent' | 'pending' | 'observed' | 'unconfirmed' | 'failed' | 'reported';
type Command = { id: string; deviceId?: string; hardwareId?: string; channel: number; target: boolean; outcome: Outcome; created_at?: string; observed_at?: string; failure?: string; device?: string };
type RunAction = { index?: number; deviceId?: string; device?: string; channel?: number; switchName?: string; target?: 'on' | 'off' | boolean; sent: boolean; delivery?: 'broker_accepted' | 'not_sent' | 'unconfirmed'; hardwareConfirmed?: boolean; code?: string; reason?: string };
type Run = { id: string; name: string; created_at: string; scheduled_at?: string; results: RunAction[] | null; commands: Command[]; event_code?: string | null; event_detail?: { from?: string; to?: string; target?: string; actionCount?: number } | null };
type Energy = { periods: { period: string; kwh: number; samples?: number;unallocatedKwh?:number;gaps?:number;allocatedSamples?:number;legacyUnverified?:boolean }[];
  watts: number | null; lastReportedAt?: string | null; measuredAt?:string|null;quality?:string|null;sourceTimeVerified?: boolean; refreshedAt?: string;
  gaps?:{startAt:string|null;endAt:string;kwh:number;reason:string}[] };
const energyReasons:Record<string,string>={baseline:'First reading establishes a baseline; earlier usage is unknown.',prior_time_missing:'The earlier counter has no measurement time.',
  missing_measurement_time:'Source measurement time is unavailable.',counter_decrease:'Counter decreased; a reset has not been confirmed.',counter_discontinuity:'Counter continuity remains uncertain after a decrease.',
  cross_day_interval:'The interval spans midnight in IST and cannot be divided honestly between days.',future_clock_skew:'The device timestamp is ahead of receipt time.'};

const labels: Record<Outcome, string> = {
  pending: commandStatusLabel('sending'), sent: commandStatusLabel('sent'), observed: commandStatusLabel('reported'),
  unconfirmed: commandStatusLabel('unconfirmed'), failed: commandStatusLabel('unconfirmed'), reported: commandStatusLabel('reported'),
};

function when(date: string) {
  return Number.isFinite(Date.parse(date)) ? new Date(date).toLocaleString() : 'Time unavailable';
}

function CommandList({ commands, showTarget = true }: { commands: Command[]; showTarget?: boolean }) {
  return <ul className="divide-y divide-slate-200">
    {commands.map(item => <li key={item.id} className="space-y-1 py-3 text-sm">
      {showTarget && <p className="font-semibold">{item.device ? item.device + ' · ' : ''}Switch {item.channel} {item.target ? 'on' : 'off'}</p>}
      <p className="text-slate-700">{Object.hasOwn(labels, item.outcome) ? labels[item.outcome] : commandStatusLabel('unconfirmed')}{item.failure ? ' · ' + item.failure : ''}</p>
      {item.created_at && item.outcome !== 'reported' && <p className="text-xs text-slate-600">Requested {when(item.created_at)}</p>}
      {item.observed_at && <p className="text-xs text-slate-600">Reported {when(item.observed_at)}</p>}
    </li>)}
  </ul>;
}

export function RoutineRunDetails({ run }: { run: Run }) {
  const scheduleMessages: Record<string, string> = {
    SCHEDULE_WINDOW_MISSED: 'This scheduled minute was missed. The event was skipped; no catch-up commands were sent.',
    SCHEDULE_CHANGED: 'The schedule changed or was paused before publication. Its remaining commands were skipped.',
    SCHEDULE_RESULT_UNCONFIRMED: 'This earlier scheduled request has no complete result. Some commands may have arrived. It will not be sent again automatically.',
    SCHEDULE_COVERAGE_GAP: 'Scheduler history is incomplete for this interval. Earlier events or schedule revisions cannot be reconstructed. No catch-up commands were sent.',
  };
  const notice = run.event_code && Object.hasOwn(scheduleMessages,run.event_code) ? scheduleMessages[run.event_code] : undefined;
  const detail = run.event_detail;
  const event = notice && <div role="status" className="my-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p>{notice}</p>{detail?.from && detail.to && <p className="mt-1 text-xs">{when(detail.from)} – {when(detail.to)}</p>}{run.event_code === 'SCHEDULE_WINDOW_MISSED' && Number.isInteger(detail?.actionCount) && <p className="mt-1 text-xs">{detail!.actionCount} configured switch command(s) skipped.</p>}</div>;
  if (!run.results) return <>{event}<CommandList commands={run.commands} />{!notice && <p className="py-2 text-sm">Run outcome has not been recorded yet. Review device telemetry before running it again.</p>}</>;
  if (!run.results.length && notice) return <>{event}<CommandList commands={run.commands} /></>;
  const usedCommands = new Set<number>();
  return <>
    {event}
    <p className="py-2 text-xs text-slate-600">Broker acceptance records command delivery. Matching telemetry below reports device state.</p>
    <ul className="divide-y divide-slate-200">{run.results.map((result, index) => {
      const target = typeof result.target === 'boolean' ? result.target : result.target === undefined ? undefined : result.target === 'on';
      const commandIndex = run.commands.findIndex((command, candidate) => !usedCommands.has(candidate)
        && command.channel === result.channel && (target === undefined || command.target === target)
        && (result.deviceId && (command.deviceId || command.hardwareId) ? [command.deviceId, command.hardwareId].includes(result.deviceId) : Boolean(result.device && result.device === command.device)));
      if (commandIndex >= 0) usedCommands.add(commandIndex);
      const command = run.commands[commandIndex];
      // Legacy sent:false did not distinguish failures before and after publication.
      const delivery = result.delivery ?? (result.sent ? 'broker_accepted' : 'unconfirmed');
      const label = commandStatusLabel(deliveryStatus(delivery));
      return <li key={result.index ?? index} className="space-y-1 py-3 text-sm">
        <p className="font-semibold">{result.device || 'Device'}{result.channel ? ' · Switch ' + result.channel : ''}{result.switchName ? ' · ' + result.switchName : ''}{target === undefined ? '' : target ? ' ON' : ' OFF'}</p>
        <p className={delivery === 'broker_accepted' ? 'text-slate-700' : 'text-rose-800'}>{label}{result.code ? ' · ' + result.code : ''}</p>
        {result.reason && <p className="text-slate-700">{result.reason}</p>}
        {command && command.outcome !== 'failed' && <CommandList commands={[command]} showTarget={false} />}
      </li>;
    })}</ul>
    <CommandList commands={run.commands.filter((_, index) => !usedCommands.has(index))} />
  </>;
}

export function HistoryPanel({ kind, id, canManage, onClose, refreshRevision }: {
  kind: 'device' | 'routines' | 'energy'; id: string; canManage: boolean; refreshRevision: number; onClose: () => void;
}) {
  const [period, setPeriod] = useState<'day' | 'month'>('day');
  const [revision, setRevision] = useState(0);
  const [commands, setCommands] = useState<Command[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [energy, setEnergy] = useState<Energy>();
  const [watts, setWatts] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const path = '/devices/' + encodeURIComponent(id);
  const scopeKey = kind + ':' + id + ':' + period;
  const [loadedScope, setLoadedScope] = useState('');
  const sessionIdentity = useRef(authStorage.getSessionIdentity()).current;
  const mounted = useRef(true);
  const latest = useRef({ scopeKey, canManage, revision: 0 });
  if (latest.current.scopeKey !== scopeKey) latest.current = { scopeKey, canManage, revision: latest.current.revision + 1 };
  latest.current.canManage = canManage;
  const scopeRevision = latest.current.revision;
  const saveWork = useRef<number | null>(null);
  const dirtyThreshold = useRef(false);
  const thresholdKey = kind + ':' + id;
  const thresholdScope = useRef(thresholdKey);
  if (thresholdScope.current !== thresholdKey) { thresholdScope.current = thresholdKey; dirtyThreshold.current = false; }
  const current = () => mounted.current && latest.current.scopeKey === scopeKey && latest.current.revision === scopeRevision && authStorage.isCurrentSession(sessionIdentity);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setSaving(false); }, [scopeKey]);
  const visibleCommands = loadedScope === scopeKey ? commands : [];
  const visibleRuns = loadedScope === scopeKey ? runs : [];
  const visibleEnergy = loadedScope === scopeKey ? energy : undefined;

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError('');
      setMessage('');
      try {
        if (kind === 'device') {
          const response = await api.get<{ entries: Command[] }>(path + '/activity');
          if (!Array.isArray(response.entries)) throw new Error('Invalid history response');
          if (active && current()) { setCommands(response.entries); setLoadedScope(scopeKey); }
        } else if (kind === 'routines') {
          const response = await api.get<{ runs: Run[] }>('/routines/history/' + encodeURIComponent(id));
          if (!Array.isArray(response.runs)) throw new Error('Invalid history response');
          if (active && current()) { setRuns(response.runs); setLoadedScope(scopeKey); }
        } else {
          const response = await api.get<Energy>(path + '/energy?period=' + period);
          if (!Array.isArray(response.periods) || response.periods.some(point => !point || typeof point.period !== 'string' || !Number.isFinite(point.kwh) || point.kwh < 0)
            || response.periods.some(point=>point.unallocatedKwh!==undefined&&(!Number.isFinite(point.unallocatedKwh)||point.unallocatedKwh<0)
              || point.gaps!==undefined&&(!Number.isInteger(point.gaps)||point.gaps<0)||point.allocatedSamples!==undefined&&(!Number.isInteger(point.allocatedSamples)||point.allocatedSamples<0))
            || response.gaps!==undefined&&(!Array.isArray(response.gaps)||response.gaps.length>20||response.gaps.some(gap=>!gap||!Number.isFinite(gap.kwh)||gap.kwh<0||typeof gap.reason!=='string'||!Number.isFinite(Date.parse(gap.endAt))||gap.startAt!==null&&!Number.isFinite(Date.parse(gap.startAt))))
            || response.watts !== null && (!Number.isFinite(response.watts) || response.watts <= 0)) throw new Error('Invalid energy response');
          if (active && current()) {
            setEnergy(response);
            setLoadedScope(scopeKey);
            if (!dirtyThreshold.current) setWatts(response.watts === null ? '' : String(response.watts));
          }
        }
      } catch {
        if (active && current()) setError('Could not refresh history. Any previously loaded records may be out of date. Try refreshing.');
      } finally {
        if (active && current()) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [kind, path, id, period, revision, refreshRevision]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saveWork.current === scopeRevision || !current() || !latest.current.canManage || kind !== 'energy' || loadedScope !== scopeKey) return;
    const value = watts.trim() ? Number(watts) : null;
    if (value !== null && (!Number.isFinite(value) || value <= 0 || value > 1e9)) {
      setError('Enter a positive number of watts.');
      return;
    }
    saveWork.current = scopeRevision;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await api.put<{ success: boolean }>(path + '/energy-threshold', { watts: value });
      if (!current() || !latest.current.canManage) return;
      if (response.success !== true) throw new Error('Missing threshold acknowledgement');
      dirtyThreshold.current = false;
      setMessage(value === null ? 'Threshold removed.' : 'Threshold saved.');
    } catch {
      if (current()) setError('Threshold could not be saved.');
    } finally {
      if (saveWork.current === scopeRevision) saveWork.current = null;
      if (current()) setSaving(false);
    }
  }

  const maxKwh = Math.max(0.001, ...(visibleEnergy?.periods ?? []).map(point => point.kwh));

  return <Modal title={kind === 'device' ? 'Device activity' : kind === 'routines' ? 'Routine history' : 'Energy history'} onClose={onClose}>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={saving} onClick={() => setRevision(value => value + 1)} className="min-h-11 rounded-lg bg-slate-100 px-3 text-sm font-semibold">Refresh</button>
      {kind === 'energy' && (['day', 'month'] as const).map(value =>
        <button key={value} type="button" disabled={saving} aria-pressed={value === period} onClick={() => setPeriod(value)}
          className="min-h-11 rounded-lg border border-slate-200 px-3 text-sm font-semibold aria-pressed:bg-sky-100">
          {value === 'day' ? 'Daily' : 'Monthly'}
        </button>
      )}
    </div>
    {loading && <p role="status" className="py-3 text-sm">Loading…</p>}
    {error && <p role="alert" className="py-2 text-sm text-rose-800">{error}</p>}
    {kind === 'device' && <>
      {!loading && !error && !visibleCommands.length && <p className="py-3 text-sm">No recorded commands yet.</p>}
      <p className="mt-3 text-xs text-slate-600">Past reports describe the state at their recorded time. They do not confirm the current state.</p>
      <CommandList commands={visibleCommands} />
    </>}
    {kind === 'routines' && <>
      {!loading && !error && !visibleRuns.length && <p className="py-3 text-sm">No routine runs recorded for this location yet.</p>}
      {visibleRuns.map(run => <details key={run.id} className="my-2 rounded-xl border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm font-semibold">{run.name} · {run.scheduled_at ? 'Scheduled' : 'Manual'} · {when(run.scheduled_at ?? run.created_at)}</summary>
        <RoutineRunDetails run={run} />
      </details>)}
    </>}
    {kind === 'energy' && <>
      <p className="my-3 text-sm text-slate-600">Only ordered counter intervals with source times on the same IST day are allocated to that day. Delayed measurements are accepted for up to 24 hours and do not prove a live connection. Decreases do not prove a reset. Missing times, uncertain counters and intervals across midnight remain unallocated. Gaps are not estimated. Physical meter or billing accuracy has not been verified.</p>
      {visibleEnergy?.lastReportedAt && <p className="mb-3 text-xs text-slate-600">Last energy report received: {when(visibleEnergy.lastReportedAt)}. {visibleEnergy.measuredAt ? 'Measured '+when(visibleEnergy.measuredAt)+'. ' : ''}{visibleEnergy.sourceTimeVerified ? 'Source timestamp recorded; this does not validate the physical meter.' : 'Receipt time; a usable source measurement time is unavailable.'}</p>}
      {visibleEnergy && !visibleEnergy.lastReportedAt && <p className="mb-3 text-xs text-slate-600">The last energy report time is unavailable. Historical totals do not imply live readings.</p>}
      {!loading && !error && !visibleEnergy?.periods.length && <p className="py-2 text-sm">No energy readings collected yet.</p>}
      <ul className="space-y-2">
        {visibleEnergy?.periods.map(point => <li key={point.period} className="grid grid-cols-[6rem_1fr_auto] items-center gap-2 text-xs sm:text-sm">
          <span>{point.period}</span>
          <span className="h-2 rounded-full bg-sky-100" aria-hidden="true"><span className="block h-full rounded-full bg-sky-700" style={{ width: `${point.kwh / maxKwh * 100}%` }} /></span>
          <span>{point.allocatedSamples===0&&point.gaps ? 'No allocated interval' : point.kwh.toLocaleString(undefined, { maximumFractionDigits: 4 })+' kWh'}{point.legacyUnverified?' · legacy/unverified':''}{(point.unallocatedKwh??0)>0&&<span className="block text-amber-800">{point.unallocatedKwh!.toLocaleString(undefined,{maximumFractionDigits:4})} kWh unallocated</span>}</span>
        </li>)}
      </ul>
      {!!visibleEnergy?.gaps?.length&&<section className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3"><h3 className="text-sm font-semibold">Unallocated intervals and data gaps</h3><ul className="divide-y divide-amber-200">{visibleEnergy.gaps.map((gap,index)=><li key={index} className="py-2 text-xs"><p>{gap.startAt?when(gap.startAt):'Earlier time unknown'} → {when(gap.endAt)}</p><p>{energyReasons[gap.reason]||'This interval cannot be allocated reliably.'}</p>{gap.kwh>0&&<p>{gap.kwh.toLocaleString(undefined,{maximumFractionDigits:4})} kWh retained without a daily allocation.</p>}</li>)}</ul></section>}
      {canManage && visibleEnergy && <form className="mt-5 space-y-2 border-t border-slate-200 pt-4" onSubmit={save}>
        <label className="grid gap-2 text-sm font-semibold">
          Power threshold (W)
          <input type="number" disabled={saving} min="0.01" max="1000000000" step="any" value={watts} onChange={event => { dirtyThreshold.current = true; setWatts(event.target.value); }}
            placeholder="Leave blank to turn off" className="min-h-11 rounded-lg border border-slate-300 px-3 text-base" />
        </label>
        <p className="text-xs text-slate-600">Creates an in-app alert when power crosses the threshold from below.</p>
        <button type="submit" disabled={saving || loading} className="min-h-11 rounded-lg bg-sky-700 px-3 text-sm font-semibold text-white">Save threshold</button>
      </form>}
      {message && <p role="status" className="pt-2 text-sm text-emerald-800">{message}</p>}
    </>}
  </Modal>;
}
