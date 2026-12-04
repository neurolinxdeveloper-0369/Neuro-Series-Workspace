import type { useBiometricLock } from '../hooks/useBiometricLock';
import { useEffect, useRef,useState } from 'react';
import { HomeWifiSettings } from './HomeWifiSettings';
import type { Home } from '../services/home';
import type { useNotifications } from '../hooks/useNotifications';
import { ArrowLeft, LogOut } from 'lucide-react';
import type { UserProfile } from '../services/auth';
import { ProfileEditor } from './ProfileEditor';
import { AccountDeletion } from './AccountDeletion';
import { Camera } from '@capacitor/camera';
import { isNativeDevice } from '../services/deviceFeatures';

interface SettingsScreenProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSignIn: () => void;
  isSignedIn?: boolean;
  home?: Home | null;
  canManageHome?: boolean;
  onHomeSaved: (home: Home) => void;
  currentUser?: UserProfile | null;
  onSignOut?: () => void;
  onProfileSaved?: (user: UserProfile) => void;
  onAccountDeleted?: (expectedSessionIdentity: string) => void;
  onNotifications: () => void;
  lock: ReturnType<typeof useBiometricLock>;
  notifications: ReturnType<typeof useNotifications>;
}

export function SettingsScreen({ isOpen, onClose, onOpenSignIn, isSignedIn, currentUser, onSignOut, onProfileSaved, onAccountDeleted, onNotifications, lock, notifications, home, canManageHome, onHomeSaved }: SettingsScreenProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [permissionRevision,setPermissionRevision]=useState(0);
  const [permissions,setPermissions]=useState<Record<string,string>>({camera:'Check device settings',microphone:'Check device settings',geolocation:'Check device settings'});
  useEffect(()=>{
    if(!isOpen)return;let active=true;
    const label=(value:string)=>value==='granted'?'Allowed':value==='denied'?'Not allowed':value==='prompt'?'Not requested':'Check device settings';
    const read=async(name:'camera'|'microphone'|'geolocation')=>{
      try {
        const state=isNativeDevice&&name==='camera'?(await Camera.checkPermissions()).camera:!isNativeDevice&&navigator.permissions?(await navigator.permissions.query({name:name as PermissionName})).state:'unknown';
        if(active)setPermissions(previous=>({...previous,[name]:label(state)}));
      }catch{if(active)setPermissions(previous=>({...previous,[name]:'Check device settings'}));}
    };
    void Promise.all(['camera','microphone','geolocation'].map(name=>read(name as 'camera'|'microphone'|'geolocation')));
    return()=>{active=false;};
  },[isOpen,permissionRevision]);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (isOpen && element && !element.open) element.showModal();
    return () => {
      element?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, [isOpen]);
  if (!isOpen) return null;

  return (
    <dialog ref={dialog} onCancel={event=>{event.preventDefault();onClose();}} className="fixed inset-0 z-50 m-0 h-full max-h-none w-full max-w-none overflow-y-auto border-0 bg-[var(--app-background)] p-0 text-slate-900" aria-labelledby="settings-title">
      <header className="sticky top-0 flex items-center gap-3 border-b border-slate-200 bg-[var(--app-background)] px-4 pb-3 pt-[calc(0.75rem+var(--safe-inset-top))] sm:px-6">
        <button type="button" aria-label="Close settings" onClick={onClose}
          className="grid size-11 place-items-center rounded-full bg-white">
          <ArrowLeft className="size-5" aria-hidden="true" />
        </button>
        <h1 id="settings-title" className="text-lg font-bold">Neuro Touch Settings</h1>
      </header>
      <main className="mx-auto grid w-full max-w-lg gap-4 px-4 py-5 pb-[calc(1.25rem+var(--nav-inset-bottom))] sm:px-6">
        <section className="rounded-3xl bg-white p-5 shadow-sm">
          <h2 className="font-semibold">{isSignedIn ? currentUser?.full_name || 'Your account' : 'Your account'}</h2>
          <p className="mt-1 break-words text-sm text-slate-600">
            {isSignedIn ? currentUser?.email || currentUser?.phone_number : 'Sign in to manage locations and devices.'}
          </p>
          {isSignedIn ? (
            <button type="button" onClick={() => { onSignOut?.(); onClose(); }} className="mt-2 flex min-h-11 items-center gap-2 text-sm font-semibold text-rose-700">
              <LogOut className="size-4" aria-hidden="true" /> Sign out
            </button>
          ) : (
            <button type="button" onClick={() => { onClose(); onOpenSignIn(); }} className="mt-3 min-h-11 rounded-xl bg-sky-700 px-4 text-sm font-semibold text-white">
              Sign in
            </button>
          )}
        </section>
        {isSignedIn && (
          <>
            {currentUser && <ProfileEditor user={currentUser} onSaved={onProfileSaved} />}
            <h2 className="px-1 text-sm font-bold uppercase tracking-wide text-slate-600">App preferences</h2>
            <section className="space-y-2 rounded-3xl bg-white p-5 shadow-sm">
              <h2 className="font-semibold">Notifications</h2>
              <p className="text-sm text-slate-700">Device activity is saved in the app. System alerts depend on your device or browser permissions.</p>
              <p className="text-sm font-medium">System alerts: {notifications.permission==='denied'?'Blocked in system settings':notifications.enabled?'Enabled':notifications.permission==='granted'?'Muted in this app':'Not enabled'}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => { onClose(); onNotifications(); }} className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-semibold">View notifications</button>
                <button type="button" disabled={notifications.systemBusy} onClick={() => void notifications.setSystemEnabled(!notifications.enabled)}
                  className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-semibold">
                  {notifications.enabled ? 'Turn off system alerts' : 'Enable system alerts'}
                </button>
              </div>
              {notifications.notice && <p role="status" className="text-sm text-slate-700">{notifications.notice}</p>}
            </section>
            <section className="space-y-2 rounded-3xl bg-white p-5 shadow-sm">
              <h2 className="font-semibold">Biometric lock</h2>
              <p className="text-sm text-slate-700">
                {lock.supported ? 'Use your device’s enrolled face or fingerprint when returning to the app. Signing out does not turn this account preference off.' : 'Available in the installed Android and iOS apps. Web sign-in does not enable biometric lock.'}
              </p>
              {lock.supported && <button type="button" disabled={lock.busy} onClick={() => void lock.setEnabled(!lock.enabled)}
                className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-semibold">
                {lock.enabled ? 'Turn off biometric lock' : 'Enable biometric lock'}
              </button>}
              {lock.error && <p role="alert" className="text-sm text-rose-800">{lock.error}</p>}
            </section>
            {home&&<section aria-label="Home settings" className="space-y-2"><h2 className="px-1 text-sm font-bold uppercase tracking-wide text-slate-600">Home settings · {canManageHome?'owner only':'view only'}</h2>{canManageHome?<HomeWifiSettings key={home.id} home={home} onSaved={onHomeSaved}/>:<p className="rounded-3xl bg-white p-5 text-sm text-slate-600">Only the home owner can change its saved Wi-Fi details. Ask the owner when a device needs a different network.</p>}</section>}
            {currentUser && onAccountDeleted && <AccountDeletion key={currentUser.id} userId={currentUser.id} onDeleted={onAccountDeleted} />}
          </>
        )}
        <section className="space-y-2 rounded-3xl bg-white p-5 shadow-sm">
          <h2 className="font-semibold">Device permissions</h2>
          <p className="text-sm leading-relaxed text-slate-700">
            Manage permissions in your device or browser settings. Neuro Touch uses the camera for QR scanning, the microphone for voice input, and location for setup.
          </p>
          <ul className="space-y-1 text-sm text-slate-700"><li>Camera: {permissions.camera}</li><li>Microphone: {permissions.microphone}</li><li>Location: {permissions.geolocation}</li></ul>
          <p className="text-xs text-slate-600">Checking does not request access. Where a state cannot be read, open your device’s Settings → Apps → Neuro Touch → Permissions, or this site’s browser permissions. GPS is optional for naming a home.</p>
          <button type="button" onClick={()=>setPermissionRevision(value=>value+1)} className="min-h-11 font-semibold text-sky-800">Check permissions again</button>
          {(window as any).AndroidWifiBridge?.openWifiSettings&&<button type="button" onClick={()=>(window as any).AndroidWifiBridge.openWifiSettings()} className="mr-4 min-h-11 font-semibold text-sky-800">Open Wi-Fi settings</button>}
          {(window as any).AndroidWifiBridge?.openLocationSettings&&<button type="button" onClick={()=>(window as any).AndroidWifiBridge.openLocationSettings()} className="min-h-11 font-semibold text-sky-800">Open location settings</button>}
        </section>
        <section className="space-y-2 rounded-3xl bg-white p-5 text-sm shadow-sm"><h2 className="font-semibold">Privacy and account data</h2><a href="https://neurolinx.in/neuro-series/privacypolicy/" target="_blank" rel="noreferrer" className="block min-h-11 py-3 font-semibold text-sky-800">Privacy policy</a><a href="https://neurolinx.in/neuro-series/deleteaccount/" target="_blank" rel="noreferrer" className="block min-h-11 py-3 font-semibold text-sky-800">Account deletion information</a><p className="text-xs text-slate-600">Reading the policy does not delete an account. Use the signed-in Delete account action to review and request deletion.</p></section>
      </main>
    </dialog>
  );
}
