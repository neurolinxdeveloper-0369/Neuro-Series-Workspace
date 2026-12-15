'use strict';

// Build-time only: add the notification hooks to the reviewed existing runtime.
// Authentication/configuration and every unrelated runtime file remain inherited
// from the retained base image. Unexpected or already patched inputs fail closed.
const { createHash } = require('node:crypto');
const { lstatSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const schemaAnchor = "      ALTER TABLE devices ADD COLUMN IF NOT EXISTS switch_reported_at JSONB NOT NULL DEFAULT '{}'::jsonb;\n";
const schemaAddition = '      ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_event JSONB;\n' +
  '      ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_event_reported_at TIMESTAMPTZ;\n';
const importAnchor = "import { socketManager } from '../websocket/socket.server.js';\n";
const importAddition = "import { recordRelayEvent } from '../notifications/relay-event.js';\n";
const eventAnchor = '        const hasSwitchReport = Object.keys(reportSwitches).length > 0;\n';
const eventAddition = "        const relayEvent = kind === 'telemetry' ? await recordRelayEvent(client, stored, data.lastEvent, reportSwitches, timing) : null;\n" +
  "        if (relayEvent === 'replay') {\n" +
  "            await client.query('ROLLBACK');\n" +
  '            return;\n' +
  '        }\n';
const broadcastAnchor = '            ...metrics, ...(energy !== undefined ? { energy_reported_at: report.energy_reported_at, energy_time_verified: report.energy_time_verified } : {}),\n';
const broadcastAddition = '            ...(relayEvent ? { last_event: relayEvent, last_event_reported_at: timing.reportedAt } : {}),\n';

const modules = Object.freeze([
  Object.freeze({
    name: 'device.service',
    relativePath: 'dist/modules/devices/device.service.js',
    beforeSha256: 'ef102ec5a8c74294a4b95cbfcc11504cb4c969745426b6cd4d719a3fd6c6c962',
    afterSha256: '58d6f39a6c574851c3d16fa046d1cbfb43b90c8533c1746a7456bf03807500a4',
    additions: Object.freeze([[schemaAnchor, schemaAddition]]),
  }),
  Object.freeze({
    name: 'telemetry-ingest',
    relativePath: 'dist/modules/devices/telemetry-ingest.js',
    beforeSha256: '4f6313c6f7418fbb238d0e29779bad976c2128aa5d61c3d791a558f881c04e29',
    afterSha256: 'bfcefe04569e59ac0fbcf1e27b8cde79125e2b4b0e0a359c4ba105b74d916f76',
    additions: Object.freeze([[importAnchor, importAddition], [eventAnchor, eventAddition], [broadcastAnchor, broadcastAddition]]),
  }),
]);

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function planModulePatch(specification, bytes) {
  const beforeSha256 = sha256(bytes);
  if (beforeSha256 === specification.afterSha256) throw new Error(specification.name + ' is already patched.');
  if (beforeSha256 !== specification.beforeSha256) throw new Error(specification.name + ' does not match the reviewed base runtime.');
  let text = bytes.toString('utf8');
  for (const [anchor, addition] of specification.additions) {
    if (text.split(anchor).length !== 2 || text.includes(addition)) throw new Error(specification.name + ' patch anchor is not unique.');
    text = text.replace(anchor, anchor + addition);
  }
  const output = Buffer.from(text, 'utf8');
  if (sha256(output) !== specification.afterSha256) throw new Error(specification.name + ' patch output does not match the reviewed notification backport.');
  return { specification, output };
}

function patchRuntime(runtimeRoot) {
  if (typeof runtimeRoot !== 'string' || !path.isAbsolute(runtimeRoot)) throw new Error('Provide the absolute runtime root directory.');
  // Validate all files and build both outputs before changing either file.
  const planned = modules.map(specification => {
    const target = path.join(runtimeRoot, specification.relativePath);
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(specification.name + ' must be a regular runtime file.');
    return { target, ...planModulePatch(specification, readFileSync(target)) };
  });
  for (const { target, output } of planned) writeFileSync(target, output);
  return planned.map(({ specification }) => ({
    module: specification.name,
    beforeSha256: specification.beforeSha256,
    afterSha256: specification.afterSha256,
  }));
}

module.exports = { modules, patchRuntime };

if (require.main === module) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node patch-runtime.cjs /absolute/runtime/root');
    const patched = patchRuntime(process.argv[2]);
    process.stdout.write(JSON.stringify({ patched }) + '\n');
  } catch (error) {
    process.stderr.write('Notification overlay refused: ' + error.message + '\n');
    process.exitCode = 1;
  }
}
