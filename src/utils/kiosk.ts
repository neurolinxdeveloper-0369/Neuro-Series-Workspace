/** Presentation only. Kiosk mode never changes sign-in, roles or command checks. */
export const KIOSK_STORAGE_KEY = 'neuro_kiosk_mode';

export function isKioskMode(search: string, native = false, storedMode: string | null = null): boolean {
  if (native) return false;
  const requested = new URLSearchParams(search).get('kiosk');
  return requested === null ? storedMode === '1' : requested === '1';
}

interface KioskPreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Keep the explicit browser presentation through same-tab OAuth navigation.
 * Lazy storage access also handles browsers that throw on sessionStorage itself.
 * Native builds never read or write this browser preference.
 */
export function initializeKioskMode(search: string, native = false, getStorage?: () => KioskPreferenceStorage): boolean {
  if (native) return false;
  let storage: KioskPreferenceStorage | undefined;
  let saved: string | null = null;
  try { storage = getStorage?.(); saved = storage?.getItem(KIOSK_STORAGE_KEY) ?? null; } catch { /* Storage may be blocked. */ }
  const enabled = isKioskMode(search, false, saved);
  const requested = new URLSearchParams(search).get('kiosk');
  try {
    if (requested === '1') storage?.setItem(KIOSK_STORAGE_KEY, '1');
    else if (requested === '0') storage?.removeItem(KIOSK_STORAGE_KEY);
  } catch { /* The current explicit URL still controls this page's presentation. */ }
  return enabled;
}
