import { ArrowRight, Cpu } from 'lucide-react';
import { useState } from 'react';
import type { Device } from '../services/device';
import { getAssetUrl } from '../utils/assets';
import { getRoomEmoji } from './AddDeviceScreen';
import { isDeviceOnline } from '../utils/deviceFreshness';
import { connectionStatusLabel } from '../utils/commandStatus';
import { HARDWARE_ICONS } from '../utils/icons';
import { ApplianceIcon } from './ApplianceIcon';
import './HomeDeviceCard.css';

export function HomeDeviceCard({ device, roomName, list, onOpen }: {
  device: Device; roomName: string; list: boolean; onOpen: () => void;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const online = isDeviceOnline(device);
  const savedIcon = typeof device.icon === 'string' && HARDWARE_ICONS.includes(device.icon) ? device.icon : '';
  return <button type="button" onClick={onOpen} aria-label={`Open ${device.custom_name}, ${connectionStatusLabel(online).toLowerCase()}`}
    className={`home-device-card ${list ? 'is-list' : ''} rounded-3xl border border-white bg-gradient-to-br from-white/95 to-sky-100/65 text-left shadow-sm transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700`}>
    <div className="home-device-badges">
      <span className="home-device-room">
        <span aria-hidden="true">{getRoomEmoji(roomName)}</span><span>{roomName}</span>
      </span>
      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-1 text-[9px] font-bold sm:text-[10px] ${online ? 'bg-lime-100 text-lime-800' : 'bg-slate-100 text-slate-500'}`}>
        <span aria-hidden="true" className={`size-1.5 rounded-full ${online ? 'bg-lime-600' : 'bg-slate-400'}`} />{connectionStatusLabel(online)}
      </span>
    </div>
    <div className="home-device-art">
      {savedIcon ? <ApplianceIcon filename={savedIcon} white={false} className="size-16 max-w-full" /> : /^TP[0-9]+$/.test(device.model_code) && !imageFailed
        ? <img src={getAssetUrl('8S.png')} alt="" onError={() => setImageFailed(true)} className="object-contain drop-shadow-sm" />
        : <Cpu aria-hidden="true" className="size-10 text-sky-600" />}
    </div>
    <div className="home-device-copy">
        <h3 className="text-sm font-extrabold text-slate-900">{device.custom_name}</h3>
        <p className="mt-1 text-[10px] font-medium text-sky-700">Open device controls</p>
    </div>
      <span className="home-device-open">
        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[9px] font-bold text-sky-600">{device.model_code}</span>
        <span className="grid size-7 place-items-center rounded-full bg-white text-slate-500 shadow-sm"><ArrowRight className="size-4" /></span>
      </span>
  </button>;
}
