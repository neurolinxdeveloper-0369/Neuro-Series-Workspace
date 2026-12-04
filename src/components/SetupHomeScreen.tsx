import { useEffect, useRef, useState } from 'react';
import { 
  Building2, 
  Home as HomeIcon, 
  Building, 
  MapPin, 
  Wifi, 
  Eye, 
  EyeOff, 
  ArrowLeft, 
  X, 
  Plus, 
  Minus, 
  Navigation, 
  Sparkles,
  AlertCircle
} from 'lucide-react';
import { homeApi, type Home, type PropertyType } from '../services/home';
import { NeuroLoader } from './NeuroLoader';
import { authStorage } from '../services/auth';

interface SetupHomeScreenProps {
  isOpen: boolean;
  allowClose?: boolean;
  onClose?: () => void;
  onSuccess: (home: Home) => void;
  onCheckHomes?: () => void;
}

const PROPERTY_TYPES: { id: PropertyType; label: string; icon: typeof HomeIcon }[] = [
  { id: 'House', label: 'House', icon: HomeIcon },
  { id: 'Apartment', label: 'Apartment', icon: Building2 },
  { id: 'Villa', label: 'Villa', icon: HomeIcon },
  { id: 'Flat', label: 'Flat', icon: Building },
  { id: 'Office', label: 'Office', icon: Building2 },
  { id: 'Building', label: 'Building', icon: Building },
];

