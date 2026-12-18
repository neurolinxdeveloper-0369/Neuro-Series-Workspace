import { useState, useEffect, useRef } from 'react';
import './DeviceKioskLayouts.css';
import { 
  ChevronLeft, 
  Search, 
  MoreVertical, 
  QrCode, 
  Radar, 
  Check, 
  Wifi,
  X,
  ChevronRight,
  Sliders,
  ToggleRight,
  Cast,
  Gauge,
  Activity,
  Droplets,
  Power,
  Blinds,
  Waves,
  Router,
  Lightbulb,
  Cpu,
  HelpCircle,
  Flashlight,
  RefreshCw,
  Image as ImageIcon
} from 'lucide-react';
import { Camera } from '@capacitor/camera';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import jsQR from 'jsqr';
import { deviceApi, type Device, type PairingConfig, type ProvisionResult } from '../services/device';
import { homeApi, type Home, type Room } from '../services/home';
import { authStorage } from '../services/auth';
import { ProvisioningFlow, ProvisioningFailure, type Receipt } from '../services/provisioningFlow';
import { resolveDeviceFromSsid, MODEL_REGISTRY } from './DynamicDeviceLayout';
import { setupNetworkFromInput } from '../utils/pairingSetup';
import { WaterTankConfigFields } from './WaterTankConfigFields';
import { AssignmentIconPicker } from './AssignmentIconPicker';
import { HARDWARE_ICONS } from '../utils/icons';
import { createWaterTankDraft, buildWaterTankConfig } from '../utils/waterTankDraft';
import { waterTankConfigId, type WaterTankConfig } from '../../server/src/config/water-tank';

export interface DeviceModelItem {
  id: string;
  name: string;
  category: string;
  modelCode: string;
  ssidFormat: string;
  type: 'switch' | 'light' | 'thermostat' | 'fan' | 'sensor';
  icon: typeof Sliders;
}

export const ROOM_ICONS: Record<string, { label: string; emoji: string }> = {
  'living room': { label: 'Living Room', emoji: '🛋️' },
  'bedroom': { label: 'Bedroom', emoji: '🛏️' },
  'master bedroom': { label: 'Master Bedroom', emoji: '🛏️' },
  'guest bedroom': { label: 'Guest Bedroom', emoji: '🛏️' },
  'kitchen': { label: 'Kitchen', emoji: '🍳' },
  'dining room': { label: 'Dining Room', emoji: '🍽️' },
  'dining': { label: 'Dining', emoji: '🍽️' },
  'bathroom': { label: 'Bathroom', emoji: '🚿' },
  'balcony': { label: 'Balcony', emoji: '🌅' },
  'office': { label: 'Office', emoji: '💼' },
  'study': { label: 'Study', emoji: '📚' },
  'garage': { label: 'Garage', emoji: '🚗' },
  'garden': { label: 'Garden', emoji: '🌿' },
  'terrace': { label: 'Terrace', emoji: '🪴' },
  'hall': { label: 'Hall', emoji: '🚪' },
  'pooja': { label: 'Pooja Room', emoji: '🪔' },
};

export function getRoomEmoji(roomName?: string): string {
  if (!roomName) return '🏠';
  const lower = roomName.toLowerCase();
  for (const [key, val] of Object.entries(ROOM_ICONS)) {
    if (lower.includes(key)) return val.emoji;
  }
  return '🏠';
}

const CATEGORIES = [
  'All',
  'Touch switches',
  'Smart Switches',
  'IR Blasters',
  'Energy Meters',
  'Sensors',
  'Industry & Agriculture',
  'Heavy Duty Plugs',
  'Curtains',
  'Smart Water Tank',
  'Hubs / Connectivity',
  'Lighting',
  'Others',
] as const;

type CategoryType = typeof CATEGORIES[number];

// Exact Device Catalog matching the uploaded Specification Tables
export const DEVICE_CATALOG: DeviceModelItem[] = [
  // Touch switches / Nodes
  { id: 'ts_socket_node', name: 'Socket Node', category: 'Touch switches', modelCode: 'SN', ssidFormat: 'NEURO-SN-[MAC4]', type: 'switch', icon: Sliders },
  { id: 'ts_plain_node', name: 'Plain node', category: 'Touch switches', modelCode: 'PN', ssidFormat: 'NEURO-PN-[MAC4]', type: 'switch', icon: Sliders },
  { id: 'ts_touch_panel', name: 'Touch Panel (Acrylic)', category: 'Touch switches', modelCode: 'TP4', ssidFormat: 'NEURO-TP4-[MAC4]', type: 'switch', icon: Sliders },

  // Smart Switches / Touch Panels
  { id: 'ss_gate_controller', name: 'Smart Gate Controller', category: 'Smart Switches', modelCode: 'GATE', ssidFormat: 'NEURO-GATE-[MAC4]', type: 'switch', icon: ToggleRight },
  { id: 'ss_4_gang', name: '4 gang', category: 'Smart Switches', modelCode: 'TP4', ssidFormat: 'NEURO-TP4-[MAC4]', type: 'switch', icon: ToggleRight },
  { id: 'ss_6_gang', name: '6 gang', category: 'Smart Switches', modelCode: 'TP6', ssidFormat: 'NEURO-TP6-[MAC4]', type: 'switch', icon: ToggleRight },
  { id: 'ss_8_gang', name: '8 gang', category: 'Smart Switches', modelCode: 'TP8', ssidFormat: 'NEURO-TP8-[MAC4]', type: 'switch', icon: ToggleRight },
  { id: 'ss_12_gang', name: '12 gang', category: 'Smart Switches', modelCode: 'TP12', ssidFormat: 'NEURO-TP12-[MAC4]', type: 'switch', icon: ToggleRight },

  // IR Blasters
  { id: 'ir_smart_ir', name: 'Smart IR', category: 'IR Blasters', modelCode: 'IR1', ssidFormat: 'NEURO-IR1-[MAC4]', type: 'switch', icon: Cast },
  { id: 'ir_blaster_plus', name: 'IR Blaster Plus', category: 'IR Blasters', modelCode: 'IRP', ssidFormat: 'NEURO-IRP-[MAC4]', type: 'switch', icon: Cast },

  // Energy Meters
  { id: 'em_three_phase_1', name: 'Three phase 1energy meter', category: 'Energy Meters', modelCode: 'EM3', ssidFormat: 'NEURO-EM3-[MAC4]', type: 'sensor', icon: Gauge },
  { id: 'em_three_phase_sw', name: 'Three phase energy meter with 1 Switch', category: 'Energy Meters', modelCode: 'EMS3', ssidFormat: 'NEURO-EMS3-[MAC4]', type: 'sensor', icon: Gauge },
  { id: 'em_single_phase', name: 'Single phase energy meter', category: 'Energy Meters', modelCode: 'EM1', ssidFormat: 'NEURO-EM1-[MAC4]', type: 'sensor', icon: Gauge },
  { id: 'em_single_phase_sw', name: '1 switch single phase energy meter', category: 'Energy Meters', modelCode: 'EMS1', ssidFormat: 'NEURO-EMS1-[MAC4]', type: 'sensor', icon: Gauge },

  // Sensors
  { id: 'sn_sensor_hub', name: 'Sensor Hub (temperature)', category: 'Sensors', modelCode: 'SHUB', ssidFormat: 'NEURO-SHUB-[MAC4]', type: 'sensor', icon: Activity },
  { id: 'sn_motion', name: 'Motion Sensor', category: 'Sensors', modelCode: 'MSEN', ssidFormat: 'NEURO-MSEN-[MAC4]', type: 'sensor', icon: Activity },

  // Industry & Agriculture
  { id: 'ia_motor_controller', name: 'Motor Controller', category: 'Industry & Agriculture', modelCode: 'MTR', ssidFormat: 'NEURO-MTR-[MAC4]', type: 'switch', icon: Droplets },
  { id: 'ia_aqua_smart', name: 'Aqua Smart', category: 'Industry & Agriculture', modelCode: 'AQUA', ssidFormat: 'NEURO-AQUA-[MAC4]', type: 'switch', icon: Droplets },

  // Heavy Duty Plugs
  { id: 'hdp_smart_heavy_plug', name: 'Smart Heavy Plug', category: 'Heavy Duty Plugs', modelCode: 'HP16', ssidFormat: 'NEURO-HP16-[MAC4]', type: 'switch', icon: Power },
  { id: 'hdp_hi_amp_1_load', name: 'Hi Amp 1 load', category: 'Heavy Duty Plugs', modelCode: 'HA1', ssidFormat: 'NEURO-HA1-[MAC4]', type: 'switch', icon: Power },

  // Curtains
  { id: 'ct_curtain_driver', name: 'Curtain driver', category: 'Curtains', modelCode: 'CRT', ssidFormat: 'NEURO-CRT-[MAC4]', type: 'switch', icon: Blinds },
  { id: 'ct_touch_curtain_driver', name: 'Touch Curtain driver', category: 'Curtains', modelCode: 'CRTT', ssidFormat: 'NEURO-CRTT-[MAC4]', type: 'switch', icon: Blinds },

  // Smart Water Tank
  { id: 'swt_tank_control_basic', name: 'Smart tank control (basic)', category: 'Smart Water Tank', modelCode: 'TNK', ssidFormat: 'NEURO-TNK-[MAC4]', type: 'sensor', icon: Waves },
  { id: 'swt_tank_control_pro', name: 'Smart tank control pro', category: 'Smart Water Tank', modelCode: 'TNKP', ssidFormat: 'NEURO-TNKP-[MAC4]', type: 'sensor', icon: Waves },

  // Hubs / Connectivity
  { id: 'hc_smart_hub', name: 'Smart Hub', category: 'Hubs / Connectivity', modelCode: 'HUB', ssidFormat: 'NEURO-HUB-[MAC4]', type: 'switch', icon: Router },
  { id: 'hc_smart_home_adapter', name: 'Smart Home Adapter', category: 'Hubs / Connectivity', modelCode: 'SHA', ssidFormat: 'NEURO-SHA-[MAC4]', type: 'switch', icon: Router },

  // Lighting
  { id: 'lt_ceiling_lights', name: 'Ceiling Lights', category: 'Lighting', modelCode: 'LTCL', ssidFormat: 'NEURO-LTCL-[MAC4]', type: 'light', icon: Lightbulb },
  { id: 'lt_rgb_lights', name: 'RGB lights', category: 'Lighting', modelCode: 'LTRGB', ssidFormat: 'NEURO-LTRGB-[MAC4]', type: 'light', icon: Lightbulb },
  { id: 'lt_tri_color_theme_lights', name: 'Tri-color theme lights', category: 'Lighting', modelCode: 'LTC3', ssidFormat: 'NEURO-LTC3-[MAC4]', type: 'light', icon: Lightbulb },

  // Others
  { id: 'ot_home_console', name: 'Home Console', category: 'Others', modelCode: 'CONS', ssidFormat: 'NEURO-CONS-[MAC4]', type: 'switch', icon: Cpu },
  { id: 'ot_custom_iot_apps', name: 'Custom IoT Applications', category: 'Others', modelCode: 'CUST', ssidFormat: 'NEURO-CUST-[MAC4]', type: 'switch', icon: Cpu },
];

interface AddDeviceScreenProps {
  isOpen: boolean;
  catalogOnly?: boolean;
  refreshRevision: number;
  onClose: () => void;
  homeId: string | null;
  activeHome?: Home | null;
  defaultWifiSsid?: string;
  rooms: Room[];
  onDeviceAdded: (roomName: string, device?: Device) => void;
  onOpenDevice?: (device: Device) => void;
  onRoomAdded: (newRoom: Room) => void;
}

