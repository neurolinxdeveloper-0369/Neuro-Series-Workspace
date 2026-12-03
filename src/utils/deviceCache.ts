const prefix = 'neuro_private_device:';
const legacyPrefixes = ['neuro_switch_configs_', 'neuro_touch_panel_', 'neuro_gate_triggers_'];

export function deviceCacheKey(account: string | undefined, name: string): string {
  return `${prefix}${encodeURIComponent(account || 'guest')}:${name}`;
}

// These are disposable device snapshots. Account preferences and sign-in IDs stay intact.
export function clearPrivateDeviceCaches(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): void {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const name = storage.key(index);
    if (name && (name.startsWith(prefix) || legacyPrefixes.some(legacy => name.startsWith(legacy)))) keys.push(name);
  }
  for (const name of keys) storage.removeItem(name);
}
