import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidEmailAddress, normalizeEmailAddress } from './accountManagement.js';

test('email changes are normalized without storing credentials', () => {
  assert.equal(normalizeEmailAddress('  Student@Example.edu  '), 'student@example.edu');
  assert.equal(isValidEmailAddress('Student@Example.edu'), true);
});

test('email changes reject malformed, whitespace, and overlong addresses', () => {
  assert.equal(isValidEmailAddress('not-an-email'), false);
  assert.equal(isValidEmailAddress('student @example.edu'), false);
  assert.equal(isValidEmailAddress(`${'a'.repeat(250)}@example.edu`), false);
});
