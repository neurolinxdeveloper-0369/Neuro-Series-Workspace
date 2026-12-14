import { Wifi, WifiHigh, WifiLow, WifiOff, WifiZero } from 'lucide-react';
import { getWifiSignal } from '../utils/wifiSignal';

const signalStyles = {
  strong: { Icon: Wifi, color: 'text-emerald-700', name: 'Strong' },
  medium: { Icon: WifiHigh, color: 'text-orange-600', name: 'Medium' },
  weak: { Icon: WifiLow, color: 'text-yellow-600', name: 'Weak' },
  unknown: { Icon: WifiZero, color: 'text-slate-500', name: 'Unknown' },
};

export function DeviceConnectionStatus({ online, rssi }: { online: boolean; rssi?: unknown }) {
  // A stored RSSI belongs to the last report; offline devices have no live level.
  const signal = getWifiSignal(online ? rssi : undefined);
  const style = signalStyles[signal.level];
  const Icon = online ? style.Icon : WifiOff;
  const label = !online ? 'Offline' : signal.rssi === null
    ? 'Online · Wi-Fi signal strength unavailable'
    : `Online · ${style.name} Wi-Fi signal · ${signal.rssi} dBm`;

  return <div role="img" aria-label={label} title={label}
    className="flex shrink-0 flex-col items-end gap-0.5 text-right">
    <span aria-hidden="true" className={`flex items-center gap-1 text-[10px] font-semibold ${online ? style.color : 'text-slate-500'}`}>
      <Icon className="size-5 shrink-0" strokeWidth={2.2} />
      <span>{online ? 'Online' : 'Offline'}</span>
    </span>
    {online && <span aria-hidden="true" className="whitespace-nowrap text-[10px] font-mono tabular-nums text-slate-600">
      {signal.rssi === null ? '— dBm' : `${signal.rssi} dBm`}
    </span>}
  </div>;
}
