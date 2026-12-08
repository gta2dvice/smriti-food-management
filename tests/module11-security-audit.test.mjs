import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isSafeSupabaseMutationTarget, STAGING_MUTATION_ACK } from './support/supabaseMutationTarget.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('mutating Supabase integration tests require an explicit isolated local or staging target', () => {
  assert.equal(isSafeSupabaseMutationTarget({
    url: 'http://127.0.0.1:54321', environment: 'local', allowMutations: 'true'
  }), true);
  assert.equal(isSafeSupabaseMutationTarget({
    url: 'https://example.supabase.co', environment: 'staging', allowMutations: STAGING_MUTATION_ACK
  }), true);
  assert.equal(isSafeSupabaseMutationTarget({
    url: 'https://production.supabase.co', environment: 'production', allowMutations: STAGING_MUTATION_ACK
  }), false);
  assert.equal(isSafeSupabaseMutationTarget({
    url: 'https://example.supabase.co', environment: 'staging', allowMutations: 'true'
  }), false);
  assert.equal(isSafeSupabaseMutationTarget({
    url: 'https://example.supabase.co', environment: 'local', allowMutations: 'true'
  }), false);
});

test('SQL SECURITY DEFINER RPCs have a fixed search path and do not retain default PUBLIC execution', () => {
  const migrationsPath = path.join(ROOT, 'supabase/migrations');
  const migrations = fs.readdirSync(migrationsPath)
    .filter((name) => name >= '202612030005_menu_management.sql' && name.endsWith('.sql'))
    .sort();
  const unsafeDefinitions = [];
  const allSql = migrations
    .map((filename) => fs.readFileSync(path.join(migrationsPath, filename), 'utf8'))
    .join('\n');

  for (const filename of migrations) {
    const sql = fs.readFileSync(path.join(migrationsPath, filename), 'utf8');
    const definitions = [...sql.matchAll(/CREATE(?:\s+OR\s+REPLACE)?\s+FUNCTION\s+public\.([a-z0-9_]+)\s*\([\s\S]*?\$\$;/gi)];
    for (const definition of definitions) {
      if (!/SECURITY\s+DEFINER/i.test(definition[0])) continue;
      const name = definition[1];
      const hasSearchPath = /SET\s+search_path\s*=/i.test(definition[0]);
      const hasExplicitRevoke = new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${name}\\s*\\(`, 'i').test(allSql);
      if (!hasSearchPath || !hasExplicitRevoke) {
        unsafeDefinitions.push(`${filename}:${name}`);
      }
    }
  }

  assert.deepEqual(unsafeDefinitions, []);
});

test('public webhook rejects invalid signatures before service-role access and caps input size', () => {
  const webhook = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/cashfree-webhook/index.ts'),
    'utf8'
  );
  const signatureFailure = webhook.indexOf('if (!sigCheck.ok)');
  const serviceClient = webhook.indexOf('const adminClient = createServiceClient()');

  assert.ok(signatureFailure >= 0);
  assert.ok(serviceClient > signatureFailure);
  assert.doesNotMatch(webhook.slice(signatureFailure, serviceClient), /from\(['"]audit_logs['"]\)/);
  assert.match(webhook, /MAX_WEBHOOK_BODY_BYTES = 1024 \* 1024/);
});

test('checkout concurrency is protected by a database uniqueness rule and safe recovery response', () => {
  const migration = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612080006_one_active_checkout_per_student.sql'),
    'utf8'
  );
  const edgeFunction = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/cashfree-initiate/index.ts'),
    'utf8'
  );
  const integration = fs.readFileSync(
    path.join(ROOT, 'tests/module5-orders-integration.test.mjs'),
    'utf8'
  );

  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS orders_one_active_checkout_per_student/);
  assert.match(migration, /status = 'PENDING_PAYMENT'[\s\S]*payment_status IN/);
  assert.match(migration, /GROUP BY student_id[\s\S]*HAVING COUNT\(\*\) > 1/);
  assert.match(edgeFunction, /orderErr\?\.code === '23505'[\s\S]*existing_order: true/);
  assert.match(integration, /Parallel checkout requests from one student may create only one active order/);
});
