import { createCipheriv, createDecipheriv, createHash, createHmac, pbkdf2Sync, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { open } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { databaseUrlForRuntime, requireJwtSecret } from '../config/secret-policy.js';

// This operator entry point deliberately does not import ENV, the application pool,
// HTTP server, MQTT client, or dotenv. Importing it never starts maintenance.
const SALT = 'neuro-series-homes-salt-2026';
const FORMAT = 'neuro-credential-maintenance-v1';
const identityQuery = 'SELECT current_database() AS database, current_user AS role, session_user AS session_role';

export interface MaintenanceClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}
export interface MaintenanceInput {
  oldDatabaseUrl: string;
  oldJwtSecret: string;
  newJwtSecret: string;
  newDatabasePassword: string;
  expectedDatabase: string;
  expectedRole: string;
}
export interface MaintenanceOptions { apply: boolean; maintenanceAcknowledged: boolean; backupPath?: string }
interface CipherRow { id: string; ciphertext: string }
export interface EncryptedBackup {
  format: typeof FORMAT;
  operationId: string;
  createdAt: string;
  database: string;
  role: string;
  beforeFingerprint: string;
  afterFingerprint: string;
  rows: CipherRow[];
}
export class CredentialMaintenanceError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const fail = (code: string, message: string): never => { throw new CredentialMaintenanceError(code, message); };

export function validateMaintenanceInput(input: MaintenanceInput): URL {
  try {
    if (!input || typeof input.oldJwtSecret !== 'string' || !input.oldJwtSecret.length || input.oldJwtSecret.length > 8192 ||
      typeof input.expectedDatabase !== 'string' || !input.expectedDatabase.length || Buffer.byteLength(input.expectedDatabase) > 63 || /[\u0000-\u001f\u007f]/.test(input.expectedDatabase) ||
      typeof input.expectedRole !== 'string' || !input.expectedRole.length || Buffer.byteLength(input.expectedRole) > 63 || /[\u0000-\u001f\u007f]/.test(input.expectedRole)) throw new Error();
    requireJwtSecret(input.newJwtSecret);
    if (input.newJwtSecret === input.oldJwtSecret || typeof input.newDatabasePassword !== 'string' ||
      !/^[\x21-\x7e]{24,1024}$/.test(input.newDatabasePassword)) throw new Error();
    const oldUrl = new URL(input.oldDatabaseUrl);
    const forbidden = new Set(['user', 'password', 'host', 'hostaddr', 'port', 'database', 'dbname', 'service', 'passfile', 'options']);
    if (!['postgres:', 'postgresql:'].includes(oldUrl.protocol) || !oldUrl.hostname || oldUrl.hash || !oldUrl.password ||
      decodeURIComponent(oldUrl.username) !== input.expectedRole || decodeURIComponent(oldUrl.pathname.slice(1)) !== input.expectedDatabase ||
      [...oldUrl.searchParams.keys()].some(key => forbidden.has(key.toLowerCase())) ||
      decodeURIComponent(oldUrl.password) === input.newDatabasePassword) throw new Error();
    const newUrl = new URL(oldUrl);
    newUrl.password = encodeURIComponent(input.newDatabasePassword);
    databaseUrlForRuntime({ NODE_ENV: 'production', DATABASE_URL: newUrl.href });
    return oldUrl;
  } catch { return fail('INVALID_INPUT', 'Supply exact expected database/role, existing credentials, a different strong JWT, and a different strong ASCII database password.'); }
}

export function replacementDatabaseUrl(input: MaintenanceInput): string {
  const url = validateMaintenanceInput(input);
  url.password = encodeURIComponent(input.newDatabasePassword);
  return url.href;
}

export function deriveWifiKey(secret: string): Buffer { return scryptSync(secret, SALT, 32); }
export function encryptWifiWithKey(plaintext: Buffer, key: Buffer): string {
  const iv = randomBytes(16), cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted.toString('hex')}`;
}
export function decryptWifiWithKey(ciphertext: string, key: Buffer): Buffer {
  if (typeof ciphertext !== 'string' || !/^[0-9a-f]{32}:[0-9a-f]{32}:(?:[0-9a-f]{2})*$/i.test(ciphertext)) {
    return fail('UNREADABLE_WIFI', 'A stored Wi-Fi credential could not be authenticated. No rotation was committed.');
  }
  try {
    const [iv, tag, encrypted] = ciphertext.split(':');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'hex')), decipher.final()]);
  } catch { return fail('UNREADABLE_WIFI', 'A stored Wi-Fi credential could not be authenticated. No rotation was committed.'); }
}

export function createScramVerifier(password: string): string {
  // ASCII avoids SASLprep normalization differences between PostgreSQL clients.
  if (!/^[\x21-\x7e]{24,1024}$/.test(password)) return fail('INVALID_INPUT', 'The new database password must be strong printable ASCII.');
  const salt = randomBytes(16), salted = pbkdf2Sync(password, salt, 4096, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  const verifier = `SCRAM-SHA-256$4096:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
  salted.fill(0); clientKey.fill(0);
  if (!/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/.test(verifier)) {
    return fail('INVALID_VERIFIER', 'A valid password verifier could not be generated.');
  }
  return verifier;
}

