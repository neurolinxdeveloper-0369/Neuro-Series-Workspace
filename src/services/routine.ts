import { api } from './api';
export { formatScheduleTimeToIst } from '../utils/time';

export interface RoutineAction {
  deviceId: string;
  deviceName: string;
  channel: number; // 1-indexed switch channel
  switchName: string;
  targetState: boolean;
}

export interface SmartRoutine {
  id: string;
  name: string;
  description?: string;
  icon: 'sun' | 'moon' | 'sparkles' | 'zap' | 'clock' | 'home' | 'shield';
  type: 'scene' | 'schedule';
  roomId: string; // 'all' or specific room ID
  scheduleTime?: string | null; // ON Time e.g. "07:30 AM IST" or "07:30"; null clears it
  scheduleOffTime?: string | null; // OFF Time e.g. "10:30 PM IST" or "22:30"; null clears it
  repeatDays?: string[]; // e.g. ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
  actions: RoutineAction[];
  isActive: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface SceneActionResult {
  index: number;
  deviceId: string;
  device: string;
  channel: number;
  switchName: string;
  target: 'on' | 'off';
  sent: boolean;
  delivery: 'broker_accepted' | 'not_sent' | 'unconfirmed';
  hardwareConfirmed: false;
  code?: string;
  reason?: string;
}

export interface SceneRunResult {
  success: boolean;
  runId: string;
  requestId: string;
  outcome: 'sent' | 'partial' | 'failed';
  executedActions: number;
  failedActions: number;
  results: SceneActionResult[];
  hardwareConfirmed: false;
  historySaved: boolean;
  replayed?: boolean;
}

/** Never turn an incomplete or malformed reply into a successful scene run. */
export function parseSceneRunResult(value: unknown, requestId: string): SceneRunResult {
  const result = value as SceneRunResult | null;
  if (!result || typeof result.runId !== 'string' || !result.runId || result.requestId !== requestId || result.hardwareConfirmed !== false || typeof result.historySaved !== 'boolean' || result.replayed !== undefined && typeof result.replayed !== 'boolean' || !Array.isArray(result.results) || !result.results.length || result.results.length > 128) throw new Error('The server did not confirm this scene request. Check its history before running it again.');
  const indexes = new Set<number>();
  for (const action of result.results) {
    if (!action || !Number.isInteger(action.index) || action.index < 0 || action.index >= result.results.length || indexes.has(action.index) || typeof action.deviceId !== 'string' || !action.deviceId || typeof action.device !== 'string' || !Number.isInteger(action.channel) || action.channel < 1 || action.channel > 12 || typeof action.switchName !== 'string' || !['on', 'off'].includes(action.target) || !['broker_accepted', 'not_sent', 'unconfirmed'].includes(action.delivery) || action.sent !== (action.delivery === 'broker_accepted') || action.hardwareConfirmed !== false || (action.reason !== undefined && typeof action.reason !== 'string') || (action.code !== undefined && typeof action.code !== 'string')) throw new Error('The server returned incomplete scene action results. Check its history before running it again.');
    indexes.add(action.index);
  }
  const accepted = result.results.filter(action => action.delivery === 'broker_accepted').length;
  const failed = result.results.length - accepted;
  const outcome = accepted === result.results.length ? 'sent' : accepted ? 'partial' : 'failed';
  if (result.executedActions !== accepted || result.failedActions !== failed || result.success !== (failed === 0) || result.outcome !== outcome) throw new Error('The scene summary did not match its action results. Check its history before running it again.');
  return result;
}

function mapRoutine(r: any): SmartRoutine {
  const isSchedule = r.type === 'schedule';
  const resolvedType: 'scene' | 'schedule' = isSchedule ? 'schedule' : 'scene';
  return {
    id: r.id,
    name: r.name,
    description: r.description || undefined,
    icon: r.icon || (resolvedType === 'schedule' ? 'clock' : 'sun'),
    type: resolvedType,
    roomId: r.room_id || 'all',
    scheduleTime: resolvedType === 'schedule' ? (r.schedule_time || undefined) : undefined,
    scheduleOffTime: resolvedType === 'schedule' ? (r.schedule_off_time || undefined) : undefined,
    repeatDays: Array.isArray(r.repeat_days) ? r.repeat_days : [],
    actions: Array.isArray(r.actions) ? r.actions : [],
    isActive: r.is_active !== undefined ? Boolean(r.is_active) : true,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export const routineApi = {
  getRoutines: async (homeId?: string): Promise<SmartRoutine[]> => {
    const url = homeId ? `/routines?homeId=${encodeURIComponent(homeId)}` : '/routines';
    const response = await api.get<{ success: boolean; routines: any[] }>(url);
    return response.routines.map(mapRoutine);
  },

  createRoutine: async (routine: Omit<SmartRoutine, 'id'>, homeId?: string): Promise<SmartRoutine> => {
    const response = await api.post<{ success: boolean; routine: any }>('/routines', { ...routine, homeId });
    return mapRoutine(response.routine);
  },

  updateRoutine: async (id: string, updates: Partial<SmartRoutine>): Promise<SmartRoutine> => {
    const payload = updates.type === 'scene'
      ? { ...updates, scheduleTime: null, scheduleOffTime: null, repeatDays: [] }
      : { ...updates,
        ...(Object.hasOwn(updates, 'scheduleTime') ? { scheduleTime: updates.scheduleTime || null } : {}),
        ...(Object.hasOwn(updates, 'scheduleOffTime') ? { scheduleOffTime: updates.scheduleOffTime || null } : {}),
      };
    const response = await api.put<{ success: boolean; routine: any }>(`/routines/${id}`, payload);
    return mapRoutine(response.routine);
  },

  deleteRoutine: async (id: string): Promise<boolean> => {
    const response = await api.del<{ success: boolean }>(`/routines/${id}`);
    return response.success;
  },

  runRoutine: async (id: string, requestId: string): Promise<SceneRunResult> => {
    const response = await api.post<unknown>(`/routines/${encodeURIComponent(id)}/run`, { requestId }, { timeoutMs: 20000 });
    return parseSceneRunResult(response, requestId);
  },
};
