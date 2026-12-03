import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { emqxService, SwitchPublishError } = await import('../dist/modules/mqtt/emqx.client.js');

test('switch publication is bounded, non-retained and never treats a late callback as a replay', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const original = emqxService.client, messages = [];
  emqxService.client = { connected: true, publish: (...args) => { messages.push(args); } };
  try {
    const pending = emqxService.sendSwitchCommand('scene-fixture', 2, true);
    assert.equal(messages.length, 1); assert.deepEqual(messages[0][2], { qos: 1, retain: false });
    assert.deepEqual(JSON.parse(messages[0][1]).payload, { 2: true });
    const rejected = assert.rejects(pending, error => error instanceof SwitchPublishError && error.delivery === 'unconfirmed');
    context.mock.timers.tick(8000); await rejected;
    messages[0][3](null); context.mock.timers.tick(10000); assert.equal(messages.length, 1);
    emqxService.client.connected = false;
    await assert.rejects(emqxService.sendSwitchCommand('scene-fixture', 2, false), error => error.delivery === 'not_sent');
    assert.equal(messages.length, 1);
    emqxService.client = { connected: true, publish: (_topic, _value, _options, callback) => callback(new Error('PRIVATE broker credential detail')) };
    await assert.rejects(emqxService.sendSwitchCommand('scene-fixture', 2, false), error => error.delivery === 'unconfirmed' && !error.message.includes('PRIVATE'));
    emqxService.client = { connected: true, publish: (_topic, _value, _options, callback) => callback(null, { reasonCode: 135 }) };
    await assert.rejects(emqxService.sendSwitchCommand('scene-fixture', 2, false), error => error.delivery === 'unconfirmed');
  } finally { emqxService.client = original; }
});
