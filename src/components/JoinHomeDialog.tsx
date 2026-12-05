import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { CheckCircle2, Link, LoaderCircle, QrCode, UserRoundPlus, X } from 'lucide-react';
import { homeApi, type Home } from '../services/home';
import { authStorage } from '../services/auth';
import { buildHomeInvitationUrl, parseHomeInvitationCode } from '../utils/homeInvitation';
import { HomeInviteQrScanner } from './HomeInviteQrScanner';

export function JoinHomeDialog({ initialCode, onJoined, onClose }: {
  initialCode: string;
  onJoined: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [input, setInput] = useState(initialCode);
  const [mode, setMode] = useState<'scan' | 'paste'>(initialCode ? 'paste' : 'scan');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [joinedHomeId, setJoinedHomeId] = useState<string | null>(null);
  const [joinedHome, setJoinedHome] = useState<Home | null>(null);
  const [openFailed, setOpenFailed] = useState(false);
  const joinedRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const identity = useRef(authStorage.getSessionIdentity());
  const current = () => mountedRef.current && authStorage.isCurrentSession(identity.current);
  const joinedRole = joinedHome && ['owner','view','control'].includes(joinedHome.access_role || '') ? joinedHome.access_role : undefined;

  useEffect(() => {
    mountedRef.current = true;
    const previousFocus = document.activeElement;
    return () => {
      mountedRef.current = false;
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    if (joinedHomeId) return;
    const focus = mode === 'paste' ? inputRef.current : formRef.current?.querySelector<HTMLElement>('[data-scan-start]');
    focus?.focus();
  }, [mode, joinedHomeId]);

  function changeMode(next: 'scan' | 'paste') {
    if (busyRef.current || joinedRef.current) return;
    setError('');
    setNotice('');
    setMode(next);
  }

  function keyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const items = Array.from(formRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled), [tabindex="0"]') ?? []);
    const first = items[0]; const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  async function join(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || !current()) return;
    const code = parseHomeInvitationCode(input);
    if (!joinedRef.current && !code) {
      setError('Paste a valid Neurolinx invitation link or 32-character invite code.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setMode('paste');
    setError('');
    setNotice('');
    try {
      if (!joinedRef.current) {
        try {
          const id = await homeApi.joinLocation(code!);
          if (!current()) return;
          joinedRef.current = id;
          setJoinedHomeId(id);
          try {
            const homes = await homeApi.getHomes();
            if (!current()) return;
            setJoinedHome(homes.find(home => home.id === id) || null);
          } catch { if (current()) setNotice('Your membership is saved. Home details could not be loaded yet; Open home will retry.'); }
          return;
        } catch {
          if (current()) setError('Could not join this home. Check your connection. The invitation may have expired, already been used, or belong to a different account.');
          return;
        }
      }
      // Redemption succeeded. A refresh retry must never consume the invitation again.
      if (!current()) return;
      try { await onJoined(joinedRef.current!); }
      catch {
        if (current()) { setOpenFailed(true); setError('You joined this home, but its details could not be loaded. Tap Try loading home to retry.'); }
      }
    } finally {
      busyRef.current = false;
      if (current()) setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-slate-900/35 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="join-title" aria-describedby="join-description">
      <form ref={formRef} onSubmit={join} onKeyDown={keyDown} className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-[28px] bg-white text-slate-900 shadow-xl">
        <header className="flex shrink-0 items-start gap-3 border-b border-sky-50 p-5 pb-4 sm:px-6">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-sky-50 text-sky-600"><UserRoundPlus size={23} /></span>
          <div className="min-w-0 flex-1"><h2 id="join-title" className="text-xl font-bold">Join a home</h2><p id="join-description" className="mt-1 text-sm leading-relaxed text-slate-500">Scan an invitation QR code or paste a link to get started.</p></div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close join home" className="grid size-11 shrink-0 place-items-center rounded-full bg-slate-50 text-slate-500 disabled:opacity-40"><X size={20} /></button>
        </header>
        <div className="space-y-4 overflow-y-auto p-5 sm:px-6">
          {joinedHomeId ? (
            <div className="rounded-2xl border border-sky-100 bg-sky-50 p-5 text-center">
              <CheckCircle2 size={36} className="mx-auto text-sky-600" />
              <h3 className="mt-3 break-words font-bold">{joinedHome ? 'You joined '+joinedHome.name : 'You joined this home'}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{busy ? 'Loading your home details…' : 'Your membership is saved. Review your access, then open the home.'}</p>
              {joinedRole && joinedHome && <p className="mt-3 text-sm font-semibold">{joinedRole === 'owner' ? 'Home owner' : joinedRole === 'view' ? 'View only' : 'View and control'}{joinedRole !== 'owner' && (joinedHome.access_room_ids === null && joinedHome.access_device_ids === null ? ' · All rooms and devices' : Array.isArray(joinedHome.access_room_ids) || Array.isArray(joinedHome.access_device_ids) ? ` · ${joinedHome.access_room_ids?.length || 0} rooms + ${joinedHome.access_device_ids?.length || 0} individual devices` : ' · Scope will be shown in the home')}</p>}
              {!joinedRole && <p className="mt-3 text-sm">The home owner manages which rooms and devices you can view or control.</p>}
              <p className="mt-2 text-xs text-slate-600">Closing this screen keeps your membership. It does not change the owner’s devices.</p>
            </div>
          ) : <>
            <div role="group" aria-label="Invitation method" className="grid grid-cols-2 gap-1 rounded-2xl bg-sky-50 p-1">
              {(['scan', 'paste'] as const).map(tab => <button key={tab} type="button" aria-pressed={mode === tab} disabled={busy} onClick={() => changeMode(tab)}
                className={`flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition ${mode === tab ? 'bg-white text-sky-700 shadow-sm' : 'text-slate-500'} disabled:opacity-50`}>
                {tab === 'scan' ? <QrCode size={18} /> : <Link size={18} />}{tab === 'scan' ? 'Scan QR' : 'Paste link'}
              </button>)}
            </div>
            {mode === 'scan' ? <HomeInviteQrScanner onPaste={() => changeMode('paste')} onDetected={code => {
              setInput(buildHomeInvitationUrl(code)); setMode('paste'); setError(''); setNotice('Invitation scanned. Tap Join home when you are ready.');
            }} /> : (
              <label className="grid gap-2 text-sm font-semibold text-slate-700">
                Invitation link or code
                <textarea ref={inputRef} value={input} onChange={event => { setInput(event.target.value); setError(''); setNotice(''); }} rows={3} maxLength={512} required={!joinedHomeId} readOnly={busy} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
                  placeholder="Paste your Neurolinx invitation link or code" className="min-h-28 w-full resize-none rounded-2xl border border-sky-100 bg-sky-50/50 px-4 py-3 text-base font-normal leading-relaxed outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100" />
                <span className="text-xs font-normal leading-relaxed text-slate-500">Use the invitation shared by the home owner.</span>
              </label>
            )}
          </>}
          {notice && <p role="status" className="rounded-xl bg-sky-50 px-3 py-2 text-sm leading-relaxed text-sky-800">{notice}</p>}
          {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm leading-relaxed text-rose-800">{error}</p>}
        </div>
        <footer className="flex shrink-0 gap-3 border-t border-sky-50 bg-white p-5 pt-4 sm:px-6">
          <button type="button" onClick={onClose} disabled={busy} className="min-h-12 flex-1 rounded-2xl border border-sky-100 bg-white px-4 text-sm font-semibold text-slate-600 disabled:opacity-50">{joinedHomeId ? 'Close' : 'Cancel'}</button>
          {(mode === 'paste' || joinedHomeId) && <button type="submit" disabled={busy || (!joinedHomeId && !input.trim())} className="flex min-h-12 flex-[1.5] items-center justify-center gap-2 rounded-2xl bg-sky-600 px-4 text-sm font-semibold text-white shadow-sm disabled:opacity-50">
            {busy && <LoaderCircle size={17} className="animate-spin" />}{busy ? (joinedHomeId ? 'Loading…' : 'Joining…') : joinedHomeId ? openFailed ? 'Try loading home' : 'Open home' : 'Join home'}
          </button>}
        </footer>
      </form>
    </div>
  );
}
