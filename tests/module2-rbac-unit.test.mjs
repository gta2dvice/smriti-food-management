import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateAdminStaffPayload } from '../supabase/functions/admin-manage-staff/validation.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Edge Function validation rejects assigning SUPER_ADMIN or STUDENT via staff provisioning', () => {
  const superAdminAttempt = validateAdminStaffPayload({
    action: 'provision_staff',
    email: 'evil@campus.edu',
    full_name: 'Attacker',
    shop_id: '11111111-1111-4111-8111-111111111111',
    staff_role: 'SUPER_ADMIN',
    password: 'Password123'
  });
  assert.equal(superAdminAttempt.ok, false);
  assert.equal(superAdminAttempt.code, 'INVALID_STAFF_ROLE');

  const studentAttempt = validateAdminStaffPayload({
    action: 'provision_staff',
    email: 'student@campus.edu',
    full_name: 'Student',
    shop_id: '11111111-1111-4111-8111-111111111111',
    staff_role: 'STUDENT'
  });
  assert.equal(studentAttempt.ok, false);
  assert.equal(studentAttempt.code, 'INVALID_STAFF_ROLE');
});

test('Edge Function validation accepts valid SHOPKEEPER and KITCHEN_STAFF payloads', () => {
  const validShopkeeper = validateAdminStaffPayload({
    action: 'provision_staff',
    email: 'ram@campus.edu',
    full_name: 'Ram Prasad',
    shop_id: '11111111-1111-4111-8111-111111111111',
    counter_id: '22222222-2222-4222-8222-222222222222',
    staff_role: 'SHOPKEEPER',
    password: 'StrongPassword123'
  });
  assert.equal(validShopkeeper.ok, true);
  assert.equal(validShopkeeper.data.staffRole, 'SHOPKEEPER');

  const validToggle = validateAdminStaffPayload({
    action: 'update_authorization',
    staff_id: '33333333-3333-4333-8333-333333333333',
    is_authorized: false,
    staff_role: 'KITCHEN_STAFF'
  });
  assert.equal(validToggle.ok, true);
  assert.equal(validToggle.data.isAuthorized, false);
});

test('staff provisioning remains Super Admin only and creates pre-confirmed authorized staff', () => {
  const functionSource = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/admin-manage-staff/index.ts'),
    'utf8'
  );
  const authMigration = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612030004_rls_policies.sql'),
    'utf8'
  );

  assert.match(functionSource, /requireSuperAdmin\(req\)/);
  assert.match(functionSource, /email_confirm:\s*true/);
  assert.match(authMigration, /INSERT INTO public\.users[\s\S]*?'STUDENT'::public\.user_role/);
  assert.match(authMigration, /NEW\.role IS DISTINCT FROM OLD\.role/);
  assert.match(authMigration, /CREATE POLICY shop_staff_admin_insert[\s\S]*?public\.is_super_admin\(\)/);
});

test('shopkeeper accounts cannot invoke global payment reconciliation or student payment verification', () => {
  const reconcileSource = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/reconcile-payments/index.ts'),
    'utf8'
  );
  const verifySource = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/cashfree-verify/index.ts'),
    'utf8'
  );

  assert.match(reconcileSource, /ctx\.role !== 'SUPER_ADMIN'/);
  assert.doesNotMatch(reconcileSource, /ctx\.role !== 'SUPER_ADMIN' && ctx\.role !== 'SHOPKEEPER'/);
  assert.match(verifySource, /role !== 'SUPER_ADMIN' && role !== 'STUDENT'/);
  assert.match(verifySource, /role === 'STUDENT' && order\.student_id !== callerId/);
  assert.doesNotMatch(verifySource, /role === 'SHOPKEEPER'/);
});

test('student registration reports immediate sign-in only when Supabase returns a session', () => {
  const registerPage = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/RegisterPage.jsx'), 'utf8');
  const authContext = fs.readFileSync(path.join(ROOT, 'frontend/src/contexts/AuthContext.jsx'), 'utf8');
  const localConfig = fs.readFileSync(path.join(ROOT, 'supabase/config.jsonc'), 'utf8');

  assert.match(registerPage, /data\?\.session\s*\?\s*'auth:registerSignedIn'/);
  assert.match(authContext, /supabase\.auth\.signUp\(/);
  assert.match(authContext, /full_name:\s*fullName\.trim\(\)/);
  assert.doesNotMatch(authContext, /role:\s*['"](?:SUPER_ADMIN|SHOPKEEPER|KITCHEN_STAFF)['"]/);
  assert.match(localConfig, /"enable_confirmations": false/);
});

test('0004_rls_policies.sql enables RLS on all 19 tables and forbids unrestricted USING (true)', () => {
  const rlsSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612030004_rls_policies.sql'),
    'utf8'
  );

  const tables = [
    'users',
    'user_preferences',
    'shops',
    'counters',
    'shop_staff',
    'food_categories',
    'food_items',
    'inventory',
    'orders',
    'order_items',
    'inventory_reservations',
    'payments',
    'payment_webhook_events',
    'refunds',
    'qr_tokens',
    'order_events',
    'pickup_records',
    'notifications',
    'audit_logs'
  ];

  for (const t of tables) {
    assert.ok(
      rlsSql.includes(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`),
      `RLS not enabled on public.${t}`
    );
  }

  // No unrestricted policies allowed
  assert.doesNotMatch(rlsSql, /USING\s*\(\s*true\s*\)/i);
  assert.doesNotMatch(rlsSql, /WITH\s+CHECK\s*\(\s*true\s*\)/i);

  // Zero anon table policies or table grants (only health_ping RPC is callable by anon)
  assert.match(rlsSql, /REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;/);
  assert.doesNotMatch(rlsSql, /CREATE\s+POLICY[\s\S]{0,200}TO\s+[^;]*\banon\b/i);
  assert.doesNotMatch(rlsSql, /GRANT\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE)[^\n;]*\bON\s+(?!FUNCTION)[^;]*\banon\b/i);

  // Signup trigger ignores client-supplied role and hardcodes STUDENT
  assert.match(rlsSql, /CREATE TRIGGER on_auth_user_created/);
  assert.match(rlsSql, /'STUDENT'::public\.user_role/);

  // Anti-self-escalation column grant & trigger
  assert.match(rlsSql, /GRANT SELECT, UPDATE \(full_name, phone\) ON public\.users TO authenticated;/);
  assert.match(rlsSql, /CREATE TRIGGER trg_guard_user_sensitive_columns/);

  // Safe search_path on all functions in 0004
  const fnCount = (rlsSql.match(/CREATE OR REPLACE FUNCTION/g) || []).length;
  const searchPathCount = (rlsSql.match(/SET search_path = public, pg_temp/g) || []).length;
  assert.equal(searchPathCount, fnCount);

  // Frontend never references service_role
  const frontendSrcDir = path.join(ROOT, 'frontend/src');
  const frontendFiles = fs.readdirSync(frontendSrcDir, { recursive: true });
  for (const rel of frontendFiles) {
    const full = path.join(frontendSrcDir, rel);
    if (fs.statSync(full).isFile() && !rel.endsWith('.test.mjs')) {
      const txt = fs.readFileSync(full, 'utf8');
      assert.doesNotMatch(txt, /SUPABASE_SERVICE_ROLE_KEY/);
    }
  }
});
