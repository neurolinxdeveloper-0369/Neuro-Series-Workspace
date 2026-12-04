import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { buildConnectionProfile } from '../src/utils/connectionEnvironment.ts';

export function verifyClientEnvironment(value, expectedEnvironment, expectedProfile) {
  assert.ok(['production', 'staging'].includes(expectedEnvironment), 'Choose an explicit release environment.');
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'Missing client environment.');
  assert.equal(value.environment, expectedEnvironment, 'The built environment does not match the requested build.');
  const normalized = buildConnectionProfile({ VITE_APP_ENV: value.environment, VITE_API_BASE_URL: value.apiBaseUrl,
    VITE_MQTT_PUBLIC_HOST: value.mqttHost, VITE_MQTT_PUBLIC_PORT: String(value.mqttPort) });
  assert.deepEqual(value, normalized, 'HTTP, WebSocket and broker settings are not one coherent release profile.');
  if (expectedProfile) assert.deepEqual(value, expectedProfile, 'The packaged profile differs from the requested connection targets.');
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [file = 'dist/client-environment.json', expected = 'production'] = process.argv.slice(2);
    const requested = buildConnectionProfile({ ...process.env, VITE_APP_ENV: expected });
    verifyClientEnvironment(JSON.parse(await readFile(file, 'utf8')), expected, requested);
    console.log('Packaged ' + expected + ' HTTP, WebSocket and broker profile verified.');
  } catch { console.error('Client environment verification failed. Check the selected build profile and connection targets.'); process.exitCode = 1; }
}
