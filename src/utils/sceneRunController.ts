import type { SceneRunResult } from '../services/routine';

export interface SceneRequest { homeId: string; sceneId: string; }
export interface SceneRequestDependencies {
  isCurrent: () => boolean;
  createRequestId: () => string;
  send: (requestId: string) => Promise<SceneRunResult>;
}

/** Session-local pending keys survive home switches; retries cannot duplicate a lost response. */
export class SceneRunController {
  private generation = 0;
  private pending = false;
  private requests = new Map<string, string>();
  get busy(): boolean { return this.pending; }
  hasPending(request: SceneRequest): boolean { return this.requests.has(JSON.stringify([request.homeId, request.sceneId])); }
  forgetPending(request: SceneRequest): boolean {
    if (this.pending) return false;
    return this.requests.delete(JSON.stringify([request.homeId, request.sceneId]));
  }
  cancel(): void { this.generation++; this.pending = false; }

  async run(request: SceneRequest, deps: SceneRequestDependencies): Promise<SceneRunResult | null> {
    if (this.pending || !deps.isCurrent()) return null;
    const key = JSON.stringify([request.homeId, request.sceneId]);
    let requestId = this.requests.get(key);
    if (!requestId) { requestId = deps.createRequestId(); this.requests.set(key, requestId); }
    const generation = ++this.generation;
    const current = () => generation === this.generation && deps.isCurrent();
    this.pending = true;
    try {
      const result = await deps.send(requestId);
      if (!current()) return null;
      if (!result || result.requestId !== requestId) throw new Error('The scene request could not be confirmed.');
      this.requests.delete(key);
      return result;
    } catch (error) {
      if (!current()) return null;
      // A timeout, 5xx, or busy/unconfirmed response may follow actual publication.
      // Keep its key so an explicit retry asks for that same durable request.
      const status = error && typeof error === 'object' ? (error as { status?: number }).status : undefined;
      if (status && [400, 401, 403, 404, 422].includes(status)) this.requests.delete(key);
      throw error;
    } finally { if (generation === this.generation) this.pending = false; }
  }
}

export function sceneRunFailure(error: unknown): string {
  const value = error && typeof error === 'object' ? error as { status?: number; code?: string } : {};
  if (value.status === 401) return 'Sign in again before running this scene.';
  if (value.status === 403 || value.status === 404) return 'This scene or home is no longer available to your account. Refresh your routines.';
  if (value.code === 'SCENE_RUN_UNCONFIRMED') return 'The earlier scene request could not be confirmed. Check Routine history and device states before starting another run.';
  if (value.status === 409) return 'A scene request is already running or its result is unconfirmed. Wait before retrying the same request.';
  if (value.status === 400 || value.status === 422) return 'This scene cannot be run with its current settings. Review its devices and actions.';
  if (value.status === 429) return 'Too many scene requests. Wait a moment before checking again.';
  return 'The scene result could not be confirmed. Check Routine history and device states before trying again. Retrying keeps the original request.';
}
