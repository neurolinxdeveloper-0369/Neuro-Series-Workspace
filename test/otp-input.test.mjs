import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cooldownSeconds, editOtp, emptyOtp, normalizeSignInIdentifier, signInIdentityKey } from '../src/utils/otpInput.ts';

test('a complete autofill replaces every stale digit, even from a later box', () => {
  for (const index of [0, 2, 5]) assert.deepEqual(editOtp(['9','9','9','9','9','9'], index, '123456'), { digits: ['1','2','3','4','5','6'], focusIndex: 5 });
});
test('partial paste clears the old suffix and starts at the focused box', () => {
  assert.deepEqual(editOtp(['9','9','9','9','9','9'], 0, '123', true), { digits: ['1','2','3','','',''], focusIndex: 3 });
  assert.deepEqual(editOtp(['1','2','9','9','9','9'], 2, '3 4', true), { digits: ['1','2','3','4','',''], focusIndex: 4 });
  assert.deepEqual(editOtp(['1','2','3','4','9','9'], 4, '567', true).digits, ['1','2','3','4','5','6']);
});
test('typing, replacement, deletion and non-digit input keep valid six-box state', () => {
  const entered = editOtp(emptyOtp(), 0, '1');
  assert.equal(entered.focusIndex, 1);
  assert.deepEqual(editOtp(entered.digits, 0, '2').digits, ['2','','','','','']);
  assert.deepEqual(editOtp(entered.digits, 0, '').digits, emptyOtp());
  assert.deepEqual(editOtp(entered.digits, 0, 'abc').digits, entered.digits);
  assert.deepEqual(editOtp(entered.digits, 0, 'abc', true).digits, entered.digits);
});
test('explicit email selection accepts a numeric local part without becoming phone auth', () => {
  assert.equal(normalizeSignInIdentifier('email', ' 123@example.com '), '123@example.com');
  assert.equal(normalizeSignInIdentifier('email', '123'), null);
  assert.equal(normalizeSignInIdentifier('email', 'Person@Example.COM'), 'person@example.com');
});
test('equivalent Indian phone formats share one challenge and cooldown identity', () => {
  const normalized = ['9876543210', '+91 98765 43210', '919876543210'].map(value => normalizeSignInIdentifier('whatsapp', value));
  assert.deepEqual(normalized, Array(3).fill('+919876543210'));
  assert.equal(signInIdentityKey('whatsapp', normalized[0]), 'whatsapp:+919876543210');
  for (const invalid of ['123', 'abc9876543210', '+449876543210', '98765432101', '1234567890', '+911234567890']) assert.equal(normalizeSignInIdentifier('whatsapp', invalid), null);
});
test('cooldown follows a deadline rather than elapsed timer callbacks', () => {
  assert.equal(cooldownSeconds(61000, 1000), 60);
  assert.equal(cooldownSeconds(61000, 60500), 1);
  assert.equal(cooldownSeconds(61000, 71000), 0);
  assert.equal(cooldownSeconds(undefined, 1000), 0);
});
