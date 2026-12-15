import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  canCollectOrder,
  qrAnnouncement,
  remainingPreparationSeconds
} from '../frontend/src/lib/preparation.js';

test('preparation countdown derives from each stored deadline and stops at zero', () => {
  const now = Date.parse('2026-12-12T10:00:00Z');
  const fast = '2026-12-12T10:10:00Z';
  const slow = '2026-12-12T10:15:00Z';
  assert.equal(remainingPreparationSeconds(fast, now), 600);
  assert.equal(remainingPreparationSeconds(slow, now), 900);
  assert.equal(remainingPreparationSeconds(fast, now + 599_900), 1);
  assert.equal(remainingPreparationSeconds(fast, now + 600_100), 0);
});

test('verified paid orders can be collected during preparation and after readiness', () => {
  for (const status of ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP']) {
    assert.equal(canCollectOrder({ payment_status: 'PAID', status }), true);
  }
  for (const status of ['NEW', 'CANCELLED', 'REJECTED', 'COMPLETED', 'PENDING_PAYMENT']) {
    assert.equal(canCollectOrder({ payment_status: 'PAID', status }), false);
  }
  for (const payment_status of ['UNPAID', 'REFUNDED', 'REFUND_PENDING']) {
    assert.equal(canCollectOrder({ payment_status, status: 'PREPARING' }), false);
  }
});

test('wrong-order, expired and network failures never announce successful collection', () => {
  assert.equal(qrAnnouncement({ code: 'QR_ORDER_MISMATCH' }), 'wrongOrder');
  assert.equal(qrAnnouncement({ code: 'QR_EXPIRED' }), 'expired');
  assert.equal(qrAnnouncement({ error: 'CONFIRM_FAILED' }), 'failure');
  assert.equal(qrAnnouncement({ code: 'NETWORK_ERROR' }), 'failure');
  assert.equal(qrAnnouncement({ outcome: 'COMPLETED', ok: false }), 'failure');
  assert.equal(qrAnnouncement({ outcome: 'COMPLETED', ok: true }), 'collected');
});

test('database scheduler and redemption retain disjoint transitions and one-time guards', () => {
  const migration = readFileSync(new URL('../supabase/migrations/202612120001_automated_order_preparation.sql', import.meta.url), 'utf8');
  const [acceptance, scheduler, inspection, redemption] = migration.split(
    /CREATE (?:OR REPLACE )?FUNCTION public\.(?:finish_due_order_preparations|inspect_order_qr|confirm_pickup_qr)/
  );
  assert.match(acceptance, /count\(\*\) = 1 AND max\(fi.estimated_prep_minutes\) <= 10 THEN 10 ELSE 15/);
  assert.match(acceptance, /status = 'PREPARING', preparation_due_at = clock_timestamp\(\)/);
  assert.match(scheduler, /SET status = 'READY_FOR_PICKUP'\s+WHERE o.status = 'PREPARING' AND o.payment_status = 'PAID'/);
  assert.match(scheduler, /preparation_due_at <= statement_timestamp\(\)/);
  assert.doesNotMatch(scheduler, /COMPLETED/);
  assert.ok(inspection.indexOf('QR_WRONG_SHOP') < inspection.indexOf('scanned_token_number'));
  assert.match(inspection, /v_order.id <> p_expected_order_id/);
  assert.doesNotMatch(inspection, /UPDATE public\./);
  assert.match(redemption, /WHERE id = v_token.order_id\s+FOR UPDATE/);
  assert.match(redemption, /v_order.status = 'COMPLETED'::public.order_status/);
  assert.match(redemption, /AND status = 'ACTIVE'::public.qr_token_status/);
});

test('manual readiness guards verified payment, acceptance age and duplicate notifications', () => {
  const migration = readFileSync(new URL('../supabase/migrations/202612130001_manual_order_readiness.sql', import.meta.url), 'utf8');
  const [acceptance, manual] = migration.split('CREATE OR REPLACE FUNCTION public.mark_order_ready');
  assert.match(acceptance, /v_accepted_at := clock_timestamp\(\)/);
  assert.match(manual, /FOR UPDATE/);
  assert.match(manual, /is_authorized_shop_staff/);
  assert.match(manual, /p\.verified_at IS NOT NULL/);
  assert.match(manual, /to_status = 'ACCEPTED'/);
  assert.match(manual, /clock_timestamp\(\) < v_accepted_at \+ interval '10 seconds'/);
  assert.ok(manual.indexOf("IF v_order.status = 'READY_FOR_PICKUP'") < manual.indexOf('INSERT INTO public.notifications'));
  assert.match(manual, /INSERT INTO public.notifications[\s\S]*?'ORDER_READY'/);
});

test('latest acceptance migration defaults to ten minutes and preserves explicit longer preparation', () => {
  const migration = readFileSync(new URL('../supabase/migrations/202612130002_default_preparation_ten_minutes.sql', import.meta.url), 'utf8');
  assert.match(migration, /WHEN count\(\*\) > 1 OR max\(fi\.estimated_prep_minutes\) > 10 THEN 15\s+ELSE 10/);
  assert.match(migration, /v_order\.preparation_due_at IS NOT NULL THEN\s+RETURN v_order/);
  assert.match(migration, /preparation_due_at = v_accepted_at \+ make_interval\(mins => v_minutes\)/);
  assert.match(migration, /'Order accepted', v_accepted_at/);
});
