import type { RoutineActionDTO } from './routine.types.js';
export type SceneDelivery = 'broker_accepted' | 'not_sent' | 'unconfirmed';
export interface SceneActionResult {
  index: number;
  deviceId: string;
  device: string;
  channel: number;
  switchName: string;
  target: 'on' | 'off';
  sent: boolean;
  delivery: SceneDelivery;
  hardwareConfirmed: false;
  code?: string;
  reason?: string;
}
export interface SceneDispatchResult {
  success: boolean;
  runId: string;
  outcome: 'sent' | 'partial' | 'failed';
  executedActions: number;
  failedActions: number;
  results: SceneActionResult[];
  hardwareConfirmed: false;
  historySaved: boolean;
}
export class SceneExecutionError extends Error {
  constructor(message: string, public status: number, public code: string) { super(message); }
}
export const sceneReasons: Record<string, string> = {
  DEVICE_OFFLINE: 'Device is offline.',
  DEVICE_UNAVAILABLE: 'Device or switch is unavailable in this location.',
  INVALID_ACTION: 'The saved switch action is invalid.',
  ROUTINE_CHANGED: 'The routine changed or was removed before this command.',
  GATE_BUSY: 'A gate pulse must finish before another command.',
  COMMAND_UNCONFIRMED: 'The broker did not confirm this command. It may still reach the device.',
  BROKER_UNAVAILABLE: 'The broker is unavailable. No command was sent.',
  DATABASE_UNAVAILABLE: 'The command could not be prepared. Please try again.',
  HISTORY_UNAVAILABLE: 'The broker accepted the command, but its history could not be saved.',
  SCHEDULE_WINDOW_MISSED: 'The scheduled minute ended before this command could be sent. It was skipped, without catch-up.',
  SCHEDULE_CHANGED: 'The schedule was edited, paused or removed before this command could be sent. It was skipped.',
  SCHEDULE_RESULT_UNCONFIRMED: 'This earlier scheduled request has no complete result. Some commands may have arrived; it will not be sent again automatically.',
  SCHEDULE_COVERAGE_GAP: 'Scheduler history is incomplete for this interval. Earlier events or schedule revisions cannot be reconstructed. No catch-up commands were sent.',
};
export function sceneRequestId(value: unknown): string {
  if (typeof value !== 'string' || value.length !== 36 || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) throw new SceneExecutionError('Provide a valid scene request ID.', 400, 'INVALID_SCENE_REQUEST');
  return value.toLowerCase();
}
export function sceneFailure(error: unknown): SceneExecutionError {
  return error instanceof SceneExecutionError ? error : new SceneExecutionError('Scene execution is temporarily unavailable. Check its results before trying again.', 503, 'SCENE_UNAVAILABLE');
}
export function validateManualActionShape(actions: unknown): asserts actions is RoutineActionDTO[] {
  if (!Array.isArray(actions) || !actions.length || actions.length > 128 || actions.some(action => !action || typeof action !== 'object' ||
    typeof action.deviceId !== 'string' || !action.deviceId.length || action.deviceId.length > 64 || /[^A-Za-z0-9_-]/.test(action.deviceId) ||
    !Number.isInteger(action.channel) || action.channel < 1 || action.channel > 12 || typeof action.targetState !== 'boolean')) {
    throw new SceneExecutionError('Choose between 1 and 128 valid switch actions.', 400, 'INVALID_ACTION');
  }
}