const isSetupSsid = (ssid: unknown): ssid is string => {
  if (typeof ssid !== 'string') return false;
  const match = ssid.match(/^(?:NEURO[-_](?:BLE[-_])?)?([A-Z0-9]+)[-_]([A-F0-9]{4})$/i);
  return Boolean(match && MODEL_REGISTRY[match[1].toUpperCase()]);
};

type ScreenView = 'main' | 'catalog' | 'qr_scanner' | 'scan_nearby' | 'connect_device' | 'assign_room' | 'device_details' | 'provision_form' | 'provision_success';
type PreparedHomeSetup = {
  homeId: string;
  config: PairingConfig | null;
  wifi: Awaited<ReturnType<typeof homeApi.getHomeWifiCredentials>> | null;
};

export const AddDeviceScreen = ({
  isOpen,
  catalogOnly = false,
  refreshRevision,
  onClose,
  homeId,
  activeHome,
  defaultWifiSsid = '',
  rooms,
  onDeviceAdded,
  onOpenDevice,
  onRoomAdded,
}: AddDeviceScreenProps) => {
  const nativeProvisioning = Capacitor.isNativePlatform();
  const mobileBrowser = !nativeProvisioning && (
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
  const [browserQrResult, setBrowserQrResult] = useState('');
  const [currentView, setCurrentView] = useState<ScreenView>(catalogOnly ? 'catalog' : 'main');
  const view = catalogOnly ? 'catalog' : currentView;
  const [selectedCategory, setSelectedCategory] = useState<CategoryType>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchActive, setIsSearchActive] = useState(false);

  // Selected device for onboarding
  const [activeModel, setActiveModel] = useState<DeviceModelItem>(DEVICE_CATALOG[0]);
  const [mac4, setMac4] = useState<string>('BC88');
  const [generatedDeviceId, setGeneratedDeviceId] = useState<string>('nt8k-BC88-TP8');
  const [waterTankDraft, setWaterTankDraft] = useState(createWaterTankDraft);
  const [waterTankConfigFrozen, setWaterTankConfigFrozen] = useState(false);
  const sentWaterTankConfig = useRef<WaterTankConfig | null>(null);

  // Camera & QR Scanner State
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraRequest = useRef(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [showWhereIsQr, setShowWhereIsQr] = useState(false);

  // Scan Nearby States
  const [isNearbyScanning, setIsNearbyScanning] = useState(true);
  const [nearbyFoundDevices, setNearbyFoundDevices] = useState<Array<{ 
    model?: DeviceModelItem;
    ssid: string;
    level: number;
  }>>([]);
  const scanIndicatorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [selectedHotspot, setSelectedHotspot] = useState('');
  useEffect(() => {
    setWaterTankDraft(createWaterTankDraft());
    setWaterTankConfigFrozen(false);
    sentWaterTankConfig.current = null;
  }, [isOpen, homeId, activeModel.modelCode, selectedHotspot]);
  const selectedHotspotRef = useRef('');
  const [isJoiningHotspot, setIsJoiningHotspot] = useState(false);
  const [hotspotReady, setHotspotReady] = useState(false);
  const [setupProgress, setSetupProgress] = useState('');
  const pairingConfig = useRef<PairingConfig | null>(null);
  const setupCache = useRef<PreparedHomeSetup | null>(null);
  const setupInFlight = useRef(false);
  const setupGeneration = useRef(0);
  const screenOpen = useRef(isOpen); screenOpen.current = isOpen;
  const screenHome = useRef(homeId); screenHome.current = homeId;
  const setupSession = useRef(authStorage.getSessionIdentity());
  const credentialRevision = useRef(0);
  const hotspotCheckRequest = useRef(0);
  const provisioningFlow = useRef(new ProvisioningFlow<ProvisionResult>()).current;
  const isSetupCurrent = (generation: number) => screenOpen.current && screenHome.current === homeId &&
    generation === setupGeneration.current && authStorage.isCurrentSession(setupSession.current);

  const [scanFeedbackMessage, setScanFeedbackMessage] = useState<string | null>(null);
  const [scanNetworkMessage, setScanNetworkMessage] = useState<string | null>(null);
  const [selectedScanSsid, setSelectedScanSsid] = useState('');

  useEffect(() => {
    setupCache.current = null;
    if (!isOpen || !nativeProvisioning || !homeId) return;
    let active = true;
    const cached: PreparedHomeSetup = { homeId, config: null, wifi: null };
    setupCache.current = cached;
    void Promise.allSettled([
      deviceApi.getPairingConfig(homeId),
      homeApi.getHomeWifiCredentials(homeId),
    ]).then(([config, wifi]) => {
      if (!active) return;
      if (config.status === 'fulfilled') cached.config = config.value;
      if (wifi.status === 'fulfilled') cached.wifi = wifi.value;
    });
    return () => { active = false; setupCache.current = null; };
  }, [isOpen, nativeProvisioning, homeId]);

  // Provisioning Form State
  const [customDeviceName, setCustomDeviceName] = useState('');
  const [selectedDeviceIcon, setSelectedDeviceIcon] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [selectedRoomName, setSelectedRoomName] = useState('Living room');
  
  // Wi-Fi Configuration
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [showWifiPassword, setShowWifiPassword] = useState(false);
  const [hasLoadedSavedWifi, setHasLoadedSavedWifi] = useState(false);
  const [savedDbWifi, setSavedDbWifi] = useState<{ ssid: string; password?: string } | null>(null);

  // Scanned 2.4GHz Wi-Fi networks near the device (Home Router selection)
  const [scanned24GhzNetworks, setScanned24GhzNetworks] = useState<Array<{
    ssid: string;
    bssid: string;
    level: number;
    frequency?: number;
  }>>([]);
  const [isScanningWifi, setIsScanningWifi] = useState(false);

  const scanAll24GhzNetworks = () => {
    const androidBridge = typeof window !== 'undefined' ? (window as any).AndroidWifiBridge : null;
    if (androidBridge?.getScanResults) {
      setIsScanningWifi(true);
      try {
        const scanJson = androidBridge.getScanResults();
        if (scanJson) {
          const results = JSON.parse(scanJson);
          if (Array.isArray(results)) {
            // Filter Wi-Fi networks (exclude device configuration hotspots and unknown SSIDs)
            const filtered = results.filter((r: any) => {
              if (typeof r.ssid !== 'string' || !r.ssid.trim()) return false;
              if (r.ssid === '<unknown ssid>') return false;
              if (typeof r.frequency === 'number' && (r.frequency < 2400 || r.frequency >= 2500)) return false;
              // Exclude NEURO device hotspots from router selection list (case-insensitive)
              if (r.ssid.toUpperCase().includes('NEURO')) return false;
              return true;
            });

            // Deduplicate by SSID, keeping strongest signal strength (level)
            const map = new Map<string, any>();
            for (const item of filtered) {
              const existing = map.get(item.ssid);
              if (!existing || (item.level && item.level > existing.level)) {
                map.set(item.ssid, item);
              }
            }

            // Sort by signal strength descending (all 2.4GHz networks, no top 5 truncation)
            const list = Array.from(map.values()).sort((a, b) => (b.level || -100) - (a.level || -100));
            setScanned24GhzNetworks(list);
          }
        }
      } catch (err) {
        console.warn('Wi-Fi 2.4GHz scan error:', err);
      } finally {
        setTimeout(() => setIsScanningWifi(false), 400);
      }
    }
  };

  // Provisioning In-Progress & Hardware Response State
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [provisionRecovery, setProvisionRecovery] = useState<'check' | 'edit-wifi' | 'rejoin' | 'retry' | 'stop' | null>(null);
  const [provisionError, setProvisionError] = useState<string | null>(null);
  const [verifiedDevice, setVerifiedDevice] = useState<Device | null>(null);
  const verifiedDeviceRef = useRef(verifiedDevice); verifiedDeviceRef.current = verifiedDevice;
  const [detailsRooms, setDetailsRooms] = useState<Room[]>([]);
  const [detailsSaving, setDetailsSaving] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const detailsBusy = useRef<symbol | null>(null);
  const detailsRoomRequest = useRef(0);
  const [newSetupRoomName, setNewSetupRoomName] = useState('');
  const [roomAction, setRoomAction] = useState<'refresh' | 'create' | null>(null);
  const displayProvisionError = provisionError?.replace(/^API Error \[\d{3}\]:\s*/i, '');
  // Helper to send Device ID, Wi-Fi credentials & MQTT details to hardware at 192.168.4.1/api/wifi/configure
  // The server confirms readiness from a fresh MQTT report after registration.
  const sendConfigToHardware = async (payload: {
    deviceId: string;
    ssid: string;
    password?: string;
    mqttHost: string;
    mqttPort: number;
    mqttUsername: string;
    mqttPassword: string;
    water_tank_config?: WaterTankConfig;
  }, current: () => boolean): Promise<Receipt> => {
    const bridge = (window as any).AndroidWifiBridge;
    const body = JSON.stringify({
      ...payload,
      password: payload.password || '',
      device_id: payload.deviceId,
      wifi_ssid: payload.ssid,
      wifi_password: payload.password || '',
      mqtt_host: payload.mqttHost,
      mqtt_port: payload.mqttPort,
      mqtt_username: payload.mqttUsername,
      mqtt_user: payload.mqttUsername,
      mqtt_password: payload.mqttPassword,
      mqtt_pass: payload.mqttPassword,
      ...(payload.water_tank_config ? { water_config_id: waterTankConfigId(payload.water_tank_config) } : {}),
    });
    // Only try another path if the firmware explicitly says the path is unsupported.
    // A lost reply may mean the device accepted the settings and restarted.
    for (const path of ['/api/wifi/configure', '/configure', '/api/configure', '/wifi']) {
      if (!current()) throw new ProvisioningFailure('cancelled', 'stop');
      const url = 'http://192.168.4.1' + path;
      let status: number;
      let responseBody: unknown;
      try {
      if (bridge?.httpPostForSsid || bridge?.httpPost) {
        const reply = JSON.parse((bridge.httpPostForSsid ? bridge.httpPostForSsid(selectedHotspotRef.current, url, body) : bridge.httpPost(url, body)) || '{}');
        status = reply.status || 0;
        if (!status && (reply.code === 'VPN_BLOCKED' || /EPERM|Operation not permitted/i.test(String(reply.error || '')))) throw new ProvisioningFailure('network-blocked', 'rejoin');
        if (!status && reply.code === 'SETUP_NOT_CONNECTED') throw new ProvisioningFailure('hardware-unreachable', 'rejoin');
        try { responseBody = JSON.parse(reply.body); } catch { responseBody = null; }
      } else if (Capacitor.getPlatform() === 'ios') {
        const reply = await CapacitorHttp.post({ url, data: JSON.parse(body), headers: { 'Content-Type': 'application/json' }, connectTimeout: 4000, readTimeout: 8000, disableRedirects: true });
        status = reply.status;
        responseBody = reply.data;
      } else {
        const reply = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        status = reply.status;
        responseBody = await reply.json().catch(() => null);
      }
      } catch (error) {
        if (error instanceof ProvisioningFailure) throw error;
        // A lost reply can mean the ESP accepted setup and rebooted. Do not resend.
        return { delivery: 'unconfirmed' };
      }
      if (!current()) throw new ProvisioningFailure('cancelled', 'stop');
      if ([404, 405, 501].includes(status)) continue;
      const data = responseBody as { status?: string; code?: string; reason?: string; connected?: boolean; success?: boolean; error?: unknown; ip?: string; ipAddress?: string } | null;
      const explicitWifiFailure = [data?.status, data?.code, data?.reason, data?.error].some(value => typeof value === 'string' && /^(wrong_password|invalid_password|auth_failed|wifi_auth_failed)$/i.test(value));
      if (explicitWifiFailure) throw new ProvisioningFailure('wifi-rejected', 'edit-wifi');
      if (!status || status >= 500) return { delivery: 'unconfirmed' };
      if (status < 200 || status >= 300 || data?.status === 'failed' || data?.success === false || data?.error) throw new ProvisioningFailure('device-rejected', 'edit-wifi');
      const ip = data?.ip || data?.ipAddress;
      return { delivery: 'accepted', ipAddress: (data?.status === 'connected' || data?.connected === true) && typeof ip === 'string' && ip !== '192.168.4.1' ? ip : undefined };
    }
    throw new ProvisioningFailure('unsupported-firmware', 'stop');
  };

  // Generate random ntxx-mac4-Code helper
  const createDeviceId = (m4: string, code: string) => {
    const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
    const xx1 = chars[Math.floor(Math.random() * chars.length)];
    const xx2 = chars[Math.floor(Math.random() * chars.length)];
    return `nt${xx1}${xx2}-${m4}-${code}`;
  };

  // Generate random 4-char hex MAC
  const getRandomMac4 = () => {
    const hex = '0123456789ABCDEF';
    let res = '';
    for (let i = 0; i < 4; i++) {
      res += hex[Math.floor(Math.random() * hex.length)];
    }
    return res;
  };

  // Setup device configuration sheet
  const initiateDeviceSetup = (model: DeviceModelItem, customMac?: string, loadSavedWifi = true) => {
    if (!nativeProvisioning) return;
    const generation = ++setupGeneration.current;
    provisioningFlow.cancel();
    setIsProvisioning(false); setProvisionRecovery(null); setProvisionError(null);
    const revision = ++credentialRevision.current;
    const m4 = customMac || getRandomMac4();
    const devId = createDeviceId(m4, model.modelCode);
    setActiveModel(model);
    setMac4(m4);
    setGeneratedDeviceId(devId);
    setCustomDeviceName(`${model.name}`);
    setVerifiedDevice(null); setDetailsError(''); setDetailsSaving(false); detailsBusy.current = null;
    
    // Default room
    setSelectedRoomId(''); setSelectedRoomName('');

    // Default Wi-Fi credentials from Home or DB
    setWifiSsid(defaultWifiSsid);
    setWifiPassword('');
    setShowWifiPassword(false);

    if (homeId && loadSavedWifi) {
      homeApi.getHomeWifiCredentials(homeId).then((creds) => {
        if (!isSetupCurrent(generation) || revision !== credentialRevision.current) return;
        if (creds.ssid) {
          setWifiSsid(creds.ssid);
          setHasLoadedSavedWifi(true);
          setSavedDbWifi({ ssid: creds.ssid, password: creds.password || '' });
        }
        if (creds.password) setWifiPassword(creds.password);
      }).catch(() => {});
    }

    stopCamera();
    setCurrentView('provision_form');
  };

  const joinHotspot = async (ssid: string, generation = setupGeneration.current) => {
    const bridge = (window as any).AndroidWifiBridge;
    setHotspotReady(false);
    setIsJoiningHotspot(true);
    setProvisionError(null);
    try {
      if (bridge?.getConnectedSsid?.() === ssid) {
        setHotspotReady(true);
        return;
      }
      if (bridge?.connectToWifi && bridge.getSetupConnectionState) {
        bridge.connectToWifi(ssid, '');
        for (let attempt = 0; attempt < 35; attempt++) {
          if (selectedHotspotRef.current !== ssid || !isSetupCurrent(generation)) return;
          const status = bridge.getSetupConnectionState(ssid);
          if (status === 'connected') {
            setHotspotReady(true);
            return;
          }
          if (status === 'unavailable') {
            const reason = bridge.getSetupConnectionError?.(ssid);
            setProvisionError(reason === 'PERMISSION_DENIED' ? 'Allow Nearby Wi-Fi and Location permissions, then retry the device connection.'
              : reason === 'WIFI_DISABLED' ? 'Turn on Wi-Fi, then retry the device connection.'
              : 'The phone could not join the device Wi-Fi. Approve the Wi-Fi prompt or join it in Wi-Fi Settings, then check the connection.');
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
      if (isSetupCurrent(generation)) setProvisionError('Join ' + ssid + ' in Wi-Fi Settings, then return and tap Check connection.');
    } finally {
      if (isSetupCurrent(generation)) setIsJoiningHotspot(false);
    }
  };

  const checkHotspot = async () => {
    const generation = setupGeneration.current;
    const ssid = selectedHotspot;
    const request = ++hotspotCheckRequest.current;
    const current = () => isSetupCurrent(generation) && request === hotspotCheckRequest.current && selectedHotspotRef.current === ssid;
    if (!ssid || !current()) return false;
    setProvisionError(null);
    try {
      const bridge = (window as any).AndroidWifiBridge;
      if (bridge?.getConnectedSsid?.() === selectedHotspot ||
          bridge?.getSetupConnectionState?.(selectedHotspot) === 'connected') {
        setHotspotReady(true);
        return true;
      }
      if (!bridge) {
        for (const path of ['/info', '/api/device', '/status']) {
          try {
            const url = 'http://192.168.4.1' + path;
            let info;
            if (Capacitor.getPlatform() === 'ios') {
              const res = await CapacitorHttp.get({ url, connectTimeout: 1500, readTimeout: 1500, disableRedirects: true });
              info = res.status === 200 ? res.data : null;
            } else {
              const res = await fetch(url, { signal: AbortSignal.timeout(1500), redirect: 'error' });
              info = res.ok ? await res.json() : null;
            }
            if (!current()) return false;
            // The reported SSID must match the selected setup network.
            const reported = info?.ssid || (info?.model && info?.mac && `NEURO-${info.model}-${info.mac}`);
            if (reported === selectedHotspot) {
              setHotspotReady(true);
              return true;
            }
          } catch { /* try the next identification path */ }
        }
      }
    } catch { /* show the same actionable retry message */ }
    if (!current()) return false;
    setHotspotReady(false);
    setProvisionError('Not connected to ' + selectedHotspot + '. Join it in Wi-Fi Settings and try again.');
    return false;
  };

  const handleSetUpDevice = async (ssid: string) => {
    if (!nativeProvisioning || !isSetupCurrent(setupGeneration.current)) return;
    if (setupInFlight.current) return;
    setProvisionError(null);
    if (!homeId) {
      setScanFeedbackMessage('Choose a location before adding a device.');
      return;
    }
    setupInFlight.current = true;
    setSelectedHotspot(ssid);
    selectedHotspotRef.current = ssid;
    setIsJoiningHotspot(true);
    setHotspotReady(false);
    setScanFeedbackMessage('Preparing setup for ' + ssid + '…');
    setSetupProgress('Approve the Wi-Fi connection request on your phone…');
    const resolved = resolveDeviceFromSsid(ssid);
    const model = DEVICE_CATALOG.find(item => item.modelCode === resolved.modelCode);
    if (!model || !resolved.mac4) { setupInFlight.current = false; setIsJoiningHotspot(false); return; }
    initiateDeviceSetup(model, resolved.mac4, false);
    const generation = setupGeneration.current;
    setCurrentView('connect_device');
    const cached = setupCache.current?.homeId === homeId ? setupCache.current : null;
    pairingConfig.current = cached?.config || null;
    setWifiSsid(cached?.wifi?.ssid || defaultWifiSsid);
    setWifiPassword(cached?.wifi?.password || '');
    setHasLoadedSavedWifi(!!cached?.wifi?.ssid);
    setSavedDbWifi(cached?.wifi?.ssid ? {ssid:cached.wifi.ssid,password:cached.wifi.password || ''} : null);
    try {
      await joinHotspot(ssid, generation);
    } catch (error) {
      if (selectedHotspotRef.current !== ssid || !isSetupCurrent(generation)) return;
      const reason = error instanceof Error ? error.message.replace(/^API Error \[\d{3}\]:\s*/i, '') : 'Setup is unavailable.';
      setProvisionError(reason.includes('Device pairing is temporarily unavailable') || reason.includes('Device setup is not configured')
        ? 'Device setup is not configured on the server. Please contact support before retrying.'
        : reason + ' Check your connection and retry.');
    } finally {
      if (isSetupCurrent(generation)) {
        setupInFlight.current = false;
        setIsJoiningHotspot(false);
      }
    }
  };

  const [manualSsidInput, setManualSsidInput] = useState('');

  // SSID Layout Resolver: extracts model notation from SSID and resolves layout before room assignment
  const initiateDeviceFromSsid = (ssidString: string) => {
    if (!ssidString) return;
    if (!nativeProvisioning) {
      setBrowserQrResult(ssidString);
      stopCamera();
      setCurrentView('main');
      return;
    }
    const ssid = setupNetworkFromInput(ssidString);
    if (!ssid) { setCameraError('This QR code does not identify a supported Neuro setup network. Scan the device label or choose a nearby device.'); return; }
    stopCamera();
    void handleSetUpDevice(ssid);
  };

  // Camera Management
  useEffect(() => {
    if (isOpen && currentView === 'qr_scanner') {
      startCamera();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [isOpen, currentView]);

  // Real-time camera QR scanner powered by jsQR and BarcodeDetector
  useEffect(() => {
    if (!isOpen || currentView !== 'qr_scanner' || !cameraStream) {
      return;
    }

    let isScanning = true;
    let animationFrameId: number;
    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;

    let nativeDetector: any = null;
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        nativeDetector = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        nativeDetector = null;
      }
    }

    let lastScanTime = 0;

    const scanFrame = async () => {
      if (!isScanning) return;

      const video = videoRef.current;
      const now = performance.now();

      if (video && video.readyState >= 2 && now - lastScanTime >= 140) {
        lastScanTime = now;
        try {
          let detectedText: string | null = null;

          // 1. Try native BarcodeDetector if supported by the browser/engine
          if (nativeDetector) {
            try {
              const barcodes = await nativeDetector.detect(video);
              if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
                detectedText = barcodes[0].rawValue;
              }
            } catch {}
          }

          // 2. jsQR software engine fallback (Works in 100% of Android WebViews & browsers)
          if (!detectedText && video.videoWidth > 0 && video.videoHeight > 0) {
            if (!canvas) {
              canvas = document.createElement('canvas');
              ctx = canvas.getContext('2d', { willReadFrequently: true });
            }
            if (ctx && canvas) {
              const maxDim = 640;
              let w = video.videoWidth;
              let h = video.videoHeight;
              if (w > maxDim || h > maxDim) {
                if (w > h) {
                  h = Math.round((h * maxDim) / w);
                  w = maxDim;
                } else {
                  w = Math.round((w * maxDim) / h);
                  h = maxDim;
                }
              }
              canvas.width = w;
              canvas.height = h;
              ctx.drawImage(video, 0, 0, w, h);
              const imgData = ctx.getImageData(0, 0, w, h);
              const qr = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert'
              });
              if (qr && qr.data && qr.data.trim()) {
                detectedText = qr.data.trim();
              }
            }
          }

          if (detectedText) {
            if (nativeProvisioning && !setupNetworkFromInput(detectedText)) {
              setCameraError('This QR code does not identify a supported Neuro setup network. Scan the device label or choose a nearby device.');
              animationFrameId = requestAnimationFrame(scanFrame);
              return;
            }
            isScanning = false;
            try {
              if (navigator.vibrate) navigator.vibrate(80);
            } catch {}
            initiateDeviceFromSsid(detectedText);
            return;
          }
        } catch (frameErr) {
          console.warn('QR scan frame error:', frameErr);
        }
      }

      animationFrameId = requestAnimationFrame(scanFrame);
    };

    animationFrameId = requestAnimationFrame(scanFrame);

    return () => {
      isScanning = false;
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
    };
  }, [isOpen, currentView, cameraStream]);

  // Gallery Image QR Upload Decoder
  const handleQrImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const generation = setupGeneration.current;
    const reader = new FileReader();
    reader.onload = () => {
      if (!isSetupCurrent(generation)) return;
      const img = new Image();
      img.onload = () => {
        if (!isSetupCurrent(generation)) return;
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const imgData = ctx.getImageData(0, 0, img.width, img.height);
          const code = jsQR(imgData.data, imgData.width, imgData.height, {
            inversionAttempts: 'attemptBoth'
          });
          if (code && code.data && code.data.trim()) {
            try {
              if (navigator.vibrate) navigator.vibrate(80);
            } catch {}
            initiateDeviceFromSsid(code.data.trim());
          } else {
            alert('Could not find a valid QR code in this image. Please ensure the QR code is clear and in focus.');
          }
        }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  };

  const startCamera = async () => {
    const request = ++cameraRequest.current;
    const generation = setupGeneration.current;
    const current = () => request === cameraRequest.current && isSetupCurrent(generation);
    if (!current()) return;
    setCameraError(null);
    try {
      // 1. Native platform camera permissions prompt (Android & iOS)
      if (Capacitor.isNativePlatform()) {
        try {
          const status = await Camera.checkPermissions();
          if (!current()) return;
          if (status.camera !== 'granted') {
            const req = await Camera.requestPermissions({ permissions: ['camera'] });
            if (!current()) return;
            if (req.camera === 'denied') {
              setCameraError('Camera permission was denied. Please allow camera access in device settings.');
              return;
            }
          }
        } catch (capErr) {
          if (!current()) return;
          console.warn('Native camera permission fallback:', capErr);
        }
      }

      // 2. Browser MediaDevices stream
      if (!current()) return;
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } }
        });
        if (!current()) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        cameraStreamRef.current?.getTracks().forEach(track => track.stop());
        cameraStreamRef.current = stream;
        setCameraStream(stream);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.setAttribute('playsinline', 'true');
          videoRef.current.play().catch(() => {});
        }
      } else {
        setCameraError('Camera API not available on this device.');
      }
    } catch (err: any) {
      if (!current()) return;
      console.error('Camera stream error:', err);
      setCameraError(nativeProvisioning
        ? 'Camera permission not granted or device camera is busy. You can proceed with "Add without QR code".'
        : 'Allow camera access in your browser settings, then try scanning again.');
    }
  };

  const stopCamera = () => {
    cameraRequest.current++;
    cameraStreamRef.current?.getTracks().forEach(track => track.stop());
    cameraStreamRef.current = null;
    setCameraStream(null);
  };

  const toggleTorch = async () => {
    if (cameraStream) {
      const track = cameraStream.getVideoTracks()[0];
      const capabilities = (track as any).getCapabilities?.();
      if (capabilities && 'torch' in capabilities) {
        try {
          await (track as any).applyConstraints({
            advanced: [{ torch: !isTorchOn }]
          });
          setIsTorchOn(!isTorchOn);
        } catch {
          setIsTorchOn(!isTorchOn);
        }
      } else {
        setIsTorchOn(!isTorchOn);
      }
    } else {
      setIsTorchOn(!isTorchOn);
    }
  };

  const readNearbyNetworks = (refresh: boolean) => {
    const bridge = (window as any).AndroidWifiBridge;
    if (!bridge?.getScanResults && !bridge?.getSetupScanResults) return;
    try {
      const raw = bridge.getSetupScanResults ? bridge.getSetupScanResults(refresh) : bridge.getScanResults();
      const results = JSON.parse(raw || '[]');
      if (!Array.isArray(results)) throw new Error('Invalid scan results');
      const networks = new Map<string, { ssid: string; level: number }>();
      for (const item of results) {
        if (typeof item?.ssid !== 'string' || !item.ssid.trim() || item.ssid === '<unknown ssid>') continue;
        const level = Number.isFinite(item.level) ? item.level : -100;
        const previous = networks.get(item.ssid);
        if (!previous || level > previous.level) networks.set(item.ssid, { ssid: item.ssid, level });
      }
      const connected = bridge.getConnectedSsid?.();
      if (typeof connected === 'string' && connected.trim() && connected !== '<unknown ssid>' && !networks.has(connected)) {
        networks.set(connected, { ssid: connected, level: -100 });
      }
      const sorted = [...networks.values()].sort((a, b) => Number(isSetupSsid(b.ssid)) - Number(isSetupSsid(a.ssid)) || b.level - a.level);
      setNearbyFoundDevices(sorted.map(({ ssid, level }) => {
        const resolved = isSetupSsid(ssid) ? resolveDeviceFromSsid(ssid) : null;
        const model = resolved ? DEVICE_CATALOG.find(device => device.modelCode.toUpperCase() === resolved.modelCode.toUpperCase()) : undefined;
        return { model, ssid, level };
      }));
      setScanNetworkMessage(sorted.length ? null : 'No networks reported yet. Turn on Wi-Fi and Location and allow Wi-Fi scan permissions. This list updates automatically.');
    } catch {
      setScanNetworkMessage('Couldn’t read nearby networks. Check Wi-Fi and Location permissions or open Wi-Fi Settings.');
    }
  };

  const runNearbyScan = () => {
    const bridge = (window as any).AndroidWifiBridge;
    if (!bridge?.getScanResults && !bridge?.getSetupScanResults) {
      setIsNearbyScanning(false);
      return;
    }
    clearTimeout(scanIndicatorTimer.current);
    setIsNearbyScanning(true);
    readNearbyNetworks(true);
    scanIndicatorTimer.current = setTimeout(() => setIsNearbyScanning(false), 6000);
  };

  useEffect(() => {
    if (!isOpen) return;
    if (currentView !== 'scan_nearby') {
      if (currentView === 'provision_form' && !provisioningFlow.attempt) scanAll24GhzNetworks();
      return;
    }
    runNearbyScan();
    const updated = () => {
      if (document.visibilityState === 'hidden') return;
      readNearbyNetworks(false);
      clearTimeout(scanIndicatorTimer.current);
      setIsNearbyScanning(false);
    };
    const requestScan = () => {
      if (document.visibilityState !== 'hidden') runNearbyScan();
    };
    const latestResults = setInterval(() => {
      if (document.visibilityState !== 'hidden') readNearbyNetworks(false);
    }, 2000);
    const activeScan = setInterval(requestScan, 31000);
    window.addEventListener('neuro-wifi-scan-results', updated);
    document.addEventListener('visibilitychange', requestScan);
    return () => {
      clearTimeout(scanIndicatorTimer.current);
      clearInterval(latestResults);
      clearInterval(activeScan);
      window.removeEventListener('neuro-wifi-scan-results', updated);
      document.removeEventListener('visibilitychange', requestScan);
    };
  }, [isOpen, currentView, refreshRevision]);
  const leaveNearbySetup = () => {
    setupGeneration.current++;
    hotspotCheckRequest.current++;
    provisioningFlow.cancel();
    setupInFlight.current = false;
    setIsProvisioning(false); setProvisionRecovery(null);
    setIsJoiningHotspot(false);
    selectedHotspotRef.current = '';
    setSelectedHotspot('');
    setManualSsidInput('');
    setSelectedScanSsid('');
    setScanFeedbackMessage(null);
    pairingConfig.current = null;
    setWifiPassword('');
    setShowWifiPassword(false);
    setHotspotReady(false);
    setProvisionError(null);
    (window as any).AndroidWifiBridge?.unbindProcessFromNetwork?.();
  };

  const handleContinueProvisioning = async () => {
    if (!nativeProvisioning) return;
    if (provisioningFlow.busy || !wifiSsid.trim() || !homeId ||
        (selectedHotspot && !hotspotReady && !provisioningFlow.attempt)) return;
    const generation = setupGeneration.current;
    const current = () => isSetupCurrent(generation);
    if (!current()) return;
    let waterTankConfig: WaterTankConfig | undefined;
    if (activeModel.modelCode === 'TNK') {
      const built = buildWaterTankConfig(waterTankDraft);
      const configured = sentWaterTankConfig.current || built.config;
      if (!configured) { setProvisionError(built.error || 'Enter the tank heights before continuing.'); return; }
      waterTankConfig = configured;
    }
    setIsProvisioning(true);
    setProvisionError(null); setProvisionRecovery(null);
    try {
      const finished = await provisioningFlow.run({ homeId, deviceId: generatedDeviceId, ssid: wifiSsid.trim(), password: wifiPassword }, {
      isCurrent: current,
      onPhase: (phase, delivery) => {
        if (!current()) return;
        setSetupProgress(phase === 'sending' ? 'Sending setup to your device…' : phase === 'registering'
          ? delivery === 'unconfirmed' ? 'Setup reply was lost. Reconnecting to the server to check the device…' : 'Registering your device…'
          : 'Waiting for the device to restart and come online…');
      },
      send: async () => {
        const bridge = (window as any).AndroidWifiBridge;
        if (selectedHotspot && bridge &&
            bridge.getSetupConnectionState?.(selectedHotspot) !== 'connected' &&
            bridge.getConnectedSsid?.() !== selectedHotspot) {
          throw new ProvisioningFailure('hardware-unreachable', 'rejoin');
        }
        const cached = setupCache.current?.homeId === homeId ? setupCache.current : null;
        const config = pairingConfig.current || cached?.config || await deviceApi.getPairingConfig(homeId);
        if (!current()) throw new ProvisioningFailure('cancelled', 'stop');
        if (waterTankConfig) { sentWaterTankConfig.current = waterTankConfig; setWaterTankConfigFrozen(true); }
        return sendConfigToHardware({ ...config, deviceId: generatedDeviceId, ssid: wifiSsid.trim(), password: wifiPassword,
          ...(waterTankConfig ? { water_tank_config: waterTankConfig } : {}) }, current);
      },
      release: () => { if (current()) { (window as any).AndroidWifiBridge?.unbindProcessFromNetwork?.(); setHotspotReady(false); } },
      register: async receipt => {
        // Switching off the setup network can take a moment on phones without cellular data.
        await new Promise(resolve => setTimeout(resolve, 700));
        if (!current()) throw new ProvisioningFailure('cancelled', 'stop');
        return deviceApi.provisionDevice({
          deviceId: generatedDeviceId,
          homeId,
          roomId: null,
          modelCode: activeModel.modelCode,
          mac4,
          customName: activeModel.name,
          wifiSsid: wifiSsid.trim(),
          ipAddress: receipt.ipAddress,
          ...(waterTankConfig ? { waterTankConfig } : {}),
        });
      },
      status: result => deviceApi.getPairingStatus(result.deviceId, result.verificationFrom),
      });
      if (!finished || !current()) return;
      const ready = { ...finished.result.device, is_online: true, last_seen_at: finished.lastSeenAt, endpoints: finished.result.endpoints };
      leaveNearbySetup();
      setVerifiedDevice(ready);
      setCustomDeviceName(ready.custom_name || activeModel.name);
      setSelectedDeviceIcon(ready.icon && HARDWARE_ICONS.includes(ready.icon) ? ready.icon : '');
      setSelectedRoomId(ready.model_code === 'TNK' ? ready.room_id || '' : '');
      setSelectedRoomName(ready.model_code === 'TNK' ? rooms.find(room => room.id === ready.room_id)?.name || '' : '');
      setDetailsRooms(rooms);
      setDetailsError('');
      setNewSetupRoomName(''); setRoomAction(null);
      setCurrentView(ready.model_code === 'TNK' ? 'device_details' : 'assign_room');
      onDeviceAdded(rooms.find(room => room.id === ready.room_id)?.name || '', ready);
      const detailsGeneration = setupGeneration.current;
      const roomRequest = ++detailsRoomRequest.current;
      void homeApi.getRooms(homeId).then(available => {
        if (!isSetupCurrent(detailsGeneration) || detailsRoomRequest.current !== roomRequest) return;
        setDetailsRooms(available);
        for (const room of available) if (!rooms.some(existing => existing.id === room.id)) onRoomAdded(room);
      }).catch(() => {
        if (isSetupCurrent(detailsGeneration) && detailsRoomRequest.current === roomRequest) setDetailsError('The device is online. The room list could not refresh. Refresh rooms or create a room below.');
      });
    } catch (err) {
      if (!current()) return;
      const failure = err instanceof ProvisioningFailure ? err : new ProvisioningFailure('server-unreachable', 'check');
      setProvisionError(failure.message); setProvisionRecovery(failure.recovery);
      if (!provisioningFlow.attempt && selectedHotspot) {
        const bridge = (window as any).AndroidWifiBridge;
        if (bridge?.getSetupConnectionState) {
          setHotspotReady(bridge.getSetupConnectionState(selectedHotspot) === 'connected' ||
            bridge.getConnectedSsid?.() === selectedHotspot);
        }
      }
    } finally {
      if (current()) { if (provisioningFlow.attempt) pairingConfig.current = null; setIsProvisioning(false); }
    }
  };

  const retryHotspot = async () => {
    if (setupInFlight.current || provisioningFlow.busy || !selectedHotspot) return;
    const generation = setupGeneration.current;
    setupInFlight.current = true;
    try { await joinHotspot(selectedHotspot, generation); }
    catch { if (isSetupCurrent(generation)) setProvisionError('The phone could not join the device Wi-Fi. Open Wi-Fi Settings, join the device network and check again.'); }
    finally { if (isSetupCurrent(generation)) setupInFlight.current = false; }
  };

  const editWifiForRetry = () => {
    if (!provisioningFlow.resetCredentials()) return;
    setupGeneration.current++; hotspotCheckRequest.current++; credentialRevision.current++;
    setHotspotReady(false); setProvisionError(null); setProvisionRecovery(null);
    setSetupProgress('Correct the home Wi-Fi details, then rejoin the device setup Wi-Fi before sending again.');
  };

  const manageSetupRooms = async (createName?: string) => {
    const device = verifiedDevice;
    const generation = setupGeneration.current;
    const current = () => isSetupCurrent(generation) && verifiedDeviceRef.current?.id === device?.id;
    if (!device || detailsBusy.current || !current() || device.home_id !== homeId) return;
    const name = createName?.trim();
    if (createName !== undefined && (!name || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name))) {
      setDetailsError('Enter a room name of up to 100 characters.'); return;
    }
    const work = Symbol('setup-rooms');
    const roomRequest = ++detailsRoomRequest.current;
    detailsBusy.current = work; setDetailsSaving(true); setDetailsError('');
    setRoomAction(createName === undefined ? 'refresh' : 'create');
    try {
      if (name !== undefined) {
        const room = await homeApi.createRoom(homeId, name);
        if (!current() || detailsRoomRequest.current !== roomRequest) return;
        if (!room.id || room.home_id !== homeId) throw new Error('Invalid room response');
        setDetailsRooms(existing => [...existing.filter(item => item.id !== room.id), room]);
        setSelectedRoomId(room.id); setSelectedRoomName(room.name); setNewSetupRoomName('');
        onRoomAdded(room);
      } else {
        const available = await homeApi.getRooms(homeId);
        if (!current() || detailsRoomRequest.current !== roomRequest) return;
        setDetailsRooms(available);
        for (const room of available) if (room.home_id === homeId) onRoomAdded(room);
      }
    } catch {
      if (current()) setDetailsError(createName === undefined
        ? 'Could not refresh rooms. Try again or create a room.'
        : 'Could not confirm the new room. Refresh rooms before trying again. Your device remains connected.');
    } finally {
      if (detailsBusy.current === work) {
        detailsBusy.current = null;
        if (current()) { setDetailsSaving(false); setRoomAction(null); }
      }
    }
  };

  const continueRoomAssignment = () => {
    const device = verifiedDevice;
    if (!device || device.home_id !== homeId || detailsBusy.current || !isSetupCurrent(setupGeneration.current)) return;
    if ((device.model_code !== 'TNK' && !selectedRoomId) || (selectedRoomId && !detailsRooms.some(room => room.id === selectedRoomId && room.home_id === homeId))) {
      setDetailsError('Choose an existing room in this home.'); return;
    }
    setDetailsError(''); setCurrentView('device_details');
  };

  const saveDeviceDetails = async () => {
    const device = verifiedDevice;
    const generation = setupGeneration.current;
    const current = () => isSetupCurrent(generation) && verifiedDeviceRef.current?.id === device?.id;
    if (!device || detailsBusy.current || !current() || device.home_id !== homeId) return;
    const name = customDeviceName.trim();
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) { setDetailsError('Enter a device name of up to 80 characters.'); return; }
    if (selectedDeviceIcon !== '' && !HARDWARE_ICONS.includes(selectedDeviceIcon)) { setDetailsError('Choose a device icon from the list.'); return; }
    const roomId = selectedRoomId || null;
    if ((device.model_code !== 'TNK' && roomId === null) || (roomId !== null && !detailsRooms.some(room => room.id === roomId && room.home_id === homeId))) { setDetailsError('Choose an existing room in this home.'); return; }
    const work = Symbol('device-details');
    detailsBusy.current = work; setDetailsSaving(true); setDetailsError('');
    try {
      const updated = await deviceApi.updateDetails(device.id, name, roomId, selectedDeviceIcon);
      if (!current()) return;
      if (updated.id !== device.id || updated.device_id !== device.device_id || updated.home_id !== homeId || updated.room_id !== roomId || updated.custom_name !== name || (updated.icon ?? '') !== selectedDeviceIcon) throw new Error('Invalid device details response');
      const next = { ...device, ...updated };
      setVerifiedDevice(next);
      setCustomDeviceName(updated.custom_name);
      setSelectedRoomName(detailsRooms.find(room => room.id === updated.room_id)?.name || '');
      setCurrentView('provision_success');
      onDeviceAdded(detailsRooms.find(room => room.id === updated.room_id)?.name || '', next);
    } catch {
      if (current()) setDetailsError('The device name, icon or room could not be confirmed. Your choices are kept here. Save again; your device remains connected.');
    } finally {
      if (detailsBusy.current === work) {
        detailsBusy.current = null;
        if (current()) setDetailsSaving(false);
      }
    }
  };

  const renderNearbyNetwork = (device: (typeof nearbyFoundDevices)[number]) => (
    <button key={device.ssid} type="button" aria-label={'Select ' + device.ssid}
      aria-pressed={selectedScanSsid === device.ssid} disabled={isJoiningHotspot}
      onClick={() => { setSelectedScanSsid(device.ssid); if (isSetupSsid(device.ssid)) void handleSetUpDevice(device.ssid); }}
      className="mb-3 block w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm enabled:hover:border-sky-400">
      <div className="flex items-start gap-3">
        <Wifi aria-hidden="true" className="mt-1 size-5 shrink-0 text-sky-700" />
        <div className="min-w-0 flex-1"><h3 className="break-all font-semibold">{device.ssid}</h3>
          <p className="mt-1 text-xs text-slate-600">{device.model?.name || (isSetupSsid(device.ssid) ? 'Device setup network' : 'Other Wi-Fi network · not a Neuro setup network')}</p>
        </div>
        {isSetupSsid(device.ssid) && selectedScanSsid === device.ssid ? <Check aria-hidden="true" className="mt-1 size-5 shrink-0 text-sky-700" />
          : isSetupSsid(device.ssid) ? <ChevronRight aria-hidden="true" className="mt-1 size-5 shrink-0 text-sky-700" /> : <span className="text-xs text-slate-500">Info</span>}
      </div>
    </button>
  );

  const recoveryActions = !isProvisioning && (provisioningFlow.attempt || provisionRecovery === 'rejoin') && <div className="mt-4 space-y-3 rounded-xl bg-white p-4 text-sm">
    {provisioningFlow.attempt && provisionRecovery !== 'stop' && <>
      <p>If the home Wi-Fi details are wrong, use your model’s instructions to return the device to setup mode. Edit the Wi-Fi details and rejoin its setup network. Keep the existing device record.</p>
      <button type="button" onClick={editWifiForRetry} className="min-h-11 rounded-xl border border-sky-200 px-3 font-semibold text-sky-800">Edit Wi-Fi and retry</button>
    </>}
    {(window as any).AndroidWifiBridge?.openWifiSettings && <button type="button" onClick={() => (window as any).AndroidWifiBridge.openWifiSettings()} className="min-h-11 rounded-xl px-3 font-semibold text-sky-800">Open Wi-Fi Settings</button>}
  </div>;

  useEffect(() => {
    if (!isOpen) return;
    setCurrentView(catalogOnly ? 'catalog' : 'main');
    setSelectedHotspot(''); setHotspotReady(false); setIsJoiningHotspot(false); setIsProvisioning(false);
    setProvisionError(null); setProvisionRecovery(null); setWifiPassword(''); setShowWifiPassword(false);
    setHasLoadedSavedWifi(false); setSavedDbWifi(null);
    setVerifiedDevice(null); setDetailsRooms([]); setDetailsSaving(false); setDetailsError(''); detailsBusy.current = null;
    detailsRoomRequest.current++; setNewSetupRoomName(''); setRoomAction(null);
    setSelectedDeviceIcon('');
    return () => {
      setupGeneration.current++;
      hotspotCheckRequest.current++; provisioningFlow.cancel();
      setupInFlight.current = false;
      selectedHotspotRef.current = '';
      pairingConfig.current = null;
      (window as any).AndroidWifiBridge?.unbindProcessFromNetwork?.();
    };
  }, [isOpen, homeId]);

  if (!isOpen) return null;

  if (!nativeProvisioning) return (
    <div className="app-screen device-setup-screen screen-top-container fixed inset-0 z-50 flex flex-col overflow-y-auto">
      <section className="mx-auto flex w-full max-w-md flex-1 shrink-0 flex-col p-5 sm:p-6">
        <header className="mb-6 flex items-center gap-4">
          <button type="button" aria-label="Back" data-screen-back onClick={() => {
            if (currentView === 'qr_scanner') { stopCamera(); setCurrentView('main'); }
            else onClose();
          }} className="grid size-11 shrink-0 place-items-center rounded-full bg-white">
            <ChevronLeft />
          </button>
          <h1 className="text-xl font-bold">{currentView === 'qr_scanner' && mobileBrowser ? 'Scan QR code' : 'Add device'}</h1>
        </header>
        <div className="my-auto space-y-5 pb-8">
          <div className="rounded-3xl border border-slate-200 bg-white p-5 text-center">
            <h2 className="text-lg font-bold">Device setup is unsupported in this browser</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Use the installed Neuro Touch app to add devices and connect them to Wi-Fi.
              {mobileBrowser && ' You can scan a QR code here to read its details.'}
            </p>
          </div>
          {mobileBrowser && currentView === 'qr_scanner' && (
            <div className="space-y-3">
              <video ref={videoRef} autoPlay playsInline muted
                aria-label="QR camera preview" className="aspect-square w-full rounded-3xl bg-slate-100 object-cover" />
              {cameraError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{cameraError}</p>}
              <p className="text-center text-sm text-slate-600">Point the camera at the QR code on your device.</p>
            </div>
          )}
          {mobileBrowser && currentView !== 'qr_scanner' && (
            <button type="button" onClick={() => { setBrowserQrResult(''); setCurrentView('qr_scanner'); }}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-sky-700 px-4 font-semibold text-white">
              <QrCode className="size-5" />Scan QR code
            </button>
          )}
          {mobileBrowser && browserQrResult && currentView !== 'qr_scanner' && (
            <div role="status" className="rounded-2xl bg-white p-4">
              <h2 className="font-semibold">QR code scanned</h2>
              <p className="mt-2 break-all text-sm text-slate-700">{browserQrResult}</p>
              <p className="mt-3 text-sm text-slate-600">Open the installed Neuro Touch app to finish adding this device.</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );

  return (
    <div 
      className={`app-screen device-setup-screen screen-top-container fixed inset-0 z-50 w-full h-full ${currentView === 'provision_success' ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden'} flex flex-col font-sans select-none animate-in fade-in duration-200`}
    >
      
      {/* ------------------- VIEW 1: MAIN ADD DEVICE SCREEN ------------------- */}
      {view === 'main' && (
        <div className="w-full max-w-md mx-auto flex flex-1 shrink-0 flex-col p-5 sm:p-6">
          <div>
            {/* Header */}
            <div className="relative flex items-center justify-between mb-6 pt-2">
              <button
                onClick={onClose}
                className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-800 shadow-sm hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Back" data-screen-back
              >
                <ChevronLeft className="w-6 h-6" strokeWidth={2.5} />
              </button>

              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                Add device
              </h1>

              <div className="flex items-center bg-white rounded-full shadow-sm border border-slate-100 px-3 py-1.5 gap-2">
                <button 
                  onClick={() => setCurrentView('catalog')}
                  className="text-slate-800 hover:text-slate-600 transition-colors cursor-pointer"
                  aria-label="Search"
                >
                  <Search className="w-4 h-4" strokeWidth={2.4} />
                </button>
                <div className="w-px h-3.5 bg-slate-200" />
                <button 
                  onClick={() => {}}
                  className="text-slate-800 hover:text-slate-600 transition-colors cursor-pointer"
                  aria-label="Options"
                >
                  <MoreVertical className="w-4 h-4" strokeWidth={2.4} />
                </button>
              </div>
            </div>

            {/* Neuro Touch devices Card (Partner devices removed) */}
            <div className="bg-white rounded-[28px] p-5 sm:p-6 shadow-sm border border-slate-100/90 mb-5">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 mb-6 font-sans">
                Neuro Touch devices
              </h2>

              <div className="flex items-center justify-between">
                <div>
                  <div className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-wider font-sans">
                    NEURO TOUCH
                  </div>
                  <div className="text-xs sm:text-sm font-semibold text-slate-400 tracking-wide font-sans mt-0.5">
                    neurolinx
                  </div>
                </div>

                <button
                  onClick={() => setCurrentView('catalog')}
                  className="px-6 py-2 rounded-full bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold text-sm shadow-md shadow-sky-500/20 active:scale-95 transition-all cursor-pointer"
                >
                  Find my model
                </button>
              </div>
            </div>
          </div>

          {/* Centered device setup actions */}
          <div className="my-auto space-y-3 py-6">
            <button
              onClick={() => {
                setActiveModel(DEVICE_CATALOG[0]);
                setCurrentView('scan_nearby');
              }}
              className="w-full py-4 rounded-full bg-sky-700 hover:bg-sky-800 text-white font-bold text-sm sm:text-base transition-all active:scale-[0.99] cursor-pointer flex items-center justify-center gap-2"
            >
              <Radar className="w-4 h-4" />
              <span>Find nearby device</span>
            </button>

            <button
              onClick={() => {
                setActiveModel(DEVICE_CATALOG[0]);
                setCurrentView('qr_scanner');
              }}
              className="w-full py-4 rounded-full bg-slate-200/90 hover:bg-slate-300 text-slate-900 font-bold text-sm sm:text-base transition-all active:scale-[0.99] cursor-pointer flex items-center justify-center gap-2"
            >
              <QrCode className="w-4 h-4 text-slate-800" />
              <span>Scan QR code instead</span>
            </button>
          </div>
        </div>
      )}

      {/* ------------------- VIEW 2: "What kind of device?" (Catalog) ------------------- */}
      {view === 'catalog' && (
        <div className="w-full min-w-0 max-w-md mx-auto flex-1 shrink-0 flex flex-col justify-between p-4 sm:p-6 pb-8">
          <div>
            {/* Header */}
            <div className="relative flex items-center justify-between gap-2 mb-4 pt-2">
              <button
                onClick={() => catalogOnly ? onClose() : setCurrentView('main')}
                className="w-10 h-10 shrink-0 rounded-full bg-white flex items-center justify-center text-slate-800 shadow-sm hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Back" data-screen-back
              >
                <ChevronLeft className="w-6 h-6" strokeWidth={2.5} />
              </button>

              <h1 className="min-w-0 text-center text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                What kind of device?
              </h1>

              <button
                onClick={() => setIsSearchActive(!isSearchActive)}
                className="w-10 h-10 shrink-0 rounded-full bg-white flex items-center justify-center text-slate-800 shadow-sm hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Search"
              >
                <Search className="w-5 h-5 text-slate-800" strokeWidth={2.2} />
              </button>
            </div>

            {/* Search Bar */}
            {isSearchActive && (
              <div className="mb-4 bg-white rounded-2xl p-2.5 flex items-center gap-2 shadow-sm border border-slate-100 animate-in fade-in slide-in-from-top-2">
                <Search className="w-4 h-4 text-slate-400 ml-1" />
                <input 
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search devices..."
                  className="w-full text-sm outline-none bg-transparent text-slate-800 placeholder-slate-400 font-sans"
                  autoFocus
                />
                {searchQuery && (
                  <button onClick={() => setSearchQuery('')} className="p-1 text-slate-400 hover:text-slate-600">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Category Tabs */}
            <div className="device-catalog-categories flex min-w-0 items-center gap-2 overflow-x-auto pb-3 mb-3 select-none" aria-label="Device categories">
              {CATEGORIES.map((cat) => {
                const isSelected = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedCategory(cat);
                      setSearchQuery('');
                    }}
                    className={`shrink-0 px-3 py-1 text-sm font-semibold tracking-tight whitespace-nowrap transition-colors cursor-pointer ${
                      isSelected
                        ? 'text-slate-900 font-extrabold border-b-2 border-slate-900 pb-0.5'
                        : 'text-slate-400 hover:text-slate-600 font-medium'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            {/* Device List with Hotspot SSID sub-labels */}
            <div className="bg-white rounded-[28px] shadow-sm border border-slate-100/90 divide-y divide-slate-100 overflow-hidden mb-6">
              {DEVICE_CATALOG.filter(d => (selectedCategory === 'All' || d.category === selectedCategory) && (!searchQuery || d.name.toLowerCase().includes(searchQuery.toLowerCase()))).map((item) => {
                const Icon = item.icon;
                const Entry = catalogOnly ? 'div' : 'button';
                const controlAvailable = ['touch_panel', 'energy_meter', 'gate_controller'].includes(MODEL_REGISTRY[item.modelCode]?.layoutType ?? '');
                return (
                  <Entry
                    key={item.id}
                    onClick={catalogOnly ? undefined : () => {
                      setActiveModel(item);
                      // Tapping on device opens live camera QR code scanner
                      setCurrentView('qr_scanner');
                    }}
                    className="group flex w-full items-center justify-between gap-2 p-4 text-left sm:p-5 hover:bg-slate-50/80"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
                      <div className="w-10 h-10 rounded-xl bg-slate-100/90 flex items-center justify-center text-slate-700 flex-shrink-0 group-hover:scale-105 transition-transform">
                        <Icon className="w-5 h-5 text-slate-700" strokeWidth={2.1} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="break-words font-semibold text-slate-900 text-sm sm:text-base">
                          {item.name}
                        </div>
                        <div className="break-all text-xs text-slate-600 font-mono mt-0.5">
                          {item.ssidFormat}
                        </div>
                      </div>
                    </div>
                    {catalogOnly
                      ? <span className="max-w-24 shrink-0 rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-700">{controlAvailable ? 'Model controls' : 'Firmware-dependent'}</span>
                      : <ChevronRight className="w-4 h-4 shrink-0 text-slate-500" strokeWidth={2.2} />}
                  </Entry>
                );
              })}
            </div>

            {/* Footer link */}
            {!catalogOnly && <div className="text-center pb-6">
              <button
                onClick={() => { setCurrentView('scan_nearby'); setManualSsidInput(''); }}
                className="text-sm font-bold text-[#0284c7] hover:underline cursor-pointer"
              >
                Enter a setup code manually
              </button>
            </div>}
          </div>
        </div>
      )}

      {/* ------------------- VIEW 3: LIVE CAMERA QR SCANNER (Reference media_1794034114279.jpg) ------------------- */}
      {currentView === 'qr_scanner' && (
        <div className="device-setup-qr w-full max-w-md mx-auto flex-1 shrink-0 flex flex-col justify-between p-5 sm:p-6 pb-8 animate-in fade-in duration-200">
          <div className="device-setup-qr-content">
            {/* Header */}
            <div className="device-setup-qr-header relative flex items-center justify-between mb-4 pt-2">
              <button
                onClick={() => {
                  stopCamera();
                  setCurrentView('catalog');
                }}
                className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-800 shadow-sm hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Back" data-screen-back
              >
                <ChevronLeft className="w-6 h-6" strokeWidth={2.5} />
              </button>

              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                Scan QR code
              </h1>

              <button
                onClick={() => setShowWhereIsQr(!showWhereIsQr)}
                className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-800 shadow-sm hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Help"
              >
                <HelpCircle className="w-5 h-5 text-slate-800" strokeWidth={2.2} />
              </button>
            </div>

            {/* Live Camera Viewfinder Card with corner brackets */}
            <div className="device-setup-qr-viewfinder w-full aspect-[4/3] sm:aspect-square bg-slate-50 rounded-[32px] overflow-hidden relative shadow-md border border-slate-200/80 mb-4 flex items-center justify-center">
              
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />

              {/* Viewfinder Target Brackets */}
              <div className="absolute inset-8 pointer-events-none">
                <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-white rounded-tl-xl" />
                <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-white rounded-tr-xl" />
                <div className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 border-white rounded-bl-xl" />
                <div className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 border-white rounded-br-xl" />
              </div>

              {/* Animated Laser Scanning Line */}
              <div className="absolute inset-8 pointer-events-none overflow-hidden flex flex-col justify-center">
                <div className="w-full h-0.5 bg-gradient-to-r from-transparent via-sky-400 to-transparent shadow-[0_0_12px_#38bdf8] animate-pulse" />
              </div>

              {/* Viewfinder Bottom Controls: Choose Photo & Torch */}
              <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between pointer-events-auto">
                <label className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/95 hover:bg-white text-slate-900 text-xs font-semibold backdrop-blur-md cursor-pointer transition-all shadow-md active:scale-95">
                  <ImageIcon className="w-4 h-4 text-sky-400" />
                  <span>Choose Photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleQrImageUpload}
                  />
                </label>

                {/* Flashlight Button */}
                <button
                  onClick={toggleTorch}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-all cursor-pointer shadow-lg backdrop-blur-md ${
                    isTorchOn ? 'bg-amber-400 text-slate-950 scale-105' : 'bg-white/95 text-slate-900 hover:bg-white'
                  }`}
                  aria-label="Flashlight"
                >
                  <Flashlight className="w-5 h-5" strokeWidth={2.2} />
                </button>
              </div>

              {cameraError && (
                <div className="absolute inset-4 bg-white/95 rounded-2xl p-4 flex flex-col items-center justify-center text-center text-slate-900 space-y-2">
                  <QrCode className="w-8 h-8 text-sky-400 mb-1" />
                  <p className="text-xs sm:text-sm text-slate-300 leading-snug">{cameraError}</p>
                </div>
              )}
            </div>

            {/* Guidance Text & Neuro Touch QR sample */}
            <div className="device-setup-qr-guidance text-center px-4 space-y-2 mb-6">
              <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                Find the QR code on your {activeModel.name} that looks like the image below.
              </p>

              <div>
                <button
                  onClick={() => setShowWhereIsQr(!showWhereIsQr)}
                  className="text-xs sm:text-sm font-semibold text-[#0284c7] hover:underline cursor-pointer"
                >
                  Where is the QR code?
                </button>
              </div>

              {showWhereIsQr && (
                <div className="bg-white rounded-2xl p-3 text-xs text-slate-600 text-left border border-slate-100 shadow-sm animate-in fade-in space-y-1">
                  <p className="font-bold text-slate-800">Common QR Code Locations:</p>
                  <p>&bull; On the back or bottom sticker of the device.</p>
                  <p>&bull; Inside the quick start guide / user manual.</p>
                  <p>&bull; On the product packaging box.</p>
                </div>
              )}

              <div className="flex items-center justify-center pt-2">
                <div className="flex items-center rounded-xl bg-slate-50 text-slate-900 px-3.5 py-2 shadow-sm border border-slate-200 gap-3">
                  <span className="font-extrabold text-xs sm:text-sm tracking-wide font-sans">
                    Neuro Touch
                  </span>
                  <div className="w-7 h-7 bg-white rounded p-0.5 flex items-center justify-center text-slate-900">
                    <QrCode className="w-6 h-6 text-slate-900" />
                  </div>
                </div>
              </div>

              {/* Manual SSID Input Resolver */}
              <div className="pt-2">
                <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-slate-200 shadow-xs">
                  <input
                    type="text"
                    value={manualSsidInput}
                    onChange={(e) => setManualSsidInput(e.target.value)}
                    placeholder="Enter SSID (e.g. NEURO-TP8-BC88)"
                    className="flex-1 px-2.5 py-1.5 text-xs text-slate-800 outline-none bg-transparent font-mono placeholder:font-sans placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (manualSsidInput.trim()) {
                        initiateDeviceFromSsid(manualSsidInput.trim());
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    Resolve
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Add without QR code button */}
          <div className="text-center space-y-2 mt-auto pt-4">
            <p className="text-xs text-slate-400 font-medium">
              Is there no QR code?
            </p>
            <button
              onClick={() => {
                stopCamera();
                setCurrentView('scan_nearby');
              }}
              className="w-full py-4 rounded-full bg-slate-200/90 hover:bg-slate-300 text-slate-900 font-bold text-sm sm:text-base transition-all active:scale-[0.99] cursor-pointer"
            >
              Add without QR code
            </button>
          </div>
        </div>
      )}

      {currentView === 'scan_nearby' && (
        <section className="mx-auto w-full max-w-md p-5 pb-12">
          <button type="button" aria-label="Back" data-screen-back onClick={() => { leaveNearbySetup(); setCurrentView('main'); }}
            className="mb-5 rounded-full bg-white p-2"><ChevronLeft /></button>
          <div className="mb-6 text-center">
            <Radar aria-hidden="true" className="mx-auto mb-3 size-10 text-sky-600" />
            <h1 className="text-xl font-bold">
              {isNearbyScanning ? 'Finding your device' : 'Choose your device'}
              {isNearbyScanning && <span aria-hidden="true" className="ml-1 inline-flex gap-0.5">
                {[0, 1, 2].map(index => <span key={index} className="motion-safe:animate-pulse"
                  style={{ animationDelay: index * 250 + 'ms' }}>.</span>)}
              </span>}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Keep your phone close to the device. Turn on the device and put it in Wi-Fi setup mode.
            </p>
            {isNearbyScanning && <p role="status" className="sr-only">Scanning nearby Wi-Fi networks</p>}
          </div>
          <p className="mb-4 text-xs leading-relaxed text-slate-600">
            Neuro setup networks appear first, strongest signal first. Other networks reported by your phone are available below.
          </p>
          {!!nearbyFoundDevices.length && <h2 className="mb-3 text-sm font-semibold">Neuro setup networks ({nearbyFoundDevices.filter(device => isSetupSsid(device.ssid)).length})</h2>}
          {nearbyFoundDevices.filter(device => isSetupSsid(device.ssid)).map(renderNearbyNetwork)}
          {nearbyFoundDevices.some(device => !isSetupSsid(device.ssid)) && <details className="mb-4 rounded-2xl border border-slate-200 p-3">
            <summary className="min-h-11 cursor-pointer text-sm font-semibold">Other Wi-Fi networks ({nearbyFoundDevices.filter(device => !isSetupSsid(device.ssid)).length})</summary>
            <p className="mb-3 text-xs text-slate-600">These are shown for reference. Choose the Neuro network on your device label to continue setup.</p>
            {nearbyFoundDevices.filter(device => !isSetupSsid(device.ssid)).map(renderNearbyNetwork)}
          </details>}
          {selectedScanSsid && !isSetupSsid(selectedScanSsid) && (
            <div role="status" className="mb-4 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm">
              <p className="break-all font-semibold">{selectedScanSsid} selected</p>
              <p className="mt-2 leading-relaxed">Choose the device’s setup network shown on its label. If this is your device, confirm that it is in setup mode and scan again. You can open Wi-Fi Settings below to manage other networks.</p>
            </div>
          )}
          {scanFeedbackMessage && <p role="status" className="py-3 text-sm">{scanFeedbackMessage}</p>}
          {scanNetworkMessage && <p role="status" className="py-3 text-sm">{scanNetworkMessage}</p>}
          {typeof window !== 'undefined' && (window as any).AndroidWifiBridge ? (
            <button type="button" onClick={() => void runNearbyScan()} disabled={isNearbyScanning || isJoiningHotspot}
              className="my-3 min-h-11 font-semibold text-sky-700 disabled:opacity-50">Refresh networks</button>
          ) : <p className="py-3 text-sm text-slate-600">Nearby Wi-Fi scanning is available in the Android app. On this device, find the setup network in Wi-Fi Settings or on the device label and enter its name below while your phone is online.</p>}
          {(window as any).AndroidWifiBridge?.openWifiSettings && <button type="button"
            onClick={() => (window as any).AndroidWifiBridge.openWifiSettings()}
            className="ml-4 min-h-11 font-semibold text-sky-700">Wi-Fi Settings</button>}
          <details className="mt-4">
          <summary className="min-h-11 cursor-pointer text-sm font-semibold text-sky-700">Enter device network manually</summary>
          <form className="mt-2 space-y-2" onSubmit={event => { event.preventDefault(); if (isSetupSsid(manualSsidInput.trim())) void handleSetUpDevice(manualSsidInput.trim()); }}>
            <label htmlFor="manual-setup-ssid" className="block text-sm font-medium">Enter device network instead</label>
            <input id="manual-setup-ssid" value={manualSsidInput} onChange={event => setManualSsidInput(event.target.value)}
              placeholder="NEURO-…" autoCapitalize="none" className="w-full rounded-xl border p-3" />
            <button type="submit" disabled={isJoiningHotspot || !isSetupSsid(manualSsidInput.trim())}
              className="min-h-11 font-semibold text-sky-700 disabled:opacity-50">Select network</button>
          </form>
          </details>
        </section>
      )}

      {currentView === 'connect_device' && selectedHotspot && (
        <section className="mx-auto w-full max-w-md p-5 pb-12">
          <button type="button" aria-label="Back" data-screen-back
            onClick={() => { leaveNearbySetup(); setCurrentView('scan_nearby'); }}
            className="mb-5 rounded-full bg-white p-2"><ChevronLeft /></button>
          <h1 className="text-center text-xl font-bold">Connect your device</h1>
          <p className="mt-2 text-center text-xs text-slate-600">Adding to {activeHome?.name || 'your selected home'}</p>
          <p className="mt-3 break-all text-center text-sm font-semibold text-sky-800">{selectedHotspot}</p>
          <p role="status" className="my-4 rounded-2xl bg-white p-4 text-sm">
            {isJoiningHotspot ? setupProgress : hotspotReady
              ? 'Device Wi-Fi connected. Continue with this device below.'
              : 'Join this device’s Wi-Fi network, then check the connection.'}
          </p>
          <p className="mb-5 text-sm leading-relaxed text-slate-600">
            This setup network may say “No internet.” Stay connected while setup runs. Keep mobile data on if available.
            After setup, reconnect to your home Wi-Fi so we can confirm the device is online.
          </p>
          {provisionError && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{displayProvisionError}</p>}
          {!isJoiningHotspot && <details className="mb-4"><summary className="min-h-11 cursor-pointer text-sm font-semibold text-sky-800">Having trouble connecting?</summary><div className="flex flex-wrap gap-3">
            {(window as any).AndroidWifiBridge &&
              <button type="button" onClick={() => void retryHotspot()} className="min-h-11 rounded-xl bg-white px-3 font-semibold text-sky-700">Retry connection</button>}
            {(window as any).AndroidWifiBridge?.openWifiSettings &&
              <button type="button" onClick={() => (window as any).AndroidWifiBridge.openWifiSettings()}
                className="min-h-11 rounded-xl bg-white px-3 font-semibold text-sky-700">Wi-Fi Settings</button>}
            <button type="button" onClick={() => void checkHotspot()} className="min-h-11 rounded-xl bg-white px-3 font-semibold text-sky-700">Check connection</button>
          </div></details>}
          <button type="button" disabled={isJoiningHotspot} onClick={async () => {
            if (hotspotReady) { if (await checkHotspot()) setCurrentView('provision_form'); }
            else if ((window as any).AndroidWifiBridge) await retryHotspot();
            else await checkHotspot();
          }} className="min-h-12 w-full rounded-full bg-sky-700 px-4 font-bold text-white disabled:opacity-50">
            {hotspotReady || isJoiningHotspot ? 'Continue with ' + selectedHotspot : (window as any).AndroidWifiBridge ? 'Connect to device Wi-Fi' : 'Check connection'}
          </button>
        </section>
      )}

      {currentView === 'provision_form' && selectedHotspot && (
        <section className="mx-auto w-full max-w-md p-5 pb-12">
          <button type="button" aria-label="Back" data-screen-back disabled={isProvisioning} onClick={() => {
            if (provisioningFlow.attempt) { leaveNearbySetup(); setCurrentView('scan_nearby'); }
            else setCurrentView('connect_device');
          }}
            className="mb-5 rounded-full bg-white p-2"><ChevronLeft /></button>
          <h1 className="text-2xl font-bold">Set up {activeModel.name}</h1>
          <p className="mt-2 text-xs text-slate-600">Adding to {activeHome?.name || 'your selected home'} · {activeModel.modelCode === 'TNK' ? 'Roof tanks and sumps do not need a room.' : 'Choose a name and room after the device connects.'}</p>
          <p role="status" className="mb-5 mt-2 text-sm">{isProvisioning ? setupProgress : isJoiningHotspot ? 'Approve the connection on your phone…' : provisioningFlow.attempt ? 'Setup was sent. A fresh device report is needed to finish.' : hotspotReady ? 'Device Wi-Fi connected.' : 'Check the home Wi-Fi details, then join ' + selectedHotspot + ' to continue.'}</p>
          {!provisioningFlow.attempt && !hotspotReady && !isJoiningHotspot && (
            <div className="mb-5 flex flex-wrap gap-4">
              {typeof window !== 'undefined' && (window as any).AndroidWifiBridge &&
                <button type="button" className="font-semibold text-sky-700" onClick={() => void retryHotspot()}>Join device Wi-Fi</button>}
              <button type="button" className="font-semibold text-sky-700" onClick={() => void checkHotspot()}>Check connection</button>
            </div>
          )}
          {!provisioningFlow.attempt && (
            <fieldset disabled={isProvisioning} className="mb-5 space-y-3">
              {/* Quick Saved Wi-Fi Chip: changing networks never reuses another router's password. */}
              {hasLoadedSavedWifi && savedDbWifi?.ssid && <button type="button" onClick={() => {
                if (isProvisioning || provisioningFlow.attempt) return;
                credentialRevision.current++;
                setWifiSsid(savedDbWifi.ssid); setWifiPassword(savedDbWifi.password || '');
              }} className="min-h-11 w-full rounded-xl border border-sky-200 bg-white p-3 text-left text-sm text-sky-800">Use saved home Wi-Fi: {savedDbWifi.ssid}</button>}
              {scanned24GhzNetworks.length > 0 && <details className="rounded-xl border border-slate-200 bg-white p-3">
                <summary className="min-h-11 cursor-pointer text-sm font-medium">Choose a nearby home network</summary>
                <div className="max-h-44 overflow-y-auto">{scanned24GhzNetworks.map(net => <button key={net.ssid} type="button" onClick={() => {
                  credentialRevision.current++;
                  if (wifiSsid !== net.ssid) { setWifiSsid(net.ssid); setWifiPassword(savedDbWifi?.ssid === net.ssid ? savedDbWifi.password || '' : ''); }
                }} className="block min-h-11 w-full break-all border-t border-slate-100 py-2 text-left text-sm">{net.ssid}{wifiSsid === net.ssid ? ' · Selected' : ''}</button>)}</div>
              </details>}
              <label className="block text-sm font-medium">Home Wi-Fi (2.4 GHz)
                <input value={wifiSsid} onChange={event => { credentialRevision.current++; setWifiSsid(event.target.value); setWifiPassword(''); }} autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  className="mt-1 w-full rounded-xl border p-3" />
              </label>
              <label className="block text-sm font-medium">Wi-Fi password
                <input id="setup-wifi-password" type={showWifiPassword ? 'text' : 'password'} value={wifiPassword} onChange={event => { credentialRevision.current++; setWifiPassword(event.target.value); }} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  className="mt-1 w-full rounded-xl border p-3" />
              </label>
              <button type="button" aria-controls="setup-wifi-password" aria-pressed={showWifiPassword} onClick={() => setShowWifiPassword(!showWifiPassword)} className="min-h-11 text-sm font-medium text-sky-800">{showWifiPassword ? 'Hide password' : 'Show password'}</button>
              <p className="text-xs text-slate-600">Leave the password empty only for an open network. Use the home router’s 2.4 GHz network.</p>
              <button type="button" disabled={isScanningWifi} onClick={scanAll24GhzNetworks} className="flex min-h-11 items-center gap-2 text-sm font-medium text-sky-800"><RefreshCw className="size-4" />{isScanningWifi ? 'Refreshing networks…' : 'Refresh home networks'}</button>
            </fieldset>
          )}
          {provisionError && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{displayProvisionError}</p>}
          {activeModel.modelCode === 'TNK' && <div className="mb-5">
            <WaterTankConfigFields value={waterTankDraft} onChange={setWaterTankDraft}
              disabled={isProvisioning || waterTankConfigFrozen} />
            {waterTankConfigFrozen && <p className="mt-2 text-xs leading-relaxed text-slate-600">Tank heights stay fixed while Wi-Fi setup is retried. Change them in Manage device after the device is online.</p>}
          </div>}
          <button type="button" onClick={() => void handleContinueProvisioning()}
            disabled={isProvisioning || isJoiningHotspot || provisionRecovery === 'stop' || !wifiSsid.trim() || (!hotspotReady && !provisioningFlow.attempt)}
            className="w-full rounded-full bg-sky-700 p-3.5 font-bold text-white disabled:opacity-50">
            {isProvisioning ? 'Verifying device…' : provisioningFlow.attempt ? 'Check again' : 'Allow and continue'}
          </button>
          {recoveryActions}
        </section>
      )}

      {currentView === 'assign_room' && verifiedDevice?.home_id === homeId && <section className="mx-auto w-full max-w-md p-5 pb-12">
        <p className="mb-2 text-xs font-bold text-sky-700">{verifiedDevice.model_code === 'TNK' ? 'Optional room' : 'Step 1 of 2'}</p>
        <h1 className="text-2xl font-bold">Assign to a room</h1>
        <p className="mb-5 mt-2 text-sm text-slate-600">Device connected. {verifiedDevice.model_code === 'TNK' ? 'Water tanks can stay in Home only without a room.' : 'Choose where this device is installed in ' + (activeHome?.name || 'your selected home') + '.'}</p>
        <fieldset disabled={detailsSaving} className="space-y-4">
          <label className="block text-sm font-semibold">{verifiedDevice.model_code === 'TNK' ? 'Room (optional)' : 'Room (required)'}
            <select required={verifiedDevice.model_code !== 'TNK'} value={selectedRoomId} onChange={event => {setSelectedRoomId(event.target.value);setSelectedRoomName(detailsRooms.find(room=>room.id===event.target.value)?.name || '');}} className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3">
              <option value="" disabled={verifiedDevice.model_code !== 'TNK'}>{verifiedDevice.model_code === 'TNK' ? 'Home only (no room)' : 'Choose a room'}</option>
              {detailsRooms.filter(room=>room.home_id===homeId).map(room=><option key={room.id} value={room.id}>{room.name}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Rooms in this home">
            {detailsRooms.filter(room => room.home_id === homeId).map(room => <button key={room.id} type="button" aria-pressed={selectedRoomId === room.id}
              onClick={() => { setSelectedRoomId(room.id); setSelectedRoomName(room.name); setDetailsError(''); }}
              className={'flex min-h-14 min-w-0 items-center gap-2 rounded-2xl border p-3 text-left text-sm font-semibold ' + (selectedRoomId === room.id ? 'border-sky-600 bg-sky-50 text-sky-900' : 'border-slate-200 bg-white')}>
              <span aria-hidden="true" className="text-xl">{getRoomEmoji(room.name)}</span><span className="break-words">{room.name}</span>
            </button>)}
          </div>
          <p className="text-xs text-slate-600">{verifiedDevice.model_code === 'TNK' ? 'Without a room, this device appears in All devices for this home. Tank and sump names describe their locations separately.' : detailsRooms.some(room => room.home_id === homeId) ? 'Select the room where this device is installed, or create a new room below.' : 'No rooms are available. Refresh the list or create a room to continue.'}</p>
          <button type="button" onClick={() => void manageSetupRooms()} className="min-h-11 rounded-xl border border-sky-200 px-3 text-sm font-semibold text-sky-800">{roomAction === 'refresh' ? 'Refreshing rooms…' : 'Refresh rooms'}</button>
          <details className="rounded-xl border border-slate-200 bg-white p-3">
            <summary className="cursor-pointer text-sm font-semibold text-sky-800">Create a room</summary>
            <label className="mt-3 block text-sm font-semibold">Room name
              <input value={newSetupRoomName} maxLength={100} onChange={event => setNewSetupRoomName(event.target.value)} className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3" />
            </label>
            <button type="button" disabled={!newSetupRoomName.trim()} onClick={() => void manageSetupRooms(newSetupRoomName)} className="mt-3 min-h-11 rounded-xl bg-sky-50 px-3 text-sm font-semibold text-sky-800 disabled:opacity-50">{roomAction === 'create' ? 'Creating room…' : 'Create and select room'}</button>
          </details>
        </fieldset>
        {detailsError && <p role="alert" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{detailsError}</p>}
        <button type="button" disabled={detailsSaving || (verifiedDevice.model_code !== 'TNK' && !detailsRooms.some(room => room.id === selectedRoomId && room.home_id === homeId))} onClick={continueRoomAssignment} className="mt-6 min-h-12 w-full rounded-full bg-sky-700 px-4 font-bold text-white disabled:opacity-50">Continue to device details</button>
      </section>}

      {currentView === 'device_details' && verifiedDevice?.home_id === homeId && <section className="mx-auto w-full max-w-md p-5 pb-12">
        {verifiedDevice.model_code !== 'TNK' && <button type="button" aria-label="Back to room assignment" disabled={detailsSaving} onClick={() => { setDetailsError(''); setCurrentView('assign_room'); }} className="mb-4 grid size-11 place-items-center rounded-full bg-white disabled:opacity-50"><ChevronLeft /></button>}
        <p className="mb-2 text-xs font-bold text-sky-700">{verifiedDevice.model_code === 'TNK' ? 'Device connected' : 'Step 2 of 2'}</p>
        <h1 className="text-2xl font-bold">Name your device</h1>
        <p className="mb-5 mt-2 text-sm text-slate-600">Choose the main device name and icon shown in your home.</p>
        <div className="mb-5 flex items-center justify-between gap-3 rounded-2xl bg-white p-4">
          <div className="min-w-0 text-sm"><span className="block text-xs text-slate-500">{activeHome?.name || 'Your selected home'}</span><span className="font-semibold">{selectedRoomName || (verifiedDevice.model_code === 'TNK' ? 'Home only (no room)' : 'Choose a room')}</span></div>
          <button type="button" disabled={detailsSaving} onClick={() => { setDetailsError(''); setCurrentView('assign_room'); }} className="min-h-11 shrink-0 px-2 text-sm font-semibold text-sky-800 disabled:opacity-50">Change room</button>
        </div>
        {verifiedDevice.model_code === 'TNK' && <p className="mb-4 text-sm text-slate-600">A room is optional for roof tanks and sumps.</p>}
        <fieldset disabled={detailsSaving} className="space-y-4">
          <label className="block text-sm font-semibold">Device name
            <input value={customDeviceName} maxLength={80} onChange={event => setCustomDeviceName(event.target.value)} className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3" />
          </label>
          <AssignmentIconPicker label="Device" value={selectedDeviceIcon} onChange={setSelectedDeviceIcon} disabled={detailsSaving} />
        </fieldset>
        {detailsError && <p role="alert" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{detailsError}</p>}
        <button type="button" disabled={detailsSaving || !customDeviceName.trim() || (verifiedDevice.model_code !== 'TNK' && !detailsRooms.some(room => room.id === selectedRoomId && room.home_id === homeId))} onClick={() => void saveDeviceDetails()} className="mt-6 min-h-12 w-full rounded-full bg-sky-700 px-4 font-bold text-white disabled:opacity-50">{detailsSaving ? 'Saving details…' : 'Save details and finish'}</button>
      </section>}

      {/* ------------------- VIEW 6: PROVISIONING CONFIRMATION & SUCCESS ------------------- */}
      {currentView === 'provision_success' && (
        <div className="device-setup-success w-full max-w-md mx-auto min-h-0 flex-1 flex flex-col p-5 sm:p-6 animate-in fade-in zoom-in-95 duration-200" style={{ paddingBottom: 'calc(1.25rem + var(--nav-inset-bottom, 0px))' }}>
          <div className="device-setup-success-copy min-h-0 flex-1 overflow-y-auto flex flex-col items-center justify-center text-center py-6">
            
            {/* Success Animated Badge */}
            <div className="w-20 h-20 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600 mb-5 shadow-lg shadow-emerald-500/20">
              <Check className="w-10 h-10" strokeWidth={3} />
            </div>

            <h1 className="mb-2 text-2xl font-bold">Device setup complete</h1>
            <p className="text-sm">{customDeviceName || activeModel.name}{selectedRoomName ? ' · ' + selectedRoomName : ''}</p>
            <p className="mt-3 text-sm text-slate-600">A fresh online report was verified during setup. View its current status in Devices.</p>
          </div>

          {/* Finish & View Dashboard */}
          <div className="device-setup-success-actions shrink-0 pt-4">
            {verifiedDevice && onOpenDevice && <button type="button" onClick={() => {
              if (!isSetupCurrent(setupGeneration.current) || verifiedDevice.home_id !== homeId) return;
              onOpenDevice(verifiedDevice); onClose();
            }} className="mb-3 min-h-12 w-full rounded-full bg-sky-700 px-4 font-bold text-white">Open device</button>}
            <button
              onClick={() => {
                setCurrentView('main');
                onClose();
              }}
              className="w-full py-4 rounded-full bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold text-base shadow-lg shadow-sky-500/25 transition-all active:scale-[0.99] cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

    </div>
  );
};