export async function writeExclusiveEncryptedBackup(path: string, backup: EncryptedBackup): Promise<void> {
  if (!isAbsolute(path)) return fail('BACKUP_FAILED', 'Apply requires an absolute private backup path.');
  let handle;
  try {
    // O_EXCL refuses existing files and symlink targets. No plaintext or key is stored.
    handle = await open(path, 'wx', 0o600);
    await handle.chmod(0o600);
    if (((await handle.stat()).mode & 0o777) !== 0o600) throw new Error();
    await handle.writeFile(JSON.stringify(backup) + '\n', 'utf8');
    await handle.sync();
    await handle.close(); handle = undefined;
    const directory = await open(dirname(path), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } catch {
    await handle?.close().catch(() => {});
    return fail('BACKUP_FAILED', 'A private exclusive backup could not be durably written. No rotation was committed.');
  }
}

function assertIdentity(rows: Record<string, unknown>[], input: MaintenanceInput) {
  const identity = rows[0];
  if (rows.length !== 1 || identity.database !== input.expectedDatabase || identity.role !== input.expectedRole || identity.session_role !== input.expectedRole) {
    return fail('WRONG_TARGET', 'Connected database/session role does not match the explicit expected target.');
  }
}
const fingerprint = (rows: CipherRow[]) => createHash('sha256').update(JSON.stringify(rows)).digest('hex');

export async function maintainCredentials(client: MaintenanceClient, input: MaintenanceInput, options: MaintenanceOptions,
  writeBackup: (path: string, backup: EncryptedBackup) => Promise<void> = writeExclusiveEncryptedBackup) {
  validateMaintenanceInput(input);
  if (typeof options?.apply !== 'boolean' || typeof options.maintenanceAcknowledged !== 'boolean') {
    return fail('INVALID_FLAGS', 'Maintenance mode and acknowledgement must be explicit boolean values.');
  }
  if (options.apply && (!options.maintenanceAcknowledged || !options.backupPath || !isAbsolute(options.backupPath))) {
    return fail('MAINTENANCE_REQUIRED', 'Apply requires explicit maintenance acknowledgement and an absolute exclusive backup path.');
  }
  let transaction = false, committing = false;
  const oldKey = deriveWifiKey(input.oldJwtSecret), newKey = deriveWifiKey(input.newJwtSecret);
  try {
    await client.query('BEGIN'); transaction = true;
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='30s'");
    assertIdentity((await client.query(identityQuery)).rows, input);
    const role = (await client.query('SELECT rolcanlogin FROM pg_catalog.pg_roles WHERE rolname=current_user')).rows[0];
    if (role?.rolcanlogin !== true) return fail('WRONG_TARGET', 'The expected current role must be login-capable.');
    const lock = (await client.query("SELECT pg_try_advisory_xact_lock(hashtext('neuro-credential-maintenance-v1')) AS locked")).rows[0];
    if (lock?.locked !== true) return fail('MAINTENANCE_BUSY', 'Another credential maintenance operation is active.');
    await client.query('LOCK TABLE public.homes IN SHARE ROW EXCLUSIVE MODE');
    const rows = (await client.query("SELECT id::text AS id,wifi_password_encrypted AS ciphertext FROM public.homes WHERE wifi_password_encrypted IS NOT NULL AND wifi_password_encrypted<>'' ORDER BY id")).rows;
    const before: CipherRow[] = [], after: CipherRow[] = [];
    // Authenticate and verify the entire set before backup creation or any SQL mutation.
    for (const row of rows) {
      if (typeof row.id !== 'string' || typeof row.ciphertext !== 'string') return fail('UNREADABLE_WIFI', 'Stored Wi-Fi rows have an unexpected format.');
      const plaintext = decryptWifiWithKey(row.ciphertext, oldKey);
      try {
        const encrypted = encryptWifiWithKey(plaintext, newKey), verified = decryptWifiWithKey(encrypted, newKey);
        try { if (!plaintext.equals(verified)) return fail('UNREADABLE_WIFI', 'A re-encrypted Wi-Fi credential did not verify.'); }
        finally { verified.fill(0); }
        before.push({ id: row.id, ciphertext: row.ciphertext }); after.push({ id: row.id, ciphertext: encrypted });
      } finally { plaintext.fill(0); }
    }
    const operationId = randomUUID();
    if (!options.apply) {
      await client.query('ROLLBACK'); transaction = false;
      return { mode: 'dry-run' as const, operationId, credentialsVerified: before.length, credentialsReencrypted: 0 };
    }
    const verifier = createScramVerifier(input.newDatabasePassword);
    await writeBackup(options.backupPath!, { format: FORMAT, operationId, createdAt: new Date().toISOString(),
      database: input.expectedDatabase, role: input.expectedRole, beforeFingerprint: fingerprint(before), afterFingerprint: fingerprint(after), rows: before });
    for (const [index, row] of after.entries()) {
      const changed = await client.query('UPDATE public.homes SET wifi_password_encrypted=$1 WHERE id=$2::uuid AND wifi_password_encrypted=$3', [row.ciphertext, row.id, before[index].ciphertext]);
      if (changed.rowCount !== 1) return fail('ROWS_CHANGED', 'Wi-Fi rows changed during maintenance. No rotation was committed.');
    }
    // Only a generated verifier enters SQL, never the raw database password.
    await client.query(`ALTER ROLE ${pg.escapeIdentifier(input.expectedRole)} PASSWORD ${pg.escapeLiteral(verifier)}`);
    committing = true;
    await client.query('COMMIT'); transaction = false; committing = false;
    return { mode: 'applied' as const, operationId, credentialsVerified: before.length, credentialsReencrypted: after.length };
  } catch (error) {
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    if (committing) return fail('COMMIT_UNKNOWN', 'Commit acknowledgement was lost. Keep the API stopped and reconcile the protected backup fingerprints; do not rerun automatically.');
    if (error instanceof CredentialMaintenanceError) throw error;
    return fail('ROTATION_FAILED', 'Credential maintenance failed before an acknowledged commit. Keep the API stopped; no driver or credential details are printed.');
  } finally { oldKey.fill(0); newKey.fill(0); }
}

export function parseMaintenanceOptions(args: string[]): MaintenanceOptions {
  if (new Set(args).size !== args.length || args.some(arg => !['--dry-run', '--apply', '--acknowledge-maintenance'].includes(arg)) ||
    args.includes('--dry-run') && args.includes('--apply') || args.includes('--acknowledge-maintenance') && !args.includes('--apply')) {
    return fail('INVALID_FLAGS', 'Use no flags for dry-run, or --apply --acknowledge-maintenance. Never put credentials in arguments.');
  }
  return { apply: args.includes('--apply'), maintenanceAcknowledged: args.includes('--acknowledge-maintenance') };
}

export function createMaintenanceClient(connectionString: string, applicationName: string) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 30000, application_name: applicationName });
  // pg also emits idle connection failures outside query promises. Never let
  // those print a raw driver exception; subsequent queries fail through the safe boundary.
  client.on('error', () => {});
  return client;
}

