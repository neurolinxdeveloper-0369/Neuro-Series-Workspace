import { validateSchedule } from '../server/src/modules/routines/schedule';
import { getControllableRelayChannels } from '../server/src/config/device-models';
import { scheduleEditorPayload, scheduleTimeInputValue } from './utils/scheduleEditor';
import { nextScheduleActionLabel } from './utils/schedulePreview';
import { ScheduleTimeFields } from './components/ScheduleTimeFields';
import { RoutineActionPicker } from './components/RoutineActionPicker';
import { matchesRoutineDraftAction, updateRoutineDraftAction } from './utils/routineDraftActions';
import { FormDialog } from './components/FormDialog';
import { Modal } from './components/Modal';
import { RoutinesScreen } from './components/RoutinesScreen';
import { SceneRunResults, SceneRetryReview } from './components/SceneRunResults';
import { SceneRunController, sceneRunFailure } from './utils/sceneRunController';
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
import { sessionStore, type SessionSnapshot } from './services/sessionStore';
import { DeviceManagement } from './components/DeviceManagement';
import { HomeManagementScreen } from './components/HomeManagementScreen';
import { ApiError } from './services/api';
import { HomeRequestScope, type HomeResource } from './utils/homeRequestScope';
import { isDeviceOnline, mergeDeviceTelemetry, mergeDeviceSnapshot } from './utils/deviceFreshness';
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
import { pendingHomeInvitation, startHomeInvitationHandoff, clearPendingHomeInvitation } from './services/homeInvitationHandoff';
import { InviteMemberModal } from './components/InviteMemberModal';
import { AddDeviceScreen, getRoomEmoji } from './components/AddDeviceScreen';
import { NeuroLoader } from './components/NeuroLoader';
import { AiAssistantModal } from './components/AiAssistantModal';
import { getAssetUrl } from './utils/assets';
import { authStorage, authApi } from './services/auth';
import { homeApi, homeStorage, type Home as UserHome, type Room } from './services/home';
import { deviceApi, type Device, type ManagedDevice } from './services/device';
import { DynamicDeviceLayout } from './components/DynamicDeviceLayout';
import { realtimeSocket } from './services/socket';
import { routineApi, type SmartRoutine, type RoutineAction, type SceneRunResult } from './services/routine';
import { formatIstTime, formatIstDate, formatIstDateTime } from './utils/time';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

type ResourceState = { loading: boolean; loaded: boolean; error: string };
const homeLoadState = (loading = false): Record<HomeResource, ResourceState> => ({
  rooms: { loading, loaded: false, error: '' }, devices: { loading, loaded: false, error: '' }, routines: { loading, loaded: false, error: '' },
});

