import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

test('security hygiene: .gitignore ignores .env files and preserves .env.example', () => {
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.env$/m);
  assert.match(gitignore, /^\.env\.\*$/m);
  assert.match(gitignore, /^!\.env\.example$/m);
});

test('security hygiene: .env.example files contain no service_role or Cashfree secrets', () => {
  for (const relPath of ['.env.example', 'frontend/.env.example']) {
    const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    assert.doesNotMatch(content, /SUPABASE_SERVICE_ROLE_KEY\s*=/);
    assert.doesNotMatch(content, /CASHFREE_SECRET_KEY\s*=/);
    assert.match(content, /VITE_SUPABASE_URL=/);
    assert.match(content, /VITE_SUPABASE_ANON_KEY=/);
  }
});

test('Vercel SPA config includes fallback rewrite, security headers, and camera permission for QR', () => {
  const vercelRaw = fs.readFileSync(path.join(ROOT, 'frontend/vercel.json'), 'utf8');
  const vercel = JSON.parse(vercelRaw);
  assert.equal(vercel.framework, 'vite');
  assert.equal(vercel.outputDirectory, 'dist');
  assert.deepEqual(vercel.rewrites, [{ source: '/(.*)', destination: '/index.html' }]);

  const headers = vercel.headers[0].headers;
  const headerMap = Object.fromEntries(headers.map((h) => [h.key, h.value]));
  assert.equal(headerMap['X-Content-Type-Options'], 'nosniff');
  assert.equal(headerMap['Strict-Transport-Security'], 'max-age=31536000');
  assert.equal(headerMap['X-Frame-Options'], 'DENY');
  assert.match(headerMap['Permissions-Policy'], /camera=\(self\)/);
});

test('Supabase runtime config keeps external jobs on handler-level authentication', () => {
  const config = fs.readFileSync(path.join(ROOT, 'supabase/config.jsonc'), 'utf8');
  const authHelper = fs.readFileSync(path.join(ROOT, 'supabase/functions/_shared/auth.ts'), 'utf8');

  assert.match(config, /"minimum_password_length"\s*:\s*8/);
  assert.match(config, /"cashfree-webhook"\s*:\s*\{\s*"verify_jwt"\s*:\s*false\s*\}/);
  assert.match(config, /"reconcile-payments"\s*:\s*\{\s*"verify_jwt"\s*:\s*false\s*\}/);
  assert.match(authHelper, /if\s*\(!supabaseUrl\s*\|\|\s*!anonKey\)/);
  assert.doesNotMatch(authHelper, /anonKey\s*\|\|\s*Deno\.env\.get\(['"]SUPABASE_SERVICE_ROLE_KEY/);

  const ordersSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612030007_orders_and_payments.sql'),
    'utf8'
  );
  assert.match(ordersSql, /REVOKE ALL ON public\.shop_order_sequences FROM PUBLIC, anon, authenticated/i);
});

test('Supabase migrations enforce shop-scoped composite FKs, hardened search_path, and idempotent seed', () => {
  const migrationsDir = path.join(ROOT, 'supabase/migrations');
  const files = fs.readdirSync(migrationsDir).sort();
  assert.ok(files.length >= 3);
  assert.deepEqual(files.slice(0, 3), [
    '202612030001_extensions_and_enums.sql',
    '202612030002_core_tables.sql',
    '202612030003_indexes_and_triggers.sql'
  ]);

  const tablesSql = fs.readFileSync(
    path.join(migrationsDir, '202612030002_core_tables.sql'),
    'utf8'
  );
  const triggersSql = fs.readFileSync(
    path.join(migrationsDir, '202612030003_indexes_and_triggers.sql'),
    'utf8'
  );
  const seedSql = fs.readFileSync(path.join(ROOT, 'supabase/seed.sql'), 'utf8');

  const expectedTables = [
    'public.users',
    'public.user_preferences',
    'public.shops',
    'public.counters',
    'public.shop_staff',
    'public.food_categories',
    'public.food_items',
    'public.inventory',
    'public.orders',
    'public.order_items',
    'public.inventory_reservations',
    'public.payments',
    'public.payment_webhook_events',
    'public.refunds',
    'public.qr_tokens',
    'public.order_events',
    'public.pickup_records',
    'public.notifications',
    'public.audit_logs'
  ];

  for (const table of expectedTables) {
    assert.ok(tablesSql.includes(`CREATE TABLE ${table}`), `Missing table: ${table}`);
  }

  assert.match(tablesSql, /FOREIGN KEY \(counter_id, shop_id\) REFERENCES public\.counters\(id, shop_id\)/);
  assert.match(tablesSql, /FOREIGN KEY \(category_id, shop_id\) REFERENCES public\.food_categories\(id, shop_id\)/);
  assert.match(tablesSql, /FOREIGN KEY \(payment_id, order_id\) REFERENCES public\.payments\(id, order_id\)/);
  assert.match(tablesSql, /line_total_paise = unit_price_paise \* quantity/);

  assert.match(triggersSql, /SET search_path = public, pg_temp/);
  assert.match(triggersSql, /trg_food_item_inventory_guard/);

  assert.doesNotMatch(seedSql, /INSERT INTO public\.(users|orders|payments)/i);
  assert.match(seedSql, /ON CONFLICT DO NOTHING/);
});
