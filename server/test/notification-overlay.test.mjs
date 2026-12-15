import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { modules, patchRuntime } = require('../../scripts/notification-overlay/patch-runtime.cjs');
const script = fileURLToPath(new URL('../../scripts/notification-overlay/patch-runtime.cjs', import.meta.url));
const serverRoot = fileURLToPath(new URL('../', import.meta.url));
const hash = value => createHash('sha256').update(value).digest('hex');

function runtimeFixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'neuro-notification-overlay-'));
  const originals = new Map(), expected = new Map();
  try {
    for (const specification of modules) {
      // Linux image builds emit LF. Reverse only the feature additions from the
      // complete TypeScript build to recover the independently hashed base.
      const fullBackport = readFileSync(path.join(serverRoot, specification.relativePath), 'utf8').replace(/\r\n/g, '\n');
      let baseline = fullBackport;
      for (const [, addition] of specification.additions) {
        assert.equal(baseline.split(addition).length, 2, 'One feature addition in the complete compiled module');
        baseline = baseline.replace(addition, '');
      }
      const original = Buffer.from(baseline), complete = Buffer.from(fullBackport);
      assert.equal(hash(original), specification.beforeSha256);
      assert.equal(hash(complete), specification.afterSha256);
      const target = path.join(root, specification.relativePath);
      mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, original);
      originals.set(specification.name, original); expected.set(specification.name, complete);
    }
    return { root, originals, expected };
  } catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
}

const currentBytes = (fixture, specification) => readFileSync(path.join(fixture.root, specification.relativePath));

test('surgical runtime patch exactly matches the complete compiled notification backport', () => {
  const fixture = runtimeFixture();
  try {
    const untouched = path.join(fixture.root, 'dist', 'config', 'env.js');
    mkdirSync(path.dirname(untouched), { recursive: true });
    const originalConfiguration = 'export const ENV = Object.freeze({fixture: true});\n';
    writeFileSync(untouched, originalConfiguration);
    const result = patchRuntime(fixture.root);
    assert.equal(result.length, 2);
    for (const specification of modules) assert.deepEqual(currentBytes(fixture, specification), fixture.expected.get(specification.name));
    assert.equal(readFileSync(untouched, 'utf8'), originalConfiguration);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test('already patched runtime fails rather than adding duplicate schema or event hooks', () => {
  const fixture = runtimeFixture();
  try {
    patchRuntime(fixture.root);
    assert.throws(() => patchRuntime(fixture.root), /already patched/);
    for (const specification of modules) assert.deepEqual(currentBytes(fixture, specification), fixture.expected.get(specification.name));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test('unexpected second input fails before either original runtime module is modified', () => {
  const fixture = runtimeFixture();
  try {
    const changed = Buffer.concat([fixture.originals.get(modules[1].name), Buffer.from('// Unexpected base build\n')]);
    writeFileSync(path.join(fixture.root, modules[1].relativePath), changed);
    assert.throws(() => patchRuntime(fixture.root), /does not match the reviewed base/);
    assert.deepEqual(currentBytes(fixture, modules[0]), fixture.originals.get(modules[0].name));
    assert.deepEqual(currentBytes(fixture, modules[1]), changed);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test('CLI applies only to an explicit absolute root and rejects mismatched inputs without mutation', () => {
  const fixture = runtimeFixture();
  try {
    assert.throws(() => execFileSync(process.execPath, [script], { encoding: 'utf8', stdio: 'pipe' }), /Command failed/);
    assert.throws(() => execFileSync(process.execPath, [script, '.'], { encoding: 'utf8', stdio: 'pipe' }), /Command failed/);
    for (const specification of modules) assert.deepEqual(currentBytes(fixture, specification), fixture.originals.get(specification.name));
    const result = JSON.parse(execFileSync(process.execPath, [script, fixture.root], { encoding: 'utf8', stdio: 'pipe' }));
    assert.equal(result.patched.length, 2);
    for (const specification of modules) assert.deepEqual(currentBytes(fixture, specification), fixture.expected.get(specification.name));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});
