import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VoiceInputController, voiceStateMessage } from '../src/utils/voiceInput.ts';

function fixture(context) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const states = [], transcripts = [], recognizers = []; let current = true;
  const subject = new VoiceInputController({ state: value => states.push(value), transcript: value => transcripts.push(value) });
  const factory = () => { const recognizer = { start() {}, abort() { this.aborted = true; } }; recognizers.push(recognizer); return recognizer; };
  context.after(() => subject.dispose());
  return { subject, states, transcripts, recognizers, factory, current: () => current, invalidate: () => { current = false; } };
}

test('unsupported voice reports a typed fallback without simulating a transcript', context => {
  const f = fixture(context); f.subject.start(undefined, f.current); context.mock.timers.tick(30000);
  assert.deepEqual(f.states, ['unsupported']); assert.deepEqual(f.transcripts, []);
  assert.match(voiceStateMessage('unsupported'), /Type your message/);
});

test('recognized device commands remain reviewed draft text and repeated callbacks are ignored', context => {
  const f = fixture(context); f.subject.start(f.factory, f.current); f.subject.start(f.factory, f.current);
  assert.equal(f.recognizers.length, 1); const r = f.recognizers[0], callback = r.onresult;
  r.onstart(); callback({ results: [[{ transcript: ' turn off all ' }]] }); callback({ results: [[{ transcript: 'different command' }]] });
  assert.deepEqual(f.transcripts, ['turn off all']); assert.deepEqual(f.states, ['starting', 'listening', 'review']);
  assert.equal(r.aborted, true); assert.equal(f.subject.isBusy(), false); assert.match(voiceStateMessage('review'), /Review.*Send/);
});

test('denied microphone, no speech, network and audio failures have distinct states', context => {
  const f = fixture(context);
  for (const [error, state] of [['not-allowed','denied'],['service-not-allowed','denied'],['network','network-error'],['audio-capture','unavailable'],['no-speech','no-speech'],['aborted','cancelled']]) {
    f.subject.start(f.factory, f.current); f.recognizers.at(-1).onerror({ error }); assert.equal(f.states.at(-1), state); assert.equal(f.subject.isBusy(), false);
  }
  assert.deepEqual(f.transcripts, []);
});

test('cancel releases the old recognizer and old events cannot stop a replacement', context => {
  const f = fixture(context); f.subject.start(f.factory, f.current); const old = f.recognizers[0], oldResult = old.onresult, oldEnd = old.onend;
  f.subject.cancel(); f.subject.start(f.factory, f.current); oldResult({ results: [[{ transcript: 'stale' }]] }); oldEnd();
  assert.equal(f.subject.isBusy(), true); assert.deepEqual(f.transcripts, []); assert.equal(old.aborted, true);
  f.recognizers[1].onresult({ results: [[{ transcript: 'new draft' }]] }); assert.deepEqual(f.transcripts, ['new draft']);
});

test('logout, closed scope, disposal and the bounded listening timeout cannot leak a result', context => {
  const f = fixture(context); f.subject.start(f.factory, f.current); const callback = f.recognizers[0].onresult; f.invalidate();
  callback({ results: [[{ transcript: 'private old account' }]] }); assert.deepEqual(f.transcripts, []); assert.equal(f.subject.isBusy(), false);
  const g = new VoiceInputController({ state: value => f.states.push(value), transcript: value => f.transcripts.push(value) });
  g.start(f.factory, () => true); context.mock.timers.tick(20000); assert.equal(g.isBusy(), false); assert.equal(f.states.at(-1), 'no-speech');
  g.start(f.factory, () => true); const last = f.recognizers.at(-1).onresult; const count = f.states.length; g.dispose(); last({ results: [[{ transcript: 'late' }]] }); context.mock.timers.tick(30000);
  assert.equal(f.states.length, count); assert.deepEqual(f.transcripts, []);
});

test('recognizer start failures and empty results never invent speech', context => {
  const f = fixture(context);
  f.subject.start(() => ({ ...f.factory(), start() { throw Object.assign(new Error('permission'), { name: 'NotAllowedError' }); } }), f.current);
  assert.equal(f.states.at(-1), 'denied');
  f.subject.start(() => { throw new Error('Unavailable'); }, f.current); assert.equal(f.states.at(-1), 'unavailable');
  f.subject.start(f.factory, f.current); f.recognizers.at(-1).onresult({ results: [[{ transcript: '' }]] }); assert.equal(f.states.at(-1), 'no-speech'); assert.deepEqual(f.transcripts, []);
});