export async function verifyRotatedCredentials(input: MaintenanceInput, createClient = createMaintenanceClient): Promise<void> {
  const fresh = createClient(replacementDatabaseUrl(input), 'neuro-credential-maintenance-verify');
  try { await fresh.connect(); assertIdentity((await fresh.query(identityQuery)).rows, input); }
  catch { return fail('POST_COMMIT_VERIFICATION_FAILED', 'Rotation committed, but fresh-connection verification failed. Keep the API stopped and reconcile; do not rerun or restore old secrets automatically.'); }
  finally { await fresh.end().catch(() => {}); }
  const retired = createClient(input.oldDatabaseUrl, 'neuro-credential-maintenance-negative-control');
  let oldPasswordRejected = false;
  try { await retired.connect(); }
  catch (error) { oldPasswordRejected = (error as { code?: unknown })?.code === '28P01'; }
  finally { await retired.end().catch(() => {}); }
  if (!oldPasswordRejected) return fail('POST_COMMIT_VERIFICATION_FAILED', 'Rotation committed, but rejection of the old database password was not proven. Keep the API stopped and reconcile; do not rerun or restore old secrets automatically.');
}

export async function runMaintenanceCli(args: string[], source: Record<string, string | undefined>) {
  const options = parseMaintenanceOptions(args);
  options.backupPath = source.NEURO_MAINT_BACKUP_PATH;
  const input: MaintenanceInput = {
    oldDatabaseUrl: source.NEURO_MAINT_OLD_DATABASE_URL || '', oldJwtSecret: source.NEURO_MAINT_OLD_JWT_SECRET || '',
    newJwtSecret: source.NEURO_MAINT_NEW_JWT_SECRET || '', newDatabasePassword: source.NEURO_MAINT_NEW_DB_PASSWORD || '',
    expectedDatabase: source.NEURO_MAINT_EXPECT_DATABASE || '', expectedRole: source.NEURO_MAINT_EXPECT_ROLE || '',
  };
  validateMaintenanceInput(input);
  if (options.apply && !options.maintenanceAcknowledged) return fail('MAINTENANCE_REQUIRED', 'Apply requires --acknowledge-maintenance after stopping all API writers.');
  const client = createMaintenanceClient(input.oldDatabaseUrl, 'neuro-credential-maintenance');
  let result;
  try { await client.connect(); result = await maintainCredentials(client, input, options); }
  catch (error) {
    if (error instanceof CredentialMaintenanceError) throw error;
    return fail('CONNECTION_FAILED', 'The maintenance database connection failed. No connection or credential details are printed.');
  } finally { await client.end().catch(() => {}); }
  if (options.apply) await verifyRotatedCredentials(input);
  return result;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runMaintenanceCli(process.argv.slice(2), process.env).then(result => {
    process.stdout.write(JSON.stringify(result) + '\n');
  }).catch(error => {
    const safe = error instanceof CredentialMaintenanceError ? `${error.code}: ${error.message}` : 'Maintenance failed. No details are printed.';
    process.stderr.write(safe + '\n'); process.exitCode = 1;
  });
}
