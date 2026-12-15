'use strict';

// The upload context deliberately contains no application configuration,
// credentials, package files, dependency tree, or unrelated compiled modules.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { lstatSync, readFileSync, realpathSync, existsSync, mkdirSync, readdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const BASE_IMAGE_ID = 'sha256:87110bd9c7c8c42c38dd02242ac5fd656c5ea989649172d5d38ebd0732d5d510';
const CONTEXT_NAMES = Object.freeze(['Dockerfile', 'notification.controller.js', 'relay-event.js', 'patch-runtime.cjs', 'manifest.json']);
const PATCH_PATHS = Object.freeze(['dist/modules/devices/device.service.js', 'dist/modules/devices/telemetry-ingest.js']);
const ROOT = path.resolve(__dirname, '../..');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function validRevision(revision) {
  if (typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision)) throw new Error('Provide the complete lowercase 40-character Git revision.');
  return revision;
}

function revisionFromGit(sourceRoot) {
  try {
    return validRevision(execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: sourceRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim());
  } catch { throw new Error('Could not resolve Git HEAD; pass --revision with the complete commit SHA.'); }
}

function regularText(sourceRoot, relativePath) {
  const target = path.resolve(sourceRoot, relativePath);
  const rootReal = realpathSync(sourceRoot);
  const stat = lstatSync(target);
  const targetReal = realpathSync(target);
  const relativeReal = path.relative(rootReal, targetReal);
  if (!stat.isFile() || stat.isSymbolicLink() || relativeReal.startsWith('..' + path.sep) || path.isAbsolute(relativeReal)) {
    throw new Error('Context inputs must be regular files inside the source checkout.');
  }
  if (stat.size > 1024 * 1024) throw new Error('Notification context input exceeds the 1 MiB file limit.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(target));
  return Buffer.from(text.replace(/\r\n?/g, '\n'), 'utf8');
}

function octal(header, value, offset, width) {
  const encoded = value.toString(8);
  if (!Number.isSafeInteger(value) || value < 0 || encoded.length > width - 1) throw new Error('Tar field exceeds USTAR limits.');
  header.write(encoded.padStart(width - 1, '0') + '\0', offset, width, 'ascii');
}

function contextTar(files) {
  if (files.size !== CONTEXT_NAMES.length || CONTEXT_NAMES.some(name => !files.has(name))) throw new Error('Unexpected notification build context members.');
  const parts = [];
  for (const name of CONTEXT_NAMES) {
    const bytes = files.get(name);
    if (!Buffer.isBuffer(bytes)) throw new Error('Tar members must be byte buffers.');
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, 'utf8');
    octal(header, 0o644, 100, 8); octal(header, 0, 108, 8); octal(header, 0, 116, 8);
    octal(header, bytes.length, 124, 12); octal(header, 0, 136, 12);
    header.fill(0x20, 148, 156); header[156] = 0x30;
    header.write('ustar\0', 257, 6, 'ascii'); header.write('00', 263, 2, 'ascii');
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    parts.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

function buildContext({ sourceRoot = ROOT, revision } = {}) {
  sourceRoot = path.resolve(sourceRoot);
  revision = validRevision(revision === undefined ? revisionFromGit(sourceRoot) : revision);
  let dockerfile = regularText(sourceRoot, 'scripts/notification-overlay/Dockerfile').toString('utf8');
  if (!dockerfile.startsWith('# Build on the retained, already installed API image. Do not pull a mutable tag.\nFROM ' + BASE_IMAGE_ID + '\n') ||
      dockerfile.split('ARG HOTFIX_REVISION\n').length !== 2) throw new Error('Overlay Dockerfile does not match the retained image template.');
  dockerfile = dockerfile.replace('ARG HOTFIX_REVISION\n', 'ARG HOTFIX_REVISION=' + revision + '\n');
  const files = new Map([
    ['Dockerfile', Buffer.from(dockerfile, 'utf8')],
    ['notification.controller.js', regularText(sourceRoot, 'server/dist/modules/notifications/notification.controller.js')],
    ['relay-event.js', regularText(sourceRoot, 'server/dist/modules/notifications/relay-event.js')],
    ['patch-runtime.cjs', regularText(sourceRoot, 'scripts/notification-overlay/patch-runtime.cjs')],
  ]);
  // The reviewed patch exports the exact original/output hashes; the image
  // build checks both original modules before it changes either module.
  const patch = require(path.join(sourceRoot, 'scripts/notification-overlay/patch-runtime.cjs'));
  if (!Array.isArray(patch.modules) || patch.modules.length !== PATCH_PATHS.length ||
      patch.modules.some((module, index) => module.relativePath !== PATCH_PATHS[index] ||
        !/^[a-f0-9]{64}$/.test(module.beforeSha256) || !/^[a-f0-9]{64}$/.test(module.afterSha256))) {
    throw new Error('Unexpected runtime patch targets or guard hashes.');
  }
  const manifest = {
    formatVersion: 1,
    scope: 'notifications-only',
    baseImageId: BASE_IMAGE_ID,
    sourceRevision: revision,
    runtimePatchGuards: patch.modules.map(module => ({ path: module.relativePath, beforeSha256: module.beforeSha256, afterSha256: module.afterSha256 })),
    files: [...files].map(([name, bytes]) => ({ name, bytes: bytes.length, sha256: sha256(bytes) })),
    excluded: ['configuration', 'authentication', 'dependencies', 'package manifests', 'unrelated runtime files'],
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  files.set('manifest.json', manifestBytes);
  const tar = contextTar(files);
  return { files, manifest, tar, sha256: sha256(tar), manifestSha256: sha256(manifestBytes) };
}

function writeContext(context, outputDirectory) {
  if (typeof outputDirectory !== 'string' || !path.isAbsolute(outputDirectory)) throw new Error('Pass an explicit absolute --output-dir path.');
  const output = path.resolve(outputDirectory);
  if (existsSync(output)) {
    const stat = lstatSync(output);
    if (!stat.isDirectory() || stat.isSymbolicLink() || readdirSync(output).length !== 0) throw new Error('Output directory must be new or empty; existing files will not be overwritten.');
  }
  mkdirSync(output, { recursive: true });
  const contextTarPath = path.join(output, 'notification-overlay-context.tar');
  const manifestPath = path.join(output, 'manifest.json');
  writeFileSync(contextTarPath, context.tar, { flag: 'wx' });
  writeFileSync(manifestPath, context.files.get('manifest.json'), { flag: 'wx' });
  return { contextTarPath, manifestPath, sha256: context.sha256, manifestSha256: context.manifestSha256, sourceRevision: context.manifest.sourceRevision, baseImageId: context.manifest.baseImageId, members: CONTEXT_NAMES };
}

function main(args) {
  let revision, outputDirectory;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--revision' && revision === undefined && args[index + 1]) revision = args[++index];
    else if (argument === '--output-dir' && outputDirectory === undefined && args[index + 1]) outputDirectory = args[++index];
    else throw new Error('Usage: node scripts/notification-overlay/build-context.cjs --output-dir <absolute-path> [--revision <full-SHA>]');
  }
  if (outputDirectory === undefined) throw new Error('Pass an explicit absolute --output-dir path.');
  return writeContext(buildContext({ revision }), outputDirectory);
}

module.exports = { BASE_IMAGE_ID, CONTEXT_NAMES, buildContext, contextTar, writeContext, main };
if (require.main === module) {
  try { process.stdout.write(JSON.stringify(main(process.argv.slice(2)), null, 2) + '\n'); }
  catch (error) { process.stderr.write('Notification context refused: ' + error.message + '\n'); process.exitCode = 1; }
}
