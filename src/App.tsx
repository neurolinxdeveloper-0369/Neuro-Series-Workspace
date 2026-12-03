import { validateSchedule } from '../server/src/modules/routines/schedule';
import { RoutinesScreen } from './components/RoutinesScreen';
import { ExploreScreen } from './components/ExploreScreen';
import { DevicesToolbar } from './components/DevicesToolbar';
import { QuickControls } from './components/QuickControls';
import { SmartHomeOverview } from './components/SmartHomeOverview';
import { HomeDeviceCard } from './components/HomeDeviceCard';
import { ROOM_PRESETS } from '../server/src/config/room-presets';
import { HistoryPanel } from './components/HistoryPanel';
import { RoomOverviewCard } from './components/RoomOverviewCard';
import { DeviceRecovery } from './components/DeviceRecovery';
import { HelpCenter, type HelpTopic } from './components/HelpCenter';
import { NotificationCenter } from './components/NotificationCenter';
import { LockedScreen } from './components/LockedScreen';
import { useNotifications } from './hooks/useNotifications';
import { useBiometricLock } from './hooks/useBiometricLock';
import { useSessionLifecycle } from './hooks/useSessionLifecycle';
import type { SessionSnapshot } from './services/sessionStore';
import { DeviceManagement } from './components/DeviceManagement';
import { Capacitor } from '@capacitor/core';
import { useScreenGestures } from './hooks/useScreenGestures';
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import {
  Home,
  LayoutPanelTop,
  LayoutGrid,
  List,
  BookText,
  CirclePlay,
  Menu,
  Search,
  X,
  LogIn,
  QrCode,
  ChevronDown,
  Plus,
  MoreVertical,
  Check,
  SlidersHorizontal,
  Layers,
  Sun,
  Moon,
  Sparkles,
  Clock,
  Calendar,
  User,
  ArrowLeft,
  Zap,
  Trash2,
  CheckCircle2,
  FolderPlus,
  ChevronRight
} from 'lucide-react';
import { ExploreCardSlider } from './components/ExploreCardSlider';
import { QuickDevicesCard } from './components/QuickDevicesCard';
import { MenuTabContent } from './components/MenuTabContent';
import { SignInScreen } from './components/SignInScreen';
import { hasGoogleSignInError, hasPendingGoogleNativeSignIn } from './utils/googleSignIn';
import { SettingsScreen } from './components/SettingsScreen';
import { SetupHomeScreen } from './components/SetupHomeScreen';
import { JoinHomeDialog } from './components/JoinHomeDialog';
import { InviteMemberModal } from './components/InviteMemberModal';
import { AddDeviceScreen, getRoomEmoji } from './components/AddDeviceScreen';
import { NeuroLoader } from './components/NeuroLoader';
import { AiAssistantModal } from './components/AiAssistantModal';
import { getAssetUrl } from './utils/assets';
import { authStorage, authApi } from './services/auth';
import { homeApi, homeStorage, type Home as UserHome, type Room } from './services/home';
import { deviceApi, type DeviceReading, type DeviceEndpoint } from './services/device';
import { DynamicDeviceLayout } from './components/DynamicDeviceLayout';
import { realtimeSocket } from './services/socket';
import { routineApi, formatScheduleTimeToIst, type SmartRoutine, type RoutineAction } from './services/routine';
import { formatIstTime, formatIstDate } from './utils/time';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

const meterFields = ['voltage', 'current', 'power', 'apparent_power', 'reactive_power', 'power_factor',
  'frequency', 'energy_kwh', 'energy_wh', 'relay', 'trip_reason', 'alerts'] as const;

function applyTelemetry(device: any, state: any) {
  if (state.last_seen_at && device.last_seen_at &&
      Date.parse(state.last_seen_at) < Date.parse(device.last_seen_at)) return device;
  const reportedAt = state.last_seen_at || new Date().toISOString();
  const endpoints = Array.isArray(state.readings) && state.readings.length
    ? device.endpoints?.map((endpoint: DeviceEndpoint) => {
      const reading = (state.readings as DeviceReading[]).find(item => item.channel === endpoint.endpoint_index);
      return reading && endpoint.endpoint_type !== 'RELAY'
        ? { ...endpoint, state: { ...endpoint.state, reading: { ...reading, reportedAt } } }
        : endpoint;
    }) : device.endpoints;
  const telemetry = Object.fromEntries(meterFields.flatMap(field => state[field] === undefined ? [] : [[field, state[field]]]));
  return {
    ...device, ...telemetry, endpoints,
    is_online: typeof state.is_online === 'boolean' ? state.is_online : device.is_online,
    rssi: state.rssi ?? device.rssi,
    last_seen_at: state.last_seen_at ?? device.last_seen_at,
    switches: state.switches ? { ...device.switches, ...state.switches } : device.switches,
    switch_configs: state.switchConfigs ?? device.switch_configs,
  };
}

export function App() {
  const session = useSessionLifecycle();
  const logoutMessage = session.token && session.logoutStatus
    ? session.logoutStatus.state === 'confirmed'
      ? 'Your previous session was signed out on the server. Your current sign-in is unchanged.'
      : session.logoutStatus.state === 'pending'
        ? 'Confirming server sign-out for your previous session. Your current sign-in is unchanged.'
        : 'Server sign-out for your previous session is unconfirmed; it may remain usable until it expires. Your current sign-in is unchanged.'
    : session.logoutStatus?.message;
  return <>
    <AccountWorkspace key={session.identity} session={session} />
    {session.logoutStatus && <aside role="status" className="fixed inset-x-3 top-[calc(var(--safe-inset-top)+0.75rem)] z-[300] mx-auto max-w-lg rounded-2xl border border-sky-200 bg-white p-4 text-sm text-slate-800 shadow-lg">
      <p>{logoutMessage}</p>
      <div className="mt-2 flex justify-end gap-3">
        {session.logoutStatus.canRetry && <button type="button" className="min-h-11 rounded-xl bg-sky-700 px-3 font-semibold text-white" onClick={() => { void authApi.retryLogout(); }}>{session.token ? 'Retry previous sign-out' : 'Retry server sign-out'}</button>}
        {session.logoutStatus.state !== 'pending' && <button type="button" className="min-h-11 rounded-xl bg-slate-100 px-3 font-semibold" onClick={() => authApi.dismissLogoutStatus()}>Dismiss</button>}
      </div>
    </aside>}
    {!session.token && !session.logoutStatus && ['expired', 'invalid'].includes(session.endedReason || '') && <p role="status" className="pointer-events-none fixed inset-x-3 top-[calc(var(--safe-inset-top)+0.75rem)] z-[110] mx-auto max-w-lg rounded-2xl border border-sky-200 bg-white p-3 text-center text-sm text-slate-800 shadow-sm">Your session ended. Sign in again to continue.</p>}
  </>;
}

