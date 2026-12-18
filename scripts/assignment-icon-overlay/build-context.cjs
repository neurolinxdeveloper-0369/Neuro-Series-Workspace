'use strict';

// Update only device metadata handling on the exact installed TNK API image.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { tar } = require('../water-tank-overlay/build-context.cjs');
const ROOT = path.resolve(__dirname, '../..');
const BASE_IMAGE = 'sha256:01258ba1c0fc9d2684be81e7d69ea7837002777c9339630a72bece0b1e0163b7';
const RUNTIME_FILE = 'dist/modules/homes/management.service.js';
// Read from a hash-only Docker build on the installed image, not inferred from source.
const BASE_HASHES = Object.freeze({ [RUNTIME_FILE]: 'ef8528add291fb7fd4b065afcab958d9d99a4c181983f60c9c69e580bcc5b148' });
const PRESERVED_HASHES = Object.freeze({
  'dist/config/icon-artwork.js': '7fc98c3c2f74738b7cf9535a8004975b4fc30cc99e53838111c8cfb952497764',
});
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function verifyBase(root, manifest) {
  const fs = require('node:fs');
  const crypto = require('node:crypto');
  const path = require('node:path');
  for (const [relative, expected] of Object.entries({ ...manifest.baseHashes, ...manifest.preservedHashes })) {
    const file = path.resolve(root, relative);
    if (!fs.lstatSync(file).isFile() || crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== expected) {
      throw new Error('Base module mismatch: ' + relative);
    }
  }
}

function verifyInstalled(root, manifest) {
  const fs = require('node:fs');
  const crypto = require('node:crypto');
  const path = require('node:path');
  for (const entry of [...manifest.runtimeFiles, ...Object.entries(manifest.preservedHashes).map(([relative, sha256]) => ({ path: relative, sha256 }))]) {
    const file = path.resolve(root, entry.path);
    if (!fs.lstatSync(file).isFile() || crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== entry.sha256) {
      throw new Error('Installed module mismatch: ' + entry.path);
    }
  }
}

function buildContext(sourceRoot, revision) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('A complete Git revision is required');
  const bytes = Buffer.from(readFileSync(path.join(sourceRoot, 'server', RUNTIME_FILE), 'utf8').replace(/\r\n?/g, '\n'), 'utf8');
  if (!bytes.length || sha256(bytes) === BASE_HASHES[RUNTIME_FILE]) throw new Error('Compile the reviewed metadata change before packaging');
  const manifest = {
    formatVersion: 1, scope: 'assignment-device-icon', sourceRevision: revision, baseImage: BASE_IMAGE,
    baseHashes: BASE_HASHES, preservedHashes: PRESERVED_HASHES,
    runtimeFiles: [{ path: RUNTIME_FILE, sha256: sha256(bytes), bytes: bytes.length }],
    credentialsChanged: false, authModulesChanged: false, notificationsModulesChanged: false,
    waterTankModulesChanged: false, mqttModulesChanged: false, dependenciesChanged: false,
  };
  const verifier = `'use strict';\nconst manifest=require('/tmp/neuro-assignment-manifest.json');\nconst base=${verifyBase.toString()};\nconst installed=${verifyInstalled.toString()};\nif(process.argv[2]==='base')base('/app',manifest);else if(process.argv[2]==='installed')installed('/app',manifest);else throw new Error('Unknown verification phase');\nconsole.log('Assignment metadata verification passed: '+process.argv[2]);\n`;
  const files = new Map([
    ['runtime/' + RUNTIME_FILE, bytes],
    ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n')],
    ['verify-base.cjs', Buffer.from(verifier)],
    ['Dockerfile', Buffer.from(`FROM ${BASE_IMAGE}\nLABEL org.opencontainers.image.revision="${revision}" in.neurolinx.release.scope="assignment-device-icon"\nCOPY manifest.json /tmp/neuro-assignment-manifest.json\nCOPY verify-base.cjs /tmp/neuro-assignment-verify.cjs\nRUN node /tmp/neuro-assignment-verify.cjs base\nCOPY runtime/${RUNTIME_FILE} /app/${RUNTIME_FILE}\nRUN node /tmp/neuro-assignment-verify.cjs installed && rm /tmp/neuro-assignment-verify.cjs /tmp/neuro-assignment-manifest.json\n`)],
  ]);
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
  const archivePath = path.join(output, 'assignment-icon-context.tar');
  writeFileSync(archivePath, context.archive, { flag: 'wx' });
  writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(context.manifest, null, 2) + '\n', { flag: 'wx' });
  return { path: archivePath, sha256: context.sha256, sourceRevision: revision, members: context.members };
}

module.exports = { BASE_IMAGE, RUNTIME_FILE, BASE_HASHES, PRESERVED_HASHES, verifyBase, verifyInstalled, buildContext };
if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error('Assignment icon package refused: ' + error.message); process.exitCode = 1; }
}
