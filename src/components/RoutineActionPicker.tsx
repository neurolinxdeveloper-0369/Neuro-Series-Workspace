export type RoutineActionValue = 'skip' | 'on' | 'off';

/** Explicit draft choices never issue device commands. */
export function RoutineActionPicker({ deviceName, switchName, value, disabled, onChange }: {
  deviceName: string; switchName: string; value: RoutineActionValue; disabled?: boolean;
  onChange: (value: RoutineActionValue) => void;
}) {
  return <label className="flex min-w-0 flex-col gap-2 rounded-xl border border-slate-200 bg-white p-2">
    <span className="break-words text-xs font-semibold text-slate-700 [overflow-wrap:anywhere]">{switchName}</span>
    <select aria-label={`Action for ${switchName} on ${deviceName}`} value={value} disabled={disabled}
      onChange={event => { const next = event.target.value; if (next === 'skip' || next === 'on' || next === 'off') onChange(next); }}
      className="min-h-11 w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-800 disabled:opacity-50">
      <option value="skip">Skip</option><option value="on">Turn ON</option><option value="off">Turn OFF</option>
    </select>
  </label>;
}
