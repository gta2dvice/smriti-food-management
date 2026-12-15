import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('shopkeeper dashboard stays behind its assigned-staff route and profile stays shopkeeper-only', () => {
  const app = read('frontend/src/App.jsx');
  const layout = read('frontend/src/pages/shopkeeper/ShopkeeperLayout.jsx');
  assert.match(app, /path="\/shopkeeper" element={<ShopkeeperEntry \/>}/);
  assert.match(app, /allowedRoles=\{\[ROLES\.SHOPKEEPER, ROLES\.KITCHEN_STAFF\]\}[\s\S]*?requireAuthorizedStaff/);
  assert.match(app, /path="account" element={<ShopkeeperProfilePage \/>}/);
  assert.match(app, /path="\/admin" element=\{<AdminEntry \/>\}/);
  assert.match(layout, /staffAssignments\.filter\(\(s\) => s\.is_authorized\)/);
  assert.match(layout, /fetchShopOrders\(shopId\)/);
  assert.match(layout, /subscribeToOrdersRealtime/);
  assert.match(layout, /context\.close\(\)/);
  assert.doesNotMatch(layout, /to="\/admin|staff authorization|grant access/i);
});

test('shopkeeper profile edits only safe personal fields and replaces history after successful sign-out', () => {
  const profile = read('frontend/src/pages/shopkeeper/ShopkeeperProfilePage.jsx');
  assert.match(profile, /update\(\{ full_name: fullName\.trim\(\), phone: phone\.trim\(\) \|\| null \}\)/);
  assert.doesNotMatch(profile, /update\(\{[^}]*\b(role|shop_id|is_authorized)\s*:/s);
  assert.match(profile, /const \{ error \} = await signOut\(\)/);
  assert.match(profile, /navigate\('\/shopkeeper', \{ replace: true \}\)/);
  assert.match(profile, /signOutError/);
});

test('live queue displays only paid active orders and uses existing secure state transitions', () => {
  const dashboard = read('frontend/src/pages/shopkeeper/ShopkeeperPages.jsx');
  const orderService = read('frontend/src/services/orderService.js');
  const liveDashboard = dashboard.slice(
    dashboard.indexOf('export function ShopkeeperDashboardHome'),
    dashboard.indexOf('export function ShopkeeperOrdersTab')
  );
  const operations = read('frontend/src/lib/shopkeeperOperations.js');
  assert.match(operations, /order\.payment_status === 'PAID'/);
  assert.match(operations, /'NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'/);
  assert.match(operations, /to_status === 'NEW'/);
  assert.match(orderService, /\.eq\('payment_status', 'PAID'\)[\s\S]*?\.in\('status', \['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'\]\)/);
  assert.match(orderService, /\.range\(offset, offset \+ pageSize - 1\)/);
  assert.match(liveDashboard, /getActivePaidOrders\(displayedOrders\)/);
  assert.equal((liveDashboard.match(/runAction\(order\.id, \(\) => acceptOrder\(order\.id\)\)/g) || []).length, 1);
  assert.doesNotMatch(liveDashboard, /acceptAndStart|acceptThenStartPreparing/);
  assert.match(liveDashboard, /createOrderActionGuard\(\)/);
  assert.match(liveDashboard, /mergeOrdersWithRecovery\(orders, recoveryOrders\)/);
  assert.match(liveDashboard, /order\.status === 'ACCEPTED'[\s\S]*?markOrderPreparing\(order\.id\)/);
  assert.match(liveDashboard, /disabled=\{!canMarkReady \|\| busy\}[\s\S]*?markOrderReady\(order.id\)/);
  assert.match(liveDashboard, /canCollectOrder\(order\)[\s\S]*?setScanningOrder\(order\)/);
  assert.match(liveDashboard, /<PreparationCountdown order=\{order\}/);
  assert.match(read('frontend/src/components/student/StudentOrderTicket.jsx'), /readyAt=\{order\.preparation_due_at\}/);
  assert.match(read('frontend/src/pages/shopkeeper/ShopkeeperLayout.jsx'), /window\.setInterval\(refresh, 15_000\)/);
  assert.match(liveDashboard, /expectedOrder=\{scanningOrder\}/);
  assert.doesNotMatch(liveDashboard, /customer_name_snapshot/);
});

test('unavailable-item rejection reuses authorized operations in a single RPC', () => {
  const migration = read('supabase/migrations/202612130003_atomic_unavailable_order_rejection.sql');
  assert.match(migration, /cardinality\(p_item_ids\)/);
  assert.match(migration, /public\.reject_order\(p_order_id, p_reason\)/);
  assert.match(migration, /oi\.order_id = v_order\.id AND oi\.food_item_id = v_item_id/);
  assert.match(migration, /fi\.shop_id = v_order\.shop_id/);
  assert.match(migration, /public\.toggle_food_item_availability\(v_item_id, false, null\)/);
  assert.doesNotMatch(migration, /UPDATE public\.inventory|EXCEPTION\s+WHEN/);
  assert.match(read('frontend/src/pages/student/StudentPages.jsx'), /subscribeToMenuUpdates\('student-menu-live', null, \(\) => loadMenu\(\{ force: true \}\)\)/);
});
