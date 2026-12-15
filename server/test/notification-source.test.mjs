import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeRelayEvent, relayEventSources } from '../dist/modules/notifications/relay-event.js';

test('relay source evidence is strict, bounded, canonical and corroborated by the same switch report', () => {
  for (const source of relayEventSources) assert.deepEqual(
    normalizeRelayEvent({ relay: 1, state: true, source, password: 'discard me' }, { '1': true }),
    { relay: 1, state: true, source });
  for (const value of [null, [], {}, { relay: '1', state: true, source: 'TOUCH' },
    { relay: 0, state: true, source: 'TOUCH' }, { relay: 13, state: true, source: 'TOUCH' },
    { relay: 1.5, state: true, source: 'TOUCH' }, { relay: 1, state: 'true', source: 'TOUCH' },
    { relay: 1, state: true, source: 'VOICE' }, { relay: 1, state: true, source: 'ALEXA' },
    { relay: 1, state: true, source: 'touch' }, { relay: 1, state: false, source: 'TOUCH' }]) {
    assert.equal(normalizeRelayEvent(value, { '1': true }), null);
  }
  assert.equal(normalizeRelayEvent({ relay: 1, state: true, source: 'APP' }, {}), null);
});
