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
  assert.match(liveDashboard, /acceptThenStartPreparing\(orderId, \{[\s\S]*?accept: acceptOrder,[\s\S]*?start: markOrderPreparing/);
  assert.match(liveDashboard, /createOrderActionGuard\(\)/);
  assert.match(liveDashboard, /mergeOrdersWithRecovery\(orders, recoveryOrders\)/);
  assert.match(liveDashboard, /setSearchParams\(\{ status: 'PREPARING' \}\)/);
  assert.match(liveDashboard, /order\.status === 'ACCEPTED'[\s\S]*?runAction\(order\.id, \(\) => markOrderPreparing\(order\.id\)\)/);
  assert.match(liveDashboard, /markOrderReady\(order\.id\)/);
  assert.match(liveDashboard, /expectedOrder=\{scanningOrder\}/);
  assert.doesNotMatch(liveDashboard, /customer_name_snapshot/);
});
