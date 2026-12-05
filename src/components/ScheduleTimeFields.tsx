import { useId } from 'react';

export function ScheduleTimeFields({ onTime, offTime, offEnabled, onOnTimeChange, onOffTimeChange, onOffEnabledChange, disabled = false }: {
  onTime: string; offTime: string;
  offEnabled: boolean; onOffEnabledChange: (enabled: boolean) => void;
  onOnTimeChange: (value: string) => void; onOffTimeChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return <div className="schedule-time-fields grid grid-cols-1 gap-2.5 sm:grid-cols-2">
    <div className="rounded-xl border border-sky-200/80 bg-white p-2.5 shadow-2xs">
      <label htmlFor={id + '-on'} className="mb-1 block text-[11px] font-bold text-slate-700">Turn ON Time (IST)</label>
      <div className="flex items-center gap-1.5">
        <input id={id + '-on'} type="time" value={onTime} disabled={disabled} onChange={event => onOnTimeChange(event.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-sm font-bold text-slate-800" />
        <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700">ON</span>
      </div>
    </div>
    <div className="rounded-xl border border-sky-200/80 bg-white p-2.5 shadow-2xs">
      <label className="mb-1 flex min-h-11 items-center gap-2 text-xs font-bold text-slate-700"><input type="checkbox" checked={offEnabled} disabled={disabled}
        onChange={event => onOffEnabledChange(event.target.checked)} />Add an OFF time</label>
      <label htmlFor={id + '-off'} className="mb-1 block text-[11px] font-bold text-slate-700">Turn OFF Time (optional, IST)</label>
      <div className="flex items-center gap-1.5">
        <input id={id + '-off'} type="time" value={offTime} disabled={disabled || !offEnabled} onChange={event => onOffTimeChange(event.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-sm font-bold text-slate-800" />
        <button type="button" aria-label="Clear optional OFF time" disabled={disabled || !offEnabled} onClick={() => onOffEnabledChange(false)}
          className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-semibold text-sky-700 disabled:opacity-40">Clear OFF</button>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{offEnabled ? 'An OFF time earlier than ON runs the following day.' : 'No OFF action is scheduled. Add one only if needed.'}</p>
    </div>
  </div>;
}
