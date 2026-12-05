import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatCurrencyPaise, formatDateTimeIST, formatNumber } from './formatters.js';

const LOCALES_DIR = path.resolve(import.meta.dirname, 'locales');
const NAMESPACES = ['common', 'onboarding', 'auth', 'shopkeeper', 'student', 'errors', 'menu', 'orders', 'qr'];

function flattenKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, full));
    } else {
      keys.push([full, v]);
    }
  }
  return keys.sort((a, b) => a[0].localeCompare(b[0]));
}

test('English and Hindi translation files have identical keys and non-empty strings', () => {
  for (const ns of NAMESPACES) {
    const enJson = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'en', `${ns}.json`), 'utf8'));
    const hiJson = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'hi', `${ns}.json`), 'utf8'));

    const enEntries = flattenKeys(enJson);
    const hiEntries = flattenKeys(hiJson);

    assert.deepEqual(
      enEntries.map(([k]) => k),
      hiEntries.map(([k]) => k),
      `Key mismatch between en/${ns}.json and hi/${ns}.json`
    );

    for (const [key, val] of [...enEntries, ...hiEntries]) {
      assert.equal(typeof val, 'string', `${ns}.${key} must be a string`);
      assert.ok(val.trim().length > 0, `${ns}.${key} must not be empty`);
    }
  }
});

test('currency, number, and Asia/Kolkata date formatters work in EN and HI', () => {
  assert.match(formatCurrencyPaise(4500, 'en'), /45/);
  assert.match(formatCurrencyPaise(4550, 'hi'), /45\.50/);
  assert.equal(formatNumber(1250, 'en'), '1,250');

  const ist = formatDateTimeIST('2026-12-03T05:30:00.000Z', 'en');
  assert.match(ist, /11:00/);
  assert.equal(formatDateTimeIST('invalid-date', 'en'), '—');
});
