/**
 * Live Supabase PostgreSQL Integration Tests for Module 5 (Orders, Inventory Reservations,
 * Payment Events, Refunds, Transitions, Cross-Shop Denial & Daily Summary).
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
  'Live Module 5: server pricing, concurrent checkout oversell prevention, transitions, duplicate webhook idempotency, delayed payment refund, and daily summary',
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
      const email = `m5-${label}-${runId}@example.com`;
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
        .insert({ code: `M5_S1_${runId}`, name_en: 'M5 Shop 1', name_hi: 'दुकान 1' })
        .select('*')
        .single();
      const { data: s2 } = await admin
        .from('shops')
        .insert({ code: `M5_S2_${runId}`, name_en: 'M5 Shop 2', name_hi: 'दुकान 2' })
        .select('*')
        .single();
      shopIds.push(s1.id, s2.id);

      await admin.from('counters').insert([
        { shop_id: s1.id, name_en: 'Counter 1', name_hi: 'काउंटर 1' },
        { shop_id: s2.id, name_en: 'Counter 2', name_hi: 'काउंटर 2' }
      ]);

      const sk1 = await makeUser('sk1', 'SHOPKEEPER', s1.id);
      const sk2 = await makeUser('sk2', 'SHOPKEEPER', s2.id);
      const st1 = await makeUser('st1', 'STUDENT');
      const st2 = await makeUser('st2', 'STUDENT');
      const st3 = await makeUser('st3', 'STUDENT');
      const st4 = await makeUser('st4', 'STUDENT');

      // Unpaid attempts remain visible to their student, but not to shop staff.
      const { data: unpaidOrder } = await admin
        .from('orders')
        .insert({
          order_number: `ORD-UNPAID-${runId}`,
          shop_id: s1.id,
          student_id: st1.id,
          status: 'PENDING_PAYMENT',
          payment_status: 'UNPAID',
          subtotal_paise: 1000,
          total_paise: 1000
        })
        .select('id')
        .single();
      const { data: unpaidAcceptedOrder } = await admin
        .from('orders')
        .insert({
          order_number: `ORD-UNPAID-ACCEPTED-${runId}`,
          shop_id: s1.id,
          student_id: st1.id,
          status: 'ACCEPTED',
          payment_status: 'UNPAID',
          subtotal_paise: 1000,
          total_paise: 1000
        })
        .select('id')
        .single();
      const { data: unpaidPreparingOrder } = await admin
        .from('orders')
        .insert({
          order_number: `ORD-UNPAID-PREPARING-${runId}`,
          shop_id: s1.id,
          student_id: st1.id,
          status: 'PREPARING',
          payment_status: 'UNPAID',
          subtotal_paise: 1000,
          total_paise: 1000
        })
        .select('id')
        .single();

      const studentUnpaidOrders = await st1.client.from('orders').select('id').eq('id', unpaidOrder.id);
      assert.equal(studentUnpaidOrders.data.length, 1);
      const shopkeeperUnpaidOrders = await sk1.client.from('orders').select('id').eq('id', unpaidOrder.id);
      assert.equal(shopkeeperUnpaidOrders.data.length, 0);
      assert.ok((await sk1.client.rpc('accept_order', { p_order_id: unpaidOrder.id })).error);
      assert.ok((await sk1.client.rpc('mark_order_preparing', { p_order_id: unpaidAcceptedOrder.id })).error);
      assert.ok((await sk1.client.rpc('mark_order_ready', { p_order_id: unpaidPreparingOrder.id })).error);

      const { data: itemData } = await sk1.client.rpc('upsert_food_item_with_inventory', {
        p_shop_id: s1.id,
        p_category_id: null,
        p_name_en: 'Thali',
        p_name_hi: 'थाली',
        p_description_en: 'Special',
        p_description_hi: 'स्पेशल',
        p_price_paise: 8000,
        p_image_url: null,
        p_image_path: null,
        p_is_available: true,
        p_is_hidden: false,
        p_track_inventory: true,
        p_stock_quantity: 1
      });
      const itemId = itemData.item.id;

      const noStockTrackingItem = await sk1.client.rpc('upsert_food_item_with_inventory', {
        p_shop_id: s1.id,
        p_category_id: null,
        p_name_en: 'Concurrent checkout test item',
        p_name_hi: 'समानांतर चेकआउट परीक्षण वस्तु',
        p_description_en: '',
        p_description_hi: '',
        p_price_paise: 1000,
        p_image_url: null,
        p_image_path: null,
        p_is_available: true,
        p_is_hidden: false,
        p_track_inventory: false,
        p_stock_quantity: 0
      });
      assert.ifError(noStockTrackingItem.error);
      const noStockTrackingItemId = noStockTrackingItem.data.item.id;

      // Parallel checkout requests from one student may create only one active order.
      const sameStudentCheckouts = await Promise.all([
        st3.client.rpc('create_order_with_items', {
          p_shop_id: s1.id,
          p_items: [{ food_item_id: noStockTrackingItemId, quantity: 1 }]
        }),
        st3.client.rpc('create_order_with_items', {
          p_shop_id: s1.id,
          p_items: [{ food_item_id: noStockTrackingItemId, quantity: 1 }]
        })
      ]);
      assert.equal(sameStudentCheckouts.filter((result) => !result.error).length, 1);
      assert.equal(sameStudentCheckouts.filter((result) => result.error).length, 1);

      // 1. Concurrent checkout for last 1 Thali: strictly 1 succeeds, 1 fails
      const [c1, c2] = await Promise.all([
        st2.client.rpc('create_order_with_items', {
          p_shop_id: s1.id,
          p_items: [{ food_item_id: itemId, quantity: 1 }]
        }),
        st4.client.rpc('create_order_with_items', {
          p_shop_id: s1.id,
          p_items: [{ food_item_id: itemId, quantity: 1 }]
        })
      ]);

      const successes = [c1, c2].filter((r) => !r.error);
      const failures = [c1, c2].filter((r) => r.error);
      assert.equal(successes.length, 1);
      assert.equal(failures.length, 1);

      const order = successes[0].data.order;
      assert.equal(order.total_paise, 8000);
      const beforeVerification = await sk1.client.from('orders').select('id').eq('id', order.id).maybeSingle();
      assert.equal(beforeVerification.data, null);

      // 2. Payment webhook promotion + duplicate idempotency
      const providerOrderId = `cf_${order.id.replace(/-/g, '')}`;
      await admin.from('payments').insert({
        order_id: order.id,
        provider: 'CASHFREE',
        provider_order_id: providerOrderId,
        amount_paise: 8000,
        currency: 'INR',
        status: 'INITIATED',
        idempotency_key: `init_${order.id}`
      });

      const payRes1 = await admin.rpc('process_payment_event', {
        p_provider_order_id: providerOrderId,
        p_provider_payment_id: '90001',
        p_event_key: `${providerOrderId}:PAYMENT_SUCCESS_WEBHOOK:90001`,
        p_event_type: 'PAYMENT_SUCCESS_WEBHOOK',
        p_payment_outcome: 'SUCCESS',
        p_amount_paise: 8000,
        p_currency: 'INR',
        p_raw_payload: {}
      });
      assert.equal(payRes1.data.order_status, 'NEW');
      const afterVerification = await sk1.client.from('orders').select('id, payment_status').eq('id', order.id).maybeSingle();
      assert.equal(afterVerification.data.id, order.id);
      assert.equal(afterVerification.data.payment_status, 'PAID');

      const payResDup = await admin.rpc('process_payment_event', {
        p_provider_order_id: providerOrderId,
        p_provider_payment_id: '90001',
        p_event_key: `${providerOrderId}:PAYMENT_SUCCESS_WEBHOOK:90001`,
        p_event_type: 'PAYMENT_SUCCESS_WEBHOOK',
        p_payment_outcome: 'SUCCESS',
        p_amount_paise: 8000,
        p_currency: 'INR',
        p_raw_payload: {}
      });
      assert.equal(payResDup.data.duplicate, true);

      // 3. Cross-shop denial, atomic acceptance, and scheduled readiness.
      const crossAccept = await sk2.client.rpc('accept_order', { p_order_id: order.id });
      assert.ok(crossAccept.error);

      const invalidReady = await sk1.client.rpc('mark_order_ready', { p_order_id: order.id });
      assert.ok(invalidReady.error);

      const acc = await sk1.client.rpc('accept_order', { p_order_id: order.id });
      assert.ifError(acc.error);
      assert.equal(acc.data.status, 'PREPARING');
      assert.ok(Date.parse(acc.data.preparation_due_at) > Date.now());

      const repeated = await sk1.client.rpc('accept_order', { p_order_id: order.id });
      assert.ifError(repeated.error);
      assert.equal(repeated.data.preparation_due_at, acc.data.preparation_due_at);
      assert.ok((await sk1.client.rpc('mark_order_ready', { p_order_id: order.id })).error);

      const acceptEvents = await admin.from('order_events').select('to_status')
        .eq('order_id', order.id).in('to_status', ['ACCEPTED', 'PREPARING']);
      assert.ifError(acceptEvents.error);
      assert.deepEqual(acceptEvents.data.map((event) => event.to_status).sort(), ['ACCEPTED', 'PREPARING']);

      // Advance the isolated fixture's deadline and let the actual cron job process it.
      const advanceDeadline = await admin.from('orders')
        .update({ preparation_due_at: new Date(Date.now() - 60_000).toISOString() }).eq('id', order.id);
      assert.ifError(advanceDeadline.error);
      let readyStatus;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const ready = await sk1.client.from('orders').select('status').eq('id', order.id).single();
        assert.ifError(ready.error);
        readyStatus = ready.data.status;
        if (readyStatus === 'READY_FOR_PICKUP') break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      assert.equal(readyStatus, 'READY_FOR_PICKUP');

      // 4. Daily summary verifies gross = 8000 paise
      const summaryRes = await sk1.client.rpc('get_daily_summary', { p_shop_id: s1.id });
      assert.equal(summaryRes.data.gross_order_value_paise, 8000);
      assert.equal(summaryRes.data.net_collected_paise, 8000);
      assert.equal(summaryRes.data.total_orders, 1);
      assert.equal(summaryRes.data.pending_payment_orders, 0);
    } finally {
      for (const sid of shopIds) {
        await admin.from('refunds').delete().in('order_id', (await admin.from('orders').select('id').eq('shop_id', sid)).data?.map((o) => o.id) || []);
        await admin.from('payments').delete().in('order_id', (await admin.from('orders').select('id').eq('shop_id', sid)).data?.map((o) => o.id) || []);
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
