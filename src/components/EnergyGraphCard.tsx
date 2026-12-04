import { Zap } from 'lucide-react';

/** Optional recorded data only. Missing periods remain missing, never simulated. */
export const EnergyGraphCard = ({ periods = [], lastReportedAt }: {
  periods?: { period: string; kwh: number;unallocatedKwh?:number;allocatedSamples?:number;gaps?:number;legacyUnverified?:boolean }[]; lastReportedAt?: string | null;
}) => {
  const points = periods.filter(point => typeof point.period === 'string' && Number.isFinite(point.kwh) && point.kwh >= 0);
  const maximum = Math.max(0.001, ...points.map(point => point.kwh));
  const last = lastReportedAt && Number.isFinite(Date.parse(lastReportedAt)) ? new Date(lastReportedAt).toLocaleString() : null;
  return <section className="glass-card h-full p-6" aria-label="Recorded energy usage">
    <div className="mb-4 flex items-center gap-3"><Zap className="h-5 w-5 text-amber-500" aria-hidden="true" /><h3 className="text-base font-bold">Recorded energy usage</h3></div>
    <p className="mb-4 text-sm">Allocated counter intervals in kWh. Missing times and intervals across IST midnight remain unallocated. Historical totals do not indicate current power, a live connection or verified billing accuracy.</p>
    {last && <p className="mb-4 text-xs">Last accepted meter report: {last}</p>}
    {!points.length ? <p className="rounded-xl bg-slate-100 p-4 text-sm text-slate-700">No recorded energy data is available.</p> :
      <ul className="space-y-3">{points.map(point => <li key={point.period} className="grid grid-cols-[6rem_1fr_auto] items-center gap-2 text-sm">
        <span>{point.period}</span><span className="h-2 rounded bg-sky-100" aria-hidden="true"><span className="block h-full rounded bg-sky-700" style={{ width: String(point.kwh / maximum * 100) + '%' }} /></span>
        <span>{point.allocatedSamples===0&&point.gaps?'No allocated interval':point.kwh.toLocaleString(undefined, { maximumFractionDigits: 4 })+' kWh'}{point.legacyUnverified?' · legacy/unverified':''}{Number.isFinite(point.unallocatedKwh)&&(point.unallocatedKwh??0)>0&&<span className="block text-amber-800">{point.unallocatedKwh!.toLocaleString(undefined,{maximumFractionDigits:4})} kWh unallocated</span>}</span>
      </li>)}</ul>}
  </section>;
};
