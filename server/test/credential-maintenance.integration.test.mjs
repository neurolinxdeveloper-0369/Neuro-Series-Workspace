import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import { createScramVerifier, decryptWifiWithKey, deriveWifiKey, encryptWifiWithKey, maintainCredentials, replacementDatabaseUrl, verifyRotatedCredentials } from '../dist/ops/credential-maintenance.js';

// Explicit opt-in, separate from the application's normal integration database.
test('credential maintenance preserves Wi-Fi and rolls back failures in an isolated loopback database/role', {
  skip: !process.env.NEURO_CREDENTIAL_TEST_ADMIN_URL,
}, async context => {
  const adminUrl = new URL(process.env.NEURO_CREDENTIAL_TEST_ADMIN_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(adminUrl.hostname), 'Only disposable loopback PostgreSQL is permitted');
  const admin = new pg.Client({ connectionString: adminUrl.href });
  const suffix = randomUUID().replaceAll('-', ''), role = 'credential_role_' + suffix, database = 'credential_db_' + suffix;
  const oldPassword = randomBytes(32).toString('base64url');
  const oldUrl = new URL(adminUrl); oldUrl.username = role; oldUrl.password = oldPassword; oldUrl.pathname = '/' + database;
  const input = { oldDatabaseUrl: oldUrl.href, oldJwtSecret: 'weak-legacy-jwt-fixture', newJwtSecret: randomBytes(32).toString('hex'),
    newDatabasePassword: randomBytes(32).toString('base64url'), expectedDatabase: database, expectedRole: role };
  const ids = Array.from({ length: 3 }, () => randomUUID());
  const original = encryptWifiWithKey(Buffer.from('PreservedWiFiFixture!'), deriveWifiKey(input.oldJwtSecret));
  const options = { apply: true, maintenanceAcknowledged: true, backupPath: resolve('inert-database-fixture-backup.json') };
  let client, originalHba, hbaPath, databaseCreated = false, roleCreated = false;
  const connect = async connectionString => { const connection = new pg.Client({ connectionString, connectionTimeoutMillis: 2000 }); try { await connection.connect(); return connection; } catch (error) { await connection.end().catch(() => {}); throw error; } };
  const refuses = async connectionString => {
    let connection;
    try { connection = await connect(connectionString); return false; }
    catch (error) { if (error.code === '28P01') return true; throw new Error('Unexpected local fixture authentication failure'); }
    finally { await connection?.end(); }
  };
  try {
    await admin.connect();
    await admin.query(`CREATE ROLE ${pg.escapeIdentifier(role)} LOGIN PASSWORD ${pg.escapeLiteral(createScramVerifier(oldPassword))}`); roleCreated = true;
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(database)} OWNER ${pg.escapeIdentifier(role)}`); databaseCreated = true;
    if (process.env.NEURO_CREDENTIAL_TEST_PGDATA) {
      // Optional temporary rule is scoped solely to this new fixture DB+role.
      const actual = (await admin.query('SHOW data_directory')).rows[0].data_directory;
      const canonical = value => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value);
      assert.equal(canonical(actual), canonical(process.env.NEURO_CREDENTIAL_TEST_PGDATA));
      hbaPath = join(process.env.NEURO_CREDENTIAL_TEST_PGDATA, 'pg_hba.conf');
      originalHba = await readFile(hbaPath, 'utf8');
      await writeFile(hbaPath, `host ${database} ${role} 127.0.0.1/32 scram-sha-256\n` + originalHba);
      await admin.query('SELECT pg_reload_conf()');
    }
    const wrongUrl = new URL(oldUrl); wrongUrl.password = randomBytes(32).toString('base64url');
    let authenticated = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      if (await refuses(wrongUrl.href)) { authenticated = true; break; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(authenticated, true, 'Fixture must enforce password authentication; trust cannot prove rotation');
    client = await connect(oldUrl.href);
    await client.query('CREATE TABLE public.homes(id UUID PRIMARY KEY,wifi_password_encrypted TEXT)');
    await client.query('INSERT INTO public.homes VALUES($1,$4),($2,NULL),($3,\'\')', [...ids, original]);
    const readRows = async () => (await client.query('SELECT id,wifi_password_encrypted FROM public.homes ORDER BY id')).rows;
    const before = await readRows();
    await context.test('dry-run verifies legacy Wi-Fi without changing rows or role password', async () => {
      const result = await maintainCredentials(client, input, { apply: false, maintenanceAcknowledged: false });
      assert.equal(result.credentialsVerified, 1); assert.deepEqual(await readRows(), before);
      const fresh = await connect(oldUrl.href); await fresh.end();
      assert.equal(await refuses(replacementDatabaseUrl(input)), true);
    });
    await context.test('incorrect old encryption key causes no ciphertext or role mutation', async () => {
      let backups = 0;
      await assert.rejects(maintainCredentials(client, { ...input, oldJwtSecret: 'wrong-old-fixture' }, options, async () => { backups++; }), error => error.code === 'UNREADABLE_WIFI');
      assert.equal(backups, 0); assert.deepEqual(await readRows(), before);
      assert.equal(await refuses(replacementDatabaseUrl(input)), true);
    });
    await context.test('failure installing the role verifier rolls back already-updated ciphertext', async () => {
      const failingClient = { query: (sql, values) => sql.startsWith('ALTER ROLE') ? Promise.reject(new Error('inert role-change failure')) : client.query(sql, values) };
      await assert.rejects(maintainCredentials(failingClient, input, options, async () => {}), error => error.code === 'ROTATION_FAILED');
      assert.deepEqual(await readRows(), before);
      const fresh = await connect(oldUrl.href); await fresh.end();
      assert.equal(await refuses(replacementDatabaseUrl(input)), true);
    });
    await context.test('apply blocks home writers and commits preserved Wi-Fi with a real SCRAM password change', async () => {
      let backup;
      const result = await maintainCredentials(client, input, options, async (_path, body) => {
        backup = body;
        const writer = await connect(oldUrl.href);
        try {
          await writer.query("SET lock_timeout='100ms'");
          await assert.rejects(writer.query('UPDATE public.homes SET wifi_password_encrypted=NULL WHERE id=$1', [ids[0]]), error => error.code === '55P03');
        } finally { await writer.end(); }
      });
      assert.equal(result.mode, 'applied'); assert.deepEqual(backup.rows, [{ id: ids[0], ciphertext: original }]);
      const after = await readRows(), encrypted = after.find(row => row.id === ids[0]).wifi_password_encrypted;
      assert.notEqual(encrypted, original);
      assert.equal(decryptWifiWithKey(encrypted, deriveWifiKey(input.newJwtSecret)).toString(), 'PreservedWiFiFixture!');
      assert.equal(after.find(row => row.id === ids[1]).wifi_password_encrypted, null);
      assert.equal(after.find(row => row.id === ids[2]).wifi_password_encrypted, '');
      const fresh = await connect(replacementDatabaseUrl(input));
      assert.equal((await fresh.query('SELECT current_user')).rows[0].current_user, role); await fresh.end();
      assert.equal(await refuses(oldUrl.href), true);
      await verifyRotatedCredentials(input);
      const verifier = (await admin.query('SELECT rolpassword FROM pg_authid WHERE rolname=$1', [role])).rows[0].rolpassword;
      assert.ok(verifier.startsWith('SCRAM-SHA-256$4096:'));
    });
  } finally {
    await client?.end().catch(() => {});
    if (originalHba !== undefined) { await writeFile(hbaPath, originalHba); await admin.query('SELECT pg_reload_conf()'); }
    if (databaseCreated) await admin.query(`DROP DATABASE ${pg.escapeIdentifier(database)} WITH (FORCE)`);
    if (roleCreated) await admin.query(`DROP ROLE ${pg.escapeIdentifier(role)}`);
    await admin.end();
  }
});
