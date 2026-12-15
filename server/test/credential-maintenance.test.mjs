import assert from 'node:assert/strict';
import { createHmac, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import pg from 'pg';
import { createMaintenanceClient, createScramVerifier, decryptWifiWithKey, deriveWifiKey, encryptWifiWithKey, maintainCredentials,
  parseMaintenanceOptions, replacementDatabaseUrl, validateMaintenanceInput, verifyRotatedCredentials, writeExclusiveEncryptedBackup } from '../dist/ops/credential-maintenance.js';

const input = () => ({ oldDatabaseUrl: 'postgresql://fixture:weak@127.0.0.1/fixture_db', oldJwtSecret: 'legacy-weak-fixture',
  newJwtSecret: randomBytes(32).toString('hex'), newDatabasePassword: randomBytes(32).toString('base64url'), expectedDatabase: 'fixture_db', expectedRole: 'fixture' });
const id = '00000000-0000-4000-8000-000000000001';
const cipher = (secret, plaintext = 'FixtureWiFiPassword!') => encryptWifiWithKey(Buffer.from(plaintext), deriveWifiKey(secret));
const apply = { apply: true, maintenanceAcknowledged: true, backupPath: join(tmpdir(), 'inert-credential-fixture.json') };

function memoryClient(rows, { failRole = false, identity = {}, failCommit = false } = {}) {
  const calls = [], initial = structuredClone(rows);
  let stored = structuredClone(rows);
  return {
    calls, get rows() { return stored; },
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql === 'ROLLBACK') stored = structuredClone(initial);
      if (sql.startsWith('SELECT current_database')) return { rows: [{ database: 'fixture_db', role: 'fixture', session_role: 'fixture', ...identity }], rowCount: 1 };
      if (sql.startsWith('SELECT rolcanlogin')) return { rows: [{ rolcanlogin: true }], rowCount: 1 };
      if (sql.startsWith('SELECT pg_try_advisory')) return { rows: [{ locked: true }], rowCount: 1 };
      if (sql.startsWith('SELECT id::text')) return { rows: structuredClone(stored), rowCount: stored.length };
      if (sql.startsWith('UPDATE public.homes')) {
        const row = stored.find(row => row.id === values[1] && row.ciphertext === values[2]);
        if (row) row.ciphertext = values[0];
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      if (sql.startsWith('ALTER ROLE') && failRole) throw new Error('private-driver-detail');
      if (sql === 'COMMIT' && failCommit) throw new Error('private-driver-detail');
      return { rows: [], rowCount: null };
    },
  };
}

test('maintenance dry-run is the default, accepts weak old credentials, and rejects unsafe or weak replacement inputs', async () => {
  assert.deepEqual(parseMaintenanceOptions([]), { apply: false, maintenanceAcknowledged: false });
  for (const args of [['--apply', '--dry-run'], ['--acknowledge-maintenance'], ['--apply', '--apply'], ['--password=do-not-echo']]) {
    assert.throws(() => parseMaintenanceOptions(args), error => !error.message.includes('do-not-echo'));
  }
  const values = input();
  validateMaintenanceInput(values);
  for (const changes of [{ newJwtSecret: 'short' }, { newJwtSecret: 'replace_with_a_random_secret_of_at_least_32_bytes' },
    { newDatabasePassword: 'short' }, { newDatabasePassword: 'replace_with_a_random_database_password' },
    { newDatabasePassword: 'nonascii-password-'.repeat(3) + '\u00a0' }, { expectedDatabase: 'other' }, { expectedRole: 'other' },
    { oldDatabaseUrl: values.oldDatabaseUrl + '?password=override' }, { oldDatabaseUrl: values.oldDatabaseUrl + '?options=-crole=other' }]) {
    assert.throws(() => validateMaintenanceInput({ ...values, ...changes }));
  }
  const reserved = { ...values, newDatabasePassword: 'a'.repeat(24) + '%#?@:/+' };
  assert.equal(decodeURIComponent(new URL(replacementDatabaseUrl(reserved)).password), reserved.newDatabasePassword);
  const original = cipher(values.oldJwtSecret), client = memoryClient([{ id, ciphertext: original }]);
  let backups = 0;
  const result = await maintainCredentials(client, values, parseMaintenanceOptions([]), async () => { backups++; });
  assert.equal(result.mode, 'dry-run'); assert.equal(result.credentialsVerified, 1); assert.equal(backups, 0);
  assert.equal(client.rows[0].ciphertext, original);
  assert.equal(client.calls.some(call => /^(?:UPDATE|ALTER ROLE|COMMIT)/.test(call.sql)), false);
});

