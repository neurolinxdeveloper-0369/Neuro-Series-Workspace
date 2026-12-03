import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { db } = await import('../dist/config/database.js');
const { executeManualScene } = await import('../dist/modules/routines/scene-run.service.js');

test('an ambiguous advisory-lock timeout destroys its database session instead of returning a possibly locked connection', async context => {
  const id = randomUUID(), userId = randomUUID(), releases = [];
  const pipeline = { getRoutine: async () => ({ id, user_id: userId, home_id: null, type: 'scene', actions: [{ deviceId: 'panel', channel: 1, targetState: true }] }), dispatch: async () => { throw new Error('No action may start'); } };
  context.mock.method(db, 'connect', async () => ({ query: async () => { throw new Error('Query read timeout'); }, release: error => releases.push(error) }));
  await assert.rejects(executeManualScene(id, userId, randomUUID(), pipeline), error => error.status === 503 && error.code === 'SCENE_UNAVAILABLE');
  assert.equal(releases.length, 1); assert.ok(releases[0] instanceof Error);
});
