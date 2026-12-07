import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOrderToken, isPreviousTokenBusinessDate } from './orderToken.js';

test('formats daily shop tokens with at least three digits and no upper truncation', () => {
  assert.equal(formatOrderToken({ customer_token_number: 1 }), '#001');
  assert.equal(formatOrderToken({ customer_token_number: '27' }), '#027');
  assert.equal(formatOrderToken({ customer_token_number: 1000 }), '#1000');
  assert.equal(formatOrderToken({ customer_token_number: '9007199254740993' }), '#9007199254740993');
});

test('does not format missing or invalid token values', () => {
  assert.equal(formatOrderToken(null), null);
  assert.equal(formatOrderToken({ customer_token_number: null }), null);
  assert.equal(formatOrderToken({ customer_token_number: 0 }), null);
  assert.equal(formatOrderToken({ customer_token_number: 'not-a-token' }), null);
});

test('marks an active token from a previous Asia/Kolkata business date', () => {
  const order = { token_business_date: '2026-12-06' };
  assert.equal(isPreviousTokenBusinessDate(order, '2026-12-07'), true);
  assert.equal(isPreviousTokenBusinessDate({ token_business_date: '2026-12-07' }, '2026-12-07'), false);
});
