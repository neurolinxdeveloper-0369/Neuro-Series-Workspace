import { LockKeyhole } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { useBiometricLock } from '../hooks/useBiometricLock';

export function LockedScreen({ lock, onSignOut }: { lock: ReturnType<typeof useBiometricLock>; onSignOut: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const hidden = new Map<HTMLElement, { inert: boolean; aria: string | null; visibility: string; priority: string }>();
    const conceal = (candidate: Element) => {
      if (!(candidate instanceof HTMLElement) || candidate === element || element.contains(candidate) || hidden.has(candidate)) return;
      hidden.set(candidate, { inert: candidate.inert, aria: candidate.getAttribute('aria-hidden'), visibility: candidate.style.getPropertyValue('visibility'), priority: candidate.style.getPropertyPriority('visibility') });
      candidate.inert = true; candidate.setAttribute('aria-hidden', 'true'); candidate.style.setProperty('visibility', 'hidden', 'important');
    };
    const concealApp = () => {
      [...document.body.children].forEach(conceal);
      // Existing and newly opened dialogs live above normal z-index stacking.
      document.querySelectorAll('dialog[open]').forEach(conceal);
    };
    const showLock = () => {
      try { if (element.open) element.close(); element.showModal(); } catch { element.setAttribute('open', ''); }
    };
    const outsideDialog = (candidate: Element) => candidate !== element && !element.contains(candidate) && candidate.matches('dialog[open]');
    concealApp();
    const observer = new MutationObserver(records => {
      const openedOutside = records.some(record => record.type === 'attributes'
        ? record.target instanceof Element && outsideDialog(record.target)
        : [...record.addedNodes].some(node => node instanceof Element && (outsideDialog(node) || [...node.querySelectorAll('dialog[open]')].some(outsideDialog))));
      concealApp();
      // A later modal's backdrop must never block the lock's recovery buttons.
      if (openedOutside || !element.open) showLock();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    showLock();
    return () => {
      observer.disconnect();
      if (typeof element.close === 'function') element.close(); else element.removeAttribute('open');
      for (const [candidate, previous] of hidden) {
        candidate.inert = previous.inert;
        if (previous.aria === null) candidate.removeAttribute('aria-hidden'); else candidate.setAttribute('aria-hidden', previous.aria);
        if (previous.visibility) candidate.style.setProperty('visibility', previous.visibility, previous.priority); else candidate.style.removeProperty('visibility');
      }
    };
  }, []);
  return createPortal(
    <dialog ref={dialog} aria-label="Unlock Neuro Touch" onCancel={event => { event.preventDefault(); lock.cancelUnlock(); }} className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-y-auto border-0 bg-[var(--app-background)] p-5 text-slate-900 backdrop:bg-slate-950" style={{ zIndex: 2147483647, paddingTop: 'calc(1.25rem + var(--safe-inset-top))', paddingBottom: 'calc(1.25rem + var(--nav-inset-bottom))' }}>
      <div className="grid min-h-full place-items-center">
      <section className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-sm">
        <LockKeyhole className="mx-auto size-8 text-sky-700" aria-hidden="true" />
        <h1 className="mt-3 text-xl font-bold">Neuro Touch is locked</h1>
        <p className="mt-2 text-sm text-slate-600">Use the enrolled face or fingerprint supported by this device. If it is unavailable, check your device’s biometric settings and try again.</p>
        {lock.error && <p role="alert" className="mt-3 text-sm text-rose-800">{lock.error}</p>}
        <button type="button" autoFocus disabled={lock.busy} onClick={() => void lock.unlock()} className="mt-4 min-h-11 w-full rounded-xl bg-sky-700 px-4 font-semibold text-white">{lock.busy ? 'Unlocking…' : 'Unlock'}</button>
        {lock.busy && <button type="button" onClick={lock.cancelUnlock} className="mt-2 min-h-11 w-full text-sm font-semibold text-sky-800">Cancel unlock</button>}
        <p className="mt-4 text-xs leading-relaxed text-slate-600">Signing out removes account access on this device and keeps your saved homes and devices. It does not turn off biometric lock; you may need to unlock again after signing in.</p>
        <button type="button" onClick={() => { lock.cancelUnlock(); onSignOut(); }} className="mt-2 min-h-11 w-full text-sm font-semibold text-rose-700">Sign out</button>
      </section>
      </div>
    </dialog>, document.body,
  );
}