test('apply backs up only encrypted rows before mutation and preserves Wi-Fi under the replacement JWT', async () => {
  const values = input(), original = cipher(values.oldJwtSecret), client = memoryClient([{ id, ciphertext: original }]);
  let backup;
  const result = await maintainCredentials(client, values, apply, async (_path, body) => {
    assert.equal(client.calls.some(call => call.sql.startsWith('UPDATE') || call.sql.startsWith('ALTER ROLE')), false);
    backup = structuredClone(body);
  });
  assert.equal(result.mode, 'applied'); assert.equal(result.credentialsReencrypted, 1);
  assert.equal(decryptWifiWithKey(client.rows[0].ciphertext, deriveWifiKey(values.newJwtSecret)).toString(), 'FixtureWiFiPassword!');
  assert.throws(() => decryptWifiWithKey(client.rows[0].ciphertext, deriveWifiKey(values.oldJwtSecret)));
  assert.deepEqual(backup.rows, [{ id, ciphertext: original }]);
  const serialized = JSON.stringify(backup);
  for (const secret of [values.oldJwtSecret, values.newJwtSecret, values.newDatabasePassword, values.oldDatabaseUrl, 'FixtureWiFiPassword!']) assert.equal(serialized.includes(secret), false);
  assert.notEqual(backup.beforeFingerprint, backup.afterFingerprint);
  const roleSql = client.calls.find(call => call.sql.startsWith('ALTER ROLE')).sql;
  assert.ok(roleSql.includes('SCRAM-SHA-256$4096:'));
  assert.equal(roleSql.includes(values.newDatabasePassword), false);
  assert.ok(client.calls.findIndex(call => call.sql.startsWith('LOCK TABLE')) < client.calls.findIndex(call => call.sql.startsWith('SELECT id::text')));
});

test('every old ciphertext must authenticate before any backup, row update, or role mutation', async () => {
  const values = input(), original = cipher(values.oldJwtSecret);
  for (const invalid of [cipher('different-old-fixture'), 'not-a-ciphertext', original.slice(0, -1)]) {
    const client = memoryClient([{ id, ciphertext: original }, { id: '00000000-0000-4000-8000-000000000002', ciphertext: invalid }]);
    let backups = 0;
    await assert.rejects(maintainCredentials(client, values, apply, async () => { backups++; }), error => error.code === 'UNREADABLE_WIFI');
    assert.equal(backups, 0); assert.equal(client.rows[0].ciphertext, original);
    assert.equal(client.calls.some(call => /^(?:UPDATE|ALTER ROLE|COMMIT)/.test(call.sql)), false);
  }
});

test('database role change failure rolls back ciphertexts and commit acknowledgement loss is reported as unknown', async () => {
  const values = input(), original = cipher(values.oldJwtSecret);
  const failed = memoryClient([{ id, ciphertext: original }], { failRole: true });
  await assert.rejects(maintainCredentials(failed, values, apply, async () => {}), error => error.code === 'ROTATION_FAILED' && !error.message.includes('private-driver-detail'));
  assert.equal(failed.rows[0].ciphertext, original); assert.equal(failed.calls.at(-1).sql, 'ROLLBACK');
  const uncertain = memoryClient([{ id, ciphertext: original }], { failCommit: true });
  await assert.rejects(maintainCredentials(uncertain, values, apply, async () => {}), error => error.code === 'COMMIT_UNKNOWN' && /do not rerun/.test(error.message));
});

