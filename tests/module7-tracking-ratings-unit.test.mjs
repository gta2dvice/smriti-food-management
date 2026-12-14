import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

test("queue estimates expose only the student's own aggregate position using verified payment time", () => {
  const sql = read('supabase/migrations/202612070002_order_tracking_and_ratings.sql');
  const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.get_my_order_queue_estimates'), sql.indexOf('REVOKE ALL ON FUNCTION public.get_my_order_queue_estimates'));
  assert.match(fn, /SECURITY DEFINER/);
  assert.match(fn, /auth\.uid\(\)/);
  assert.match(fn, /current_user_role\(\) <> 'STUDENT'/);
  assert.match(fn, /mine\.student_id = v_uid/);
  assert.match(fn, /payment_status = 'PAID'/);
  assert.match(fn, /status IN \([\s\S]*?'NEW'[\s\S]*?'ACCEPTED'[\s\S]*?'PREPARING'/);
  assert.match(fn, /MAX\(p\.verified_at\)/);
  assert.match(fn, /ahead\.shop_id = mine\.shop_id/);
  assert.match(fn, /ahead\.queue_entered_at, ahead\.id\) < \(mine\.queue_entered_at, mine\.id\)/);
  assert.doesNotMatch(fn, /customer_name|payment_record|order_items/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_my_order_queue_estimates\(\) TO authenticated/);
});

test('ratings are owner-only, completion-only, immutable to clients, and unique per order', () => {
  const sql = read('supabase/migrations/202612070002_order_tracking_and_ratings.sql');
  assert.match(sql, /CREATE TABLE public\.order_ratings/);
  assert.match(sql, /order_id UUID NOT NULL UNIQUE REFERENCES public\.orders/);
  assert.match(sql, /rating SMALLINT NOT NULL CHECK \(rating BETWEEN 1 AND 5\)/);
  assert.match(sql, /char_length\(feedback\) <= 1000/);
  assert.match(sql, /ALTER TABLE public\.order_ratings ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /public\.current_user_role\(\) = 'STUDENT'[\s\S]*?o\.student_id = auth\.uid\(\)[\s\S]*?o\.status = 'COMPLETED'[\s\S]*?o\.payment_status = 'PAID'/);
  assert.match(sql, /GRANT SELECT ON TABLE public\.order_ratings TO authenticated/);
  assert.match(sql, /GRANT INSERT \(order_id, rating, feedback\) ON TABLE public\.order_ratings TO authenticated/);
  assert.doesNotMatch(sql, /GRANT INSERT ON TABLE public\.order_ratings TO authenticated/i);
  assert.doesNotMatch(sql, /GRANT (?:ALL|UPDATE|DELETE)[^;]*order_ratings TO authenticated/i);
  assert.match(sql, /public\.is_authorized_shop_staff\([\s\S]*?ARRAY\['SHOPKEEPER'::public\.user_role\][\s\S]*?average_rating/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.get_admin_rating_summary\(\)[\s\S]*?public\.is_super_admin\(\)/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_admin_rating_summary\(\) FROM PUBLIC, anon/);
});

test('provider payment and refund ledgers are not directly readable by browser roles', () => {
  const sql = read('supabase/migrations/202612070003_lock_payment_record_reads.sql');
  assert.match(sql, /DROP POLICY IF EXISTS payments_select_scoped/);
  assert.match(sql, /DROP POLICY IF EXISTS refunds_select_scoped/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.payments, public\.refunds FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT ALL ON TABLE public\.payments, public\.refunds TO service_role/);
});

test('floating cart and role-specific routes remain separated', () => {
  const app = read('frontend/src/App.jsx');
  const publicHome = read('frontend/src/pages/PublicHomePage.jsx');
  const studentLayout = read('frontend/src/pages/student/StudentLayout.jsx');
  const studentHeader = read('frontend/src/components/student/StudentSiteHeader.jsx');
  assert.match(app, /path="\/" element={<RootEntry \/>}/);
  assert.match(app, /path="\/shopkeeper" element={\s*<ShopkeeperEntry\s*\/>/);
  assert.match(app, /path="\/admin" element={\s*<AdminEntry\s*\/>/);
  assert.match(publicHome, /<StudentFloatingCart \/>/);
  assert.match(studentLayout, /<StudentFloatingCart \/>/);
  assert.match(publicHome, /<StudentSiteHeader activeSection=\{activeSection\} \/>/);
  assert.match(studentLayout, /<StudentSiteHeader \/>/);
  assert.match(studentHeader, /to="\/student\/profile"/);
  assert.match(app, /path="\/student\/account" element={<Navigate to="\/student\/profile" replace \/>}/);
  assert.doesNotMatch(app, /StudentFloatingCart.*Shopkeeper/);
});
