import { useRef } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { MAX_WATER_VESSELS } from '../../server/src/config/water-tank';
import type { WaterTankDraftVessel } from '../utils/waterTankDraft';

export function WaterTankConfigFields({ value, onChange, disabled = false }: {
  value: WaterTankDraftVessel[];
  onChange: (value: WaterTankDraftVessel[]) => void;
  disabled?: boolean;
}) {
  const nextNumber = useRef({ tank: 1, sump: 1 });
  const change = (id: string, patch: Partial<WaterTankDraftVessel>) => {
    if (!disabled) onChange(value.map(row => row.id === id ? { ...row, ...patch } : row));
  };
  const add = (kind: 'tank' | 'sump') => {
    if (disabled || value.length >= MAX_WATER_VESSELS) return;
    for (const vessel of value) {
      const number = Number(vessel.id.split('_')[1]);
      if (Number.isInteger(number)) nextNumber.current[vessel.kind] = Math.max(nextNumber.current[vessel.kind], number + 1);
    }
    const number = nextNumber.current[kind]++;
    onChange([...value, { id: `${kind}_${number}`, kind, name: `${kind === 'tank' ? 'Tank' : 'Sump'} ${number}`, heightCm: '' }]);
  };

  return <section aria-label="Tank and sump heights" className="min-w-0 space-y-3 rounded-2xl border border-sky-100 bg-sky-50/50 p-3 sm:p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 className="font-bold text-slate-900">Tanks and sumps</h3>
      <span className="text-xs text-slate-600">{value.length} / {MAX_WATER_VESSELS} containers</span>
    </div>
    <p className="text-xs leading-relaxed text-slate-600">Measure each container’s usable height in centimetres. A sump is optional; leave its height blank if you do not use one. Each configured container needs its own sensor.</p>
    {value.map(row => <fieldset key={row.id} disabled={disabled} className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-3">
      <legend className="px-1 text-sm font-semibold text-sky-900">{row.kind === 'tank' ? 'Tank' : 'Sump · optional'}</legend>
      <div className="flex items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-medium text-slate-800">
          {row.kind === 'tank' ? 'Tank name' : 'Sump name'}
          <input aria-label={`${row.kind === 'tank' ? 'Tank' : 'Sump'} ${row.id.split('_')[1]} name`} value={row.name} maxLength={40} onChange={event => change(row.id, { name: event.target.value })}
            className="min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-base disabled:opacity-60" />
        </label>
        <button type="button" aria-label={`Remove ${row.name || row.id}`}
          disabled={disabled || row.kind === 'tank' && value.filter(vessel => vessel.kind === 'tank').length === 1}
          onClick={() => { if (!disabled && !(row.kind === 'tank' && value.filter(vessel => vessel.kind === 'tank').length === 1)) onChange(value.filter(vessel => vessel.id !== row.id)); }}
          className="grid size-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 disabled:opacity-30">
          <Trash2 aria-hidden="true" className="size-4" />
        </button>
      </div>
      <label className="grid gap-1.5 text-sm font-medium text-slate-800">
        {row.kind === 'tank' ? 'Tank height (cm)' : 'Sump height (cm) · optional'}
        <input aria-label={`${row.kind === 'tank' ? 'Tank' : 'Sump'} ${row.id.split('_')[1]} height in centimetres`} type="number" min="1" max="10000" step="any" inputMode="decimal"
          value={row.heightCm} onChange={event => change(row.id, { heightCm: event.target.value })}
          placeholder={row.kind === 'sump' ? 'Leave blank without a sump' : 'Enter tank height'}
          className="min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-base disabled:opacity-60" />
      </label>
    </fieldset>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={disabled || value.length >= MAX_WATER_VESSELS} onClick={() => add('tank')}
        className="flex min-h-11 items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3 text-sm font-semibold text-sky-800 disabled:opacity-50"><Plus aria-hidden="true" className="size-4" />Add tank</button>
      <button type="button" disabled={disabled || value.length >= MAX_WATER_VESSELS} onClick={() => add('sump')}
        className="flex min-h-11 items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3 text-sm font-semibold text-sky-800 disabled:opacity-50"><Plus aria-hidden="true" className="size-4" />Add sump</button>
    </div>
  </section>;
}
