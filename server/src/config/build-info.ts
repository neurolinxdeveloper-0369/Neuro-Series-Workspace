export const API_SERVICE = 'Neuro Series Smart Workspace API';
export const WEB_SERVICE = 'Neuro Series Smart Workspace Web';

/** Only public commit IDs are accepted; local and dirty working builds use development. */
export function buildRevision(value: unknown): string {
  return typeof value === 'string' && value.length === 40 && /^[0-9a-f]{40}$/i.test(value) ? value.toLowerCase() : 'development';
}

export function buildInfo(service: string, revision: unknown) {
  return { service, revision: buildRevision(revision) };
}

/** Availability alone cannot establish that the requested release is running. */
export function deploymentRevisionStatus(expected: unknown, api: unknown, web: unknown) {
  const revision = buildRevision(expected);
  const a = api && typeof api === 'object' && !Array.isArray(api) ? api as Record<string, unknown> : {};
  const w = web && typeof web === 'object' && !Array.isArray(web) ? web as Record<string, unknown> : {};
  const valid = revision !== 'development';
  return {
    apiCurrent: valid && a.status === 'healthy' && a.service === API_SERVICE && a.revision === revision,
    webCurrent: valid && w.service === WEB_SERVICE && w.revision === revision,
  };
}
