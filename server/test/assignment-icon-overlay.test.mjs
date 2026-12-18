import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import packageTools from '../../scripts/assignment-icon-overlay/build-context.cjs';

test('assignment overlay rejects changed base metadata or icon dependency and verifies installed metadata', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'neuro-assignment-guard-'));
  const metadata = 'dist/modules/homes/management.service.js', icons = 'dist/config/icon-artwork.js';
  const digest = text => createHash('sha256').update(text).digest('hex');
  const manifest = { baseHashes: { [metadata]: digest('original metadata') }, preservedHashes: { [icons]: digest('retained icons') }, runtimeFiles: [{ path: metadata, sha256: digest('updated metadata') }] };
  const put = (file, value) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), value); };
  try {
    put(metadata, 'original metadata'); put(icons, 'retained icons'); packageTools.verifyBase(root, manifest);
    put(metadata, 'unknown metadata'); assert.throws(() => packageTools.verifyBase(root, manifest), /Base module mismatch/);
    put(metadata, 'original metadata'); put(icons, 'other icons'); assert.throws(() => packageTools.verifyBase(root, manifest), /Base module mismatch/);
    put(icons, 'retained icons'); put(metadata, 'updated metadata'); packageTools.verifyInstalled(root, manifest);
    put(metadata, 'incomplete copy'); assert.throws(() => packageTools.verifyInstalled(root, manifest), /Installed module mismatch/);
    put(metadata, 'updated metadata'); put(icons, 'changed icons'); assert.throws(() => packageTools.verifyInstalled(root, manifest), /Installed module mismatch/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('assignment context includes exactly one runtime module on the observed live API image', () => {
  assert.equal(packageTools.BASE_IMAGE, 'sha256:01258ba1c0fc9d2684be81e7d69ea7837002777c9339630a72bece0b1e0163b7');
  const context = packageTools.buildContext(path.resolve(import.meta.dirname, '../..'), 'a'.repeat(40));
  assert.deepEqual(context.members, ['runtime/dist/modules/homes/management.service.js', 'manifest.json', 'verify-base.cjs', 'Dockerfile']);
  assert.deepEqual(Object.keys(context.manifest.baseHashes), [packageTools.RUNTIME_FILE]);
  assert.deepEqual(Object.keys(context.manifest.preservedHashes), ['dist/config/icon-artwork.js']);
  assert.equal(context.manifest.runtimeFiles.length, 1);
  assert.equal(context.manifest.runtimeFiles[0].path, packageTools.RUNTIME_FILE);
  for (const key of ['credentialsChanged', 'authModulesChanged', 'notificationsModulesChanged', 'waterTankModulesChanged', 'mqttModulesChanged', 'dependenciesChanged']) assert.equal(context.manifest[key], false);
  assert.throws(() => packageTools.buildContext(process.cwd(), 'development'), /complete Git revision/);
  for (const digest of Object.values({ ...packageTools.BASE_HASHES, ...packageTools.PRESERVED_HASHES })) assert.match(digest, /^[a-f0-9]{64}$/);
});
