import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import packageTools from '../../scripts/water-tank-overlay/build-context.cjs';

test('water overlay validates its exact installed modules, preserves notifications and rejects unknown TNK files', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'neuro-water-guard-'));
  const file = 'dist/modules/notifications/notification.controller.js';
  const bytes = Buffer.from('notification module retained\n');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const manifest = { baseHashes: {}, preservedHashes: { [file]: digest }, newFiles: ['dist/config/water-tank.js'] };
  try {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), bytes);
    packageTools.verifyBase(root, manifest);
    const installed = { ...manifest, runtimeFiles: [{ path: file, sha256: digest }] };
    packageTools.verifyInstalled(root, installed);
    writeFileSync(path.join(root, file), 'changed notification module');
    assert.throws(() => packageTools.verifyBase(root, manifest), /Base module mismatch/);
    assert.throws(() => packageTools.verifyInstalled(root, installed), /Installed module mismatch/);
    writeFileSync(path.join(root, file), bytes);
    mkdirSync(path.join(root, 'dist/config'), { recursive: true }); writeFileSync(path.join(root, manifest.newFiles[0]), 'unexpected module');
    assert.throws(() => packageTools.verifyBase(root, manifest), /Unexpected existing TNK module/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('water context has only its eight whitelisted runtime modules, guards and metadata', () => {
  assert.equal(Object.keys(packageTools.BASE_HASHES).length, 6); assert.equal(packageTools.NEW_FILES.length, 2);
  for (const digest of Object.values({ ...packageTools.BASE_HASHES, ...packageTools.PRESERVED_HASHES })) assert.match(digest, /^[a-f0-9]{64}$/);
  const context = packageTools.buildContext(path.resolve(import.meta.dirname, '../..'), 'a'.repeat(40));
  assert.equal(context.members.length, 11);
  assert.ok(context.members.includes('Dockerfile')); assert.ok(context.members.includes('verify-base.cjs')); assert.ok(context.members.includes('manifest.json'));
  assert.equal(context.members.some(member => /env|auth|package|node_modules/.test(member)), false);
  assert.equal(context.manifest.credentialsChanged, false); assert.equal(context.manifest.dependenciesChanged, false);
  assert.equal(context.manifest.runtimeFiles.length, 8);
  assert.throws(() => packageTools.buildContext(process.cwd(), 'development'), /complete Git revision/);
});