export function App() {
  const session = useSessionLifecycle();
  const logoutMessage = session.token && session.logoutStatus
    ? session.logoutStatus.state === 'confirmed'
      ? 'Previous session signed out.'
      : session.logoutStatus.state === 'pending'
        ? 'Signing out your previous session…'
        : 'Previous server sign-out is unconfirmed; that session may remain usable until it expires.'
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
  const [isHomeManagementOpen, setIsHomeManagementOpen] = useState(false);
  const [scopeNotice, setScopeNotice] = useState('');

  // Home Properties State & Onboarding
  const [homes, setHomes] = useState<UserHome[]>([]);
  const [activeHome, setActiveHome] = useState<UserHome | null>(null);
  const canManageLocation = !!activeHome && activeHome.owner_id === accountId;
  const [rooms, setRooms] = useState<Room[]>([]);
  const [isSetupHomeOpen, setIsSetupHomeOpen] = useState(false);
  const [allowSetupHomeClose, setAllowSetupHomeClose] = useState(false);
  const setupOpen = useRef(isSetupHomeOpen), setupGeneration = useRef(0);
  if (setupOpen.current !== isSetupHomeOpen) { setupOpen.current = isSetupHomeOpen; setupGeneration.current++; }
  const setupRequestGeneration = setupGeneration.current;
  const [inviteCode, setInviteCode] = useState(pendingHomeInvitation);
  const initialInviteCode = useRef(inviteCode);
  const [isJoinOpen, setIsJoinOpen] = useState(Boolean(inviteCode));
  const invitationGeneration = useRef(0);
  const [invitationCheckpoint, setInvitationCheckpoint] = useState(0);
  useEffect(() => startHomeInvitationHandoff(code => {
    invitationGeneration.current++;
    setInvitationCheckpoint(invitationGeneration.current);
    initialInviteCode.current = code;
    setInviteCode(code); setIsJoinOpen(true);
    if (!authStorage.getToken()) setIsSignInOpen(true);
  }), []);
  const clearInvitation = () => {
    invitationGeneration.current++;
    setInvitationCheckpoint(invitationGeneration.current);
    setIsJoinOpen(false); setInviteCode(''); initialInviteCode.current = ''; clearPendingHomeInvitation();
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    const fragment = new URLSearchParams(url.hash.slice(1));
    if (fragment.has('invite')) { fragment.delete('invite'); url.hash = fragment.toString(); }
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  };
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
  const [createRoomError, setCreateRoomError] = useState('');
  const createRoomBusy = useRef<symbol | null>(null);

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
  const [routineDraftScheduleOffTime, setRoutineDraftScheduleOffTime] = useState<string>('');
  const [routineDraftOffEnabled, setRoutineDraftOffEnabled] = useState(false);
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
  const mainContent = useRef<HTMLElement>(null);
  useLayoutEffect(() => { mainContent.current?.scrollTo({ top: 0 }); }, [activeTab, activeHomeId]);
  const currentHomeId = useRef(activeHomeId);
  useLayoutEffect(() => { currentHomeId.current = activeHomeId; }, [activeHomeId]);
  const activeHomeRef = useRef<UserHome | null>(null);
  const homesRef = useRef(homes); homesRef.current = homes;
  const homeScope = useRef(new HomeRequestScope()).current;
  const sceneRunner = useRef(new SceneRunController()).current;
  const homesFetch = useRef(0);
  const notificationOpenRequest = useRef(0);
  const lockState = useRef(biometricLock.locked);
  useLayoutEffect(() => { lockState.current = biometricLock.locked; notificationOpenRequest.current++; }, [biometricLock.locked]);
  const currentTab = useRef(activeTab);
  useLayoutEffect(() => { currentTab.current = activeTab; }, [activeTab]);
  const deniedHomes = useRef(new Set<string>());
  const [loadState, setLoadState] = useState(() => homeLoadState());
  const homeCheckpoint = homeScope.checkpoint();
  const inCurrentHome = (checkpoint = homeCheckpoint) => authStorage.isCurrentSession(sessionIdentity) && homeScope.matches(checkpoint);
  const updateLoadState = (resource: HomeResource, updates: Partial<ResourceState>) => setLoadState(previous => ({ ...previous, [resource]: { ...previous[resource], ...updates } }));

  const activateHome = useCallback((home: UserHome | null) => {
    if (!authStorage.isCurrentSession(sessionIdentity)) return;
    notificationOpenRequest.current++;
    const changed = homeScope.select(home?.id ?? null);
    currentHomeId.current = home?.id;
    activeHomeRef.current = home;
    setActiveHome(home);
    if (home) homeStorage.setActiveHomeId(home.id); else homeStorage.clearActiveHomeId();
    if (!changed) return;
    routineDeleteBusy.current = null; routineSaveBusy.current = null; createRoomBusy.current = null;
    setIsDeletingRoutine(false); setRoutineExitReview(null); setRoutineDraftTouched(false);
    sceneRunner.cancel(); setSceneResult(null); setSceneRetry(null); setSceneRetryReview(false); setSceneUnconfirmed(false); setRoutineRunError('');
    roomSelectionHome.current = null;
    setRooms([]); setDevices([]); setRoutines([]); setSelectedDeviceForControl(null);
    setLoadState(homeLoadState(!!home));
    setActiveRoomTab('__initial__'); setDeviceRoomFilter('all'); setRoutineRoomFilter('all');
    setSearchQuery(''); setDeviceSearch(''); setDeviceStatusFilter('all'); setIsSearchOpen(false);
    setHistoryView(undefined); setRecoveryOpen(false); setIsAiAssistantOpen(false);
    setIsRoutineModalOpen(false); setEditingRoutine(null); setRunningRoutineId(null); setIsSavingRoutine(false);
    setIsCreateRoomOpen(false); setIsCreatingRoom(false); setNewRoomName('');
    setIsAddDeviceOpen(false); setIsCatalogOpen(false); setIsInviteMemberOpen(false); setIsSettingsOpen(false);
    setIsSetupHomeOpen(false);
  }, [sessionIdentity, homeScope, sceneRunner]);

  const readFailed = (resource: HomeResource, error: unknown, homeId: string) => {
    if (error instanceof ApiError && [403, 404].includes(error.status)) {
      homesFetch.current++;
      deniedHomes.current.add(homeId);
      homesRef.current = homesRef.current.filter(home => home.id !== homeId);
      setHomes(homesRef.current); activateHome(null);
      setScopeNotice('This home is no longer available to your account. Reloading your accessible homes.');
      void loadHomes(false);
      return;
    }
    updateLoadState(resource, { loading: false, error: `Could not refresh ${resource}. Check your connection and retry.` });
  };

  // Load rooms and devices for a given home
  const loadRooms = async (homeId: string) => {
    const request = homeScope.begin('rooms', homeId);
    if (!request || !authStorage.isCurrentSession(sessionIdentity)) return;
    updateLoadState('rooms', { loading: true, error: '' });
    try {
      const homeRooms = await homeApi.getRooms(homeId);
      if (authStorage.isCurrentSession(sessionIdentity) && homeScope.accepts(request)) {
        if (homeRooms.some(room => room.home_id !== homeId || typeof room.id !== 'string' || typeof room.name !== 'string')) throw new Error('Unexpected rooms response');
        const firstLoad = roomSelectionHome.current !== homeId;
        roomSelectionHome.current = homeId;
        setRooms(homeRooms);
        setActiveRoomTab(previous => !firstLoad && (previous === 'all' || homeRooms.some(room => room.id === previous))
          ? previous : 'all');
        setDeviceRoomFilter(previous => previous === 'all' || homeRooms.some(room => room.id === previous) ? previous : 'all');
        setRoutineRoomFilter(previous => previous === 'all' || homeRooms.some(room => room.id === previous) ? previous : 'all');
        updateLoadState('rooms', { loading: false, loaded: true, error: '' });
      }
    } catch (error) {
      if (authStorage.isCurrentSession(sessionIdentity) && homeScope.accepts(request)) readFailed('rooms', error, homeId);
    }
  };

  const loadDevices = useCallback(async (homeId: string) => {
    const request = homeScope.begin('devices', homeId);
    if (!request || !authStorage.isCurrentSession(sessionIdentity)) return;
    updateLoadState('devices', { loading: true, error: '' });
    try {
      const homeDevices = await deviceApi.getDevicesByHome(homeId);
      if (!authStorage.isCurrentSession(sessionIdentity) || !homeScope.accepts(request)) return;
      if (homeDevices.some((device: any) => device.home_id !== homeId || typeof device.id !== 'string')) throw new Error('Unexpected device response');
      const now = Date.now();
      const mapped = homeDevices.map((device: any) => ({ ...device, is_online: isDeviceOnline(device, now) }));
      setDevices(previous => mapped.map((snapshot: any) => mergeDeviceSnapshot(snapshot, previous.find(device => device.id === snapshot.id), now)));
      setSelectedDeviceForControl((previous: any) => {
        if (!previous) return previous;
        const snapshot = mapped.find(device => device.id === previous.id);
        return snapshot ? mergeDeviceSnapshot(snapshot, previous, now) : null;
      });
      updateLoadState('devices', { loading: false, loaded: true, error: '' });
    } catch (error) {
      if (authStorage.isCurrentSession(sessionIdentity) && homeScope.accepts(request)) readFailed('devices', error, homeId);
    }
  }, [sessionIdentity, homeScope]);

  const loadRoutines = async (homeId?: string) => {
    if (!homeId) return;
    const request = homeScope.begin('routines', homeId);
    if (!request || !authStorage.isCurrentSession(sessionIdentity)) return;
    if (activeHomeRef.current?.owner_id !== accountId) {
      setRoutines([]); updateLoadState('routines', { loading: false, loaded: true, error: '' }); return;
    }
    updateLoadState('routines', { loading: true, error: '' });
    try {
      const dbRoutines = await routineApi.getRoutines(homeId);
      if (authStorage.isCurrentSession(sessionIdentity) && homeScope.accepts(request)) {
        setRoutines(dbRoutines); updateLoadState('routines', { loading: false, loaded: true, error: '' });
      }
    } catch (error) {
      if (authStorage.isCurrentSession(sessionIdentity) && homeScope.accepts(request)) readFailed('routines', error, homeId);
    }
  };

  useEffect(() => {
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
        device && device.home_id === currentHomeId.current && (device.device_id === deviceId || device.id === deviceId) ? mergeDeviceTelemetry(device, incomingState) : device;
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
          if (dev.is_online && !isDeviceOnline(dev, now)) {
            changed = true;
            return { ...dev, is_online: false };
          }
          return dev;
        });
        return changed ? updated : prev;
      });

      setSelectedDeviceForControl((prev: any) => {
        if (prev?.is_online && !isDeviceOnline(prev, now)) return { ...prev, is_online: false };
        return prev;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  const loadHomes = useCallback(async (openSetupIfEmpty = false) => {
    if (!authStorage.isCurrentSession(sessionIdentity)) return;
    const token = authStorage.getToken();
    if (!token) return;
    const request = ++homesFetch.current;
    setIsInitializing(true);
    setHomesLoadFailed(false);
    try {
      const listedHomes = await homeApi.getHomes();
      if (!authStorage.isCurrentSession(sessionIdentity) || authStorage.getToken() !== token || request !== homesFetch.current) return;

      // A stale list must not reopen a home whose resource read just denied access.
      // AccountWorkspace remounts this quarantine for each new session.
      const userHomes = listedHomes.filter(home => !deniedHomes.current.has(home.id));
      homesRef.current = userHomes;
      setHomes(userHomes);
      const storedId = currentHomeId.current || homeStorage.getActiveHomeId();
      const active = userHomes.find(home => home.id === storedId) ?? userHomes[0] ?? null;
      activateHome(active);

      setAllowSetupHomeClose(false);
      setIsSetupHomeOpen(!active && openSetupIfEmpty);
    } catch {
      if (authStorage.isCurrentSession(sessionIdentity) && authStorage.getToken() === token && request === homesFetch.current) {
        setHomesLoadFailed(true);
      }
    } finally {
      if (authStorage.isCurrentSession(sessionIdentity) && authStorage.getToken() === token && request === homesFetch.current) setIsInitializing(false);
    }
  }, [sessionIdentity, activateHome]);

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
  const openSettings = () => { notificationOpenRequest.current++; setIsSettingsOpen(true); };
  const openAssistant = () => { notificationOpenRequest.current++; setIsAiAssistantOpen(true); };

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
    notificationOpenRequest.current++;
    if (!isSignedIn || !authStorage.isCurrentSession(sessionIdentity)) {
      setIsSignInOpen(true);
    } else {
      action?.();
    }
  };
  const handleManageAction = (action: () => void) => handleProtectedAction(() => {
    if (!activeHome) { setAllowSetupHomeClose(true); setIsSetupHomeOpen(true); return; }
    if (!canManageLocation) { setScopeNotice('Only the home owner can add or manage rooms, devices and routines.'); return; }
    action();
  });

  // Create Room: Saves directly to PostgreSQL via /homes/:homeId/rooms
  const handleCreateRoom = async (name: string) => {
    const trimmed = name.trim();
    const context = homeScope.checkpoint();
    if (!trimmed || isCreatingRoom || createRoomBusy.current || !context.homeId || !canManageLocation || !inCurrentHome(homeCheckpoint)) return;
    const work = Symbol('room creation'); createRoomBusy.current = work;
    setCreateRoomError('');
    setIsCreatingRoom(true);
    try {
      const created = await homeApi.createRoom(context.homeId, trimmed);
      if (!inCurrentHome(context)) return;
      homeScope.invalidate('rooms');
      setRooms(prev => [...prev.filter(room => room.id !== created.id), created]);
      roomSelectionHome.current = context.homeId;
      setActiveRoomTab(created.id);
      void loadRooms(context.homeId);
      setIsCreateRoomOpen(false);
      setNewRoomName('');
    } catch {
      if (inCurrentHome(context)) setCreateRoomError('Could not create this room. Check your access and connection, then retry.');
    } finally {
      if (createRoomBusy.current === work) { createRoomBusy.current = null; if (inCurrentHome(context)) setIsCreatingRoom(false); }
    }
  };

  const [routineEditError, setRoutineEditError] = useState('');
  const [isSavingRoutine, setIsSavingRoutine] = useState(false);
  const routineSaveBusy = useRef<symbol | null>(null);
  const [routineDraftTouched, setRoutineDraftTouched] = useState(false);
  const [routineExitReview, setRoutineExitReview] = useState<'discard' | 'delete' | null>(null);
  const routineDeleteBusy = useRef<symbol | null>(null);
  const [isDeletingRoutine, setIsDeletingRoutine] = useState(false);
  const requestCloseRoutine = () => {
    if (isSavingRoutine || routineSaveBusy.current || routineDeleteBusy.current) return;
    if (routineDraftTouched) setRoutineExitReview('discard');
    else setIsRoutineModalOpen(false);
  };
  const resumeRoutineEditing = () => {
    setRoutineExitReview(null);
    const checkpoint = homeScope.checkpoint();
    requestAnimationFrame(() => { if (inCurrentHome(checkpoint)) document.getElementById('routine-name')?.focus({ preventScroll: true }); });
  };

  const handleOpenCreateRoutine = (initialType: 'scene' | 'schedule' = 'scene') => {
    setRoutineDraftTouched(false); setRoutineExitReview(null);
    setEditingRoutine(null);
    setRoutineEditError('');
    setRoutineDraftName('');
    setRoutineDraftType(initialType);
    setRoutineDraftIcon(initialType === 'scene' ? 'sun' : 'clock');
    setRoutineDraftRoomId('all');
    setRoutineDraftScheduleTime('06:30');
    setRoutineDraftScheduleOffTime('');
    setRoutineDraftOffEnabled(false);
    setRoutineDraftRepeatDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setRoutineDraftActions([]);
    setIsRoutineModalOpen(true);
  };

  const handleOpenEditRoutine = (routine: SmartRoutine) => {
    setRoutineDraftTouched(false); setRoutineExitReview(null);
    const isSchedule = routine.type === 'schedule';
    setRoutineEditError('');
    setEditingRoutine(routine);
    setRoutineDraftName(routine.name);
    setRoutineDraftType(isSchedule ? 'schedule' : 'scene');
    setRoutineDraftIcon(routine.icon || (isSchedule ? 'clock' : 'sun'));
    setRoutineDraftRoomId(routine.roomId || 'all');
    setRoutineDraftScheduleTime(scheduleTimeInputValue(routine.scheduleTime));
    setRoutineDraftScheduleOffTime(scheduleTimeInputValue(routine.scheduleOffTime));
    setRoutineDraftOffEnabled(!!scheduleTimeInputValue(routine.scheduleOffTime));
    setRoutineDraftRepeatDays(routine.repeatDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setRoutineDraftActions(routine.actions ? [...routine.actions] : []);
    setIsRoutineModalOpen(true);
  };

  const handleSaveRoutine = async () => {
    const context = homeScope.checkpoint();
    if (isSavingRoutine || routineSaveBusy.current || routineDeleteBusy.current || !context.homeId || !canManageLocation || !inCurrentHome(homeCheckpoint)) return;
    setRoutineEditError('');
    if (!routineDraftActions.length) {
      setRoutineEditError('Choose at least one device action.');
      return;
    }
    if (routineDraftType === 'schedule' && routineDraftOffEnabled && !routineDraftScheduleOffTime.trim()) {
      setRoutineEditError('Choose an OFF time or turn off “Add an OFF time”.');
      return;
    }
    const scheduleError = validateSchedule({ type: routineDraftType, scheduleTime: routineDraftScheduleTime, scheduleOffTime: routineDraftScheduleOffTime, repeatDays: routineDraftRepeatDays });
    if (scheduleError) { setRoutineEditError(scheduleError); return; }
    const work = Symbol('routine save'); routineSaveBusy.current = work;
    setIsSavingRoutine(true);
    const isSchedule = routineDraftType === 'schedule';
    const finalName = routineDraftName.trim() || (isSchedule ? 'Timed Schedule' : 'Custom Scene');
    const finalIcon = routineDraftIcon || (isSchedule ? 'clock' : 'sun');
    const { scheduleTime: onTimeIst, scheduleOffTime: offTimeIst } = scheduleEditorPayload(routineDraftType, routineDraftScheduleTime, routineDraftScheduleOffTime);

    try {
      if (editingRoutine) {
        const saved = await routineApi.updateRoutine(editingRoutine.id, {
          name: finalName,
          type: routineDraftType,
          icon: finalIcon,
          roomId: routineDraftRoomId,
          scheduleTime: onTimeIst,
          scheduleOffTime: offTimeIst,
          repeatDays: isSchedule ? routineDraftRepeatDays : [],
          actions: routineDraftActions,
        });
        if (!inCurrentHome(context)) return;
        homeScope.invalidate('routines');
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
        }, context.homeId);
        if (!inCurrentHome(context)) return;
        homeScope.invalidate('routines');
        setRoutines(previous => [saved, ...previous]);
      }
      setIsRoutineModalOpen(false);
    } catch {
      if (inCurrentHome(context)) setRoutineEditError('Could not save this routine. Check your connection and try again.');
    } finally {
      if (routineSaveBusy.current === work) { routineSaveBusy.current = null; if (inCurrentHome(context)) setIsSavingRoutine(false); }
    }
  };

  const handleDeleteRoutine = async (id: string) => {
    const context = homeScope.checkpoint();
    if (!context.homeId || !canManageLocation || isSavingRoutine || routineSaveBusy.current || routineDeleteBusy.current || !inCurrentHome(homeCheckpoint)) return;
    const work = Symbol('routine deletion');
    routineDeleteBusy.current = work; setIsDeletingRoutine(true); setRoutineEditError('');
    try {
      if (!await routineApi.deleteRoutine(id)) throw new Error('Could not delete this routine');
      if (!inCurrentHome(context)) return;
      homeScope.invalidate('routines');
      setRoutines(previous => previous.filter(item => item.id !== id));
      setIsRoutineModalOpen(false);
      setRoutineExitReview(null);
    } catch {
      if (inCurrentHome(context)) setRoutineEditError('Could not delete this routine. Check your connection and try again.');
    } finally {
      if (routineDeleteBusy.current === work) {
        routineDeleteBusy.current = null;
        if (inCurrentHome(context)) setIsDeletingRoutine(false);
      }
    }
  };

  const handleToggleRoutineActive = async (routine: SmartRoutine) => {
    const context = homeScope.checkpoint();
    if (!context.homeId || !canManageLocation) return;
    const nextActive = routine.isActive === false ? true : false;
    setRoutineRunError('');
    try {
      const updated = await routineApi.updateRoutine(routine.id, { isActive: nextActive });
      if (!inCurrentHome(context)) return;
      homeScope.invalidate('routines');
      setRoutines(previous => previous.map(item => item.id === updated.id ? updated : item));
    } catch {
      if (inCurrentHome(context)) setRoutineRunError('Could not update this routine. Check your connection and try again.');
    }
  };

  const [routineRunError, setRoutineRunError] = useState('');
  const [sceneResult, setSceneResult] = useState<{ sceneName: string; sceneId: string; homeId: string; result: SceneRunResult } | null>(null);
  const [sceneRetry, setSceneRetry] = useState<SmartRoutine | null>(null);
  const [sceneUnconfirmed, setSceneUnconfirmed] = useState(false);
  const [sceneRetryReview, setSceneRetryReview] = useState(false);
  const handleRunRoutine = async (routine: SmartRoutine): Promise<SceneRunResult | null> => {
    const context = homeCheckpoint;
    if (!context.homeId || !canManageLocation || !inCurrentHome(context) || sceneRunner.busy) return null;
    const currentRoutine = routines.find(item => item.id === routine.id);
    if (!currentRoutine) { setRoutineRunError('This scene is no longer in the active home. Refresh your routines.'); return null; }
    if (currentRoutine.type !== 'scene') { setRoutineRunError('Schedules run only at their assigned ON/OFF times. Use the toggle to enable or pause them.'); return null; }
    setRoutineRunError('');
    setSceneRetry(null); setSceneResult(null); setSceneUnconfirmed(false); setSceneRetryReview(false);
    setRunningRoutineId(currentRoutine.id);
    try {
      const result = await sceneRunner.run({ homeId: context.homeId, sceneId: currentRoutine.id }, {
        isCurrent: () => inCurrentHome(context), createRequestId: () => crypto.randomUUID(),
        send: requestId => routineApi.runRoutine(currentRoutine.id, requestId),
      });
      if (!result || !inCurrentHome(context)) return null;
      setSceneResult({ sceneName: currentRoutine.name, sceneId: currentRoutine.id, homeId: context.homeId, result });
      setIsAiAssistantOpen(false);
      return result;
    } catch (error) {
      if (inCurrentHome(context)) {
        setRoutineRunError(sceneRunFailure(error));
        if (sceneRunner.hasPending({ homeId: context.homeId, sceneId: currentRoutine.id })) setSceneRetry(currentRoutine);
        setSceneUnconfirmed(error instanceof ApiError && error.code === 'SCENE_RUN_UNCONFIRMED');
      }
      return null;
    } finally {
      if (inCurrentHome(context)) setRunningRoutineId(null);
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
    <div className="relative min-w-0 max-w-[170px] sm:max-w-xs" data-dropdown>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setIsHomeDropdownOpen(!isHomeDropdownOpen);
          setIsPlusMenuOpen(false);
          setIsDotsMenuOpen(false);
        }}
        className="h-10 sm:h-11 w-full min-w-0 px-4 sm:px-5 rounded-full bg-white/90 hover:bg-white text-slate-900 font-bold text-sm sm:text-base font-sans flex items-center gap-2 transition-all shadow-sm border border-white/80 cursor-pointer"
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
            My homes
          </div>
          <div className="max-h-52 overflow-y-auto space-y-1">
            {homes.map((h) => {
              const isSelected = activeHome?.id === h.id;
              return (
                <button
                  key={h.id}
                  onClick={() => {
                    setScopeNotice(''); activateHome(h);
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
              notificationOpenRequest.current++;
              setIsHomeDropdownOpen(false);
              setAllowSetupHomeClose(true);
              setIsSetupHomeOpen(true);
            }}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-2xl text-left text-xs sm:text-sm font-bold text-[#0284c7] hover:bg-sky-50 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={2.4} />
            <span>+ Add another home</span>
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
            openAssistant();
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
                  handleManageAction(() => { setCreateRoomError(''); setIsCreateRoomOpen(true); });
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <FolderPlus className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Add Room</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleManageAction(() => setIsAddDeviceOpen(true));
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
                  handleManageAction(() => handleOpenCreateRoutine('scene'));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-500" strokeWidth={2.3} />
                <span>Add Scene</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleManageAction(() => handleOpenCreateRoutine('schedule'));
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
                  handleManageAction(() => setIsAddDeviceOpen(true));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Add Device</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleManageAction(() => { setCreateRoomError(''); setIsCreateRoomOpen(true); });
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <FolderPlus className="w-4 h-4 text-[#0284c7]" strokeWidth={2.3} />
                <span>Add Room</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleManageAction(() => handleOpenCreateRoutine('scene'));
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-500" strokeWidth={2.3} />
                <span>Add Routine</span>
              </button>

              <button
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  handleManageAction(() => setIsInviteMemberOpen(true));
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
                  onClick={() => setActiveRoomTab(room.id)}
                  className={`transition-all cursor-pointer pb-0.5 relative ${
                    activeRoomTab === room.id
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
    const roomId = activeRoomTab === 'all' ? null : rooms.find(room => room.id === activeRoomTab)?.id ?? '__missing__';
    return <QuickControls key={(activeHome?.id || '') + ':' + homeCheckpoint.generation + ':' + (roomId ?? 'all')} devices={devices} roomId={roomId}
      roomName={activeRoomTab === 'all' ? 'all rooms' : rooms.find(room => room.id === activeRoomTab)?.name || 'selected room'} routines={routines}
      onSeeAll={() => setActiveTab('routines')} onRunScene={handleRunRoutine} runningId={runningRoutineId} canRunScenes={canManageLocation} />;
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
    <HomeDeviceCard key={dev.id} device={dev} roomName={roomLabel} list={deviceView === 'list'} onOpen={() => { notificationOpenRequest.current++; setSelectedDeviceForControl(dev); }} />
  );

  const homeUpdated = (home: UserHome) => {
    if (!authStorage.isCurrentSession(sessionIdentity)) return;
    homesFetch.current++; setIsInitializing(false);
    const next = homesRef.current.map(item => item.id === home.id ? home : item);
    homesRef.current = next; setHomes(next);
    if (currentHomeId.current === home.id) activateHome(home);
  };
  const homeDeleted = (id: string) => {
    if (!authStorage.isCurrentSession(sessionIdentity)) return;
    homesFetch.current++; setIsInitializing(false);
    const next = homesRef.current.filter(home => home.id !== id);
    homesRef.current = next; setHomes(next);
    if (currentHomeId.current === id) activateHome(next[0] || null);
  };
  const deviceUpdated = (device: ManagedDevice) => {
    if (!authStorage.isCurrentSession(sessionIdentity) || device.home_id !== currentHomeId.current) return;
    homeScope.invalidate('devices'); updateLoadState('devices', { loading: false });
    setDevices(previous => previous.map(item => item.id === device.id ? { ...item, ...device } : item));
    setSelectedDeviceForControl((previous: any) => previous?.id === device.id ? { ...previous, ...device } : previous);
    void loadDevices(device.home_id);
  };
  const deviceDeleted = (id: string) => {
    if (!authStorage.isCurrentSession(sessionIdentity)) return;
    homeScope.invalidate('devices'); homeScope.invalidate('routines'); updateLoadState('devices', { loading: false });
    setDevices(previous => previous.filter(device => device.id !== id && device.device_id !== id));
    setSelectedDeviceForControl((previous: any) => previous?.id === id || previous?.device_id === id ? null : previous);
    if (selectedDeviceForControl?.id === id || selectedDeviceForControl?.device_id === id) {
      setHistoryView(undefined); setRecoveryOpen(false);
    }
    if (currentHomeId.current) { void loadDevices(currentHomeId.current); void loadRoutines(currentHomeId.current); }
  };

  const openNotificationDevice = async ({ homeId, deviceId }: { homeId: string; deviceId: string }) => {
    if (!inCurrentHome(homeCheckpoint) || biometricLock.locked) return;
    const targetHome = homesRef.current.find(home => home.id === homeId);
    if (!targetHome) { setScopeNotice('This home is no longer available to your account.'); return; }
    setShowNotifications(false); setHistoryView(undefined); setRecoveryOpen(false);
    if (currentHomeId.current !== homeId) activateHome(targetHome);
    const request = homeScope.checkpoint();
    const generation = ++notificationOpenRequest.current;
    const current = () => generation === notificationOpenRequest.current && inCurrentHome(request) && !lockState.current && currentTab.current === 'devices';
    setActiveTab('devices'); setDeviceRoomFilter('all'); setDeviceStatusFilter('all'); setDeviceSearch('');
    try {
      const listed = await deviceApi.getDevicesByHome(homeId);
      if (!current()) return;
      const found = listed.find(device => device.home_id === homeId && (device.id === deviceId || device.device_id === deviceId));
      if (found) setSelectedDeviceForControl(found);
      else setScopeNotice('This device is no longer available in the selected home.');
    } catch {
      if (current()) setScopeNotice('Could not open the device. Check your connection and try again.');
    }
  };

  const canGoBack = Boolean(sceneRetryReview || sceneResult || helpTopic || showNotifications || historyView || recoveryOpen || isSignInOpen ||
    isHomeManagementOpen || isSettingsOpen || isSetupHomeOpen || isJoinOpen || isInviteMemberOpen || isAddDeviceOpen || isCatalogOpen ||
    isAiAssistantOpen || isRoutineModalOpen || isCreateRoomOpen || selectedDeviceForControl || isSearchOpen ||
    isHomeDropdownOpen || isPlusMenuOpen || isDotsMenuOpen || activeTab !== 'home');
  const goBack = () => {
    if (biometricLock.locked) return false;
    notificationOpenRequest.current++;
    if (sceneRetryReview) setSceneRetryReview(false);
    else if (sceneResult) setSceneResult(null);
    else if (helpTopic) setHelpTopic(undefined);
    else if (isHomeManagementOpen) setIsHomeManagementOpen(false);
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
      clearInvitation();
    }
    else if (isSetupHomeOpen) {
      if (allowSetupHomeClose) setIsSetupHomeOpen(false);
      else return false;
    } else if (isSettingsOpen) setIsSettingsOpen(false);
    else if (routineExitReview) { if (!routineDeleteBusy.current) resumeRoutineEditing(); }
    else if (isRoutineModalOpen) requestCloseRoutine();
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
  const homeDataReady = loadState.rooms.loaded && loadState.devices.loaded;
  const canShowHomeData = !isSignedIn || !!activeHome && homeDataReady;
  const visibleResources: HomeResource[] = activeTab === 'routines' ? ['routines'] : ['rooms', 'devices'];

  const handleSignOut = () => { biometricLock.resetUnlock(); void authApi.logout(); };
  const primaryViewObscured = Boolean(selectedDeviceForControl || isSignInOpen || isAddDeviceOpen || isCatalogOpen);
  const lockScreen = biometricLock.locked ? <LockedScreen lock={biometricLock} onSignOut={() => { biometricLock.resetForAccountRecovery(); handleSignOut(); }} /> : null;

  return (<>
    <div inert={biometricLock.locked} aria-hidden={biometricLock.locked || undefined}
      data-active-tab={activeTab} style={{ visibility: biometricLock.locked ? 'hidden' : undefined }} className="app-screen fixed inset-0 overflow-hidden font-sans">
      {isRefreshing && <div role="status" className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-inset-top)+0.5rem)] z-[100] mx-auto w-fit rounded-full border border-sky-200 bg-white px-4 py-2 text-sm font-semibold text-sky-800 shadow-sm">Refreshing...</div>}

      {/* 3. Unified Responsive Header: Only shown on Home tab */}
      {isSignedIn && (activeTab === 'home' || activeTab === 'menu' || activeTab === 'explore') ? (
        /* Logged-In Header: Row 1 = Quick Actions & Home Switcher; Row 2 = Search & Room Tabs */
        <header inert={primaryViewObscured} aria-hidden={primaryViewObscured || undefined} className="app-top-header fixed top-4 sm:top-5 inset-x-0 z-30 flex flex-col pointer-events-none px-4 sm:px-6 md:px-8">
          {/* Row 1: Quick Actions & Home Selector */}
          <div className="w-full flex items-center justify-between gap-2">
            {/* Top-Left: QR Code Button + Home Selector Dropdown */}
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 pointer-events-auto select-none">
            {/* QR Code Icon Button */}
            {canManageLocation && <button
              onClick={() => setIsInviteMemberOpen(true)}
              className="w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-full bg-white/90 hover:bg-white text-slate-800 flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 shadow-sm border border-white/80 cursor-pointer"
              aria-label="Share home"
            >
              <QrCode className="w-5 h-5 text-slate-800" strokeWidth={2.3} />
            </button>}

            {/* Home Selector Dropdown Capsule */}
            {renderHomeSelectorDropdown()}
          </div>

          {/* Top-Right: Plus and Three-Dots Action Capsules */}
          <div className="flex shrink-0 items-center pointer-events-auto select-none gap-2">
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
                      openSettings();
                    }}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal className="w-4 h-4 text-slate-600" strokeWidth={2.2} />
                    <span>Home settings</span>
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
        <header inert={primaryViewObscured} aria-hidden={primaryViewObscured || undefined} className="app-top-header fixed top-4 sm:top-5 inset-x-0 z-30 flex items-center justify-between px-4 sm:px-6 md:px-8 pointer-events-none">
          <div className="flex items-center pointer-events-auto select-none">
            {renderHomeSelectorDropdown()}
          </div>
          <div className="flex items-center pointer-events-auto select-none">
            {renderContextualPlusDropdown()}
          </div>
        </header>
      ) : (
        /* Default Header for Guests (Not Signed In) */
        <header inert={primaryViewObscured} aria-hidden={primaryViewObscured || undefined} className="app-top-header fixed top-4 sm:top-5 inset-x-0 z-30 flex items-center justify-between px-4 sm:px-6 md:px-8 pointer-events-none">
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
      <main inert={primaryViewObscured} aria-hidden={primaryViewObscured || undefined} ref={mainContent} className={`explore-slider-wrapper ${activeTab === 'explore' ? 'explore-page-content' : activeTab === 'menu' ? 'menu-page-content' : activeTab === 'routines' ? 'routines-page-content' : ''} ${isSignedIn && activeTab === 'home' ? 'top-header-2rows' : 'top-header-1row'} fixed inset-x-0 top-[7.5rem] sm:top-32 bottom-20 sm:bottom-6 overflow-y-auto overflow-x-hidden flex flex-col items-center justify-start z-20 px-4 sm:px-6 sm:pl-24 pb-8 space-y-3.5`}>
        {isSignedIn && homesLoadFailed && (
          <div role="alert" className="pointer-events-auto w-full max-w-lg rounded-2xl bg-white p-4 text-sm text-slate-800 shadow-sm">
            <p>Could not load your homes. Check your connection and try again.</p>
            <button type="button" onClick={() => void loadHomes()} className="mt-2 min-h-11 rounded-xl bg-sky-700 px-4 font-semibold text-white">Retry loading homes</button>
          </div>
        )}

        {scopeNotice && <div role="status" className="w-full max-w-lg rounded-2xl border border-sky-200 bg-white p-4 text-sm text-slate-800"><p>{scopeNotice}</p><button type="button" onClick={() => setScopeNotice('')} className="mt-2 min-h-10 font-semibold text-sky-700">Dismiss notice</button></div>}
        {routineRunError && canManageLocation && <div role="alert" className="w-full max-w-lg rounded-xl bg-rose-50 p-3 text-sm text-rose-800"><p>{routineRunError}</p>{sceneRetry && <button type="button" disabled={!!runningRoutineId} onClick={() => { if (sceneUnconfirmed) setSceneRetryReview(true); else void handleRunRoutine(sceneRetry); }} className="mt-2 min-h-11 rounded-xl bg-white px-3 font-semibold disabled:opacity-50">{sceneUnconfirmed ? 'Review before a new run' : 'Retry this scene request'}</button>}<button type="button" className="ml-2 min-h-11 font-semibold" onClick={() => { setRoutineRunError(''); setSceneRetry(null); }}>Dismiss</button></div>}
        {isSignedIn && activeHome && ['home', 'devices', 'routines'].includes(activeTab) && visibleResources.map(resource =>
          loadState[resource].error ? <div key={resource} role="alert" className="w-full max-w-lg rounded-2xl border border-amber-200 bg-white p-4 text-sm text-slate-800">
            <p>{loadState[resource].error}</p>{loadState[resource].loaded && <p className="mt-1 text-xs text-slate-500">Showing the last successful snapshot; readings may be out of date.</p>}
            <button type="button" className="mt-2 min-h-11 font-semibold text-sky-700" onClick={() => { if (resource === 'rooms') void loadRooms(activeHome.id); else if (resource === 'devices') void loadDevices(activeHome.id); else void loadRoutines(activeHome.id); }}>Retry {resource}</button>
          </div> : loadState[resource].loading && !loadState[resource].loaded ? <p key={resource} role="status" className="w-full max-w-lg rounded-2xl bg-white p-4 text-sm text-slate-600">Loading {resource}…</p> : null)}
        {isSignedIn && !activeHome && !isInitializing && !homesLoadFailed && ['home', 'devices'].includes(activeTab) && <section className="w-full max-w-lg rounded-3xl bg-white p-6 text-center shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">No homes yet</h1><p className="mt-2 text-sm text-slate-600">Create a home or join one shared with you.</p>
          <div className="mt-4 flex justify-center gap-3"><button type="button" onClick={() => { setAllowSetupHomeClose(true); setIsSetupHomeOpen(true); }} className="min-h-11 rounded-xl bg-sky-700 px-4 font-semibold text-white">Create home</button><button type="button" onClick={() => setIsJoinOpen(true)} className="min-h-11 rounded-xl bg-sky-50 px-4 font-semibold text-sky-800">Join home</button></div>
        </section>}

        {!isSignedIn && ['home', 'devices'].includes(activeTab) && <section className="w-full max-w-lg shrink-0 rounded-3xl border border-white bg-white/90 p-6 shadow-sm">
          <h1 className="text-2xl font-extrabold text-slate-900">Welcome to Neuro Touch</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">Sign in to see your homes and control your devices.</p>
          <button type="button" onClick={() => setIsSignInOpen(true)} className="mt-5 min-h-12 w-full rounded-full bg-sky-700 px-4 font-bold text-white">Sign in to control your home</button>
          <button type="button" onClick={() => setActiveTab('explore')} className="mt-3 min-h-11 w-full font-semibold text-sky-800">Browse Explore · view only</button>
        </section>}

        {activeTab === 'home' && isSignedIn && canShowHomeData && (
          <>
            {isSignedIn && activeRoomTab === 'all' ? (
              <SmartHomeOverview rooms={rooms} devices={devices} homeName={activeHome?.name || 'Home'}
                onAddDevice={canManageLocation ? () => handleManageAction(() => setIsAddDeviceOpen(true)) : undefined}
                onOpenDevices={() => {
                  setDeviceRoomFilter('all');
                  setDeviceStatusFilter('all');
                  setDeviceSearch('');
                  setActiveTab('devices');
                }}
                onExplore={() => setIsCatalogOpen(true)}
                onAssistant={canManageLocation ? openAssistant : undefined} />
            ) : (<>
            {/* Real-time Clock View & User Details */}
            {(!isSignedIn || rooms.length === 0) && renderRealTimeHeader()}

            {isSignedIn && rooms.length > 0 && (
              <div className="grid w-full max-w-sm shrink-0 gap-3 sm:max-w-md md:max-w-2xl lg:max-w-5xl lg:grid-cols-2">
                {rooms.filter(room => room.id === activeRoomTab).map(room => (
                  <RoomOverviewCard key={room.id} room={room} devices={devices} onOpen={() => {
                    setActiveRoomTab(room.id);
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

            </>)}
            {isSignedIn && devices.length > 0 && <div className="w-full max-w-sm shrink-0 sm:max-w-md md:max-w-2xl lg:max-w-5xl">{renderQuickControls()}</div>}
            {/* When NO devices exist in home, show the Quick Devices onboarding card */}
            {devices.length === 0 && isSignedIn && !canManageLocation ? <p className="w-full max-w-lg rounded-3xl bg-white p-5 text-sm text-slate-600">No devices are shared with you in this home. Ask the owner to add devices or update your access.</p> : devices.length === 0 ? activeRoomTab === 'all' ? null : (
              <QuickDevicesCard
                isLoggedIn={isSignedIn}
                onAddDevice={() => handleManageAction(() => setIsAddDeviceOpen(true))}
                onExplore={() => setIsCatalogOpen(true)}
              />
            ) : (
              /* Connected Devices View: No Explore banner or Quick card once devices exist */
              (() => {
                const filtered = devices
                  .filter(d => activeRoomTab === 'all' || activeRoomTab === d.room_id)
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
                            <p className="text-sm font-semibold text-slate-700">No devices in {rooms.find(room => room.id === activeRoomTab)?.name || 'this room'}</p>
                            <p className="text-xs text-slate-400 mt-1">Assign devices to this room or add a new device</p>
                            <button
                              onClick={() => handleManageAction(() => setIsAddDeviceOpen(true))}
                              className="mt-3.5 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold bg-[#0284c7] text-white hover:bg-sky-600 transition-colors shadow-xs cursor-pointer"
                            >
                              + Add device
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className={deviceView === 'list' ? 'grid grid-cols-1 gap-3' : 'kiosk-device-grid grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3.5'}>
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
          </>
        )}

        {activeTab === 'devices' && isSignedIn && canShowHomeData && (
          <>
            <DevicesToolbar rooms={rooms} room={deviceRoomFilter} onRoom={setDeviceRoomFilter}
              search={deviceSearch} onSearch={setDeviceSearch} status={deviceStatusFilter} onStatus={setDeviceStatusFilter}
              view={deviceView} onView={setDeviceView} />

            {devices.length === 0 && isSignedIn && !canManageLocation ? <p className="w-full max-w-lg rounded-3xl bg-white p-5 text-sm text-slate-600">No devices are shared with you in this home. Ask the owner to update your access.</p> : devices.length === 0 ? (
              <QuickDevicesCard
                isLoggedIn={isSignedIn}
                onAddDevice={() => handleManageAction(() => setIsAddDeviceOpen(true))}
                onExplore={() => handleProtectedAction(() => setActiveTab('explore'))}
              />
            ) : (
              (() => {
                const filtered = devices
                  .filter(d => deviceStatusFilter === 'all' || (deviceStatusFilter === 'online' ? d.is_online === true : !d.is_online))
                  .filter(d => deviceRoomFilter === 'all' || deviceRoomFilter === d.room_id)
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
                              onClick={() => { setDeviceSearch(''); setDeviceStatusFilter('all'); setDeviceRoomFilter('all'); }}
                              className="mt-2 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold bg-[#0284c7] text-white hover:bg-sky-600 transition-colors cursor-pointer"
                            >
                              Clear filters
                            </button>
                          </>
                        ) : (
                          <>
                            <p className="text-sm font-semibold text-slate-700">No devices in {rooms.find(room => room.id === deviceRoomFilter)?.name || 'this room'}</p>
                            <p className="text-xs text-slate-400 mt-1">Assign devices to this room or add a new device</p>
                            <button
                              onClick={() => handleManageAction(() => setIsAddDeviceOpen(true))}
                              className="mt-3.5 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold bg-[#0284c7] text-white hover:bg-sky-600 transition-colors shadow-xs cursor-pointer"
                            >
                              + Add device
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className={deviceView === 'list' ? 'grid grid-cols-1 gap-3' : 'kiosk-device-grid grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3.5'}>
                        {filtered.map((dev) => {
                          const devRoom = rooms.find(r => r.id === dev.room_id);
                          const roomLabel = devRoom ? devRoom.name : 'Unassigned';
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

        {activeTab === 'explore' && <>{!isSignedIn && <p className="w-full max-w-3xl rounded-xl bg-white p-3 text-sm text-slate-600">Browse only. Sign in to create routines or control a home.</p>}<ExploreScreen onBrowseDevices={() => setIsCatalogOpen(true)} /></>}

        {activeTab === 'routines' && activeHome && !canManageLocation && <p className="w-full max-w-lg rounded-3xl bg-white p-5 text-sm text-slate-600">Routines are managed by the home owner.</p>}
        {activeTab === 'routines' && activeHome && canManageLocation && loadState.routines.loaded && <>
          <RoutinesScreen key={activeHome.id + ':' + homeCheckpoint.generation} routines={routines} rooms={rooms} roomFilter={routineRoomFilter} onRoomFilter={setRoutineRoomFilter}
            canManage={canManageLocation} runningId={runningRoutineId} onCreate={() => handleOpenCreateRoutine('scene')}
            onEdit={handleOpenEditRoutine} onToggle={handleToggleRoutineActive} onRun={async routine => { await handleRunRoutine(routine); }}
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
            onAssistant={isSignedIn && canManageLocation ? openAssistant : undefined}
            onJoin={() => {
              setIsJoinOpen(true);
              if (!isSignedIn) setIsSignInOpen(true);
            }}
            onSettings={openSettings}
            onHomeManagement={() => handleProtectedAction(() => { if (homesLoadFailed) { setScopeNotice('Reload your homes before opening Home Management.'); void loadHomes(false); } else setIsHomeManagementOpen(true); })}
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
      <nav inert={primaryViewObscured} aria-hidden={primaryViewObscured || undefined}
        aria-label="Main navigation"
        className="nav-bar-responsive fixed z-40 transition-all duration-300 rounded-full flex flex-row sm:flex-col items-center justify-between sm:justify-center"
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
                  notificationOpenRequest.current++;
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
      {isInitializing && <NeuroLoader message="Syncing Smart Workspace..." onRetry={() => { void loadHomes(); }} onCancel={() => {
        homesFetch.current++;
        (['rooms', 'devices', 'routines'] as const).forEach(resource => {
          homeScope.invalidate(resource);
          updateLoadState(resource, { loading: false, error: 'Loading stopped. Retry to refresh this home’s ' + resource + '.' });
        });
        setIsInitializing(false); setHomesLoadFailed(true);
      }} />}

      {/* 8. Full-Screen Neuro Touch Account Authentication */}
      <SignInScreen
        onHelp={setHelpTopic}
        invitationCode={inviteCode}
        sessionEnded={!session.token && ['expired', 'invalid'].includes(session.endedReason || '')}
        isOpen={isSignInOpen}
        onClose={() => setIsSignInOpen(false)}
      />

      {/* 9. Full-Screen Neuro Touch Settings */}
      <SettingsScreen
        home={activeHome}
        canManageHome={canManageLocation}
        key={activeHomeId || 'no-home'}
        onHomeSaved={updated => { if (inCurrentHome(homeCheckpoint)) homeUpdated(updated); }}
        lock={biometricLock}
        notifications={notifications}
        onNotifications={() => setShowNotifications(true)}
        isOpen={isSettingsOpen && !biometricLock.locked}
        onClose={() => setIsSettingsOpen(false)}
        isSignedIn={isSignedIn}
        currentUser={currentUser}
        onSignOut={handleSignOut}
        onAccountDeleted={expectedIdentity => {
          if (!authStorage.isCurrentSession(expectedIdentity)) return;
          biometricLock.resetUnlock();
          sessionStore.clearSession('signed-out', expectedIdentity);
          setIsSettingsOpen(false);
        }}
        onOpenSignIn={() => {
          setIsSettingsOpen(false);
          setIsSignInOpen(true);
        }}
      />

      {isHomeManagementOpen && isSignedIn && accountId && !biometricLock.locked && <HomeManagementScreen
        homes={homes} initialHomeId={activeHomeId} currentUserId={accountId}
        onClose={() => setIsHomeManagementOpen(false)} onHomeUpdated={homeUpdated} onHomeDeleted={homeDeleted}
        onDeviceUpdated={deviceUpdated} onDeviceDeleted={deviceDeleted}
        onRoomsChanged={id => {
          if (!inCurrentHome(homeCheckpoint) || id !== currentHomeId.current) return;
          homeScope.invalidate('rooms'); homeScope.invalidate('devices'); homeScope.invalidate('routines');
          void loadRooms(id); void loadDevices(id); void loadRoutines(id);
        }}
        onCreateHome={() => { setIsHomeManagementOpen(false); setAllowSetupHomeClose(true); setIsSetupHomeOpen(true); }}
        onOpenHome={id => { const home = homesRef.current.find(item => item.id === id); if (home) { activateHome(home); setActiveTab('home'); setIsHomeManagementOpen(false); } }} />}

      {/* 10. Dedicated Setup Your Home Onboarding Screen */}
      <SetupHomeScreen
        onCheckHomes={() => { void loadHomes(); }}
        isOpen={isSetupHomeOpen}
        allowClose={allowSetupHomeClose}
        onClose={() => setIsSetupHomeOpen(false)}
        onSuccess={(createdHome) => {
          if (!inCurrentHome(homeCheckpoint) || !setupOpen.current || setupGeneration.current !== setupRequestGeneration) return;
          homesFetch.current++;
          setActiveTab('home');
          setHomesLoadFailed(false);
          const next = [...homesRef.current.filter(home => home.id !== createdHome.id), createdHome];
          homesRef.current = next; setHomes(next); activateHome(createdHome);
          setIsSetupHomeOpen(false);
        }}
      />

      {isInviteMemberOpen && activeHome && canManageLocation && (
        <InviteMemberModal key={activeHome.id} home={activeHome} rooms={rooms} devices={devices}
          onJoinHome={() => { setIsInviteMemberOpen(false); clearInvitation(); setIsJoinOpen(true); }}
          onClose={() => setIsInviteMemberOpen(false)} />
      )}
      {isJoinOpen && isSignedIn && !isInitializing && (
        <JoinHomeDialog
          key={sessionIdentity + ':' + invitationCheckpoint + ':' + (inviteCode || 'manual')}
          initialCode={inviteCode}
          onClose={clearInvitation}
          onJoined={async id => {
            const token = authStorage.getToken();
            if (!token || invitationGeneration.current !== invitationCheckpoint) throw new Error('Open the current invitation to continue.');
            const userHomes = await homeApi.getHomes();
            if (authStorage.getToken() !== token || invitationGeneration.current !== invitationCheckpoint || !inCurrentHome(homeCheckpoint)) throw new Error('Home joined. Refresh your home list to continue.');
            const joinedHome = userHomes.find(home => home.id === id);
            if (!joinedHome) throw new Error('Home joined. Refresh the home list to continue.');
            deniedHomes.current.delete(id);
            homesFetch.current++;
            const accessibleHomes = userHomes.filter(home => !deniedHomes.current.has(home.id));
            homesRef.current = accessibleHomes;
            setHomes(accessibleHomes);
            activateHome(joinedHome);
            setHomesLoadFailed(false);
            setIsSetupHomeOpen(false);
            homeStorage.setActiveHomeId(id);
            clearInvitation();
            setActiveTab('home');
          }}
        />
      )}

      {/* 13. Add Device Screen Flow */}
      <AddDeviceScreen
        onOpenDevice={device => {
          if (!inCurrentHome(homeCheckpoint) || device.home_id !== currentHomeId.current) return;
          setSelectedDeviceForControl(devices.find(current => current.id === device.id) || device);
        }}
        refreshRevision={refreshRevision}
        isOpen={isAddDeviceOpen || isCatalogOpen}
        catalogOnly={isCatalogOpen}
        onClose={() => { setIsAddDeviceOpen(false); setIsCatalogOpen(false); }}
        homeId={activeHome?.id || null}
        activeHome={activeHome}
        defaultWifiSsid={activeHome?.default_wifi_ssid || ''}
        rooms={rooms}
        key={`${activeHomeId || 'no-home'}:${homeCheckpoint.generation}`}
        onDeviceAdded={(_roomName, newDevice) => {
          if (!inCurrentHome(homeCheckpoint)) return;
          if (newDevice && newDevice.home_id !== currentHomeId.current) return;
          if (activeHome) void loadDevices(activeHome.id);
          if (newDevice) {
            setDevices((prev) => {
              const matches = (d: Device) => d.id === newDevice.id || (d.mac_4 === newDevice.mac_4 && d.model_code === newDevice.model_code);
              return prev.some(matches)
                ? prev.map(device => matches(device) ? mergeDeviceSnapshot({ ...device, ...newDevice }, device) : device)
                : [{ ...newDevice, is_online: isDeviceOnline(newDevice) }, ...prev];
            });
          }
          setActiveRoomTab(newDevice?.room_id || 'all');
          setDeviceRoomFilter(newDevice?.room_id || 'all');
          setActiveTab('devices');
        }}
        onRoomAdded={(newRoom) => {
          if (!inCurrentHome(homeCheckpoint) || newRoom.home_id !== currentHomeId.current) return;
          homeScope.invalidate('rooms');
          setRooms((prev) => {
            if (prev.some((r) => r.id === newRoom.id)) {
              return prev;
            }
            return [...prev, newRoom];
          });
          setActiveRoomTab(newRoom.id);
          if (currentHomeId.current) void loadRooms(currentHomeId.current);
        }}
      />

      {/* 14. Create Room Modal (Direct DB persistence via homeApi.createRoom) */}
      {isCreateRoomOpen && (
        <FormDialog labelledBy="create-room-title" onClose={() => { if (!isCreatingRoom) setIsCreateRoomOpen(false); }}>
          <div className="mx-auto bg-white rounded-[32px] w-full max-w-sm max-h-[85dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-white/80 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-sky-50 text-[#0284c7] flex items-center justify-center border border-sky-100">
                  <FolderPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="create-room-title" className="text-base font-extrabold text-slate-900">Create room</h3>
                  <p className="text-[11px] text-slate-400">Add a space to {activeHome?.name || 'your home'}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateRoomOpen(false)}
                aria-label="Close create room"
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              {createRoomError && <p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{createRoomError}</p>}
              <label htmlFor="new-room-name" className="text-xs font-bold text-slate-700 block mb-1.5">
                Room Name
              </label>
              <input
                id="new-room-name"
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
        </FormDialog>
      )}

      {/* 15. Create / Edit Routine Modal (Scene & Time Schedule Automations) */}
      {isRoutineModalOpen && canManageLocation && (
        <FormDialog labelledBy="routine-editor-title" onClose={requestCloseRoutine}>
          <div className="routine-form-panel bg-white rounded-t-[32px] sm:rounded-3xl w-full max-w-lg p-5 sm:p-6 shadow-2xl border border-white/90 h-[min(92dvh,760px)] flex flex-col overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 flex-shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center border border-amber-100 shadow-xs">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="routine-editor-title" className="text-base font-extrabold text-slate-900">
                    {editingRoutine ? 'Edit Routine / Scene' : 'Create Routine / Scene'}
                  </h3>
                  <p className="text-[11px] text-slate-400">Configure scene group or scheduled action</p>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseRoutine}
                aria-label="Close routine editor"
                disabled={isSavingRoutine || isDeletingRoutine}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Form Body */}
            <div className="routine-form-scroll"><fieldset disabled={isSavingRoutine || isDeletingRoutine} className="routine-form-fields space-y-4 border-0 p-0 py-3 pr-1" onChangeCapture={() => setRoutineDraftTouched(true)} onClickCapture={event => { if ((event.target as HTMLElement).closest('button')) setRoutineDraftTouched(true); }}>
              {/* Routine Name */}
              <div>
                <label htmlFor="routine-name" className="text-xs font-bold text-slate-700 block mb-1">
                  Routine Name
                </label>
                <input
                  id="routine-name"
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
                  <p className="text-xs leading-relaxed text-slate-600">Runs at the times below in India Standard Time (IST). Saving sends no command itself. If the selected minute is now, a scheduled request may still be sent.</p>
                  <div className="flex items-center justify-between pb-1 border-b border-sky-100">
                    <div>
                      <span className="text-xs font-bold text-slate-800 block">Switch State Schedule (IST)</span>
                      <span className="text-[10px] text-slate-500 font-mono">Indian Standard Time (UTC+05:30)</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-sky-100 text-[#0284c7] font-bold text-[10px] font-mono">
                      IST Schedule
                    </span>
                  </div>

                  <ScheduleTimeFields onTime={routineDraftScheduleTime} offTime={routineDraftScheduleOffTime}
                    offEnabled={routineDraftOffEnabled} onOffEnabledChange={enabled => { setRoutineDraftOffEnabled(enabled); if (!enabled) setRoutineDraftScheduleOffTime(''); }}
                    onOnTimeChange={setRoutineDraftScheduleTime} onOffTimeChange={setRoutineDraftScheduleOffTime} disabled={isSavingRoutine} />

                  <div>
                    <span className="text-[11px] font-bold text-slate-500 block mb-1">Repeat Days:</span>
                    {!routineDraftRepeatDays.length && <p className="mb-2 text-xs text-slate-600">Every day — no specific days selected.</p>}
                    <div className="flex items-center gap-1">
                      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => {
                        const isDaySelected = routineDraftRepeatDays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            aria-label={{ Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' }[day]}
                            aria-pressed={isDaySelected}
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
                  <p role="status" className="rounded-xl bg-white/80 p-2.5 text-xs leading-relaxed text-slate-700">{nextScheduleActionLabel({ type: 'schedule', isActive: editingRoutine?.isActive !== false, scheduleTime: routineDraftScheduleTime, scheduleOffTime: routineDraftScheduleOffTime, repeatDays: routineDraftRepeatDays }, currentDateTime)}</p>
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
                        const endpoints = getControllableRelayChannels(dev.model_code, dev.endpoints);
                        if (!endpoints.length) return null;
                        return (
                          <div key={dev.id} className="bg-slate-50 rounded-2xl p-3 border border-slate-200/80 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-800">{dev.custom_name}</span>
                              <span className="text-[10px] font-mono text-slate-400">{dev.model_code || 'TP8'}</span>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {endpoints.map(endpoint => {
                                const ch = endpoint.channel;
                                const swName = dev.endpoints?.find((registered: { endpoint_index: number }) => registered.endpoint_index === endpoint.endpointIndex)?.name || `Switch ${ch}`;
                                const existingAction = routineDraftActions.find(
                                  action => matchesRoutineDraftAction(action, dev, ch)
                                );
                                return <RoutineActionPicker key={ch} deviceName={dev.custom_name} switchName={swName}
                                  value={existingAction ? existingAction.targetState ? 'on' : 'off' : 'skip'} disabled={isSavingRoutine}
                                  onChange={value => {
                                    if (isSavingRoutine || !canManageLocation || !inCurrentHome(homeCheckpoint)) return;
                                    setRoutineDraftActions(previous => updateRoutineDraftAction(previous, dev, ch, swName, value));
                                  }} />;
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </fieldset></div>

            {/* Footer Actions */}
            <p aria-live="polite" className="routine-form-summary shrink-0 pt-3 text-xs font-semibold text-slate-700">Selected actions: {routineDraftActions.filter(action => action.targetState).length} ON, {routineDraftActions.filter(action => !action.targetState).length} OFF. Saving does not run these actions.</p>
            {routineEditError && <p role="alert" className="px-4 py-2 text-sm text-rose-800">{routineEditError}</p>}
            <div className="routine-form-footer flex items-center gap-2.5 pt-3 border-t border-slate-100 flex-shrink-0">
              {editingRoutine && (
                <button
                  type="button"
                  onClick={() => { setRoutineEditError(''); setRoutineExitReview('delete'); }}
                  disabled={isSavingRoutine || isDeletingRoutine}
                  className="p-2.5 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition-colors cursor-pointer"
                  title="Delete Routine"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={requestCloseRoutine}
                disabled={isSavingRoutine || isDeletingRoutine}
                className="flex-1 py-2.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveRoutine}
                disabled={isSavingRoutine || isDeletingRoutine}
                className="flex-1 py-2.5 rounded-full bg-[#0284c7] hover:bg-sky-600 text-white text-xs font-bold shadow-md transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Save Routine</span>
              </button>
            </div>
          </div>
        </FormDialog>
      )}

      {isRoutineModalOpen && canManageLocation && routineExitReview && <Modal title={routineExitReview === 'delete' ? 'Delete routine?' : 'Discard unsaved changes?'} onClose={() => { if (!routineDeleteBusy.current) resumeRoutineEditing(); }}>
        <p className="text-sm leading-relaxed">{routineExitReview === 'delete' ? `Delete “${editingRoutine?.name || 'this routine'}” and its saved actions? This will stop future scheduled requests. Devices stay registered, and their current states will not change.` : 'Your changes have not been saved. Keep editing to retain them.'}</p>
        {routineEditError && <p role="alert" className="mt-3 text-sm text-rose-800">{routineEditError}</p>}
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" disabled={isDeletingRoutine} onClick={resumeRoutineEditing} className="min-h-11 rounded-xl bg-slate-100 px-4 font-semibold">Keep editing</button>
          <button type="button" disabled={isDeletingRoutine} onClick={() => {
            if (routineExitReview === 'delete' && editingRoutine) void handleDeleteRoutine(editingRoutine.id);
            else { setRoutineExitReview(null); setIsRoutineModalOpen(false); }
          }} className="min-h-11 rounded-xl bg-rose-700 px-4 font-semibold text-white disabled:opacity-50">{isDeletingRoutine ? 'Deleting…' : routineExitReview === 'delete' ? 'Delete routine' : 'Discard changes'}</button>
        </div>
      </Modal>}

      {/* 16. Dedicated Full Screen Layout for Hardware Device Control ("New Screen") */}
      {selectedDeviceForControl && (() => {
        const devRoom = rooms.find(r => r.id === selectedDeviceForControl.room_id);
        const roomLabel = devRoom ? devRoom.name : 'Unassigned';
        const deviceOnline = isDeviceOnline(selectedDeviceForControl);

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
                  deviceOnline
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${
                    deviceOnline
                      ? 'bg-emerald-500 animate-pulse'
                      : 'bg-rose-400'
                  }`} />
                  <span>{deviceOnline ? 'Online' : 'Offline'}</span>
                  {deviceOnline && Number.isFinite(selectedDeviceForControl.rssi) && (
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
              {canManageLocation && (() => {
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
                  {Number.isFinite(Date.parse(selectedDeviceForControl.last_seen_at)) ? 'Last seen ' + formatIstDateTime(selectedDeviceForControl.last_seen_at, false) : 'No connection reported yet'}
                </p>
                <details className="mb-3 rounded-xl border border-sky-100 bg-white/70 p-3 text-sm">
                  <summary className="min-h-11 cursor-pointer font-semibold">Device diagnostics</summary>
                  <dl className="space-y-2 break-all text-xs text-slate-600"><div><dt className="font-semibold">Hardware ID</dt><dd>{selectedDeviceForControl.device_id || 'Unavailable'}</dd></div><div><dt className="font-semibold">Model</dt><dd>{selectedDeviceForControl.model_code || 'Unavailable'}</dd></div><div><dt className="font-semibold">Firmware</dt><dd>{selectedDeviceForControl.firmware_version || 'Unavailable'}</dd></div></dl>
                </details>
                {!isDeviceOnline(selectedDeviceForControl) && <p role="status" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Device offline. Readings shown are the last reported values; controls are unavailable until it reconnects.</p>}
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
                  modelCode={selectedDeviceForControl.model_code || ''}
                  deviceName={selectedDeviceForControl.custom_name}
                  deviceId={selectedDeviceForControl.device_id || selectedDeviceForControl.id}
                  initialSwitches={selectedDeviceForControl.switches}
                  switchConfigs={selectedDeviceForControl.switch_configs}
                  isOnline={isDeviceOnline(selectedDeviceForControl)}
                  device={selectedDeviceForControl}
                />
                  </div>
                </fieldset>

                {canManageLocation && <DeviceManagement
                  key={selectedDeviceForControl.id}
                  device={selectedDeviceForControl}
                  rooms={rooms}
                  devices={devices}
                  onSaved={device => { if (inCurrentHome(homeCheckpoint)) deviceUpdated(device); }}
                  onRemoved={() => { if (inCurrentHome(homeCheckpoint)) deviceDeleted(selectedDeviceForControl.id); }}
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
          if (!inCurrentHome(homeCheckpoint) || !canManageLocation || biometricLock.locked) return Promise.reject(new Error('Device control unavailable'));
          const channel = switchIndex + 1;
          const target = targetState ? 'on' : 'off';
          return deviceApi.controlSwitch(deviceId, channel, target);
        }}
        onRunRoutine={handleRunRoutine}
        onNavigateTab={(tabId) => {
          setActiveTab(tabId);
        }}
      />

      {sceneResult && canManageLocation && !biometricLock.locked && sceneResult.homeId === activeHomeId && <SceneRunResults
        sceneName={sceneResult.sceneName} result={sceneResult.result} onClose={() => setSceneResult(null)}
        onHistory={() => { setSceneResult(null); setHistoryView('routines'); }} />}
      {sceneRetryReview && sceneRetry && activeHomeId && canManageLocation && !biometricLock.locked && <SceneRetryReview
        sceneName={sceneRetry.name} onClose={() => setSceneRetryReview(false)}
        onHistory={() => { setSceneRetryReview(false); setHistoryView('routines'); }}
        onConfirm={() => {
          if (!inCurrentHome(homeCheckpoint) || !sceneUnconfirmed || sceneRunner.busy) return;
          if (!sceneRunner.forgetPending({ homeId: activeHomeId, sceneId: sceneRetry.id })) return;
          setSceneRetryReview(false); void handleRunRoutine(sceneRetry);
        }} />}

      {helpTopic && <HelpCenter topic={helpTopic} onSelect={setHelpTopic} onClose={() => setHelpTopic(undefined)} diagnostics={{appVersion: import.meta.env.VITE_BUILD_REVISION, topic: helpTopic, errorCode: homesLoadFailed ? 'HOME_LOAD_UNAVAILABLE' : loadState.devices.error ? 'DEVICE_LOAD_UNAVAILABLE' : undefined}} />}
      {showNotifications && isSignedIn && <NotificationCenter notifications={notifications} onClose={() => setShowNotifications(false)} onOpenDevice={target => { void openNotificationDevice(target); }} onOpenSettings={() => { setShowNotifications(false); openSettings(); }} />}

      {historyView === 'routines' && activeHome && canManageLocation &&
        <HistoryPanel refreshRevision={refreshRevision} key={activeHome.id} kind="routines" id={activeHome.id} canManage onClose={() => setHistoryView(undefined)} />}
      {historyView && historyView !== 'routines' && selectedDeviceForControl && (
        <HistoryPanel refreshRevision={refreshRevision} key={selectedDeviceForControl.id + historyView} kind={historyView} id={selectedDeviceForControl.id}
          canManage={canManageLocation} onClose={() => setHistoryView(undefined)} />
      )}
      {recoveryOpen && selectedDeviceForControl && <DeviceRecovery name={selectedDeviceForControl.custom_name}
        lastSeen={selectedDeviceForControl.last_seen_at} online={isDeviceOnline(selectedDeviceForControl)}
        onClose={() => setRecoveryOpen(false)} onRefresh={async () => {
          const selected = selectedDeviceForControl;
          const request = homeScope.begin('devices', selected.home_id);
          if (!request || !inCurrentHome(homeCheckpoint)) throw new Error('The active home changed.');
          updateLoadState('devices', { loading: true, error: '' });
          let items;
          try {
            items = await deviceApi.getDevicesByHome(selected.home_id);
            if (items.some(item => item.home_id !== selected.home_id || typeof item.id !== 'string')) throw new Error('Unexpected device response');
          } catch (error) {
            if (inCurrentHome(homeCheckpoint) && homeScope.accepts(request)) readFailed('devices', error, selected.home_id);
            throw error;
          }
          if (!inCurrentHome(homeCheckpoint) || !homeScope.accepts(request)) throw new Error('The device list changed. Refresh again.');
          const now = Date.now();
          setDevices(current => items.map(snapshot => mergeDeviceSnapshot(snapshot, current.find(item => item.id === snapshot.id), now)));
          setSelectedDeviceForControl((current: typeof selectedDeviceForControl) => {
            if (!current) return current;
            const snapshot = items.find(item => item.id === current.id);
            return snapshot ? mergeDeviceSnapshot(snapshot, current, now) : null;
          });
          updateLoadState('devices', { loading: false, loaded: true, error: '' });
          if (!items.some(item => item.id === selected.id)) throw new Error('Device not found');
        }} />}

    </div>
    {lockScreen}
  </>);
}

export default App;
