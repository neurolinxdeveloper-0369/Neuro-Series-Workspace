import { useId, useState } from 'react';
import { ChevronDown, Power, Search } from 'lucide-react';
import { HARDWARE_ICONS, hardwareIconLabel, matchesHardwareIcon } from '../utils/icons';
import { ApplianceIcon } from './ApplianceIcon';

export interface AssignmentIconPickerProps {
  /** The item being edited, for example Device or Switch 1. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

/** Selects only bundled artwork; stored paths and remote URLs are never rendered. */
export function AssignmentIconPicker({ label, value, onChange, disabled = false }: AssignmentIconPickerProps) {
  const pickerId = useId();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const selected = HARDWARE_ICONS.includes(value) ? value : '';
  const matches = HARDWARE_ICONS.filter(filename => matchesHardwareIcon(filename, query));
  const choose = (filename: string) => {
    if (disabled || (filename !== '' && !HARDWARE_ICONS.includes(filename))) return;
    onChange(filename);
    setExpanded(false);
    setQuery('');
  };

  return <div className="min-w-0 space-y-3">
    <button type="button" disabled={disabled} aria-label={`Choose icon for ${label}`}
      aria-expanded={expanded} aria-controls={pickerId}
      onClick={() => { if (!disabled) { setExpanded(!expanded); setQuery(''); } }}
      className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left disabled:opacity-50">
      <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-sky-50 p-2 text-sky-700">
        {selected ? <ApplianceIcon filename={selected} className="size-full" white={false} /> : <Power className="size-6" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{label} icon</span>
        <span className="block break-words text-xs text-slate-600">{selected ? hardwareIconLabel(selected) : 'Default model icon'}</span>
      </span>
      <ChevronDown aria-hidden="true" className={`size-5 shrink-0 text-sky-700 ${expanded ? 'rotate-180' : ''}`} />
    </button>
    {expanded && <div id={pickerId} role="region" aria-label={`Icons for ${label}`} className="min-w-0 space-y-3 rounded-xl border border-sky-100 bg-sky-50/50 p-3">
      <label className="block text-sm font-semibold">Search icons
        <span className="mt-2 flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
          <Search aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
          <input type="search" value={query} disabled={disabled} aria-label={`Search icons for ${label}`}
            onChange={event => { if (!disabled) setQuery(event.target.value); }}
            placeholder="Light, fan, socket…" className="min-h-11 min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </span>
      </label>
      <button type="button" disabled={disabled} aria-pressed={!selected} onClick={() => choose('')}
        className="min-h-11 w-full rounded-xl border border-sky-200 bg-white px-3 text-sm font-semibold text-sky-800 disabled:opacity-50">Use default model icon</button>
      <div className="grid max-h-72 min-w-0 grid-cols-4 gap-2 overflow-y-auto rounded-lg p-0.5">
        {matches.map(filename => <button key={filename} type="button" disabled={disabled}
          aria-label={`Select ${hardwareIconLabel(filename)}`} aria-pressed={selected === filename}
          onClick={() => choose(filename)}
          className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border p-2 disabled:opacity-50 ${selected === filename ? 'border-sky-600 bg-sky-100' : 'border-slate-200 bg-white'}`}>
          <ApplianceIcon filename={filename} white={false} lazy className="size-7 shrink-0" />
          <span className="line-clamp-2 w-full break-words text-center text-[10px] leading-tight">{hardwareIconLabel(filename)}</span>
        </button>)}
      </div>
      {!matches.length && <p role="status" className="text-sm text-slate-600">No icons match. Try light, fan or socket.</p>}
    </div>}
  </div>;
}
