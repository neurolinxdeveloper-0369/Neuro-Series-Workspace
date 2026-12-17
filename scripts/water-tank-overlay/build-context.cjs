'use strict';

// Build only the TNK runtime additions on the exact installed notification hotfix.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const BASE_IMAGE = 'sha256:877389b34cee6664dec1e162db5179243f23293094a6111edaf82807fb91cfba';
const FRONTEND_REVISION = 'b88fc1b161365bf2343a6b03f1ef56bad4bf3f88';
const BASE_HASHES = Object.freeze({
  'dist/modules/devices/device.service.js': '58d6f39a6c574851c3d16fa046d1cbfb43b90c8533c1746a7456bf03807500a4',
  'dist/modules/devices/telemetry-ingest.js': 'bfcefe04569e59ac0fbcf1e27b8cde79125e2b4b0e0a359c4ba105b74d916f76',
  'dist/modules/devices/device.controller.js': '955423753140ae8c5fe13533afeced936f8c5001d9a7f1d00d1be7b1900fee94',
  'dist/modules/devices/provisioning.policy.js': '4958dda0a27a7fe27b4eca6732521ed835184ca8c7b84300ec00ed26b1973fbb',
  'dist/modules/mqtt/emqx.client.js': '3f67a49251528e83cad0ba1b68633f7a7e018939e6fd45cfcf664937c0030e6b',
  'dist/modules/mqtt/emqx.topics.js': '8562d11b7702783574e4acb7b15a6ef55a5d239d03152d49cead7b8fced921cf',
});
const PRESERVED_HASHES = Object.freeze({
  'dist/modules/notifications/notification.controller.js': 'b506eed1e7875fbef75b2ed7207314dd836732104c91cd8823c6e3bf34cceb1e',
  'dist/modules/notifications/relay-event.js': '70140d061663e50606bf975a9382402cc3e7597d9964524a2555d2cc6dff7f77',
});
const NEW_FILES = Object.freeze(['dist/config/water-tank.js', 'dist/modules/devices/water-tank.service.js']);
const RUNTIME_FILES = Object.freeze([...Object.keys(BASE_HASHES), ...NEW_FILES]);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const normalized = file => Buffer.from(readFileSync(file, 'utf8').replace(/\r\n?/g, '\n'), 'utf8');

function verifyBase(root, manifest) {
  const fs = require('node:fs');
  const crypto = require('node:crypto');
  for (const [relative, expected] of Object.entries({ ...manifest.baseHashes, ...manifest.preservedHashes })) {
    const file = path.resolve(root, relative);
    if (!fs.lstatSync(file).isFile() || crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== expected) {
      throw new Error('Base module mismatch: ' + relative);
    }
  }
  for (const relative of manifest.newFiles) if (fs.existsSync(path.resolve(root, relative))) throw new Error('Unexpected existing TNK module: ' + relative);
}

function verifyInstalled(root, manifest) {
  const fs = require('node:fs');
  const crypto = require('node:crypto');
  for (const entry of [...manifest.runtimeFiles, ...Object.entries(manifest.preservedHashes).map(([relative, sha256]) => ({ path: relative, sha256 }))]) {
    const file = path.resolve(root, entry.path);
    if (!fs.lstatSync(file).isFile() || crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== entry.sha256) {
      throw new Error('Installed module mismatch: ' + entry.path);
    }
  }
}

function tar(files) {
  const parts = [];
  const octal = (header, value, offset, width) => header.write(value.toString(8).padStart(width - 1, '0') + '\0', offset, width, 'ascii');
  for (const [name, bytes] of files) {
    if (!/^[A-Za-z0-9_./-]+$/.test(name) || name.length >= 100 || name.includes('..') || name.startsWith('/')) throw new Error('Invalid context path');
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, 'ascii'); octal(header, 0o644, 100, 8); octal(header, 0, 108, 8); octal(header, 0, 116, 8);
    octal(header, bytes.length, 124, 12); octal(header, 0, 136, 12); header.fill(0x20, 148, 156); header[156] = 0x30;
    header.write('ustar\0', 257, 6, 'ascii'); header.write('00', 263, 2, 'ascii');
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    parts.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

function buildContext(sourceRoot, revision) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('A complete Git revision is required');
  const files = new Map(RUNTIME_FILES.map(relative => ['runtime/' + relative, normalized(path.join(sourceRoot, 'server', relative))]));
  const manifest = { formatVersion: 1, scope: 'water-tank-home-only', sourceRevision: revision, frontendRevision: FRONTEND_REVISION,
    baseImage: BASE_IMAGE, baseHashes: BASE_HASHES, preservedHashes: PRESERVED_HASHES, newFiles: NEW_FILES,
    runtimeFiles: [...files].map(([name, bytes]) => ({ path: name.slice('runtime/'.length), sha256: sha256(bytes), bytes: bytes.length })),
    credentialsChanged: false, authModulesChanged: false, dependenciesChanged: false };
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  const verifier = `'use strict';\nconst path=require('node:path');\nconst manifest=require('/tmp/neuro-water-manifest.json');\nconst base=${verifyBase.toString()};\nconst installed=${verifyInstalled.toString()};\nif(process.argv[2]==='base')base('/app',manifest);else if(process.argv[2]==='installed')installed('/app',manifest);else throw new Error('Unknown verification phase');\nconsole.log('TNK module verification passed: '+process.argv[2]);\n`;
  files.set('verify-base.cjs', Buffer.from(verifier));
  files.set('Dockerfile', Buffer.from(`FROM ${BASE_IMAGE}\nLABEL org.opencontainers.image.revision="${revision}" in.neurolinx.release.scope="water-tank-home-only" in.neurolinx.frontend.revision="${FRONTEND_REVISION}"\nCOPY manifest.json /tmp/neuro-water-manifest.json\nCOPY verify-base.cjs /tmp/neuro-water-verify.cjs\nRUN node /tmp/neuro-water-verify.cjs base\nCOPY runtime/dist/ /app/dist/\nRUN node /tmp/neuro-water-verify.cjs installed && rm /tmp/neuro-water-verify.cjs /tmp/neuro-water-manifest.json\n`));
  const archive = tar(files);
  return { archive, manifest, members: [...files.keys()], sha256: sha256(archive) };
}

function main(args) {
  if (args.length !== 2 || args[0] !== '--output-dir' || !path.isAbsolute(args[1])) throw new Error('Use --output-dir <new absolute directory>');
  const output = path.resolve(args[1]);
  if (existsSync(output) && readdirSync(output).length) throw new Error('Output directory must be new or empty');
  if (execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: ROOT, encoding: 'utf8' }).trim()) throw new Error('Commit the complete reviewed source before packaging');
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const context = buildContext(ROOT, revision);
  mkdirSync(output, { recursive: true });
  writeFileSync(path.join(output, 'water-tank-context.tar'), context.archive, { flag: 'wx' });
  writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(context.manifest, null, 2) + '\n', { flag: 'wx' });
  return { path: path.join(output, 'water-tank-context.tar'), sha256: context.sha256, sourceRevision: revision, members: context.members };
}

module.exports = { BASE_IMAGE, FRONTEND_REVISION, BASE_HASHES, PRESERVED_HASHES, NEW_FILES, RUNTIME_FILES, verifyBase, verifyInstalled, tar, buildContext };
if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error('TNK package refused: ' + error.message); process.exitCode = 1; }
}
