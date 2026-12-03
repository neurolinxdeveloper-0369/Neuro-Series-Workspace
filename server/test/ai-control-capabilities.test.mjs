import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { aiService } = await import('../dist/modules/ai/ai.service.js');
const { homeService } = await import('../dist/modules/homes/home.service.js');
const { routineService } = await import('../dist/modules/routines/routine.service.js');
const { deviceService } = await import('../dist/modules/devices/device.service.js');

test('AI reports only mapped relay targets and all device-control requests remain proposals, including negated commands', async context => {
  const owner = randomUUID(), home = randomUUID();
  const fixture = (code, indexes) => ({ id: randomUUID(), device_id: 'ai-' + code, custom_name: code, model_code: code, is_online: true, last_seen_at: new Date().toISOString(), endpoints: indexes.map(index => ({ endpoint_index: index, endpoint_type: 'RELAY' })), switches: {} });
  const ir = fixture('IR1', [1]), gate = fixture('GATE', [1]), panel = fixture('TP4', [1, 2]), meter = fixture('EMS3', [4]);
  context.mock.method(homeService, 'getHomesByOwner', async () => [{ id: home, name: 'Fixture' }]);
  context.mock.method(homeService, 'getRoomsByHome', async () => []); context.mock.method(routineService, 'getRoutines', async () => []);
  context.mock.method(deviceService, 'getDevicesByHome', async () => [ir, gate, panel, meter]);
  const provider = context.mock.method(aiService, 'isOllamaAvailable', async () => ({ available: false, models: [] }));
  const control = context.mock.method(deviceService, 'controlSwitch', async () => ({ delivery: 'broker_accepted', hardwareConfirmed: false }));
  const telemetry = await aiService.getRealtimeContext(owner, home);
  assert.deepEqual(telemetry.devices.map(d => [d.model, d.switches.map(sw => sw.channel)]), [['IR1', []], ['GATE', []], ['TP4', [1, 2]], ['EMS3', [1]]]);
  for (const query of ['turn on lights', 'all off', 'do not turn on lights', "don't turn off all", 'explain how to turn on lights']) {
    const response = await aiService.chat(owner, query, undefined, home); assert.equal(response.action.type, 'nav'); assert.ok(response.reply.includes('No device commands have been sent.'));
  }
  assert.equal(provider.mock.calls.length, 0); assert.equal(control.mock.calls.length, 0);
  provider.mock.mockImplementation(async () => ({ available: true, models: ['fixture'] }));
  context.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ message: { content: 'I turned the light on.\n```json\n' + JSON.stringify({ action: 'control', deviceId: panel.device_id, channel: 1, targetState: 'on' }) + '\n```' } }), { status: 200 }));
  const proposal = await aiService.chat(owner, 'Tell me about this fixture', undefined, home);
  assert.equal(proposal.action.type, 'nav'); assert.ok(proposal.reply.includes('No device commands have been sent.')); assert.equal(proposal.reply.includes('I turned'), false); assert.equal(control.mock.calls.length, 0);
});
