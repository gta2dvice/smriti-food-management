/**
 * Live Supabase PostgreSQL Integration Tests for Module 6 (Cryptographic QR Issuance,
 * Atomic Handover & Simultaneous Double-Scan Prevention).
 * Skipped automatically when live SUPABASE_TEST_* credentials are absent.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../frontend/node_modules/@supabase/supabase-js/dist/index.mjs';
import { isSafeSupabaseMutationTarget } from './support/supabaseMutationTarget.mjs';

const URL = process.env.SUPABASE_TEST_URL;
const ANON_KEY = process.env.SUPABASE_TEST_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const HAS_LIVE_ENV = Boolean(URL && ANON_KEY && SERVICE_KEY && isSafeSupabaseMutationTarget({
  url: URL,
  environment: process.env.SUPABASE_TEST_ENVIRONMENT,
  allowMutations: process.env.SUPABASE_TEST_ALLOW_MUTATIONS
}));

test(
  'Live Module 6: QR issuance on READY_FOR_PICKUP, preview verification, and atomic simultaneous double-scan prevention',
  {
    skip: !HAS_LIVE_ENV
      ? 'Requires isolated local/staging Supabase credentials plus the explicit mutation-test target acknowledgement.'
      : false
  },
  async () => {
    const admin = createClient(URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const runId = Date.now();
    const userIds = [];
    const shopIds = [];

    async function makeUser(label, role, shopId = null) {
      const email = `m6-${label}-${runId}@example.com`;
      const password = 'TestPassword#2026';
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true
      });
      assert.ifError(error);
      userIds.push(data.user.id);
      await admin.from('users').update({ role }).eq('id', data.user.id);
      if (shopId) {
        await admin.from('shop_staff').insert({
          user_id: data.user.id,
          shop_id: shopId,
          staff_role: role,
          is_authorized: true
        });
      }
      const client = createClient(URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
      });
      await client.auth.signInWithPassword({ email, password });
      return { id: data.user.id, client };
    }

    try {
      const { data: s1 } = await admin
        .from('shops')
        .insert({ code: `M6_S1_${runId}`, name_en: 'M6 Shop', name_hi: 'दुकान 6' })
        .select('*')
        .single();
      const { data: s2 } = await admin
        .from('shops')
        .insert({ code: `M6_S2_${runId}`, name_en: 'M6 Other', name_hi: 'अन्य' })
        .select('*')
        .single();
      shopIds.push(s1.id, s2.id);

      await admin.from('counters').insert({ shop_id: s1.id, name_en: 'C1', name_hi: 'C1' });

      const sk1 = await makeUser('sk1', 'SHOPKEEPER', s1.id);
      const st1 = await makeUser('st1', 'STUDENT');

      const { data: itemData } = await sk1.client.rpc('upsert_food_item_with_inventory', {
        p_shop_id: s1.id,
        p_category_id: null,
        p_name_en: 'Idli',
        p_name_hi: 'इडली',
        p_description_en: '',
        p_description_hi: '',
        p_price_paise: 3000,
        p_image_url: null,
        p_image_path: null,
        p_is_available: true,
        p_is_hidden: false,
        p_track_inventory: false,
        p_stock_quantity: 0
      });

      const orderRes = await st1.client.rpc('create_order_with_items', {
        p_shop_id: s1.id,
        p_items: [{ food_item_id: itemData.item.id, quantity: 1 }]
      });
      const orderId = orderRes.data.order.id;

      // Mark PAID -> NEW -> ACCEPTED -> PREPARING -> READY_FOR_PICKUP
      const cfOrdId = `cf_${orderId.replace(/-/g, '')}`;
      await admin.from('payments').insert({
        order_id: orderId,
        provider_order_id: cfOrdId,
        amount_paise: 3000,
        status: 'INITIATED',
        idempotency_key: `init_${orderId}`
      });
      await admin.rpc('process_payment_event', {
        p_provider_order_id: cfOrdId,
        p_provider_payment_id: '7777',
        p_event_key: `${cfOrdId}:SUCCESS`,
        p_event_type: 'PAYMENT_SUCCESS_WEBHOOK',
        p_payment_outcome: 'SUCCESS',
        p_amount_paise: 3000,
        p_currency: 'INR',
        p_raw_payload: {}
      });

      await sk1.client.rpc('accept_order', { p_order_id: orderId });
      await sk1.client.rpc('mark_order_preparing', { p_order_id: orderId });
      await sk1.client.rpc('mark_order_ready', { p_order_id: orderId });

      // Student & shopkeeper cannot read qr_tokens directly via PostgREST
      const directRead = await st1.client.from('qr_tokens').select('*').eq('order_id', orderId);
      assert.ok(directRead.error);

      const { data: qrRow } = await admin
        .from('qr_tokens')
        .select('*')
        .eq('order_id', orderId)
        .single();
      assert.equal(qrRow.status, 'ACTIVE');

      // Wrong shop rejected
      const wrongShop = await admin.rpc('verify_pickup_qr', {
        p_token_hash: qrRow.token_hash,
        p_shop_id: s2.id
      });
      assert.equal(wrongShop.data.outcome, 'WRONG_SHOP');

      // Valid preview returns VERIFIED
      const verified = await admin.rpc('verify_pickup_qr', {
        p_token_hash: qrRow.token_hash,
        p_shop_id: s1.id
      });
      assert.equal(verified.data.outcome, 'VERIFIED');

      // Concurrent double-scan: strictly 1 COMPLETED, 1 ALREADY_COLLECTED
      const [scan1, scan2] = await Promise.all([
        admin.rpc('confirm_pickup_qr', {
          p_token_hash: qrRow.token_hash,
          p_staff_id: sk1.id,
          p_shop_id: s1.id
        }),
        admin.rpc('confirm_pickup_qr', {
          p_token_hash: qrRow.token_hash,
          p_staff_id: sk1.id,
          p_shop_id: s1.id
        })
      ]);

      const outcomes = [scan1.data.outcome, scan2.data.outcome].sort();
      assert.deepEqual(outcomes, ['ALREADY_COLLECTED', 'COMPLETED']);

      // Subsequent verify reports ALREADY_COLLECTED
      const rescan = await admin.rpc('verify_pickup_qr', {
        p_token_hash: qrRow.token_hash,
        p_shop_id: s1.id
      });
      assert.equal(rescan.data.outcome, 'ALREADY_COLLECTED');
    } finally {
      for (const sid of shopIds) {
        const orderIds = (await admin.from('orders').select('id').eq('shop_id', sid)).data?.map((o) => o.id) || [];
        if (orderIds.length > 0) {
          await admin.from('pickup_records').delete().in('order_id', orderIds);
          await admin.from('qr_tokens').delete().in('order_id', orderIds);
          await admin.from('payments').delete().in('order_id', orderIds);
        }
        await admin.from('orders').delete().eq('shop_id', sid);
        await admin.from('food_items').delete().eq('shop_id', sid);
        await admin.from('shop_staff').delete().eq('shop_id', sid);
        await admin.from('shops').delete().eq('id', sid);
      }
      for (const uid of userIds) {
        await admin.auth.admin.deleteUser(uid);
      }
    }
  }
);