export const SetupHomeScreen = ({
  isOpen,
  allowClose = false,
  onClose,
  onSuccess,
  onCheckHomes,
}: SetupHomeScreenProps) => {
  const [name, setName] = useState('');
  const [propertyType, setPropertyType] = useState<PropertyType>('House');
  const [floorCount, setFloorCount] = useState(1);
  const [addressLine, setAddressLine] = useState('');
  const [city, setCity] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [timezone] = useState('Asia/Kolkata');
  
  // Wi-Fi Config
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [showWifiPassword, setShowWifiPassword] = useState(false);
  const [nearbyNetworks, setNearbyNetworks] = useState<Array<{ ssid: string; level: number; frequency: number }>>([]);
  const [scanRevision, setScanRevision] = useState(0);
  const [scanningWifi, setScanningWifi] = useState(false);
  const [wifiScanMessage, setWifiScanMessage] = useState('');
  const [showWifiNetworks, setShowWifiNetworks] = useState(false);
  const wifiPasswordInput = useRef<HTMLInputElement>(null);
  const wifiBridge = (window as any).AndroidWifiBridge;
  const canScanWifi = Boolean(wifiBridge?.getSetupScanResults || wifiBridge?.getScanResults);

  useEffect(() => {
    if (!isOpen || !canScanWifi || !showWifiNetworks) return;
    setScanningWifi(true);
    setWifiScanMessage('');
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    const readNetworks = () => {
      try {
        const raw = wifiBridge.getSetupScanResults
          ? wifiBridge.getSetupScanResults(attempt === 0) : wifiBridge.getScanResults();
        const results: unknown = JSON.parse(raw || '[]');
        if (!Array.isArray(results)) throw new Error('Invalid scan results');
        const networks = new Map<string, { ssid: string; level: number; frequency: number }>();
        for (const item of results) {
          if (typeof item?.ssid !== 'string' || !item.ssid.trim() || item.ssid === '<unknown ssid>') continue;
          const level = Number.isFinite(item.level) ? item.level : -100;
          const previous = networks.get(item.ssid);
          if (!previous || level > previous.level) {
            networks.set(item.ssid, { ssid: item.ssid, level, frequency: Number(item.frequency) || 0 });
          }
        }
        const sorted = [...networks.values()].sort((a, b) => b.level - a.level);
        setNearbyNetworks(sorted);
        if (++attempt < 4) {
          timer = setTimeout(readNetworks, 1500);
          return;
        }
        if (!sorted.length) setWifiScanMessage('No networks found. Turn on Wi-Fi and Location, allow Wi-Fi permissions, and scan again. You can also enter the network name below.');
      } catch {
        setWifiScanMessage('Could not scan Wi-Fi. Check Wi-Fi and Location permissions or enter the network name below.');
      }
      setScanningWifi(false);
    };
    readNetworks();
    return () => clearTimeout(timer);
  }, [isOpen, canScanWifi, showWifiNetworks, scanRevision, wifiBridge]);

  const openWifiPicker = () => {
    setShowWifiNetworks(true);
    if (!scanningWifi) setScanRevision(value => value + 1);
  };

  const selectWifi = (ssid: string) => {
    if (ssid !== wifiSsid) setWifiPassword('');
    setWifiSsid(ssid);
  };

  // Status
  const [isLocating, setIsLocating] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [locationSuccess, setLocationSuccess] = useState<string | null>(null);
  const open = useRef(isOpen); open.current=isOpen;
  const sessionIdentity=useRef(authStorage.getSessionIdentity()).current;
  const generation=useRef(0);
  const saveWork=useRef<symbol|null>(null);
  useEffect(()=>{if(isOpen){setIsLoading(false);setIsLocating(false);}return()=>{generation.current++;saveWork.current=null;};},[isOpen]);
  const current=(checkpoint:number)=>open.current&&generation.current===checkpoint&&authStorage.isCurrentSession(sessionIdentity);

  if (!isOpen) return null;

  // Handle Detect Current Location
  const handleDetectLocation = () => {
    const checkpoint=generation.current;
    if(!current(checkpoint)||isLocating)return;
    if (!navigator.geolocation) {
      setErrorMessage('Geolocation is not supported by your browser.');
      return;
    }

    setIsLocating(true);
    setErrorMessage(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if(!current(checkpoint))return;
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setLatitude(lat);
        setLongitude(lng);
        setLocationSuccess(`Location detected: ${lat}, ${lng}`);
        setIsLocating(false);

      },
      (err) => {
        if(!current(checkpoint))return;
        setIsLocating(false);
        setErrorMessage(err.code===1?'Location permission was denied. You can enter the address manually or skip it.':'Could not retrieve location. Enter the address manually or skip it.');
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const checkpoint=generation.current;
    if(!current(checkpoint)||saveWork.current)return;
    if (!name.trim() || name.trim().length>100 || /[\u0000-\u001f\u007f]/.test(name)) {
      setErrorMessage('Enter a home name of up to 100 characters.');
      return;
    }
    if(new TextEncoder().encode(wifiSsid.trim()).length>32||wifiPassword&&!wifiSsid.trim()||wifiPassword&&!((wifiPassword.length>=8&&wifiPassword.length<=63)||/^[a-fA-F0-9]{64}$/.test(wifiPassword))){setErrorMessage('Enter valid home Wi-Fi details or skip Wi-Fi for now.');return;}

    const work=Symbol('create-home');saveWork.current=work;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const createdHome = await homeApi.createHome({
        name: name.trim(),
        property_type: propertyType,
        floor_count: floorCount,
        address_line: addressLine.trim() || undefined,
        city: city.trim() || undefined,
        latitude: latitude ?? undefined,
        longitude: longitude ?? undefined,
        timezone,
        default_wifi_ssid: wifiSsid.trim() || undefined,
        wifi_password: wifiPassword || undefined,
      });

      if(!current(checkpoint))return;
      setWifiPassword('');setShowWifiPassword(false);
      onSuccess(createdHome);
    } catch {
      if(current(checkpoint))setErrorMessage('Could not confirm home setup. Check your saved homes before trying again; a delayed response may still have created the home.');
    } finally {
      if(saveWork.current===work){saveWork.current=null;if(current(checkpoint))setIsLoading(false);}
    }
  };

  return (
    <div 
      className="app-screen fixed inset-0 z-50 overflow-y-auto flex flex-col justify-between select-none pointer-events-auto font-sans animate-in fade-in duration-200"
    >
      {/* Real-time Loader */}
      {isLoading && <NeuroLoader message="Creating your home…" />}

      {/* Top Header */}
      <header className="screen-top-header w-full shrink-0 flex items-center justify-between px-5 sm:px-10 py-5 sm:py-6">
        <div className="flex items-center gap-3">
          {allowClose && (
            <button
              onClick={onClose}
              className="p-2 -ml-2 rounded-full text-slate-700 hover:text-slate-900 hover:bg-white/60 transition-colors cursor-pointer"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2.2} />
            </button>
          )}
          <div className="flex items-center gap-2">
            <span className="text-base sm:text-xl font-bold text-slate-900 tracking-tight font-sans">
              Create your home
            </span>
          </div>
        </div>

        {allowClose && (
          <button
            onClick={onClose}
            className="p-2 rounded-full text-slate-600 hover:text-slate-900 hover:bg-white/60 transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2.2} />
          </button>
        )}
      </header>

      {/* Main Form Content */}
      <main className="w-full mx-auto px-5 sm:px-8 lg:px-10 py-2 pb-[calc(1.25rem+var(--nav-inset-bottom))] flex flex-col items-center flex-1 shrink-0">
        
        {/* Intro Banner Card */}
        <div 
          className="w-full rounded-3xl p-5 mb-5 shadow-sm text-left flex items-start gap-4"
          style={{
            background: 'linear-gradient(135deg, rgba(255, 255, 255, 0.92) 0%, rgba(240, 249, 255, 0.85) 100%)',
            border: '1px solid rgba(255, 255, 255, 0.90)',
          }}
        >
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#0284c7] to-sky-400 flex items-center justify-center text-white flex-shrink-0 shadow-md shadow-sky-500/20">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 font-sans tracking-tight">
              Welcome to Neuro Touch!
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
              Start with a home name. Address and Wi-Fi are optional. Add rooms later in Home Management, then pair devices from Devices.
            </p>
          </div>
        </div>

        {/* Error notification banner */}
        {errorMessage && (
          <div className="w-full mb-4 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm flex items-start gap-2.5 animate-in fade-in duration-150">
            <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
            <div className="flex-1 font-medium leading-relaxed" role="alert">{errorMessage}{onCheckHomes&&<button type="button" onClick={onCheckHomes} className="mt-2 block min-h-11 font-semibold text-sky-800">Check saved homes</button>}</div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="grid w-full grid-cols-1 items-start gap-4 lg:grid-cols-3 lg:gap-6">
          
          {/* Card 1: Location & Property Identity */}
          <div 
            className="w-full rounded-3xl p-5 shadow-md bg-white space-y-4"
            style={{
              border: '1px solid rgba(255, 255, 255, 0.95)',
              boxShadow: '0 16px 36px -10px rgba(15, 23, 42, 0.08), 0 4px 12px rgba(0, 0, 0, 0.02)',
            }}
          >
            <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-[#0284c7] font-sans">
              Home identity
            </h3>

            {/* Location Name */}
            <div>
              <label htmlFor="setup-home-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Home name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                id="setup-home-name" maxLength={100} autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Banjara Hills Villa, Home, Penthouse"
                required
                className="w-full px-4 py-3 rounded-2xl bg-slate-50/70 border border-slate-200 text-slate-900 placeholder:text-slate-400 font-sans text-sm outline-none focus:border-[#0284c7] focus:bg-white focus:ring-4 focus:ring-sky-100 transition-all"
              />
            </div>

            {/* Property Type Grid */}
            <details className="rounded-xl border border-slate-100 p-3"><summary className="min-h-11 cursor-pointer text-sm font-semibold">Property details (optional)</summary><div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Property Type
              </label>
              <div className="grid grid-cols-3 gap-2">
                {PROPERTY_TYPES.map((pt) => {
                  const Icon = pt.icon;
                  const isSelected = propertyType === pt.id;
                  return (
                    <button
                      key={pt.id}
                      type="button"
                      onClick={() => setPropertyType(pt.id)}
                      className={`flex flex-col items-center justify-center p-3 rounded-2xl border transition-all cursor-pointer ${
                        isSelected 
                          ? 'border-[#0284c7] bg-sky-50/80 text-[#0284c7] font-bold shadow-xs' 
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600 font-medium'
                      }`}
                    >
                      <Icon className={`w-5 h-5 mb-1 ${isSelected ? 'text-[#0284c7]' : 'text-slate-500'}`} />
                      <span className="text-xs">{pt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Floors Count Stepper */}
            <div className="flex items-center justify-between pt-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Number of Floors
                </label>
                <span className="text-[11px] text-slate-500">
                  Used for multi-floor device grouping
                </span>
              </div>
              <div className="flex items-center gap-3 bg-slate-100 p-1 rounded-2xl">
                <button
                  type="button"
                  onClick={() => setFloorCount((c) => Math.max(1, c - 1))}
                  className="w-8 h-8 rounded-xl bg-white hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer transition-colors shadow-xs"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-6 text-center text-sm font-bold text-slate-800">
                  {floorCount}
                </span>
                <button
                  type="button"
                  onClick={() => setFloorCount((c) => Math.min(20, c + 1))}
                  className="w-8 h-8 rounded-xl bg-white hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer transition-colors shadow-xs"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
            </details>
          </div>

          {/* Card 2: Address & Geolocation */}
          <details
            className="w-full rounded-3xl p-5 shadow-md bg-white space-y-4"
            style={{
              border: '1px solid rgba(255, 255, 255, 0.95)',
              boxShadow: '0 16px 36px -10px rgba(15, 23, 42, 0.08), 0 4px 12px rgba(0, 0, 0, 0.02)',
            }}
          >
            <summary className="min-h-11 cursor-pointer text-sm font-semibold text-sky-700">Address and location (optional)</summary>
            <p className="text-xs text-slate-600">GPS is optional. Coordinates are saved with this home; they are not sent to a reverse-geocoding service. You can enter an address manually.</p>
            <div className="flex items-center justify-between">
              <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-[#0284c7] font-sans">
                Location & Coordinates
              </h3>
              
              <button
                type="button"
                onClick={handleDetectLocation}
                disabled={isLocating}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-[#0284c7] text-xs font-semibold cursor-pointer transition-all disabled:opacity-60"
              >
                <Navigation className={`w-3.5 h-3.5 ${isLocating ? 'animate-spin' : ''}`} />
                <span>{isLocating ? 'Locating...' : 'Detect GPS'}</span>
              </button>
            </div>

            {locationSuccess && (
              <p className="text-[11px] text-emerald-600 font-medium">
                ✓ {locationSuccess}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Address Line / Area
                </label>
                <input
                  type="text"
                  value={addressLine}
                  onChange={(e) => setAddressLine(e.target.value)}
                  placeholder="Road No. 12, Jubilee Hills"
                  className="w-full px-4 py-2.5 rounded-2xl bg-slate-50/70 border border-slate-200 text-slate-900 placeholder:text-slate-400 font-sans text-xs sm:text-sm outline-none focus:border-[#0284c7] focus:bg-white transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  City
                </label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Hyderabad"
                  className="w-full px-4 py-2.5 rounded-2xl bg-slate-50/70 border border-slate-200 text-slate-900 placeholder:text-slate-400 font-sans text-xs sm:text-sm outline-none focus:border-[#0284c7] focus:bg-white transition-all"
                />
              </div>
            </div>

            <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100 text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#0284c7]" />
                <span>Timezone: <strong>{timezone}</strong></span>
              </div>
              {latitude !== null && longitude !== null ? (
                <span className="text-[11px] font-mono text-slate-500">
                  {latitude.toFixed(4)}, {longitude.toFixed(4)}
                </span>
              ) : null}
            </div>
          </details>

          {/* Card 3: Encrypted Wi-Fi Helper (Optional) */}
          <details
            className="w-full rounded-3xl p-5 shadow-md bg-white space-y-3"
            style={{
              border: '1px solid rgba(255, 255, 255, 0.95)',
              boxShadow: '0 16px 36px -10px rgba(15, 23, 42, 0.08), 0 4px 12px rgba(0, 0, 0, 0.02)',
            }}
          >
            <summary className="min-h-11 cursor-pointer text-sm font-semibold text-sky-700">Home Wi-Fi (optional)</summary><h3>
              {canScanWifi ? <button type="button" onClick={openWifiPicker}
                aria-expanded={showWifiNetworks} aria-controls="home-nearby-wifi"
                className="flex min-h-11 w-full items-center gap-2 text-left text-xs font-bold uppercase tracking-wider text-sky-700 sm:text-sm">
                <Wifi className="size-4" />Home Wi-Fi Setup (Optional)
              </button> : <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-700 sm:text-sm">
                <Wifi className="size-4" />Home Wi-Fi Setup (Optional)
              </span>}
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Save details for future device setup. This does not connect or reconnect existing devices. Most devices need a 2.4 GHz network. You can set this up later in Settings → Home settings.
            </p>

            <div className="space-y-3 pt-1">
              {canScanWifi && showWifiNetworks && (
                <div id="home-nearby-wifi" className="space-y-2 rounded-2xl border border-sky-100 bg-sky-50/50 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <h4 className="text-xs font-semibold text-slate-700">Nearby Wi-Fi networks</h4>
                    <button type="button" disabled={scanningWifi} onClick={() => setScanRevision(value => value + 1)}
                      className="min-h-11 rounded-xl px-3 text-sm font-semibold text-sky-700 disabled:opacity-50">
                      {scanningWifi ? 'Scanning…' : 'Scan again'}
                    </button>
                  </div>
                  <div className="max-h-60 space-y-2 overflow-y-auto">
                    {nearbyNetworks.map(network => <button key={network.ssid} type="button" aria-pressed={network.ssid === wifiSsid}
                      onClick={() => {
                        selectWifi(network.ssid);
                        setShowWifiNetworks(false);
                        wifiPasswordInput.current?.focus();
                      }}
                      className={'flex min-h-12 w-full items-center gap-3 rounded-xl border bg-white p-3 text-left text-sm ' +
                        (network.ssid === wifiSsid ? 'border-sky-500 text-sky-800' : 'border-slate-200 text-slate-900')}>
                      <Wifi aria-hidden="true" className="size-4 shrink-0 text-sky-700" />
                      <span className="min-w-0 flex-1 break-all">
                        <span className="block font-semibold">{network.ssid}</span>
                        <span className="text-xs text-slate-600">
                          {network.frequency ? (network.frequency < 3000 ? '2.4 GHz' : network.frequency < 5925 ? '5 GHz' : '6 GHz') + ' · ' : ''}
                          {network.level >= -55 ? 'Strong signal' : network.level >= -70 ? 'Good signal' : 'Weak signal'}
                        </span>
                      </span>
                    </button>)}
                  </div>
                  <p role="status" className="text-xs leading-relaxed text-slate-600">
                    {wifiScanMessage || (scanningWifi ? 'Looking for networks near this phone…' : nearbyNetworks.length + ' networks found. Strongest signal first.')}
                  </p>
                  <button type="button" onClick={() => setShowWifiNetworks(false)}
                    className="min-h-11 text-sm font-semibold text-sky-700">Enter Wi-Fi name manually</button>
                </div>
              )}
              {!canScanWifi && (
                <p className="text-xs leading-relaxed text-slate-600">Enter the Wi-Fi name from your phone’s Wi-Fi settings. Nearby network scanning is available in the Android app.</p>
              )}
              <div>
                {canScanWifi ? <button type="button" onClick={openWifiPicker}
                  aria-expanded={showWifiNetworks} aria-controls="home-nearby-wifi"
                  className="mb-1 flex min-h-11 items-center gap-2 text-xs font-semibold text-sky-700">
                  Wi-Fi Network Name (SSID)<Wifi aria-hidden="true" className="size-4" />
                </button> : <label htmlFor="home-wifi-ssid" className="mb-1 block text-xs font-semibold text-slate-700">
                    Wi-Fi Network Name (SSID)
                  </label>}
                <input
                  type="text"
                  id="home-wifi-ssid"
                  aria-label="Wi-Fi Network Name (SSID)"
                  value={wifiSsid}
                  onChange={(e) => selectWifi(e.target.value)}
                  placeholder="Enter your home Wi-Fi name"
                  className="w-full px-4 py-2.5 rounded-2xl bg-slate-50/70 border border-slate-200 text-slate-900 placeholder:text-slate-400 font-sans text-xs sm:text-sm outline-none focus:border-[#0284c7] focus:bg-white transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Wi-Fi Password
                </label>
                <div className="relative">
                  <input
                    ref={wifiPasswordInput}
                    type={showWifiPassword ? 'text' : 'password'}
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    placeholder="Enter Wi-Fi password (optional)"
                    className="w-full px-4 py-2.5 pr-10 rounded-2xl bg-slate-50/70 border border-slate-200 text-slate-900 placeholder:text-slate-400 font-sans text-xs sm:text-sm outline-none focus:border-[#0284c7] focus:bg-white transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowWifiPassword(!showWifiPassword)}
                    aria-label={showWifiPassword?'Hide Wi-Fi password':'Show Wi-Fi password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showWifiPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
            <button type="button" onClick={()=>{setWifiSsid('');setWifiPassword('');setShowWifiPassword(false);setShowWifiNetworks(false);}} className="min-h-11 text-sm font-semibold text-sky-800">Skip Wi-Fi for now</button>
          </details>

          {/* Submit Button */}
          <div className="pt-2 lg:col-span-3 lg:flex lg:justify-end">
            <button
              type="submit"
              disabled={isLoading}
              className="w-full lg:w-auto lg:min-w-72 py-4 px-6 rounded-2xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold text-sm sm:text-base tracking-wide transition-all duration-200 shadow-md shadow-sky-600/25 active:scale-[0.99] flex items-center justify-center cursor-pointer disabled:opacity-70"
            >
              {isLoading?'Creating home…':'Create home'}
            </button>
          </div>

        </form>
      </main>
    </div>
  );
};
