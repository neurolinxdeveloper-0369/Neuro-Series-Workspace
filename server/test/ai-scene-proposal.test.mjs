import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { aiService } = await import('../dist/modules/ai/ai.service.js');
const { routineService } = await import('../dist/modules/routines/routine.service.js');
const { deviceService } = await import('../dist/modules/devices/device.service.js');

test('AI scene paths only propose Routines and cannot publish or claim a completed scene', async context => {
  const sceneId = randomUUID();
  context.mock.method(aiService, 'getRealtimeContext', async () => ({ homeName: 'Fixture', devices: [], routines: [{ id: sceneId, name: 'Morning', type: 'scene', actions: [], actionCount: 0 }], totalDevices: 0, onlineDevices: 0, offlineDevices: 0, locationProfile: { profileStatus: 'Fixture', timezone: 'UTC', rooms: [] } }));
  const execute = context.mock.method(routineService, 'executeRoutine', async () => { throw new Error('AI must not execute scenes'); });
  const control = context.mock.method(deviceService, 'controlSwitch', async () => { throw new Error('AI scene request must not send commands'); });
  const provider = context.mock.method(aiService, 'isOllamaAvailable', async () => ({ available: false, models: [] }));
  let response = await aiService.chat(randomUUID(), 'run scene Morning');
  assert.equal(response.action.type, 'nav'); assert.ok(response.reply.includes('No scene commands have been sent.'));
  for (const query of ['run All Off scene', 'run Turn On Light scene']) {
    response = await aiService.chat(randomUUID(), query);
    assert.equal(response.action.type, 'nav'); assert.ok(response.reply.includes('No scene commands have been sent.'));
  }
  assert.equal(provider.mock.calls.length, 0);
  provider.mock.mockImplementation(async () => ({ available: true, models: ['fixture'] }));
  context.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ message: { content: 'I executed your scene.\n```json\n' + JSON.stringify({ action: 'scene', routineId: sceneId }) + '\n```' } }), { status: 200 }));
  response = await aiService.chat(randomUUID(), 'Show me the Morning automation');
  assert.equal(response.action.type, 'scene'); assert.equal(response.action.routineId, sceneId);
  assert.ok(response.reply.includes('No scene commands have been sent.')); assert.equal(response.reply.includes('I executed'), false);
  assert.equal(execute.mock.calls.length, 0); assert.equal(control.mock.calls.length, 0);
});