// Every session transition remounts all account-scoped screens and their effects.
function AccountWorkspace({ session }: { session: SessionSnapshot }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Sign In & User Authentication State
  const currentUser = session.user;
  const isSignedIn = !!session.token;
  const sessionIdentity = session.identity;
  const [isSignInOpen, setIsSignInOpen] = useState(() => !session.token && !!session.endedReason || hasGoogleSignInError() || hasPendingGoogleNativeSignIn());
  const accountId = isSignedIn ? currentUser?.id || authStorage.getAccountId() : undefined;
  const biometricLock = useBiometricLock(accountId, sessionIdentity);
  const notifications = useNotifications(biometricLock.locked ? undefined : accountId);
  const [helpTopic, setHelpTopic] = useState<HelpTopic>();
  const [historyView, setHistoryView] = useState<'device' | 'routines' | 'energy'>();
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshInProgress = useRef(false);
  const [isInitializing, setIsInitializing] = useState<boolean>(() => authStorage.isAuthenticated());

  const [activeTab, setActiveTab] = useState<'home' | 'devices' | 'explore' | 'routines' | 'menu'>('home');
  const [homesLoadFailed, setHomesLoadFailed] = useState(false);

  // Home Properties State & Onboarding
  const [homes, setHomes] = useState<UserHome[]>([]);
  const [activeHome, setActiveHome] = useState<UserHome | null>(null);
  const canManageLocation = !!activeHome && activeHome.owner_id === currentUser?.id;
  const [rooms, setRooms] = useState<Room[]>([]);
  const [isSetupHomeOpen, setIsSetupHomeOpen] = useState(false);
  const [allowSetupHomeClose, setAllowSetupHomeClose] = useState(false);
  const [inviteCode, setInviteCode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite') ?? '');
  const initialInviteCode = useRef(inviteCode);
  const [isJoinOpen, setIsJoinOpen] = useState(Boolean(inviteCode));
  const [isInviteMemberOpen, setIsInviteMemberOpen] = useState(false);
  const [isAddDeviceOpen, setIsAddDeviceOpen] = useState(false);
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);
  const [isAiAssistantOpen, setIsAiAssistantOpen] = useState(false);

  // Dropdown menus state (Reference 2 Header)
  const [isHomeDropdownOpen, setIsHomeDropdownOpen] = useState(false);
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isDotsMenuOpen, setIsDotsMenuOpen] = useState(false);

  // Room Sub-Tabs & Explore Banner State
  const [activeRoomTab, setActiveRoomTab] = useState<string>('__initial__');
  const roomSelectionHome = useRef<string | null>(null);
  const [deviceView, setDeviceView] = useState<'grid' | 'list'>('grid');
  const [deviceStatusFilter, setDeviceStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [deviceRoomFilter, setDeviceRoomFilter] = useState('all');
  const [deviceSearch, setDeviceSearch] = useState('');
  const [isExploreDismissed, setIsExploreDismissed] = useState(() => {
    return typeof window !== 'undefined' && sessionStorage.getItem('neuro_explore_dismissed') === 'true';
  });

  // Room Creation Modal State (Saves directly to DB via /homes/:homeId/rooms)
  const [isCreateRoomOpen, setIsCreateRoomOpen] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);

  // Smart Routines & Automations State (Saves scenes / group control & time schedules)
  const [routines, setRoutines] = useState<SmartRoutine[]>([]);
  const [routineRoomFilter, setRoutineRoomFilter] = useState<string>('all');
  const [isRoutineModalOpen, setIsRoutineModalOpen] = useState(false);
  const [editingRoutine, setEditingRoutine] = useState<SmartRoutine | null>(null);
  const [routineDraftName, setRoutineDraftName] = useState('');
  const [routineDraftType, setRoutineDraftType] = useState<'scene' | 'schedule'>('scene');
  const [routineDraftIcon, setRoutineDraftIcon] = useState<SmartRoutine['icon']>('sun');
  const [routineDraftRoomId, setRoutineDraftRoomId] = useState<string>('all');
  const [routineDraftScheduleTime, setRoutineDraftScheduleTime] = useState<string>('06:30');
  const [routineDraftScheduleOffTime, setRoutineDraftScheduleOffTime] = useState<string>('22:00');
  const [routineDraftRepeatDays, setRoutineDraftRepeatDays] = useState<string[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  const [routineDraftActions, setRoutineDraftActions] = useState<RoutineAction[]>([]);
  const [runningRoutineId, setRunningRoutineId] = useState<string | null>(null);

  // Live Date & Time Clock for Desktop & Dashboard in Indian Standard Time (IST)
  const [currentDateTime, setCurrentDateTime] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentDateTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const timeFormatted = formatIstTime(currentDateTime);
  const dayName = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long' }).format(currentDateTime);
  const dateFormatted = formatIstDate(currentDateTime);
  const currentHour = parseInt(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }).format(currentDateTime), 10);
  const timeGreeting = currentHour < 12 ? 'Good morning' : currentHour < 17 ? 'Good afternoon' : currentHour < 21 ? 'Good evening' : 'Good night';

  const [devices, setDevices] = useState<any[]>([]);
  const [selectedDeviceForControl, setSelectedDeviceForControl] = useState<any | null>(null);
  const activeHomeId = activeHome?.id;
  const currentHomeId = useRef(activeHomeId);
  useLayoutEffect(() => { currentHomeId.current = activeHomeId; }, [activeHomeId]);
  const deviceFetch = useRef(0);

  // Load rooms and devices for a given home
  const loadRooms = async (homeId: string) => {
    try {
      const homeRooms = await homeApi.getRooms(homeId);
      if (authStorage.isCurrentSession(sessionIdentity) && currentHomeId.current === homeId) {
        const firstLoad = roomSelectionHome.current !== homeId;
        roomSelectionHome.current = homeId;
        setRooms(homeRooms);
        setActiveRoomTab(previous => !firstLoad && (previous === 'all' || homeRooms.some(room => room.name === previous))
          ? previous : homeRooms[0]?.name ?? 'all');
      }
    } catch {
      // Keep the last successful snapshot on a transient failure.
    }
  };

  const loadDevices = useCallback(async (homeId: string) => {
    if (!authStorage.isCurrentSession(sessionIdentity) || currentHomeId.current !== homeId) return;
    const request = ++deviceFetch.current;
    const token = authStorage.getToken();
    try {
      const homeDevices = await deviceApi.getDevicesByHome(homeId);
      if (!authStorage.isCurrentSession(sessionIdentity) || currentHomeId.current !== homeId || request !== deviceFetch.current || token !== authStorage.getToken()) return;
      const now = Date.now();
      const mapped = (homeDevices || []).map((d: any) => {
        const isOnline = Boolean(d.is_online) && d.last_seen_at && (now - new Date(d.last_seen_at).getTime() <= 12000);
        return {
          ...d,
          is_online: Boolean(isOnline),
          last_seen_at: d.last_seen_at || null,
        };
      });
      const preserveNewer = (snapshot: any, previous: any) => {
        if (previous && Date.parse(previous.last_seen_at) > (Date.parse(snapshot.last_seen_at) || 0)) {
          return { ...applyTelemetry(snapshot, { ...previous, switchConfigs: previous.switch_configs }),
            endpoints: previous.endpoints ?? snapshot.endpoints };
        }
        return snapshot;
      };
      setDevices(previous => mapped.map(snapshot => preserveNewer(snapshot, previous.find(device => device.id === snapshot.id))));
      setSelectedDeviceForControl((previous: any) => {
        if (!previous) return previous;
        const snapshot = mapped.find(device => device.id === previous.id);
        return snapshot ? preserveNewer(snapshot, previous) : null;
      });
    } catch {
      // Leave current readings visible while reconnecting.
    }
  }, [sessionIdentity]);

  const loadRoutines = async (homeId?: string) => {
    try {
      const dbRoutines = await routineApi.getRoutines(homeId);
      if (authStorage.isCurrentSession(sessionIdentity) && currentHomeId.current === homeId) setRoutines(dbRoutines);
    } catch {
      // Keep the last successful snapshot on a transient failure.
    }
  };

  useEffect(() => {
    setRooms([]);
    if (!activeHomeId) roomSelectionHome.current = null;
    setDevices([]);
    setRoutines([]);
    setSelectedDeviceForControl(null);
    if (activeHomeId) {
      void loadRooms(activeHomeId);
      void loadDevices(activeHomeId);
      void loadRoutines(activeHomeId);
    }
  }, [activeHomeId, loadDevices]);

  // Subscribe only while a signed-in session is active.
  useEffect(() => {
    if (!isSignedIn) return;
    const sync = () => {
      const id = currentHomeId.current;
      if (id && document.visibilityState !== 'hidden') void loadDevices(id);
    };
    const stopReady = realtimeSocket.onReady(sync);
    const unsubscribe = realtimeSocket.subscribe((deviceId, incomingState) => {
      const update = (device: any) =>
        device && (device.device_id === deviceId || device.id === deviceId) ? applyTelemetry(device, incomingState) : device;
      setDevices(previous => previous.map(update));
      setSelectedDeviceForControl(update);
    });
    const resume = () => {
      if (document.visibilityState === 'hidden') return;
      realtimeSocket.connect();
      sync();
    };
    const fallback = window.setInterval(() => {
      if (!realtimeSocket.isReady()) resume();
      else sync();
    }, 15000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      stopReady();
      unsubscribe();
      window.clearInterval(fallback);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [isSignedIn, loadDevices]);

  // 12-second watchdog timer: If hardware hasn't sent RSSI/telemetry within 12 seconds, flip status to offline
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setDevices(prev => {
        let changed = false;
        const updated = prev.map(dev => {
          if (!dev.is_online) return dev;
          if (dev.last_seen_at) {
            const diff = now - new Date(dev.last_seen_at).getTime();
            if (diff > 12000) {
              changed = true;
              return { ...dev, is_online: false };
            }
          } else {
            changed = true;
            return { ...dev, is_online: false };
          }
          return dev;
        });
        return changed ? updated : prev;
      });

      setSelectedDeviceForControl((prev: any) => {
        if (prev && prev.is_online) {
          if (prev.last_seen_at) {
            const diff = now - new Date(prev.last_seen_at).getTime();
            if (diff > 12000) {
              return { ...prev, is_online: false };
            }
          } else {
            return { ...prev, is_online: false };
          }
        }
        return prev;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  const loadHomes = useCallback(async (openSetupIfEmpty = true) => {
    if (!authStorage.isCurrentSession(sessionIdentity)) return;
    const token = authStorage.getToken();
    if (!token) return;
    setIsInitializing(true);
    setHomesLoadFailed(false);
    try {
      const userHomes = await homeApi.getHomes();
      if (!authStorage.isCurrentSession(sessionIdentity) || authStorage.getToken() !== token) return;

      setHomes(userHomes);
      const storedId = homeStorage.getActiveHomeId();
      const active = userHomes.find(home => home.id === storedId) ?? userHomes[0] ?? null;
      setActiveHome(active);
      setActiveTab('home');
      if (active) homeStorage.setActiveHomeId(active.id);
      else homeStorage.clearActiveHomeId();

      setAllowSetupHomeClose(false);
      setIsSetupHomeOpen(!active && openSetupIfEmpty);
    } catch {
      if (authStorage.isCurrentSession(sessionIdentity) && authStorage.getToken() === token) {
        setActiveTab('home');
        setHomesLoadFailed(true);
      }
    } finally {
      if (authStorage.isCurrentSession(sessionIdentity) && authStorage.getToken() === token) setIsInitializing(false);
    }
  }, [sessionIdentity]);

  useEffect(() => {
    const token = authStorage.getToken();
    if (!token) {
      if (initialInviteCode.current) setIsSignInOpen(true);
      return;
    }

    void authApi.getProfile().then(() => {
      if (!authStorage.isCurrentSession(sessionIdentity) || authStorage.getToken() !== token) return;
      void loadHomes();
    });
  }, [loadHomes, sessionIdentity]);

  // Automatically dismiss native splash screen once dashboard has finished loading
  useEffect(() => {
    if (!isInitializing) {
      const timer = setTimeout(() => {
        SplashScreen.hide({ fadeOutDuration: 400 }).catch(() => {
          // Graceful fallback for web browser environment
        });
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [isInitializing]);

  // Close dropdown menus when clicking outside
  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-dropdown]')) {
        setIsHomeDropdownOpen(false);
        setIsPlusMenuOpen(false);
        setIsDotsMenuOpen(false);
      }
    };
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  // Dynamically detect phone insets: Status bar at top & navigation mode at bottom
  useEffect(() => {
    const updateNavInsets = () => {
      try {
        const bridge = (window as any).AndroidWifiBridge;
        let navHeight = 0;
        let statusBarHeight = 0;
        if (bridge) {
          if (typeof bridge.getNavigationBarHeight === 'function') {
            navHeight = bridge.getNavigationBarHeight();
          }
          if (typeof bridge.getStatusBarHeight === 'function') {
            statusBarHeight = bridge.getStatusBarHeight();
          }
        }

        const isGesture = bridge && typeof bridge.isGestureNavigation === 'function' ? bridge.isGestureNavigation() : false;

        // Status bar top inset (typically 24px - 44px on phones)
        if (statusBarHeight > 0) {
          document.documentElement.style.setProperty('--android-status-top', `${statusBarHeight}px`);
        } else {
          document.documentElement.style.setProperty('--android-status-top', '0px');
        }

        // If phone has 3-button navigation icons (Back, Home, Recents), ensure at least 48px to prevent collision
        if (!isGesture && navHeight > 0) {
          const finalHeight = Math.max(navHeight, 48);
          document.documentElement.style.setProperty('--android-nav-bottom', `${finalHeight}px`);
        } else if (navHeight > 0) {
          document.documentElement.style.setProperty('--android-nav-bottom', `${navHeight}px`);
        } else {
          document.documentElement.style.setProperty('--android-nav-bottom', '0px');
        }
      } catch {
        document.documentElement.style.setProperty('--android-status-top', '0px');
        document.documentElement.style.setProperty('--android-nav-bottom', '0px');
      }
    };

    updateNavInsets();
    try {
      if (Capacitor.isNativePlatform()) {
        void StatusBar.setStyle({ style: Style.Light }).catch(() => {});
        void StatusBar.setBackgroundColor({ color: '#eaf5fa' }).catch(() => {});
      }
      const bridge = (window as any).AndroidWifiBridge;
      if (bridge && typeof bridge.setSystemIconsBlack === 'function') {
        bridge.setSystemIconsBlack();
      }
    } catch {
      // web fallback
    }
    window.addEventListener('resize', updateNavInsets);
    return () => window.removeEventListener('resize', updateNavInsets);
  }, []);

  // Settings Screen State
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Exactly 5 Menu Items
  const navItems = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'devices', label: 'Devices', icon: LayoutPanelTop },
    { id: 'explore', label: 'Explore', icon: BookText },
    { id: 'routines', label: 'Routines', icon: CirclePlay },
    { id: 'menu', label: 'Menu', icon: Menu },
  ] as const;

  // Guard actions requiring user authentication
  const handleProtectedAction = (action?: () => void) => {
    if (!isSignedIn || !authStorage.isCurrentSession(sessionIdentity)) {
      setIsSignInOpen(true);
    } else {
      action?.();
    }
  };

  // Create Room: Saves directly to PostgreSQL via /homes/:homeId/rooms
  const handleCreateRoom = async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setIsCreatingRoom(true);
    try {
      if (activeHome) {
        const created = await homeApi.createRoom(activeHome.id, trimmed);
        setRooms(prev => [...prev, created]);
      } else {
        const fallbackRoom: Room = {
          id: `room_${Date.now()}`,
          home_id: 'default',
          name: trimmed,
          created_at: new Date().toISOString(),
        };
        setRooms(prev => [...prev, fallbackRoom]);
      }
      setActiveRoomTab(trimmed);
      setIsCreateRoomOpen(false);
      setNewRoomName('');
    } catch (err: any) {
      if (authStorage.isCurrentSession(sessionIdentity)) alert(err.message || 'Failed to create room in database.');
    } finally {
      setIsCreatingRoom(false);
    }
  };

  const [routineEditError, setRoutineEditError] = useState('');
  const [isSavingRoutine, setIsSavingRoutine] = useState(false);

  const handleOpenCreateRoutine = (initialType: 'scene' | 'schedule' = 'scene') => {
    setEditingRoutine(null);
    setRoutineEditError('');
    setRoutineDraftName('');
    setRoutineDraftType(initialType);
    setRoutineDraftIcon(initialType === 'scene' ? 'sun' : 'clock');
    setRoutineDraftRoomId('all');
    setRoutineDraftScheduleTime('06:30');
    setRoutineDraftScheduleOffTime('22:00');
    setRoutineDraftRepeatDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setRoutineDraftActions([]);
    setIsRoutineModalOpen(true);
  };

  const handleOpenEditRoutine = (routine: SmartRoutine) => {
    const isSchedule = routine.type === 'schedule';
    setRoutineEditError('');
    setEditingRoutine(routine);
    setRoutineDraftName(routine.name);
    setRoutineDraftType(isSchedule ? 'schedule' : 'scene');
    setRoutineDraftIcon(routine.icon || (isSchedule ? 'clock' : 'sun'));
    setRoutineDraftRoomId(routine.roomId || 'all');
    setRoutineDraftScheduleTime(routine.scheduleTime ? routine.scheduleTime.replace(/ IST/i, '') : '06:30');
    setRoutineDraftScheduleOffTime(routine.scheduleOffTime ? routine.scheduleOffTime.replace(/ IST/i, '') : '22:00');
    setRoutineDraftRepeatDays(routine.repeatDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setRoutineDraftActions(routine.actions ? [...routine.actions] : []);
    setIsRoutineModalOpen(true);
  };

  const handleSaveRoutine = async () => {
    if (isSavingRoutine) return;
    setRoutineEditError('');
    if (!routineDraftActions.length) {
      setRoutineEditError('Choose at least one device action.');
      return;
    }
    const scheduleError = validateSchedule({ type: routineDraftType, scheduleTime: routineDraftScheduleTime, scheduleOffTime: routineDraftScheduleOffTime, repeatDays: routineDraftRepeatDays });
    if (scheduleError) { setRoutineEditError(scheduleError); return; }
    setIsSavingRoutine(true);
    const isSchedule = routineDraftType === 'schedule';
    const finalName = routineDraftName.trim() || (isSchedule ? 'Timed Schedule' : 'Custom Scene');
    const finalIcon = routineDraftIcon || (isSchedule ? 'clock' : 'sun');
    const onTimeIst = isSchedule ? formatScheduleTimeToIst(routineDraftScheduleTime) : undefined;
    const offTimeIst = isSchedule && routineDraftScheduleOffTime ? formatScheduleTimeToIst(routineDraftScheduleOffTime) : undefined;

    try {
      if (editingRoutine) {
        const saved = await routineApi.updateRoutine(editingRoutine.id, {
          name: finalName,
          type: routineDraftType,
          icon: finalIcon,
          roomId: routineDraftRoomId,
          scheduleTime: isSchedule ? onTimeIst : undefined,
          scheduleOffTime: isSchedule ? offTimeIst : undefined,
          repeatDays: isSchedule ? routineDraftRepeatDays : [],
          actions: routineDraftActions,
        });
        setRoutines(previous => previous.map(item => item.id === saved.id ? saved : item));
      } else {
        const saved = await routineApi.createRoutine({
          name: finalName,
          type: routineDraftType,
          icon: finalIcon,
          roomId: routineDraftRoomId,
          scheduleTime: onTimeIst,
          scheduleOffTime: offTimeIst,
          repeatDays: isSchedule ? routineDraftRepeatDays : undefined,
          actions: routineDraftActions,
          isActive: true,
        }, activeHome?.id || undefined);
        setRoutines(previous => [saved, ...previous]);
      }
      setIsRoutineModalOpen(false);
    } catch {
      setRoutineEditError('Could not save this routine. Check your connection and try again.');
    } finally {
      setIsSavingRoutine(false);
    }
  };

  const handleDeleteRoutine = async (id: string) => {
    try {
      if (!await routineApi.deleteRoutine(id)) throw new Error('Could not delete this routine');
      setRoutines(previous => previous.filter(item => item.id !== id));
      setIsRoutineModalOpen(false);
    } catch {
      setRoutineEditError('Could not delete this routine. Check your connection and try again.');
    }
  };

  const handleToggleRoutineActive = async (routine: SmartRoutine) => {
    const nextActive = routine.isActive === false ? true : false;
    setRoutineRunError('');
    try {
      const updated = await routineApi.updateRoutine(routine.id, { isActive: nextActive });
      setRoutines(previous => previous.map(item => item.id === updated.id ? updated : item));
    } catch {
      setRoutineRunError('Could not update this routine. Check your connection and try again.');
    }
  };

  const [routineRunError, setRoutineRunError] = useState('');
  const handleRunRoutine = async (routine: SmartRoutine) => {
    if (routine.type !== 'scene') { setRoutineRunError('Schedules run only at their assigned ON/OFF times. Use the toggle to enable or pause them.'); return; }
    setRoutineRunError('');
    setRunningRoutineId(routine.id);
    try {
      if (!await routineApi.runRoutine(routine.id)) {
        setRoutineRunError('Some or all device commands could not be sent. Check your device connections and try again.');
      }
    } finally {
      setRunningRoutineId(null);
    }
  };

  // Real-time Clock View with Date, Time, Day & Right-side User Details (Desktop & Laptops only)
  const renderRealTimeHeader = () => (
    <div
      className="hidden lg:block w-full max-w-5xl rounded-3xl p-5 shadow-xl select-none pointer-events-auto transition-all"
      style={{
        background: 'rgba(255, 255, 255, 0.88)',
        backdropFilter: 'blur(24px) saturate(190%)',
        WebkitBackdropFilter: 'blur(24px) saturate(190%)',
        border: '1px solid rgba(255, 255, 255, 0.95)',
        boxShadow: '0 20px 45px -10px rgba(0, 0, 0, 0.12), 0 4px 14px rgba(0, 0, 0, 0.04)',
      }}
    >
      <div className="flex items-center justify-between gap-4">
        {/* Left: Clock Graphic + Live Time + Day + Date */}
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-[#0284c7] to-[#38bdf8] p-2.5 text-white flex items-center justify-center shadow-md flex-shrink-0">
            <Clock className="w-7 h-7" strokeWidth={2.3} />
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-extrabold text-slate-900 tracking-tight font-mono">
                {timeFormatted}
              </span>
            </div>
            <p className="text-sm font-semibold text-slate-600 flex items-center gap-1.5 mt-0.5">
              <Calendar className="w-3.5 h-3.5 text-[#0284c7]" />
              <span>{dayName}, {dateFormatted}</span>
              <span className="text-slate-300">&bull;</span>
              <span className="text-[#0284c7] font-bold">{timeGreeting}</span>
            </p>
          </div>
        </div>

        {/* Right: User Details */}
        <div className="flex items-center gap-3 px-3.5 py-2 rounded-2xl bg-slate-100/80 border border-slate-200/90 justify-start">
          <div className="flex items-center gap-3">
            {currentUser?.avatar_url ? (
              <img
                src={currentUser.avatar_url}
                alt="User Avatar"
                className="w-10 h-10 rounded-full object-cover border-2 border-[#0284c7]/40 shadow-xs flex-shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-sky-100 border-2 border-sky-200 flex items-center justify-center text-[#0284c7] flex-shrink-0">
                <User className="w-5 h-5" />
              </div>
            )}
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 truncate max-w-[140px] sm:max-w-[180px]">
                  {currentUser?.full_name || (isSignedIn ? 'User' : 'Guest Mode')}
                </h3>
                {isSignedIn && (
                  <span className="px-1.5 py-0.5 rounded-md bg-sky-100 text-[#0284c7] text-[10px] font-bold">
                    {activeHome?.owner_id === currentUser?.id ? 'Owner' : 'Member'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-sans truncate max-w-[150px] sm:max-w-[200px]">
                {currentUser?.email || (isSignedIn ? 'Authenticated' : 'Tap to sign in')}
              </p>
              <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] text-slate-600 font-medium mt-0.5">
                <span className="flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  {devices.length} {devices.length === 1 ? 'Device' : 'Devices'}
                </span>
                <span className="text-slate-300">&bull;</span>
                <span className="truncate max-w-[100px] text-slate-700 font-semibold">
                  {activeHome?.name || 'Home'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  // Home Selector Dropdown Capsule (Used across all screen headers)
  const renderHomeSelectorDropdown = () => (
    <div className="relative" data-dropdown>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setIsHomeDropdownOpen(!isHomeDropdownOpen);
          setIsPlusMenuOpen(false);
          setIsDotsMenuOpen(false);
        }}
        className="h-10 sm:h-11 px-4 sm:px-5 rounded-full bg-white/90 hover:bg-white text-slate-900 font-bold text-sm sm:text-base font-sans flex items-center gap-2 transition-all shadow-sm border border-white/80 cursor-pointer max-w-[170px] sm:max-w-xs"
      >
        <span className="truncate">
          {activeHome?.name || (currentUser?.full_name ? `${currentUser.full_name.split(' ')[0]} Home` : 'My Home')}
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-600 flex-shrink-0 transition-transform ${isHomeDropdownOpen ? 'rotate-180' : ''}`} strokeWidth={2.4} />
      </button>

      {/* Locations Dropdown Menu */}
      {isHomeDropdownOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 mt-2 w-64 rounded-3xl bg-white shadow-xl border border-slate-100 p-2.5 z-50 animate-in fade-in zoom-in-95 duration-150"
          style={{
            boxShadow: '0 20px 45px -10px rgba(15, 23, 42, 0.16), 0 4px 12px rgba(0, 0, 0, 0.04)',
          }}
        >
          <div className="px-3 py-1.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
            My Locations
          </div>
          <div className="max-h-52 overflow-y-auto space-y-1">
            {homes.map((h) => {
              const isSelected = activeHome?.id === h.id;
              return (
                <button
                  key={h.id}
                  onClick={() => {
                    setActiveHome(h);
                    homeStorage.setActiveHomeId(h.id);
                    setIsHomeDropdownOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-left text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    isSelected ? 'bg-sky-50 text-[#0284c7]' : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="flex flex-col truncate pr-2">
                    <span className="truncate">{h.name}</span>
                    <span className="text-[10px] text-slate-400 font-normal">{h.property_type}</span>
                  </div>
                  {isSelected && <Check className="w-4 h-4 text-[#0284c7] flex-shrink-0" strokeWidth={2.4} />}
                </button>
              );
            })}
          </div>

          <div className="h-px bg-slate-100 my-1.5" />

          <button
            onClick={() => {
              setIsHomeDropdownOpen(false);
              setAllowSetupHomeClose(true);
              setIsSetupHomeOpen(true);
            }}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-2xl text-left text-xs sm:text-sm font-bold text-[#0284c7] hover:bg-sky-50 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={2.4} />
            <span>+ Add Another Location</span>
          </button>
        </div>
      )}
    </div>
  );

  // Floating Neuro AI Assistant Circular Button (Routines tab only, shifted to bottom-right, elevated above nav bar with transparent background)
  const renderFloatingAiAssistantButton = () => {
    if (!canManageLocation) return null;
    if (activeTab !== 'routines') return null;

    return (
      <div
        className="fixed z-40 select-none pointer-events-auto transition-all duration-300 right-4 sm:right-6 md:right-8"
        style={{
          bottom: 'calc(6.25rem + max(var(--android-nav-bottom, 0px), env(safe-area-inset-bottom, 0px)))',
        }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsAiAssistantOpen(true);
            setIsPlusMenuOpen(false);
            setIsDotsMenuOpen(false);
            setIsHomeDropdownOpen(false);
          }}
          className="group relative w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-transparent hover:bg-sky-400/15 active:bg-sky-400/25 flex items-center justify-center transition-all duration-200 hover:scale-110 active:scale-95 cursor-pointer"
          title="Neuro AI Assistant"
          aria-label="Open Neuro AI Assistant"
        >
          {/* Luminous aura */}
          <div className="absolute inset-0 rounded-full bg-radial from-sky-400/20 via-transparent to-transparent opacity-70 group-hover:opacity-100 transition-opacity animate-pulse pointer-events-none" />

          {/* Brand Logo with transparent background */}
          <img
            src={getAssetUrl('logo.png')}
            alt="Neuro AI"
            className="w-9 h-9 sm:w-10 sm:h-10 object-contain transition-transform duration-200 group-hover:scale-110 filter drop-shadow-[0_4px_12px_rgba(2,132,199,0.35)]"
          />

          {/* Active Online Status Badge */}
          <span className="absolute bottom-1 right-1 w-2.5 h-2.5 bg-emerald-500 rounded-full border border-white shadow-xs" />
        </button>
      </div>
    );
  };

  // Contextual Plus Button & Dropdown for Top-Right Header across all screens
  const renderContextualPlusDropdown = () => (
    <div className="relative" data-dropdown>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setIsPlusMenuOpen(!isPlusMenuOpen);
          setIsDotsMenuOpen(false);
          setIsHomeDropdownOpen(false);
        }}
        className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/90 hover:bg-white text-slate-800 flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 shadow-sm border border-white/80 cursor-pointer"
        aria-label="Add actions"
      >
        <Plus className="w-5 h-5 text-slate-800" strokeWidth={2.4} />
      </button>

      {isPlusMenuOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute right-0 top-12 w-56 rounded-3xl bg-white shadow-2xl border border-slate-100/90 p-2 z-50 animate-in fade-in zoom-in-95 duration-150"
          style={{
            boxShadow: '0 20px 48px -10px rgba(15, 23, 42, 0.18), 0 4px 16px rgba(0, 0, 0, 0.04)',
          }}
        >
          {activeTab === 'devices' && (
            <>
              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleProtectedAction(() => setIsCreateRoomOpen(true));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <FolderPlus className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Add Room</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleProtectedAction(() => setIsAddDeviceOpen(true));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Add Device</span>
              </button>
            </>
          )}

        {activeTab === 'routines' && (
            <>
              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleProtectedAction(() => handleOpenCreateRoutine('scene'));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-500" strokeWidth={2.3} />
                <span>Add Scene</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleProtectedAction(() => handleOpenCreateRoutine('schedule'));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Clock className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Add Schedule</span>
              </button>
            </>
          )}

          {activeTab === 'explore' && (
            <>
              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  setIsExploreDismissed(false);
                  if (typeof window !== 'undefined') {
                    sessionStorage.removeItem('neuro_explore_dismissed');
                  }
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Zap className="w-4 h-4 text-amber-500" strokeWidth={2.3} />
                <span>Smart Feature</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  setIsExploreDismissed(false);
                  if (typeof window !== 'undefined') {
                    sessionStorage.removeItem('neuro_explore_dismissed');
                  }
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Layers className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Explore Features</span>
              </button>
            </>
          )}

          {(activeTab === 'home' || activeTab === 'menu') && (
            <>
              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleProtectedAction(() => setIsAddDeviceOpen(true));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Add Device</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleProtectedAction(() => setIsCreateRoomOpen(true));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <FolderPlus className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Add Room</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleProtectedAction(() => handleOpenCreateRoutine('scene'));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-500" strokeWidth={2.3} />
                <span>Add Routine</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleProtectedAction(() => setIsInviteMemberOpen(true));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <User className="w-4 h-4 text-emerald-500" strokeWidth={2.3} />
                <span>Invite Member</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );

  // Room Sub-Tabs bar with integrated mobile & desktop search
  const renderRoomTabsBar = () => {
    if (!isSignedIn) return null;

    return (
      <div className="w-full flex items-center select-none pointer-events-auto">
        {isSearchOpen ? (
          <div className="w-full flex items-center gap-2 bg-white/95 backdrop-blur-md rounded-full px-3.5 py-1.5 shadow-sm border border-sky-200 animate-in fade-in duration-150">
            <Search className="w-4 h-4 text-[#0284c7] flex-shrink-0" strokeWidth={2.4} />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search devices, rooms..."
              className="w-full bg-transparent text-xs sm:text-sm text-slate-900 placeholder-slate-400 focus:outline-none font-medium"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="p-1 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer flex-shrink-0"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setIsSearchOpen(false);
                setSearchQuery('');
              }}
              className="text-xs font-bold text-[#0284c7] hover:text-sky-700 px-2 py-0.5 rounded-full hover:bg-sky-50 transition-colors cursor-pointer flex-shrink-0"
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="w-full flex items-center gap-2.5 sm:gap-3 overflow-x-auto no-scrollbar py-0.5">
            {/* Search Toggle Button */}
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              className="w-8 h-8 rounded-full bg-white/90 hover:bg-white text-slate-700 hover:text-[#0284c7] shadow-xs border border-white/80 flex items-center justify-center transition-all cursor-pointer flex-shrink-0 active:scale-95"
              aria-label="Search devices"
              title="Search devices"
            >
              <Search className="w-4 h-4" strokeWidth={2.4} />
            </button>

            {/* Room Tabs */}
            <div className="flex items-center gap-4 sm:gap-5 text-sm sm:text-base font-bold tracking-tight whitespace-nowrap">
              <button
                type="button"
                onClick={() => setActiveRoomTab('all')}
                className={`transition-all cursor-pointer pb-0.5 relative ${
                  activeRoomTab === 'all'
                    ? 'text-slate-900 font-extrabold after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-slate-900 after:rounded-full'
                    : 'text-slate-500 hover:text-slate-700 font-medium'
                }`}
              >
                All devices
              </button>

              {rooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => setActiveRoomTab(room.name)}
                  className={`transition-all cursor-pointer pb-0.5 relative ${
                    activeRoomTab === room.name
                      ? 'text-slate-900 font-extrabold after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-slate-900 after:rounded-full'
                      : 'text-slate-500 hover:text-slate-700 font-medium'
                  }`}
                >
                  {room.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderQuickControls = () => {
    const roomId = activeRoomTab === 'all' ? null : rooms.find(room => room.name === activeRoomTab)?.id ?? '__missing__';
    return <QuickControls key={(activeHome?.id || '') + ':' + (roomId ?? 'all')} devices={devices} roomId={roomId}
      roomName={activeRoomTab === 'all' ? 'all rooms' : activeRoomTab} routines={routines}
      onSeeAll={() => setActiveTab('routines')} />;
  };
  const renderDeviceHeading = (count: number) => (
    <header className="flex items-center justify-between gap-3 px-1">
      <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
        <LayoutPanelTop className="size-5 text-slate-500" />Devices <span className="text-sm font-semibold text-slate-500">({count})</span>
      </h2>
      <div role="group" aria-label="Device layout" className="flex items-center gap-1">
        {(['grid', 'list'] as const).map(layout => <button key={layout} type="button" onClick={() => setDeviceView(layout)}
          aria-label={layout === 'grid' ? 'Grid view' : 'List view'} aria-pressed={deviceView === layout}
          className={'grid size-11 place-items-center rounded-full ' + (deviceView === layout ? 'bg-white/90 text-sky-500 shadow-sm' : 'text-slate-500 hover:bg-white/50')}>
          {layout === 'grid' ? <LayoutGrid className="size-5" /> : <List className="size-5" />}
        </button>)}
      </div>
    </header>
  );
  const renderCompactDeviceCard = (dev: any, roomLabel: string) => (
    <HomeDeviceCard key={dev.id} device={dev} roomName={roomLabel} list={deviceView === 'list'} onOpen={() => setSelectedDeviceForControl(dev)} />
  );

  const canGoBack = Boolean(helpTopic || showNotifications || historyView || recoveryOpen || isSignInOpen ||
    isSettingsOpen || isSetupHomeOpen || isJoinOpen || isInviteMemberOpen || isAddDeviceOpen || isCatalogOpen ||
    isAiAssistantOpen || isRoutineModalOpen || isCreateRoomOpen || selectedDeviceForControl || isSearchOpen ||
    isHomeDropdownOpen || isPlusMenuOpen || isDotsMenuOpen || activeTab !== 'home');
  const goBack = () => {
    if (biometricLock.locked) return false;
    if (helpTopic) setHelpTopic(undefined);
    else if (showNotifications) setShowNotifications(false);
    else if (historyView) setHistoryView(undefined);
    else if (recoveryOpen) setRecoveryOpen(false);
    else if (isAiAssistantOpen) setIsAiAssistantOpen(false);
    else if (isSignInOpen || isAddDeviceOpen || isCatalogOpen) {
      const backButton = document.querySelector<HTMLButtonElement>('[data-screen-back]');
      if (backButton) backButton.click();
      else if (isSignInOpen) setIsSignInOpen(false);
      else { setIsAddDeviceOpen(false); setIsCatalogOpen(false); }
    } else if (isInviteMemberOpen) setIsInviteMemberOpen(false);
    else if (isJoinOpen) {
      setIsJoinOpen(false);
      setInviteCode('');
      if (location.hash.startsWith('#invite=')) history.replaceState(history.state, '', location.pathname + location.search);
    }
    else if (isSetupHomeOpen) {
      if (allowSetupHomeClose) setIsSetupHomeOpen(false);
      else return false;
    } else if (isSettingsOpen) setIsSettingsOpen(false);
    else if (isRoutineModalOpen) setIsRoutineModalOpen(false);
    else if (isCreateRoomOpen) setIsCreateRoomOpen(false);
    else if (selectedDeviceForControl) {
      const dismiss = document.querySelector<HTMLButtonElement>('[data-device-dismiss]');
      if (dismiss) dismiss.click();
      else setSelectedDeviceForControl(null);
    } else if (isSearchOpen) setIsSearchOpen(false);
    else if (isHomeDropdownOpen || isPlusMenuOpen || isDotsMenuOpen) {
      setIsHomeDropdownOpen(false);
      setIsPlusMenuOpen(false);
      setIsDotsMenuOpen(false);
    } else if (activeTab !== 'home') setActiveTab('home');
    else return false;
    return true;
  };
  const refreshScreen = async () => {
    if (biometricLock.locked || refreshInProgress.current) return;
    refreshInProgress.current = true;
    setIsRefreshing(true);
    setRefreshRevision(value => value + 1);
    try {
      if (isSignedIn) {
        notifications.refresh();
        realtimeSocket.connect();
        if (activeHomeId) await Promise.all([loadRooms(activeHomeId), loadDevices(activeHomeId), loadRoutines(activeHomeId)]);
        else await loadHomes();
      }
    } finally {
      refreshInProgress.current = false;
      setIsRefreshing(false);
    }
  };
  useScreenGestures(canGoBack && !biometricLock.locked, goBack, () => { void refreshScreen(); });

  const handleSignOut = () => { biometricLock.resetUnlock(); void authApi.logout(); };
  const lockScreen = biometricLock.locked ? <LockedScreen lock={biometricLock} onSignOut={() => { biometricLock.resetForAccountRecovery(); handleSignOut(); }} /> : null;

  return (<>
    <div inert={biometricLock.locked} aria-hidden={biometricLock.locked || undefined}
      data-active-tab={activeTab} style={{ visibility: biometricLock.locked ? 'hidden' : undefined }} className="app-screen fixed inset-0 overflow-hidden font-sans">
      {isRefreshing && <div role="status" className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-inset-top)+0.5rem)] z-[100] mx-auto w-fit rounded-full border border-sky-200 bg-white px-4 py-2 text-sm font-semibold text-sky-800 shadow-sm">Refreshing...</div>}

      {/* 3. Unified Responsive Header: Only shown on Home tab */}
      {isSignedIn && (activeTab === 'home' || activeTab === 'menu' || activeTab === 'explore') ? (
        /* Logged-In Header: Row 1 = Quick Actions & Home Switcher; Row 2 = Search & Room Tabs */
        <header className="app-top-header fixed top-4 sm:top-5 inset-x-0 z-30 flex flex-col pointer-events-none px-4 sm:px-6 md:px-8">
          {/* Row 1: Quick Actions & Home Selector */}
          <div className="w-full flex items-center justify-between">
            {/* Top-Left: QR Code Button + Home Selector Dropdown */}
            <div className="flex items-center gap-2 sm:gap-3 pointer-events-auto select-none">
            {/* QR Code Icon Button */}
            {canManageLocation && <button
              onClick={() => setIsInviteMemberOpen(true)}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/90 hover:bg-white text-slate-800 flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 shadow-sm border border-white/80 cursor-pointer"
              aria-label="Share home"
            >
              <QrCode className="w-5 h-5 text-slate-800" strokeWidth={2.3} />
            </button>}

            {/* Home Selector Dropdown Capsule */}
            {renderHomeSelectorDropdown()}
          </div>

          {/* Top-Right: Plus and Three-Dots Action Capsules */}
          <div className="flex items-center pointer-events-auto select-none gap-2">
            {renderContextualPlusDropdown()}

            {/* Three Dots Button */}
            <div className="relative flex items-center h-10 sm:h-11 rounded-full bg-white/90 hover:bg-white border border-white/80 shadow-sm px-1.5" data-dropdown>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setIsDotsMenuOpen(!isDotsMenuOpen);
                  setIsPlusMenuOpen(false);
                  setIsHomeDropdownOpen(false);
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-slate-100 text-slate-800 transition-colors cursor-pointer"
                title="Options"
              >
                <MoreVertical className="w-4 h-4 text-slate-800" strokeWidth={2.4} />
              </button>

              {/* Three Dots Context Dropdown Menu */}
              {isDotsMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-12 w-48 rounded-3xl bg-white shadow-xl border border-slate-100 p-2 z-50 animate-in fade-in zoom-in-95 duration-150"
                  style={{
                    boxShadow: '0 20px 45px -10px rgba(15, 23, 42, 0.16), 0 4px 12px rgba(0, 0, 0, 0.04)',
                  }}
                >
                  <button
                    onClick={() => {
                      setIsDotsMenuOpen(false);
                      setIsSettingsOpen(true);
                    }}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal className="w-4 h-4 text-slate-600" strokeWidth={2.2} />
                    <span>Location Settings</span>
                  </button>


                </div>
              )}
            </div>
          </div>
          </div>

          {/* Row 2: Search + Room Tabs (Positioned with clear generous gap below header Row 1) */}
          <div className="w-full max-w-sm sm:max-w-md md:max-w-2xl lg:max-w-5xl mx-auto mt-4 sm:mt-5 pt-1 sm:pt-1.5 pointer-events-auto">
            {activeTab === 'home' && renderRoomTabsBar()}
          </div>
        </header>
      ) : isSignedIn ? (
        /* When Signed In on other tabs (Devices, Explore, Routines, Menu): Display Home Selector Capsule & Contextual Plus Dropdown */
        <header className="app-top-header fixed top-4 sm:top-5 inset-x-0 z-30 flex items-center justify-between px-4 sm:px-6 md:px-8 pointer-events-none">
          <div className="flex items-center pointer-events-auto select-none">
            {renderHomeSelectorDropdown()}
          </div>
          <div className="flex items-center pointer-events-auto select-none">
            {renderContextualPlusDropdown()}
          </div>
        </header>
      ) : (
        /* Default Header for Guests (Not Signed In) */
        <header className="app-top-header fixed top-4 sm:top-5 inset-x-0 z-30 flex items-center justify-between px-4 sm:px-6 md:px-8 pointer-events-none">
          <div className="flex items-center gap-2 sm:gap-2.5 select-none pointer-events-auto flex-shrink-0">
            <span className="brand-text-responsive font-extrabold text-base sm:text-lg md:text-xl tracking-wider font-sans select-none whitespace-nowrap">
              Neuro Touch
            </span>
          </div>

          <div className="flex items-center justify-end pointer-events-auto flex-shrink-0">
            <button
              onClick={() => setIsSignInOpen(true)}
              data-bg-light="true"
              className="glass-signin-btn group flex items-center justify-center select-none rounded-full cursor-pointer"
              title="Sign In"
            >
              <div className="relative z-10 flex items-center gap-1.5 px-3.5 py-1.5 sm:px-4 sm:py-2">
                <LogIn className="signin-icon w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#0284c7] sm:text-white transition-colors group-hover:scale-110" strokeWidth={2.3} />
                <span className="signin-text text-xs sm:text-sm font-bold text-[#0284c7] sm:text-white tracking-wide font-sans select-none">
                  Sign In
                </span>
              </div>
            </button>
          </div>
        </header>
      )}

      {/* 4. Mobile & Tablet Content (Explore Slider + Pure White Cards based on activeTab; Menu has all content cleared) */}
      <main className={`explore-slider-wrapper ${activeTab === 'explore' ? 'explore-page-content' : activeTab === 'menu' ? 'menu-page-content' : activeTab === 'routines' ? 'routines-page-content' : ''} ${isSignedIn && activeTab === 'home' ? 'top-header-2rows' : 'top-header-1row'} fixed inset-x-0 top-[7.5rem] sm:top-32 bottom-20 sm:bottom-6 overflow-y-auto overflow-x-hidden flex flex-col items-center justify-start z-20 px-4 sm:px-6 sm:pl-24 pb-8 space-y-3.5`}>
        {isSignedIn && activeTab === 'home' && homesLoadFailed && (
          <div role="alert" className="pointer-events-auto w-full max-w-lg rounded-2xl bg-white p-4 text-sm text-slate-800 shadow-sm">
            <p>Couldn?t load your locations. Check your connection and try again.</p>
            <button type="button" onClick={() => void loadHomes()} className="mt-2 min-h-11 rounded-xl bg-sky-700 px-4 font-semibold text-white">Retry loading locations</button>
          </div>
        )}

        {activeTab === 'home' && (
          <>
            {isSignedIn && activeRoomTab === 'all' ? (
              <SmartHomeOverview rooms={rooms} devices={devices} homeName={activeHome?.name || 'Home'}
                onOpenDevices={() => {
                  setDeviceRoomFilter('all');
                  setDeviceStatusFilter('all');
                  setDeviceSearch('');
                  setActiveTab('devices');
                }}
                onExplore={() => setIsCatalogOpen(true)}
                onAssistant={canManageLocation ? () => setIsAiAssistantOpen(true) : undefined} />
            ) : (<>
            {/* Real-time Clock View & User Details */}
            {(!isSignedIn || rooms.length === 0) && renderRealTimeHeader()}

            {isSignedIn && rooms.length > 0 && (
              <div className="grid w-full max-w-sm shrink-0 gap-3 sm:max-w-md md:max-w-2xl lg:max-w-5xl lg:grid-cols-2">
                {rooms.filter(room => room.name === activeRoomTab).map(room => (
                  <RoomOverviewCard key={room.id} room={room} devices={devices} onOpen={() => {
                    setActiveRoomTab(room.name);
                    requestAnimationFrame(() => document.getElementById('home-device-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
                  }} />
                ))}
              </div>
            )}

            {/* "Explore" cards slider: ONLY when NO devices exist in home */}
            {devices.length === 0 && !isExploreDismissed && (
              <ExploreCardSlider
                onDismiss={() => {
                  setIsExploreDismissed(true);
                  if (typeof window !== 'undefined') {
                    sessionStorage.setItem('neuro_explore_dismissed', 'true');
                  }
                }}
              />
            )}

            {isSignedIn && <div className="w-full max-w-sm shrink-0 sm:max-w-md md:max-w-2xl lg:max-w-5xl">{renderQuickControls()}</div>}
            {/* When NO devices exist in home, show the Quick Devices onboarding card */}
            {devices.length === 0 ? (
              <QuickDevicesCard
                isLoggedIn={isSignedIn}
                onAddDevice={() => handleProtectedAction(() => setIsAddDeviceOpen(true))}
                onExplore={() => setIsCatalogOpen(true)}
              />
            ) : (
              /* Connected Devices View: No Explore banner or Quick card once devices exist */
              (() => {
                const filtered = devices
                  .filter(d => activeRoomTab === 'all' || (rooms.find(r => r.name === activeRoomTab)?.id === d.room_id))
                  .filter(d => !searchQuery.trim() ||
                    d.custom_name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
                    d.model_code.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
                    (d.device_id && d.device_id.toLowerCase().includes(searchQuery.trim().toLowerCase())) ||
                    (rooms.find(r => r.id === d.room_id)?.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
                  );




                return (
                  <div id="home-device-list" className="w-full max-w-sm shrink-0 sm:max-w-md md:max-w-2xl lg:max-w-5xl space-y-3 pointer-events-auto pt-1 sm:pt-2">
                    {/* Devices in the current room and search scope */}
                    {renderDeviceHeading(filtered.length)}

                    {filtered.length === 0 ? (
                      <div className="bg-white/80 backdrop-blur-md rounded-3xl p-6 text-center border border-white/80 shadow-xs space-y-1.5">
                        {searchQuery.trim() ? (
                          <>
                            <Search className="w-8 h-8 text-slate-400 mx-auto mb-1" />
                            <p className="text-sm font-semibold text-slate-800">No devices found</p>
                            <p className="text-xs text-slate-500">No devices matched "{searchQuery}"</p>
                            <button
                              type="button"
                              onClick={() => setSearchQuery('')}
                              className="mt-2 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold bg-[#0284c7] text-white hover:bg-sky-600 transition-colors cursor-pointer"
                            >
                              Clear search
                            </button>
                          </>
                        ) : (
                          <>
                            <p className="text-sm font-semibold text-slate-700">No devices in {activeRoomTab}</p>
                            <p className="text-xs text-slate-400 mt-1">Assign devices to this room or add a new device</p>
                            <button
                              onClick={() => handleProtectedAction(() => setIsAddDeviceOpen(true))}
                              className="mt-3.5 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold bg-[#0284c7] text-white hover:bg-sky-600 transition-colors shadow-xs cursor-pointer"
                            >
                              + Add device
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className={deviceView === 'list' ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3.5'}>
                        {filtered.map((dev) => {
                          const devRoom = rooms.find(r => r.id === dev.room_id);
                          const roomLabel = devRoom?.name ?? 'Unassigned';
                          return renderCompactDeviceCard(dev, roomLabel);
                        })}
                      </div>
                    )}
                  </div>
                );
              })()
            )}
            </>)}
          </>
        )}

        {activeTab === 'devices' && (
          <>
            <DevicesToolbar rooms={rooms} room={deviceRoomFilter} onRoom={setDeviceRoomFilter}
              search={deviceSearch} onSearch={setDeviceSearch} status={deviceStatusFilter} onStatus={setDeviceStatusFilter}
              view={deviceView} onView={setDeviceView} />

            {devices.length === 0 ? (
              <QuickDevicesCard
                isLoggedIn={isSignedIn}
                onAddDevice={() => handleProtectedAction(() => setIsAddDeviceOpen(true))}
                onExplore={() => handleProtectedAction(() => setActiveTab('explore'))}
              />
            ) : (
              (() => {
                const filtered = devices
                  .filter(d => deviceStatusFilter === 'all' || (deviceStatusFilter === 'online' ? d.is_online === true : !d.is_online))
                  .filter(d => deviceRoomFilter === 'all' || (rooms.find(r => r.name === deviceRoomFilter)?.id === d.room_id))
                  .filter(d => !deviceSearch.trim() ||
                    d.custom_name.toLowerCase().includes(deviceSearch.trim().toLowerCase()) ||
                    d.model_code.toLowerCase().includes(deviceSearch.trim().toLowerCase()) ||
                    (d.device_id && d.device_id.toLowerCase().includes(deviceSearch.trim().toLowerCase())) ||
                    (rooms.find(r => r.id === d.room_id)?.name.toLowerCase().includes(deviceSearch.trim().toLowerCase()))
                  );




                return (
                  <div className="w-full max-w-sm sm:max-w-md md:max-w-2xl lg:max-w-5xl space-y-3 pointer-events-auto mb-2">
                    {/* Quick controls and scoped device list */}

                    <h2 className="px-1 text-base font-extrabold text-slate-900">Devices <span className="text-sm font-semibold text-slate-500">({filtered.length})</span></h2>

                    {filtered.length === 0 ? (
                      <div className="bg-white/80 backdrop-blur-md rounded-3xl p-6 text-center border border-white/80 shadow-xs space-y-1.5">
                        {deviceSearch.trim() || deviceStatusFilter !== 'all' ? (
                          <>
                            <Search className="w-8 h-8 text-slate-400 mx-auto mb-1" />
                            <p className="text-sm font-semibold text-slate-800">No devices found</p>
                            <p className="text-xs text-slate-500">No devices match these filters.</p>
                            <button
                              type="button"
                              onClick={() => { setDeviceSearch(''); setDeviceStatusFilter('all'); }}
                              className="mt-2 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold bg-[#0284c7] text-white hover:bg-sky-600 transition-colors cursor-pointer"
                            >
                              Clear filters
                            </button>
                          </>
                        ) : (
                          <>
                            <p className="text-sm font-semibold text-slate-700">No devices in {deviceRoomFilter}</p>
                            <p className="text-xs text-slate-400 mt-1">Assign devices to this room or add a new device</p>
                            <button
                              onClick={() => handleProtectedAction(() => setIsAddDeviceOpen(true))}
                              className="mt-3.5 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold bg-[#0284c7] text-white hover:bg-sky-600 transition-colors shadow-xs cursor-pointer"
                            >
                              + Add device
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className={deviceView === 'list' ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3.5'}>
                        {filtered.map((dev) => {
                          const devRoom = rooms.find(r => r.id === dev.room_id);
                          const roomLabel = devRoom ? devRoom.name : 'Living room';
                          return renderCompactDeviceCard(dev, roomLabel);
                        })}
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </>
        )}

        {activeTab === 'explore' && <ExploreScreen />}

        {activeTab === 'routines' && <>
          {routineRunError && <p role="alert" className="w-full max-w-lg rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{routineRunError}</p>}
          <RoutinesScreen routines={routines} rooms={rooms} roomFilter={routineRoomFilter} onRoomFilter={setRoutineRoomFilter}
            canManage={canManageLocation} runningId={runningRoutineId} onCreate={() => handleOpenCreateRoutine('scene')}
            onEdit={handleOpenEditRoutine} onToggle={handleToggleRoutineActive} onRun={handleRunRoutine}
            onHistory={() => setHistoryView('routines')} />
        </>}

        {activeTab === 'menu' && (
          <MenuTabContent
            isSignedIn={isSignedIn}
            user={currentUser}
            homeName={activeHome?.name}
            rooms={rooms}
            onExplore={() => setActiveTab('explore')}
            onBrowse={() => setIsCatalogOpen(true)}
            onAssistant={isSignedIn && canManageLocation ? () => setIsAiAssistantOpen(true) : undefined}
            onJoin={() => {
              setIsJoinOpen(true);
              if (!isSignedIn) setIsSignInOpen(true);
            }}
            onSettings={() => setIsSettingsOpen(true)}
            onHelp={() => setHelpTopic('index')}
            onNotifications={isSignedIn ? () => setShowNotifications(true) : undefined}
            unread={notifications.unread}
            onSignOut={handleSignOut}
          />
        )}
      </main>

      {/* Floating Neuro AI Assistant Button (Bottom Left, directly above the menu bar) */}
      {renderFloatingAiAssistantButton()}

      {/* 7. Responsive Navigation Bar: Horizontal on Mobile (< 640px), Vertical on Tabs & Desktop (>= 640px) */}
      <nav
        className={'nav-bar-responsive fixed z-40 transition-all duration-300 rounded-full flex flex-row sm:flex-col items-center justify-between sm:justify-center ' + (activeTab === 'explore' || activeTab === 'menu' || activeTab === 'routines' ? 'explore-bottom-nav' : '')}
        style={{
          background: 'linear-gradient(135deg, rgba(142, 197, 252, 0.78) 0%, rgba(120, 182, 252, 0.58) 100%)',
          backdropFilter: 'blur(28px) saturate(190%)',
          WebkitBackdropFilter: 'blur(28px) saturate(190%)',
          border: '1px solid rgba(255, 255, 255, 0.60)',
          boxShadow: `
            0 20px 45px -8px rgba(0, 0, 0, 0.65),
            0 0 35px 2px rgba(130, 187, 251, 0.40),
            inset 0 1.5px 2px 0 rgba(255, 255, 255, 0.75),
            inset 0 -1.5px 2px 0 rgba(0, 0, 0, 0.15)
          `,
        }}
      >
        {/* Specular glare curve on the blue glass pill */}
        <div
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            background: 'linear-gradient(180deg, rgba(255, 255, 255, 0.40) 0%, rgba(255, 255, 255, 0.05) 50%, transparent 100%)'
          }}
        />

        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          const Icon = item.icon;

          return (
            <div key={item.id} className="relative flex items-center justify-center group flex-shrink-0">
              <button
                onClick={() => {
                  if (!isSignedIn && item.id === 'routines') {
                    setIsSignInOpen(true);
                  } else {
                    setActiveTab(item.id);
                  }
                }}
                type="button"
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                data-bg-light="true"
                className={`
                  nav-item-btn relative z-10 flex flex-col items-center justify-center transition-all duration-200 active:scale-95
                  /* Mobile: soft rounded pill capsule matching reference image. Desktop/Tabs: sleek circle */
                  px-3.5 py-1.5 sm:px-4 sm:py-2 md:w-12 md:h-12 md:p-0 rounded-full
                  ${isActive ? 'nav-item-active shadow-sm' : 'nav-item-inactive hover:bg-white/10'}
                `}
                style={
                  isActive
                    ? {
                        background: 'rgba(255, 255, 255, 0.48)',
                        backdropFilter: 'blur(12px)',
                        WebkitBackdropFilter: 'blur(12px)',
                        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08), inset 0 1px 1.5px rgba(255, 255, 255, 0.85)',
                      }
                    : undefined
                }
              >
                {/* Icon */}
                <Icon
                  className={`w-5 h-5 transition-transform duration-200 ${
                    isActive
                      ? 'text-[#0284c7]'
                      : 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.18)]'
                  }`}
                  strokeWidth={2.2}
                />

                {/* Text Label: ONLY visible on mobile screens (< 640px) */}
                <span
                  className={`
                    text-[11px] font-bold tracking-tight mt-0.5 leading-tight
                    block sm:hidden
                    ${isActive
                      ? 'text-[#0284c7]'
                      : 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.18)]'
                    }
                  `}
                >
                  {item.label}
                </span>
              </button>

              {/* Right-Side Tooltip: Visible only on landscape when hovering */}
              <div
                className="hidden [media(orientation:landscape)]:block absolute left-[calc(100%+14px)] top-1/2 -translate-y-1/2 pointer-events-none opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-200 z-50 whitespace-nowrap"
              >
                <div
                  className="px-3 py-1.5 rounded-xl font-sans text-xs font-semibold text-white tracking-wide flex items-center shadow-lg"
                  style={{
                    background: 'rgba(2, 132, 199, 0.90)',
                    backdropFilter: 'blur(16px)',
                    WebkitBackdropFilter: 'blur(16px)',
                    border: '1px solid rgba(255, 255, 255, 0.40)',
                    boxShadow: '0 8px 20px -2px rgba(56, 189, 248, 0.4), inset 0 1px 1px rgba(255, 255, 255, 0.5)',
                  }}
                >
                  <div
                    className="absolute -left-1 top-1/2 -translate-y-1/2 w-2 h-2 rotate-45"
                    style={{ background: 'rgba(2, 132, 199, 0.90)' }}
                  />
                  {item.label}
                </div>
              </div>
            </div>
          );
        })}
      </nav>

      {/* Global Syncing Loader */}
      {isInitializing && <NeuroLoader message="Syncing Smart Workspace..." />}

      {/* 8. Full-Screen Neuro Touch Account Authentication */}
      <SignInScreen
        onHelp={setHelpTopic}
        isOpen={isSignInOpen}
        onClose={() => setIsSignInOpen(false)}
      />

      {/* 9. Full-Screen Neuro Touch Settings */}
      <SettingsScreen
        home={activeHome}
        canManageHome={canManageLocation}
        onHomeSaved={updated => {
          setHomes(previous => previous.map(home => home.id === updated.id ? updated : home));
          setActiveHome(previous => previous?.id === updated.id ? updated : previous);
        }}
        lock={biometricLock}
        notifications={notifications}
        onNotifications={() => setShowNotifications(true)}
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        isSignedIn={isSignedIn}
        currentUser={currentUser}
        onSignOut={handleSignOut}
        onOpenSignIn={() => {
          setIsSettingsOpen(false);
          setIsSignInOpen(true);
        }}
      />

      {/* 10. Dedicated Setup Your Home Onboarding Screen */}
      <SetupHomeScreen
        isOpen={isSetupHomeOpen}
        allowClose={allowSetupHomeClose}
        onClose={() => setIsSetupHomeOpen(false)}
        onSuccess={(createdHome) => {
          setActiveTab('home');
          setHomesLoadFailed(false);
          setHomes((prev) => [...prev, createdHome]);
          setActiveHome(createdHome);
          homeStorage.setActiveHomeId(createdHome.id);
          setIsSetupHomeOpen(false);
        }}
      />

      {isInviteMemberOpen && activeHome && canManageLocation && (
        <InviteMemberModal key={activeHome.id} home={activeHome} rooms={rooms} devices={devices}
          onJoinHome={() => { setIsInviteMemberOpen(false); setInviteCode(''); setIsJoinOpen(true); }}
          onClose={() => setIsInviteMemberOpen(false)} />
      )}
      {isJoinOpen && isSignedIn && !isInitializing && (
        <JoinHomeDialog
          initialCode={inviteCode}
          onClose={() => {
            setIsJoinOpen(false);
            setInviteCode('');
            if (window.location.hash.startsWith('#invite=')) history.replaceState(null, '', window.location.pathname + window.location.search);
          }}
          onJoined={async id => {
            const token = authStorage.getToken();
            if (!token) throw new Error('Sign in again to load this home.');
            const userHomes = await homeApi.getHomes();
            if (authStorage.getToken() !== token) throw new Error('The signed-in account changed.');
            const joinedHome = userHomes.find(home => home.id === id);
            if (!joinedHome) throw new Error('Home joined. Refresh the home list to continue.');
            setHomes(userHomes);
            setActiveHome(joinedHome);
            setHomesLoadFailed(false);
            setIsSetupHomeOpen(false);
            homeStorage.setActiveHomeId(id);
            setIsJoinOpen(false);
            setInviteCode('');
            history.replaceState(null, '', window.location.pathname + window.location.search);
            setActiveTab('home');
          }}
        />
      )}

      {/* 13. Add Device Screen Flow */}
      <AddDeviceScreen
        refreshRevision={refreshRevision}
        isOpen={isAddDeviceOpen || isCatalogOpen}
        catalogOnly={isCatalogOpen}
        onClose={() => { setIsAddDeviceOpen(false); setIsCatalogOpen(false); }}
        homeId={activeHome?.id || null}
        activeHome={activeHome}
        defaultWifiSsid={activeHome?.default_wifi_ssid || ''}
        rooms={rooms}
        onDeviceAdded={(roomName, newDevice) => {
          if (activeHome) loadDevices(activeHome.id);
          if (newDevice) {
            setDevices((prev) => {
              const exists = prev.some((d) => d.id === newDevice.id || (d.mac_4 === newDevice.mac_4 && d.model_code === newDevice.model_code));
              return exists ? prev : [newDevice, ...prev];
            });
          }
          setActiveRoomTab(roomName);
          setDeviceRoomFilter(roomName);
          setActiveTab('devices');
        }}
        onRoomAdded={(newRoom) => {
          setRooms((prev) => {
            if (prev.some((r) => r.name.toLowerCase() === newRoom.name.toLowerCase())) {
              return prev;
            }
            return [...prev, newRoom];
          });
          setActiveRoomTab(newRoom.name);
        }}
      />

      {/* 14. Create Room Modal (Direct DB persistence via homeApi.createRoom) */}
      {isCreateRoomOpen && (
        <div className="fixed inset-0 z-50 bg-slate-300/55 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in select-none">
          <div className="bg-white rounded-[32px] w-full max-w-sm max-h-[85dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-white/80 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-sky-50 text-[#0284c7] flex items-center justify-center border border-sky-100">
                  <FolderPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">Create New Room</h3>
                  <p className="text-[11px] text-slate-400">Add a space to {activeHome?.name || 'your home'}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateRoomOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">
                Room Name
              </label>
              <input
                type="text"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="e.g. Master Bedroom, Living Room..."
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm font-sans text-slate-900 outline-none focus:border-[#0284c7] focus:bg-white transition-all"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleCreateRoom(newRoomName);
                  }
                }}
              />
            </div>

            <div>
              <span className="text-[11px] font-bold text-slate-400 block mb-1.5">Quick Suggestions:</span>
              <div className="flex flex-wrap gap-1.5">
                {ROOM_PRESETS.map(({ name: suggestion }) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setNewRoomName(suggestion)}
                    className="px-2.5 py-1 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-sky-50 hover:text-[#0284c7] text-slate-700 border border-slate-200/80 transition-colors cursor-pointer"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setIsCreateRoomOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!newRoomName.trim() || isCreatingRoom}
                onClick={() => handleCreateRoom(newRoomName)}
                className="flex-1 py-2.5 rounded-full bg-[#0284c7] hover:bg-sky-600 disabled:opacity-50 text-white text-xs font-bold shadow-md transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
              >
                {isCreatingRoom ? 'Saving...' : 'Save Room'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 15. Create / Edit Routine Modal (Scene & Time Schedule Automations) */}
      {isRoutineModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-300/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in select-none">
          <div className="bg-white rounded-t-[32px] sm:rounded-3xl w-full max-w-lg p-5 sm:p-6 shadow-2xl border border-white/90 max-h-[92vh] flex flex-col justify-between overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 flex-shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center border border-amber-100 shadow-xs">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {editingRoutine ? 'Edit Routine / Scene' : 'Create Routine / Scene'}
                  </h3>
                  <p className="text-[11px] text-slate-400">Configure scene group or scheduled action</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsRoutineModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Form Body */}
            <div className="overflow-y-auto space-y-4 py-3 pr-1 flex-1">
              {/* Routine Name */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Routine Name
                </label>
                <input
                  type="text"
                  value={routineDraftName}
                  onChange={(e) => setRoutineDraftName(e.target.value)}
                  placeholder="e.g. Movie Night, All Lights ON, Sleep Mode..."
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm font-sans text-slate-900 outline-none focus:border-[#0284c7] focus:bg-white transition-all"
                />
              </div>

              {/* Automation Type Switcher: Scene vs Time Schedule */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Automation Type
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-2xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setRoutineDraftType('scene');
                      if (routineDraftIcon === 'clock') setRoutineDraftIcon('sun');
                    }}
                    className={`py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      routineDraftType === 'scene'
                        ? 'bg-white text-[#0284c7] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Scene / Group</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRoutineDraftType('schedule');
                      if (routineDraftIcon !== 'clock') setRoutineDraftIcon('clock');
                    }}
                    className={`py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      routineDraftType === 'schedule'
                        ? 'bg-white text-[#0284c7] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Time Schedule</span>
                  </button>
                </div>
              </div>

              {/* Icon Selector */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Choose Icon
                </label>
                <div className="flex items-center gap-2">
                  {[
                    { id: 'sun', label: 'Sun', Icon: Sun },
                    { id: 'moon', label: 'Moon', Icon: Moon },
                    { id: 'sparkles', label: 'Scene', Icon: Sparkles },
                    { id: 'zap', label: 'Power', Icon: Zap },
                    { id: 'clock', label: 'Clock', Icon: Clock },
                  ].map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setRoutineDraftIcon(item.id as any);
                      }}
                      className={`flex-1 py-2 rounded-xl flex items-center justify-center border transition-all cursor-pointer ${
                        routineDraftIcon === item.id
                          ? 'bg-[#0284c7] text-white border-[#0284c7] shadow-xs'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                      title={item.label}
                    >
                      <item.Icon className="w-4 h-4" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Target Room Selector */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Select Room
                </label>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  <button
                    type="button"
                    onClick={() => setRoutineDraftRoomId('all')}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                      routineDraftRoomId === 'all'
                        ? 'bg-[#0284c7] text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    All Rooms
                  </button>
                  {rooms.map(r => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setRoutineDraftRoomId(r.id)}
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                        routineDraftRoomId === r.id
                          ? 'bg-[#0284c7] text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <span>{getRoomEmoji(r.name)}</span>
                      <span>{r.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Time Schedule Options (if schedule selected) */}
              {routineDraftType === 'schedule' && (
                <div className="bg-sky-50/70 rounded-2xl p-3.5 border border-sky-100 space-y-3">
                  <p className="text-xs leading-relaxed text-slate-600">Saving or enabling this schedule waits for the selected ON/OFF times. It does not switch devices immediately.</p>
                  <div className="flex items-center justify-between pb-1 border-b border-sky-100">
                    <div>
                      <span className="text-xs font-bold text-slate-800 block">Switch State Schedule (IST)</span>
                      <span className="text-[10px] text-slate-500 font-mono">Indian Standard Time (UTC+05:30)</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-sky-100 text-[#0284c7] font-bold text-[10px] font-mono">
                      IST Schedule
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {/* Turn ON Time */}
                    <div className="bg-white rounded-xl p-2.5 border border-sky-200/80 shadow-2xs">
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        Turn ON Time (IST)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="time"
                          value={routineDraftScheduleTime}
                          onChange={(e) => setRoutineDraftScheduleTime(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono font-bold text-slate-800"
                        />
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold text-[10px] font-mono">
                          ON
                        </span>
                      </div>
                    </div>

                    {/* Turn OFF Time */}
                    <div className="bg-white rounded-xl p-2.5 border border-sky-200/80 shadow-2xs">
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        Turn OFF Time (IST)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="time"
                          value={routineDraftScheduleOffTime}
                          onChange={(e) => setRoutineDraftScheduleOffTime(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono font-bold text-slate-800"
                        />
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold text-[10px] font-mono">
                          OFF
                        </span>
                      </div>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-bold text-slate-500 block mb-1">Repeat Days:</span>
                    <div className="flex items-center gap-1">
                      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => {
                        const isDaySelected = routineDraftRepeatDays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => {
                              if (isDaySelected) {
                                setRoutineDraftRepeatDays(routineDraftRepeatDays.filter(d => d !== day));
                              } else {
                                setRoutineDraftRepeatDays([...routineDraftRepeatDays, day]);
                              }
                            }}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                              isDaySelected
                                ? 'bg-[#0284c7] text-white'
                                : 'bg-white text-slate-600 border border-slate-200'
                            }`}
                          >
                            {day[0]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Device and Switch Selection */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Select Devices & Switches (ON / OFF)
                </label>

                {(() => {
                  const targetDevices = devices.filter(d =>
                    routineDraftRoomId === 'all' || d.room_id === routineDraftRoomId
                  );

                  if (targetDevices.length === 0) {
                    return (
                      <p className="text-xs text-slate-400 p-3 bg-slate-50 rounded-2xl text-center">
                        No devices available in selected room.
                      </p>
                    );
                  }

                  return (
                    <div className="space-y-3">
                      {targetDevices.map(dev => {
                        const endpoints = (dev.endpoints ?? []).filter((endpoint: { endpoint_type: string }) => endpoint.endpoint_type === 'RELAY') as { endpoint_index: number; name: string }[];
                        if (!endpoints.length) return null;
                        return (
                          <div key={dev.id} className="bg-slate-50 rounded-2xl p-3 border border-slate-200/80 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-800">{dev.custom_name}</span>
                              <span className="text-[10px] font-mono text-slate-400">{dev.model_code || 'TP8'}</span>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                              {endpoints.map(endpoint => {
                                const ch = ['EMS1', 'EMS3'].includes(dev.model_code) ? 1 : endpoint.endpoint_index;
                                const swName = endpoint.name || `Switch ${ch}`;
                                const existingAction = routineDraftActions.find(
                                  a => a.deviceId === dev.id && a.channel === ch
                                );
                                const currentState = existingAction ? (existingAction.targetState ? 'ON' : 'OFF') : 'SKIP';

                                return (
                                  <div key={ch} className="bg-white rounded-xl p-1.5 border border-slate-200/90 flex items-center justify-between">
                                    <span className="text-[11px] font-semibold text-slate-700 truncate pr-1">{swName}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (currentState === 'SKIP') {
                                          setRoutineDraftActions(prev => [
                                            ...prev,
                                            { deviceId: dev.id, deviceName: dev.custom_name, channel: ch, switchName: swName, targetState: true }
                                          ]);
                                        } else if (currentState === 'ON') {
                                          setRoutineDraftActions(prev => prev.map(a =>
                                            a.deviceId === dev.id && a.channel === ch ? { ...a, targetState: false } : a
                                          ));
                                        } else {
                                          setRoutineDraftActions(prev => prev.filter(a => !(a.deviceId === dev.id && a.channel === ch)));
                                        }
                                      }}
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-all ${
                                        currentState === 'ON'
                                          ? 'bg-emerald-500 text-white'
                                          : currentState === 'OFF'
                                          ? 'bg-rose-500 text-white'
                                          : 'bg-slate-100 text-slate-400 hover:text-slate-600'
                                      }`}
                                    >
                                      {currentState}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Footer Actions */}
            {routineEditError && <p role="alert" className="px-4 py-2 text-sm text-rose-800">{routineEditError}</p>}
            <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 flex-shrink-0">
              {editingRoutine && (
                <button
                  type="button"
                  onClick={() => handleDeleteRoutine(editingRoutine.id)}
                  className="p-2.5 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition-colors cursor-pointer"
                  title="Delete Routine"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsRoutineModalOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveRoutine}
                disabled={isSavingRoutine}
                className="flex-1 py-2.5 rounded-full bg-[#0284c7] hover:bg-sky-600 text-white text-xs font-bold shadow-md transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Save Routine</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 16. Dedicated Full Screen Layout for Hardware Device Control ("New Screen") */}
      {selectedDeviceForControl && (() => {
        const devRoom = rooms.find(r => r.id === selectedDeviceForControl.room_id);
        const roomLabel = devRoom ? devRoom.name : 'Living room';

        return (
          <div
            className="app-screen fixed inset-0 z-50 overflow-y-auto overflow-x-hidden flex flex-col pointer-events-auto animate-in fade-in slide-in-from-right-3 duration-200"
          >
            {/* Top Navigation Bar: Back Button, Room Name (Left), Online Status (Right) */}
            <header className="dedicated-device-header sticky top-0 z-30 w-full bg-[var(--app-background)] backdrop-blur-xl px-3 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between border-b border-sky-200/60 shadow-xs flex-shrink-0 gap-2">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {/* Compact Round Back Button */}
                <button
                  type="button"
                  onClick={() => setSelectedDeviceForControl(null)}
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/95 hover:bg-white text-slate-800 shadow-xs border border-white/80 flex items-center justify-center cursor-pointer active:scale-95 transition-all flex-shrink-0"
                  aria-label="Back to devices"
                >
                  <ArrowLeft className="w-4 h-4 text-slate-700" strokeWidth={2.4} />
                </button>

                {/* Left Side: Room Name */}
                <div className="flex items-center gap-1.5 truncate">
                  <span className="text-base sm:text-lg flex-shrink-0">{getRoomEmoji(roomLabel)}</span>
                  <span className="font-extrabold text-slate-900 text-sm sm:text-base tracking-tight truncate">
                    {roomLabel}
                  </span>
                </div>
              </div>

              {/* Right Side: Online Status Badge */}
              <div className="flex items-center flex-shrink-0 pl-1">
                <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border flex items-center gap-1.5 shadow-xs whitespace-nowrap ${
                  selectedDeviceForControl.is_online !== false
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${
                    selectedDeviceForControl.is_online !== false
                      ? 'bg-emerald-500 animate-pulse'
                      : 'bg-rose-400'
                  }`} />
                  <span>{selectedDeviceForControl.is_online !== false ? 'Online' : 'Offline'}</span>
                  {selectedDeviceForControl.is_online !== false && typeof selectedDeviceForControl.rssi === 'number' && (
                    <span className="text-[10px] text-emerald-600/90 font-mono">({selectedDeviceForControl.rssi} dBm)</span>
                  )}
                </span>
              </div>
            </header>

            {/* Screen Content Body */}
            <main className="w-full max-w-2xl mx-auto px-3.5 sm:px-6 py-3 sm:py-4 flex-1 flex flex-col gap-3 pb-[calc(1.25rem+var(--nav-inset-bottom))]">
              {/* Device Custom Name (8 Gang Image & Model Name Badge Removed) */}
              <div className="px-1 py-1">
                <h1 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight leading-tight break-words">
                  {selectedDeviceForControl.custom_name}
                </h1>
              </div>

              {/* Total Scenes & Schedulers Count (Accurately distinguishes Scenes and Schedulers) */}
              {(() => {
                const devRoomId = selectedDeviceForControl.room_id;
                const devId = selectedDeviceForControl.device_id || selectedDeviceForControl.id;

                const isSched = (r: SmartRoutine) => r.type === 'schedule';
                const isScn = (r: SmartRoutine) => r.type === 'scene';

                const roomScenes = routines.filter(r =>
                  isScn(r) &&
                  (r.roomId === devRoomId || r.roomId === 'all' || r.actions?.some(a => a.deviceId === devId))
                );
                const roomSchedulers = routines.filter(r =>
                  isSched(r) &&
                  (r.roomId === devRoomId || r.roomId === 'all' || r.actions?.some(a => a.deviceId === devId))
                );

                const scenesCount = roomScenes.length;
                const schedulersCount = roomSchedulers.length;

                return (
                  <button
                    type="button"
                    onClick={() => {
                      if (devRoomId) {
                        setRoutineRoomFilter(devRoomId);
                      } else {
                        setRoutineRoomFilter('all');
                      }
                      setSelectedDeviceForControl(null);
                      setActiveTab('routines');
                    }}
                    className="w-full flex items-center justify-between p-2.5 sm:p-3 rounded-2xl bg-white/55 hover:bg-white/80 active:bg-white/95 border border-white/80 shadow-xs cursor-pointer active:scale-[0.99] transition-all backdrop-blur-md group text-left"
                    title={`Tap to view ${roomLabel} scenes and schedules`}
                  >
                    <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-wrap">
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-900 text-xs font-bold shadow-2xs">
                        <Sparkles className="w-3.5 h-3.5 text-amber-600 flex-shrink-0 animate-pulse" />
                        <span>{scenesCount} {scenesCount === 1 ? 'Scene' : 'Scenes'}</span>
                      </div>

                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-sky-500/15 border border-sky-500/30 text-[#0369a1] text-xs font-bold shadow-2xs">
                        <Clock className="w-3.5 h-3.5 text-[#0284c7] flex-shrink-0" />
                        <span>{schedulersCount} {schedulersCount === 1 ? 'Scheduler' : 'Schedulers'}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-xs font-bold text-[#0284c7] flex-shrink-0 pl-1.5 group-hover:translate-x-0.5 transition-transform">
                      <span className="hidden xs:inline truncate max-w-[120px] sm:max-w-none">{roomLabel} Automations</span>
                      <ChevronRight className="w-4 h-4 text-[#0284c7]" strokeWidth={2.4} />
                    </div>
                  </button>
                );
              })()}

              {/* Dynamic Switch Controls (Without nested white background card) */}
              <div className="w-full">
                <p className="mb-2 text-sm text-slate-700">
                  {selectedDeviceForControl.last_seen_at ? 'Last seen ' + new Date(selectedDeviceForControl.last_seen_at).toLocaleString() : 'No connection reported yet'}
                </p>
                <div className="mb-3 flex flex-wrap gap-2">
                  <button type="button" className="min-h-11 rounded-xl bg-white px-3 text-sm font-semibold" onClick={() => setHistoryView('device')}>Device activity</button>
                  <button type="button" className="min-h-11 rounded-xl bg-white px-3 text-sm font-semibold" onClick={() => setRecoveryOpen(true)}>Connection help</button>
                  {['EM1','EMS1','EM3','EMS3'].includes(selectedDeviceForControl.model_code) &&
                    <button type="button" className="min-h-11 rounded-xl bg-white px-3 text-sm font-semibold" onClick={() => setHistoryView('energy')}>Energy history</button>}
                </div>
                {selectedDeviceForControl.can_control === false && <p className="mb-2 text-sm font-semibold">View-only access</p>}
                <fieldset disabled={selectedDeviceForControl.can_control === false} className="min-w-0 border-0 p-0">
                  <div className={selectedDeviceForControl.can_control === false ? 'pointer-events-none' : ''}>
                <DynamicDeviceLayout
                  key={selectedDeviceForControl.id}
                  modelCode={selectedDeviceForControl.model_code || 'TP8'}
                  deviceName={selectedDeviceForControl.custom_name}
                  deviceId={selectedDeviceForControl.device_id || selectedDeviceForControl.id}
                  initialSwitches={selectedDeviceForControl.switches}
                  switchConfigs={selectedDeviceForControl.switch_configs}
                  isOnline={selectedDeviceForControl.is_online !== false}
                  device={selectedDeviceForControl}
                />
                  </div>
                </fieldset>

                {canManageLocation && <DeviceManagement
                  key={selectedDeviceForControl.id}
                  device={selectedDeviceForControl}
                  rooms={rooms}
                  onSaved={updates => {
                    const id = selectedDeviceForControl.id;
                    setDevices(previous => previous.map(device => device.id === id ? { ...device, ...updates } : device));
                    setSelectedDeviceForControl((previous: typeof selectedDeviceForControl) => previous?.id === id ? { ...previous, ...updates } : previous);
                  }}
                  onRemoved={() => {
                    const id = selectedDeviceForControl.id;
                    setDevices(previous => previous.filter(device => device.id !== id));
                    setSelectedDeviceForControl(null);
                  }}
                />}
              </div>
            </main>
          </div>
        );
      })()}


      {/* 17. Neuro AI Assistant Conversational Modal / Smart Home Voice & Chat Control */}
      <AiAssistantModal
        isOpen={isAiAssistantOpen && canManageLocation && !biometricLock.locked}
        homeId={activeHome?.id}
        onClose={() => setIsAiAssistantOpen(false)}
        devices={devices}
        rooms={rooms}
        routines={routines}
        currentHomeName={activeHome?.name || 'Neurolinx'}
        onToggleSwitch={(deviceId, switchIndex, targetState) => {
          const channel = switchIndex + 1;
          const target = targetState ? 'on' : 'off';
          deviceApi.controlSwitch(deviceId, channel, target).catch(() => {});
        }}
        onRunRoutine={(routine) => {
          handleRunRoutine(routine);
        }}
        onNavigateTab={(tabId) => {
          setActiveTab(tabId);
        }}
      />

      {helpTopic && <HelpCenter topic={helpTopic} onSelect={setHelpTopic} onClose={() => setHelpTopic(undefined)} />}
      {showNotifications && isSignedIn && <NotificationCenter notifications={notifications} onClose={() => setShowNotifications(false)} />}

      {historyView === 'routines' && activeHome && canManageLocation &&
        <HistoryPanel refreshRevision={refreshRevision} key={activeHome.id} kind="routines" id={activeHome.id} canManage onClose={() => setHistoryView(undefined)} />}
      {historyView && historyView !== 'routines' && selectedDeviceForControl && (
        <HistoryPanel refreshRevision={refreshRevision} key={selectedDeviceForControl.id + historyView} kind={historyView} id={selectedDeviceForControl.id}
          canManage={canManageLocation} onClose={() => setHistoryView(undefined)} />
      )}
      {recoveryOpen && selectedDeviceForControl && <DeviceRecovery name={selectedDeviceForControl.custom_name}
        lastSeen={selectedDeviceForControl.last_seen_at} online={!!selectedDeviceForControl.is_online}
        onClose={() => setRecoveryOpen(false)} onRefresh={async () => {
          const selected = selectedDeviceForControl;
          const items = await deviceApi.getDevicesByHome(selected.home_id);
          const updated = items.find(item => item.id === selected.id);
          if (!updated) throw new Error('Device not found');
          setSelectedDeviceForControl((current: typeof selectedDeviceForControl) => current?.id === selected.id ? updated : current);
          setDevices(current => current.map(item => item.id === selected.id ? updated : item));
        }} />}

    </div>
    {lockScreen}
  </>);
}

export default App;
