import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../supabase/migrations/202612070006_sync_confirmed_auth_email.sql', import.meta.url), 'utf8');
const authConfig = readFileSync(new URL('../supabase/config.jsonc', import.meta.url), 'utf8');

test('confirmed auth email sync uses a narrow trigger and hardened function', () => {
  assert.match(migration, /SECURITY\s+DEFINER/i);
  assert.match(migration, /SET\s+search_path\s*=\s*public\s*,\s*pg_temp/i);
  assert.match(migration, /AFTER\s+UPDATE\s+OF\s+email\s+ON\s+auth\.users/i);
  assert.match(migration, /WHEN\s*\(OLD\.email\s+IS\s+DISTINCT\s+FROM\s+NEW\.email\)/i);
  assert.match(migration, /UPDATE\s+public\.users\s+SET\s+email\s*=\s*NEW\.email/i);
  assert.match(migration, /REVOKE\s+ALL\s+ON\s+FUNCTION[\s\S]*FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated/i);
  assert.doesNotMatch(migration, /SET\s+(?:role|is_active|shop_id|counter_id)\s*=/i);
});

test('local Supabase auth enables secure password changes and allows app recovery callbacks', () => {
  assert.match(authConfig, /"double_confirm_changes"\s*:\s*true/);
  assert.match(authConfig, /"secure_password_change"\s*:\s*true/);
  for (const callback of [
    'http://localhost:5173/auth/update-password',
    'http://127.0.0.1:5173/auth/update-password',
    'http://localhost:5173/student/profile',
    'http://127.0.0.1:5173/student/profile',
    'http://localhost:5174/auth/update-password',
    'http://127.0.0.1:5174/auth/update-password',
    'http://localhost:5174/student/profile',
    'http://127.0.0.1:5174/student/profile'
  ]) {
    assert.ok(authConfig.includes(callback), `missing local auth redirect ${callback}`);
  }
});
