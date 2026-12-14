import { MAX_WATER_VESSELS, parseWaterTankConfig, type WaterTankConfig } from '../../server/src/config/water-tank.ts';

export interface WaterTankDraftVessel {
  id: string;
  kind: 'tank' | 'sump';
  name: string;
  heightCm: string;
}

export function createWaterTankDraft(value?: WaterTankConfig | null): WaterTankDraftVessel[] {
  const config = parseWaterTankConfig(value);
  return config ? config.vessels.map(vessel => ({ id: vessel.id, kind: vessel.kind, name: vessel.name, heightCm: String(vessel.height_cm) })) : [
    { id: 'tank_1', kind: 'tank', name: 'Tank 1', heightCm: '' },
    { id: 'sump_1', kind: 'sump', name: 'Sump 1', heightCm: '' },
  ];
}

export function buildWaterTankConfig(draft: WaterTankDraftVessel[]): { config: WaterTankConfig | null; error: string | null } {
  if (!Array.isArray(draft) || !draft.length || draft.length > MAX_WATER_VESSELS) return { config: null, error: `Add between 1 and ${MAX_WATER_VESSELS} tanks or sumps.` };
  const vessels = [];
  for (const row of draft) {
    if (!row || typeof row.id !== 'string' || typeof row.name !== 'string' || !['tank', 'sump'].includes(row.kind)) return { config: null, error: 'Choose valid tank and sump details.' };
    const height = typeof row.heightCm === 'string' ? row.heightCm.trim() : '';
    if (row.kind === 'sump' && !height) continue;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(height) || !Number.isFinite(Number(height)) || Number(height) < 1 || Number(height) > 10000) {
      return { config: null, error: `Enter a height from 1 to 10,000 cm for ${row.name.trim() || (row.kind === 'tank' ? 'each tank' : 'the sump')}.` };
    }
    vessels.push({ id: row.id, kind: row.kind, name: row.name.trim(), height_cm: Number(height) });
  }
  const config = parseWaterTankConfig({ version: 1, vessels });
  return config ? { config, error: null } : { config: null, error: 'Give each container a name of up to 40 characters and keep at least one tank.' };
}
