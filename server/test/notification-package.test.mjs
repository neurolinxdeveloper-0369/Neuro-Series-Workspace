import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { BASE_IMAGE_ID, CONTEXT_NAMES, buildContext, contextTar, writeContext, main } = require('../../scripts/notification-overlay/build-context.cjs');
const repository = fileURLToPath(new URL('../../', import.meta.url));
const revision = '1234567890abcdef1234567890abcdef12345678';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'neuro-notification-package-'));
  mkdirSync(path.join(root, 'scripts/notification-overlay'), { recursive: true });
  mkdirSync(path.join(root, 'server/dist/modules/notifications'), { recursive: true });
  for (const name of ['Dockerfile', 'patch-runtime.cjs']) copyFileSync(path.join(repository, 'scripts/notification-overlay', name), path.join(root, 'scripts/notification-overlay', name));
  writeFileSync(path.join(root, 'server/dist/modules/notifications/notification.controller.js'), 'export const fixture = "controller";\r\n');
  writeFileSync(path.join(root, 'server/dist/modules/notifications/relay-event.js'), 'export const fixture = "event";\r\n');
  writeFileSync(path.join(root, '.env'), 'SECRET_THAT_MUST_NOT_SHIP=fixture-only\n');
  writeFileSync(path.join(root, 'server/package.json'), '{"mustNotShip":true}\n');
  return root;
}

function cleanup(root) {
  const resolved = path.resolve(root), parent = path.resolve(tmpdir());
  assert.equal(path.dirname(resolved), parent);
  assert.ok(path.basename(resolved).startsWith('neuro-notification-package-'));
  rmSync(resolved, { recursive: true, force: true });
}

function untar(bytes) {
  const files = new Map();
  for (let offset = 0; offset + 512 <= bytes.length;) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    assert.equal(header.subarray(257, 263).toString(), 'ustar\0'); assert.equal(header[156], 0x30);
    const name = header.subarray(0, 100).toString().replace(/\0.*$/s, '');
    const size = parseInt(header.subarray(124, 136).toString().replace(/\0.*$/s, ''), 8);
    const expectedChecksum = parseInt(header.subarray(148, 156).toString().replace(/\0.*$/s, ''), 8);
    const checksumHeader = Buffer.from(header); checksumHeader.fill(0x20, 148, 156);
    assert.equal(checksumHeader.reduce((sum, byte) => sum + byte, 0), expectedChecksum);
    assert.ok(!files.has(name)); files.set(name, bytes.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

test('build tar contains only reviewed notification members, exact provenance and canonical file hashes', () => {
  const root = fixture();
  try {
    const built = buildContext({ sourceRoot: root, revision }), members = untar(built.tar);
    assert.deepEqual([...members.keys()], CONTEXT_NAMES);
    assert.ok(!built.tar.includes(Buffer.from('SECRET_THAT_MUST_NOT_SHIP')));
    assert.ok(!built.tar.includes(Buffer.from('mustNotShip')));
    const manifest = JSON.parse(members.get('manifest.json'));
    assert.equal(manifest.baseImageId, BASE_IMAGE_ID); assert.equal(manifest.sourceRevision, revision); assert.equal(manifest.scope, 'notifications-only');
    assert.equal(manifest.runtimePatchGuards.length, 2);
    assert.deepEqual(manifest.runtimePatchGuards.map(item => item.path), ['dist/modules/devices/device.service.js', 'dist/modules/devices/telemetry-ingest.js']);
    for (const item of manifest.files) {
      assert.equal(hash(members.get(item.name)), item.sha256); assert.equal(members.get(item.name).length, item.bytes);
      assert.ok(!members.get(item.name).includes(13), item.name + ' has canonical LF bytes');
    }
    assert.equal(hash(members.get('manifest.json')), built.manifestSha256); assert.equal(hash(built.tar), built.sha256);
    const dockerfile = members.get('Dockerfile').toString();
    assert.ok(dockerfile.includes('FROM ' + BASE_IMAGE_ID + '\n')); assert.ok(dockerfile.includes('ARG HOTFIX_REVISION=' + revision + '\n'));
    assert.ok(dockerfile.includes('node /tmp/neuro-notification-patch.cjs /app && rm /tmp/neuro-notification-patch.cjs'));
    assert.doesNotMatch(dockerfile, /(?:^|\n)(?:ENV|CMD|ENTRYPOINT|USER|WORKDIR|EXPOSE)\b|npm\s/);
    assert.deepEqual(buildContext({ sourceRoot: root, revision }).tar, built.tar, 'Identical source produces identical tar bytes');
  } finally { cleanup(root); }
});

test('context rejects unexpected members, invalid provenance, and a changed base-image template', () => {
  const root = fixture();
  try {
    const built = buildContext({ sourceRoot: root, revision }), extra = new Map(built.files);
    extra.set('.env', Buffer.from('private')); assert.throws(() => contextTar(extra), /Unexpected.*context members/);
    assert.throws(() => buildContext({ sourceRoot: root, revision: 'latest' }), /complete lowercase 40-character/);
    const template = path.join(root, 'scripts/notification-overlay/Dockerfile');
    writeFileSync(template, readFileSync(template, 'utf8').replace(BASE_IMAGE_ID, 'node:22-alpine'));
    assert.throws(() => buildContext({ sourceRoot: root, revision }), /retained image template/);
  } finally { cleanup(root); }
});

test('artifact output requires an explicit absolute directory and refuses existing operator files', () => {
  const root = fixture();
  try {
    const built = buildContext({ sourceRoot: root, revision });
    assert.throws(() => writeContext(built, 'relative-output'), /explicit absolute/);
    const output = path.join(root, 'upload'); mkdirSync(output); const marker = path.join(output, 'operator-file'); writeFileSync(marker, 'keep');
    assert.throws(() => writeContext(built, output), /will not be overwritten/); assert.equal(readFileSync(marker, 'utf8'), 'keep');
    const freshOutput = path.join(root, 'new-upload'), receipt = writeContext(built, freshOutput);
    assert.deepEqual(readdirSync(freshOutput).sort(), ['manifest.json', 'notification-overlay-context.tar']);
    assert.equal(hash(readFileSync(receipt.contextTarPath)), built.sha256); assert.equal(hash(readFileSync(receipt.manifestPath)), built.manifestSha256);
    const listed = execFileSync(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-tf', receipt.contextTarPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split(/\r?\n/);
    assert.deepEqual(listed, CONTEXT_NAMES, 'System tar independently accepts the upload archive and its exact member list');
    assert.equal(receipt.sourceRevision, revision); assert.ok(existsSync(receipt.contextTarPath));
    assert.throws(() => main([]), /explicit absolute/);
  } finally { cleanup(root); }
});
