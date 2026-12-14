import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Droplets, RefreshCw, Waves } from 'lucide-react';
import { parseWaterTankConfig } from '../../server/src/config/water-tank';
import { deviceApi, type Device } from '../services/device';
import { authStorage } from '../services/auth';
import { isDeviceOnline } from '../utils/deviceFreshness';
import { formatIstDateTime } from '../utils/time';
import './WaterTankLayout.css';

function waterLevelReading(value: unknown, reportedAt: unknown, online: boolean, now = Date.now()) {
  const level = typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
  const stamp = typeof reportedAt === 'string' ? Date.parse(reportedAt) : NaN;
  const validTime = Number.isFinite(stamp) && stamp <= now + 5000;
  return { level, reportedAt: validTime ? String(reportedAt) : null,
    live: level !== null && validTime && online && now - stamp <= 12000 };
}

export function WaterTankLayout({ device, online }: { device: Device; online: boolean }) {
  const config = parseWaterTankConfig(device.water_tank_config);
  const available = online && isDeviceOnline(device);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState('');
  const [clock, setClock] = useState(Date.now);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const [session] = useState(() => authStorage.getSessionIdentity());
  const latest = useRef({ device, online });
  useLayoutEffect(() => { latest.current = { device, online }; }, [device, online]);
  const current = () => mounted.current && authStorage.isCurrentSession(session) && latest.current.device.id === device.id
    && latest.current.device.home_id === device.home_id;
  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => { mounted.current = false; clearInterval(timer); };
  }, []);

  async function refresh() {
    if (inFlight.current || !current() || !latest.current.online || !isDeviceOnline(latest.current.device) || navigator.onLine === false || !config) return;
    inFlight.current = true; setRefreshing(true); setMessage('');
    try {
      await deviceApi.requestWaterLevels(device.id);
      if (current()) setMessage('Reading request sent. Waiting for the device to report its levels.');
    } catch {
      if (current()) setMessage('The reading request could not be confirmed. Check the connection and try again.');
    } finally {
      inFlight.current = false;
      if (current()) setRefreshing(false);
    }
  }

  if (!config) return <section className="water-tank-panel" aria-label="Water levels">
    <div className="water-tank-empty"><Waves aria-hidden="true" /><h2>Tank heights are not configured</h2>
      <p>Open Manage device to add tank heights and an optional sump. Levels appear when the hardware reports them.</p></div>
  </section>;

  return <section className="water-tank-panel" aria-label="Water levels">
    <header className="water-tank-heading">
      <div><h2>Water levels</h2><p>{config.vessels.filter(vessel => vessel.kind === 'tank').length} tank(s)
        {config.vessels.some(vessel => vessel.kind === 'sump') ? ` · ${config.vessels.filter(vessel => vessel.kind === 'sump').length} sump(s)` : ''}</p></div>
      <button type="button" onClick={() => void refresh()} disabled={!available || refreshing}
        aria-label="Refresh water levels" className="water-tank-refresh">
        <RefreshCw aria-hidden="true" className={refreshing ? 'animate-spin' : ''} />
        <span>{refreshing ? 'Requesting…' : 'Refresh'}</span>
      </button>
    </header>
    <div className="water-tank-grid">
      {config.vessels.map(vessel => {
        const reading = waterLevelReading(device.water_levels?.[vessel.id], device.water_level_reported_at?.[vessel.id], available, clock);
        const percentage = reading.level === null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(reading.level);
        return <article key={vessel.id} className={`water-vessel water-vessel--${vessel.kind}`} data-vessel-id={vessel.id} data-live={reading.live}>
          <header className="water-vessel-heading"><div className="water-vessel-kind">
            {vessel.kind === 'sump' ? <Waves aria-hidden="true" /> : <Droplets aria-hidden="true" />}<span>{vessel.kind === 'sump' ? 'Sump' : 'Tank'}</span>
          </div><h3>{vessel.name}</h3><p>{vessel.height_cm} cm height</p></header>
          <div className="water-vessel-visual" role="img" aria-label={`${vessel.name}: ${reading.level === null ? 'No reading' : percentage + ' percent. ' + (reading.live ? 'Live' : 'Last known')}`}>
            <div className="water-vessel-scale" aria-hidden="true">{[100, 75, 25, 0].map(mark => <span key={mark} style={{ bottom: `${mark}%` }}>{mark}%</span>)}</div>
            <div className="water-vessel-outline" aria-hidden="true">
              <div className={`water-vessel-fill${reading.live && reading.level !== null && reading.level > 0 && reading.level < 100 ? ' is-live' : ''}`}
                style={{ height: reading.level === null ? '0%' : `${reading.level}%` }}>
                {reading.level !== null && reading.level > 0 && reading.level < 100 && <><span className="water-vessel-wave" /><span className="water-vessel-wave water-vessel-wave--back" /></>}
              </div>
              <div className="water-vessel-lines">{[25, 75].map(mark => <span key={mark} style={{ bottom: `${mark}%` }} />)}</div>
              <div className="water-vessel-percentage"><strong>{percentage}{reading.level === null ? '' : '%'}</strong>
                <span>{reading.level === null ? 'No reading' : reading.live ? 'Live level' : 'Last known'}</span></div>
            </div>
          </div>
          <footer className="water-vessel-reading">
            {reading.level === null ? <span>Waiting for a valid sensor reading</span> : <span>{reading.live ? 'Updated' : 'Last reading'} {reading.reportedAt ? formatIstDateTime(reading.reportedAt, false) : 'time unavailable'}</span>}
          </footer>
        </article>;
      })}
    </div>
    {message && <p role="status" className="water-tank-message">{message}</p>}
  </section>;
}
