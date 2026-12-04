const placeholder = /(?:replace[_ -]?(?:me|with)|change[_ -]?me|placeholder|your[_ -](?:secret|password)|neuro_jwt_secret_key_|neurolinxdb20|neuroseriesemqx20)/i;

export function requireJwtSecret(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) < 32 || placeholder.test(value)) {
    throw new Error('Set JWT_SECRET to a managed, randomly generated secret of at least 32 bytes.');
  }
  return value;
}

export function databaseUrlForRuntime(source: Record<string, string | undefined>): string {
  const production = source.NODE_ENV === 'production' || source.APP_ENV === 'production' || source.APP_ENV === 'staging';
  const configured = source.DATABASE_URL;
  if (!production) return configured || 'postgresql://localhost:5439/neurolinx_smart_workspace';
  try {
    if (!configured) throw new Error('Missing');
    const url = new URL(configured);
    const password = decodeURIComponent(url.password);
    // pg-connection-string applies query parameters after URL userinfo. A
    // ?password= override must not bypass the credential checked here.
    const identityKeys = new Set(['user', 'password', 'host', 'hostaddr', 'port', 'database', 'dbname', 'service', 'passfile']);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.pathname || url.pathname === '/'
      || !password.trim() || Buffer.byteLength(password) < 24 || placeholder.test(password) || url.hash
      || [...url.searchParams.keys()].some(key => identityKeys.has(key.toLowerCase()))) throw new Error('Invalid');
    return configured;
  } catch { throw new Error('Set an explicit DATABASE_URL with a managed database password of at least 24 bytes; URL-encode its password.'); }
}