test('apply refuses missing acknowledgement, wrong connected identity, and failed backup before mutation', async () => {
  const values = input(), original = cipher(values.oldJwtSecret);
  for (const options of [{ ...apply, maintenanceAcknowledged: false }, { ...apply, backupPath: undefined }]) {
    const client = memoryClient([{ id, ciphertext: original }]);
    await assert.rejects(maintainCredentials(client, values, options), error => error.code === 'MAINTENANCE_REQUIRED');
    assert.equal(client.calls.length, 0);
  }
  for (const options of [{ ...apply, apply: 'true' }, { ...apply, maintenanceAcknowledged: 'true' }, {}]) {
    const client = memoryClient([{ id, ciphertext: original }]);
    await assert.rejects(maintainCredentials(client, values, options), error => error.code === 'INVALID_FLAGS');
    assert.equal(client.calls.length, 0);
  }
  const wrong = memoryClient([{ id, ciphertext: original }], { identity: { session_role: 'administrator' } });
  await assert.rejects(maintainCredentials(wrong, values, apply, async () => {}), error => error.code === 'WRONG_TARGET');
  const failed = memoryClient([{ id, ciphertext: original }]);
  await assert.rejects(maintainCredentials(failed, values, apply, async () => { throw new Error('private-backup-detail'); }), error => error.code === 'ROTATION_FAILED' && !error.message.includes('private-backup-detail'));
  assert.equal(failed.calls.some(call => /^(?:UPDATE|ALTER ROLE|COMMIT)/.test(call.sql)), false);
});

test('generated SCRAM verifier matches the independent PostgreSQL SHA-256 derivation', () => {
  const password = randomBytes(32).toString('base64url'), verifier = createScramVerifier(password);
  const [, iterations, salt, stored, server] = /^SCRAM-SHA-256\$(\d+):([^$]+)\$([^:]+):(.+)$/.exec(verifier);
  const salted = pbkdf2Sync(password, Buffer.from(salt, 'base64'), Number(iterations), 32, 'sha256');
  assert.equal(createHash('sha256').update(createHmac('sha256', salted).update('Client Key').digest()).digest('base64'), stored);
  assert.equal(createHmac('sha256', salted).update('Server Key').digest('base64'), server);
  assert.notEqual(createScramVerifier(password), verifier);
});

test('fresh verification requires new-credential success and old-credential invalid-password rejection', async () => {
  const values = input();
  for (const oldFailure of [undefined, Object.assign(new Error('private-driver-detail'), { code: 'ECONNREFUSED' }), Object.assign(new Error('private-driver-detail'), { code: '28P01' })]) {
    let connections = 0, closed = 0;
    const factory = () => {
      const retired = connections++ === 1;
      return { async connect() { if (retired && oldFailure) throw oldFailure; },
        async query() { return { rows: [{ database: values.expectedDatabase, role: values.expectedRole, session_role: values.expectedRole }] }; },
        async end() { closed++; } };
    };
    if (oldFailure?.code === '28P01') await verifyRotatedCredentials(values, factory);
    else await assert.rejects(verifyRotatedCredentials(values, factory), error => error.code === 'POST_COMMIT_VERIFICATION_FAILED' && !error.message.includes('private-driver-detail'));
    assert.equal(connections, 2); assert.equal(closed, 2);
  }
});

test('maintenance clients handle asynchronous idle errors without an uncaught raw exception', context => {
  context.mock.method(pg, 'Client', function () { return new EventEmitter(); });
  const client = createMaintenanceClient('inert-fixture', 'inert-fixture');
  assert.equal(client.listenerCount('error'), 1);
  assert.doesNotThrow(() => client.emit('error', new Error('private-driver-detail')));
});

test('encrypted backup is exclusive and never overwrites an existing recovery file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'neuro-credential-backup-')), path = join(directory, 'backup.json');
  try {
    await writeFile(path, 'existing recovery data');
    await assert.rejects(writeExclusiveEncryptedBackup(path, {}), error => error.code === 'BACKUP_FAILED');
    assert.equal(await readFile(path, 'utf8'), 'existing recovery data');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('encrypted backup is durably created with mode0600 on a POSIX filesystem', { skip: process.platform === 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'neuro-credential-backup-')), path = join(directory, 'backup.json');
  try {
    await writeExclusiveEncryptedBackup(path, { format: 'neuro-credential-maintenance-v1', rows: [] });
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).rows, []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
