import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const migration = fs.readFileSync(path.join(ROOT, 'supabase/migrations/202612070005_daily_shop_order_tokens.sql'), 'utf8');
const cashfreeInitiate = fs.readFileSync(path.join(ROOT, 'supabase/functions/cashfree-initiate/index.ts'), 'utf8');

test('daily shop tokens are backfilled deterministically and allocated only from verified paid orders', () => {
  assert.match(migration, /customer_token_number\s+BIGINT/);
  assert.match(migration, /token_business_date\s+DATE/);
  assert.match(migration, /ROW_NUMBER\(\) OVER/i);
  assert.match(migration, /AT TIME ZONE 'Asia\/Kolkata'/);
  assert.match(migration, /payments[\s\S]*?status\s*=\s*'PAID'[\s\S]*?verified_at\s+IS NOT NULL/i);
  assert.match(migration, /ON CONFLICT \(shop_id, token_business_date\) DO UPDATE[\s\S]*?last_token_number\s*=\s*(?:public\.)?shop_daily_order_token_counters\.last_token_number\s*\+\s*1/i);
  assert.match(migration, /UNIQUE INDEX[\s\S]*?shop_id,\s*token_business_date,\s*customer_token_number/i);
  assert.doesNotMatch(migration, /MAX\s*\(\s*customer_token_number\s*\)\s*\+\s*1/i);
  assert.doesNotMatch(cashfreeInitiate, /customer_token_number\s*[:=]/);
});

test('token allocation is idempotent, preserves the assigned token, and adds only public token metadata to order notices', () => {
  assert.match(migration, /OLD\.customer_token_number\s+IS\s+NOT\s+NULL[\s\S]*?NEW\.customer_token_number\s*:=\s*OLD\.customer_token_number[\s\S]*?RETURN\s+NEW/i);
  assert.match(migration, /NEW\.customer_token_number\s+IS\s+NOT\s+NULL[\s\S]*?RAISE EXCEPTION/i);
  assert.match(migration, /ORDER_PLACED[\s\S]*NEW_SHOP_ORDER[\s\S]*customer_token_number/i);
  assert.match(migration, /REVOKE ALL ON TABLE public\.shop_daily_order_token_counters FROM PUBLIC, anon, authenticated/i);
});

test('QR Edge Functions expose token display metadata without changing the signed QR payload', () => {
  const getToken = fs.readFileSync(path.join(ROOT, 'supabase/functions/qr-get-token/index.ts'), 'utf8');
  const verify = fs.readFileSync(path.join(ROOT, 'supabase/functions/qr-verify/index.ts'), 'utf8');
  const confirm = fs.readFileSync(path.join(ROOT, 'supabase/functions/qr-confirm/index.ts'), 'utf8');
  assert.match(getToken, /customer_token_number/);
  assert.match(getToken, /token_business_date/);
  assert.match(verify, /customer_token_number/);
  assert.match(confirm, /customer_token_number/);
  assert.match(getToken, /buildSignedQrPayload/);
});

test('scanner opens automatically and inspects the full camera frame without confirming pickup', () => {
  const scanner = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/shopkeeper/ShopkeeperQrScanPage.jsx'), 'utf8');
  const dashboard = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/shopkeeper/ShopkeeperPages.jsx'), 'utf8');
  assert.match(scanner, /setTimeout\(\(\) => \{ void startCamera\(\); \}, 0\)/);
  assert.match(scanner, /facingMode: 'environment'/);
  assert.match(scanner, /formatsToSupport: \[Html5QrcodeSupportedFormats\.QR_CODE\]/);
  assert.match(scanner, /window\.isSecureContext/);
  assert.doesNotMatch(scanner, /qrbox:/);
  assert.match(scanner, /t\('qr:scanner.retryCamera'\)/);
  assert.match(scanner, /<details[\s\S]*?manualQr/);
  assert.match(scanner, /inspectOrderQr\(payload, shopId, expectedOrder\?\.id\)/);
  assert.match(scanner, /onClick=\{\(\) => void handleAccept\(\)\}/);
  assert.match(scanner, /await acceptOrder\(order\.id\)/);
  assert.doesNotMatch(scanner.slice(scanner.indexOf('async function performScan'), scanner.indexOf('async function handleAccept')), /confirmPickupQr/);
  assert.match(scanner, /order\.status === 'READY_FOR_PICKUP' && order\.payment_status === 'PAID'[\s\S]*?onClick=\{\(\) => void handleConfirmHandover\(\)\}/);
  assert.match(scanner, /confirmPickupQr\(inspectedQrRef\.current, shopId, expectedOrder\?\.id \?\? order\.id\)/);
  assert.doesNotMatch(scanner, /markOrderPreparing|markOrderReady/);
  assert.match(dashboard, /<ShopkeeperQrScanPage expectedOrder=\{scanningOrder\}/);
});

test('short token display replaces customer-facing order references while retaining admin internal references', () => {
  const student = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/student/StudentPages.jsx'), 'utf8');
  const shopkeeper = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/shopkeeper/ShopkeeperPages.jsx'), 'utf8');
  const admin = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/AdminRatingsPage.jsx'), 'utf8');
  assert.match(student, /formatOrderToken\(order\)/);
  assert.match(shopkeeper, /formatOrderToken\(order\)/);
  assert.match(admin, /entry\.orders\?\.order_number/);
});
