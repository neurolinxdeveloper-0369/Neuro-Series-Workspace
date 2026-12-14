/** TNK protocol v1. Configuration describes sensors, never pump/relay channels. */
export const MAX_WATER_VESSELS = 16;
export const MIN_WATER_HEIGHT_CM = 1;
export const MAX_WATER_HEIGHT_CM = 10000;

export interface WaterTankVessel {
  id: string;
  kind: 'tank' | 'sump';
  name: string;
  height_cm: number;
}

export interface WaterTankConfig {
  version: 1;
  vessels: WaterTankVessel[];
}

export type WaterLevels = Record<string, number | null>;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every(key => keys.includes(key));

/** The same validation is used before AP setup, server persistence and MQTT config. */
export function parseWaterTankConfig(value: unknown): WaterTankConfig | null {
  if (!record(value) || !onlyKeys(value, ['version', 'vessels']) || value.version !== 1
    || !Array.isArray(value.vessels) || value.vessels.length < 1 || value.vessels.length > MAX_WATER_VESSELS) return null;
  const ids = new Set<string>();
  const vessels: WaterTankVessel[] = [];
  for (const entry of value.vessels) {
    if (!record(entry) || !onlyKeys(entry, ['id', 'kind', 'name', 'height_cm'])
      || (entry.kind !== 'tank' && entry.kind !== 'sump') || typeof entry.id !== 'string'
      || !new RegExp(`^${entry.kind}_[1-9][0-9]{0,5}$`).test(entry.id) || ids.has(entry.id)
      || typeof entry.name !== 'string' || !entry.name.trim() || entry.name.trim().length > 40
      || Array.from(entry.name).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
      || typeof entry.height_cm !== 'number' || !Number.isFinite(entry.height_cm)
      || entry.height_cm < MIN_WATER_HEIGHT_CM || entry.height_cm > MAX_WATER_HEIGHT_CM) return null;
    ids.add(entry.id);
    vessels.push({ id: entry.id, kind: entry.kind, name: entry.name.trim(), height_cm: entry.height_cm });
  }
  return vessels.some(vessel => vessel.kind === 'tank') ? { version: 1, vessels } : null;
}

/** Partial reports update configured sensors only. Null explicitly means no reading;
 * omitted/invalid entries cannot turn an old or malformed value into a fresh zero. */
export function parseWaterLevels(value: unknown, config: WaterTankConfig | null | undefined): WaterLevels | null {
  const validConfig = parseWaterTankConfig(config);
  if (!validConfig || !record(value)) return null;
  const ids = new Set(validConfig.vessels.map(vessel => vessel.id));
  const levels = Object.fromEntries(Object.entries(value).filter(([id, level]) =>
    ids.has(id) && (level === null || typeof level === 'number' && Number.isFinite(level) && level >= 0 && level <= 100)));
  return Object.keys(levels).length ? levels as WaterLevels : null;
}

/** Opaque calibration identity supplied to firmware for storage/echo, not an
 * authentication secret. Names do not change how a percentage is measured. */
export function waterTankConfigId(value: unknown): string | null {
  const config = parseWaterTankConfig(value);
  return config ? 'tnk1:' + config.vessels.map(vessel => `${vessel.id}=${vessel.height_cm}`).join(';') : null;
}
