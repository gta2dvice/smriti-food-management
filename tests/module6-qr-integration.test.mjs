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
  'Live Module 6: QR persistence, read-only order inspection, and atomic double-scan prevention',
  {
    skip: !HAS_LIVE_ENV
      ? 'Requires SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY, and SUPABASE_TEST_SERVICE_ROLE_KEY with current migrations, qr-get-token, qr-verify, and qr-confirm deployed'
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
      const sk2 = await makeUser('sk2', 'SHOPKEEPER', s2.id);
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
      const getTicket = () => st1.client.functions.invoke('qr-get-token', { body: { order_id: orderId } });

      const unpaid = await getTicket();
      assert.equal(unpaid.error?.context?.status, 409);
      assert.equal((await unpaid.error.context.json()).error, 'QR_INELIGIBLE');

      // Mark PAID -> NEW -> ACCEPTED -> PREPARING -> READY_FOR_PICKUP
      const cfOrdId = `cf_${orderId.replace(/-/g, '')}`;
      await admin.from('payments').insert({
        order_id: orderId,
        provider_order_id: cfOrdId,
        amount_paise: 3000,
        status: 'INITIATED',
        idempotency_key: `init_${orderId}`
      });
      const paymentEvent = {
        p_provider_order_id: cfOrdId,
        p_provider_payment_id: '7777',
        p_event_key: `${cfOrdId}:SUCCESS`,
        p_event_type: 'PAYMENT_SUCCESS_WEBHOOK',
        p_payment_outcome: 'SUCCESS',
        p_amount_paise: 3000,
        p_currency: 'INR',
        p_raw_payload: {}
      };
      const payment = await admin.rpc('process_payment_event', paymentEvent);
      assert.ifError(payment.error);

      const [firstTicket, secondTicket, retriedPayment] = await Promise.all([
        getTicket(),
        getTicket(),
        admin.rpc('process_payment_event', paymentEvent)
      ]);
      assert.ifError(firstTicket.error);
      assert.ifError(secondTicket.error);
      assert.ifError(retriedPayment.error);
      const payload = firstTicket.data.qr_payload;
      assert.ok(payload);
      assert.equal(secondTicket.data.qr_payload, payload);

      // Student & shopkeeper cannot read qr_tokens directly via PostgREST
      const directRead = await st1.client.from('qr_tokens').select('*').eq('order_id', orderId);
      assert.ok(directRead.error);

      const { data: qrRow } = await admin
        .from('qr_tokens')
        .select('*')
        .eq('order_id', orderId)
        .single();
      assert.equal(qrRow.status, 'ACTIVE');
      assert.equal(payload.split('.')[1], qrRow.id);
      assert.equal(payload.split('.')[2], orderId);

      const inspect = (client, shopId, expectedOrderId = orderId, rawQr = payload) =>
        client.functions.invoke('qr-verify', {
          body: { mode: 'inspect', raw_qr: rawQr, shop_id: shopId, expected_order_id: expectedOrderId }
        });
      const confirm = (client = sk1.client, shopId = s1.id, expectedOrderId = orderId) =>
        client.functions.invoke('qr-confirm', {
          body: { raw_qr: payload, shop_id: shopId, expected_order_id: expectedOrderId }
        });
      const responseBody = (response) => response.error ? response.error.context.json() : response.data;
      async function expectInspection(status) {
        const { data, error } = await inspect(sk1.client, s1.id);
        assert.ifError(error);
        assert.equal(data.outcome, 'INSPECTED');
        assert.equal(data.order.id, orderId);
        assert.equal(data.order.status, status);
        assert.equal(data.order.payment_status, 'PAID');
        assert.equal(data.order.total_paise, 3000);
        assert.ok(data.order.customer_token_number);
        assert.equal(data.items[0].quantity, 1);
        assert.equal(data.items[0].unit_price_paise, 3000);
        return data;
      }
      const firstInspection = await expectInspection('NEW');
      assert.deepEqual(await expectInspection('NEW'), firstInspection);
      const premature = await admin.rpc('verify_pickup_qr', {
        p_token_hash: qrRow.token_hash, p_shop_id: s1.id
      });
      assert.equal(premature.data.code, 'QR_INELIGIBLE');
      assert.equal((await responseBody(await confirm())).code, 'QR_INELIGIBLE');
      for (const [response, expected] of [
        [await inspect(sk2.client, s2.id), 'QR_WRONG_SHOP'],
        [await inspect(sk1.client, s1.id, s2.id), 'QR_ORDER_MISMATCH'],
        [await inspect(st1.client, s1.id), 'FORBIDDEN']
      ]) {
        assert.equal((await response.error.context.json()).code, expected);
      }
      const accepted = await sk1.client.rpc('accept_order', { p_order_id: orderId });
      assert.ifError(accepted.error);
      await expectInspection('ACCEPTED');
      const preparing = await sk1.client.rpc('mark_order_preparing', { p_order_id: orderId });
      assert.ifError(preparing.error);
      await expectInspection('PREPARING');
      const ready = await sk1.client.rpc('mark_order_ready', { p_order_id: orderId });
      assert.ifError(ready.error);
      await expectInspection('READY_FOR_PICKUP');

      const reopenedTicket = await getTicket();
      assert.ifError(reopenedTicket.error);
      assert.equal(reopenedTicket.data.qr_payload, payload);

      // A token can still be ACTIVE in the database after its timestamp expires.
      const expiredRow = await admin.from('qr_tokens')
        .update({ expires_at: '2000-01-01T00:00:00Z' }).eq('id', qrRow.id);
      assert.ifError(expiredRow.error);
      const expired = await getTicket();
      assert.equal(expired.error?.context?.status, 409);
      assert.equal((await expired.error.context.json()).error, 'QR_EXPIRED');
      const expiredInspection = await inspect(sk1.client, s1.id);
      assert.equal((await expiredInspection.error.context.json()).code, 'QR_EXPIRED');
      assert.equal((await responseBody(await confirm())).code, 'QR_EXPIRED');
      const restoredRow = await admin.from('qr_tokens')
        .update({ expires_at: qrRow.expires_at }).eq('id', qrRow.id);
      assert.ifError(restoredRow.error);

      // Wrong shop rejected
      const wrongShop = await admin.rpc('verify_pickup_qr', {
        p_token_hash: qrRow.token_hash,
        p_shop_id: s2.id
      });
      assert.equal(wrongShop.data.outcome, 'WRONG_SHOP');
      assert.equal((await responseBody(await confirm(sk2.client, s2.id))).code, 'QR_WRONG_SHOP');
      assert.equal((await responseBody(await confirm(sk1.client, s1.id, s2.id))).code, 'QR_ORDER_MISMATCH');

      // Valid preview returns VERIFIED
      const verified = await admin.rpc('verify_pickup_qr', {
        p_token_hash: qrRow.token_hash,
        p_shop_id: s1.id
      });
      assert.equal(verified.data.outcome, 'VERIFIED');

      // Concurrent double-scan: strictly 1 COMPLETED, 1 ALREADY_COLLECTED
      const responses = await Promise.all([confirm(), confirm()]);
      const outcomes = (await Promise.all(responses.map(responseBody))).map((body) => body.outcome).sort();
      assert.deepEqual(outcomes, ['ALREADY_COLLECTED', 'COMPLETED']);

      // Subsequent verify reports ALREADY_COLLECTED
      const rescan = await admin.rpc('verify_pickup_qr', {
        p_token_hash: qrRow.token_hash,
        p_shop_id: s1.id
      });
      assert.equal(rescan.data.outcome, 'ALREADY_COLLECTED');
      const inspectedAgain = await responseBody(await inspect(sk1.client, s1.id));
      assert.equal(inspectedAgain.outcome, 'ALREADY_COLLECTED');
      assert.ok(inspectedAgain.collected_at);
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
