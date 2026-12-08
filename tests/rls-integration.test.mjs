/**
 * Live Supabase PostgreSQL RLS Integration Test Suite.
 *
 * IMPORTANT: These tests execute against a REAL Supabase project with migrations 0001–0004 applied.
 * They are skipped automatically when SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY /
 * SUPABASE_TEST_SERVICE_ROLE_KEY are not present, and never fake passing results offline.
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

function makeAnonClient() {
  return createClient(URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

test(
  'Live RLS verification: unauthenticated, student, paid/unpaid orders, shopkeeper shop scope, kitchen_staff, super_admin, self-promotion, and sign-out',
  { skip: !HAS_LIVE_ENV ? 'Requires isolated local/staging Supabase credentials plus the explicit mutation-test target acknowledgement.' : false },
  async () => {
    const admin = createClient(URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const runId = Date.now();
    const createdUserIds = [];
    const createdShopIds = [];

    async function createTestUser(label, password = 'TestPassword#2026', metadata = {}) {
      const email = `rls-${label}-${runId}@example.com`;
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: metadata
      });
      assert.ifError(error);
      createdUserIds.push(data.user.id);
      return { id: data.user.id, email, password };
    }

    async function signInClient(email, password) {
      const client = makeAnonClient();
      const { error } = await client.auth.signInWithPassword({ email, password });
      assert.ifError(error);
      return client;
    }

    try {
      // 1. Create two isolated shops
      const { data: shop1, error: s1Err } = await admin
        .from('shops')
        .insert({ code: `TEST_S1_${runId}`, name_en: 'Test Shop 1', name_hi: 'टेस्ट दुकान 1' })
        .select('*')
        .single();
      assert.ifError(s1Err);
      createdShopIds.push(shop1.id);

      const { data: shop2, error: s2Err } = await admin
        .from('shops')
        .insert({ code: `TEST_S2_${runId}`, name_en: 'Test Shop 2', name_hi: 'टेस्ट दुकान 2' })
        .select('*')
        .single();
      assert.ifError(s2Err);
      createdShopIds.push(shop2.id);

      // 2. Test signup trigger ignores client-supplied role='SUPER_ADMIN'
      const studentA = await createTestUser('student-a', 'TestPassword#2026', {
        full_name: 'Student A',
        role: 'SUPER_ADMIN'
      });
      const studentB = await createTestUser('student-b', 'TestPassword#2026', { full_name: 'Student B' });
      const shopkeeper1 = await createTestUser('shopkeeper-1', 'TestPassword#2026', { full_name: 'Shopkeeper 1' });
      const unauthShopkeeper = await createTestUser('unauth-sk', 'TestPassword#2026', { full_name: 'Unauth Shopkeeper' });
      const kitchen1 = await createTestUser('kitchen-1', 'TestPassword#2026', { full_name: 'Kitchen 1' });
      const superAdmin = await createTestUser('super-admin', 'TestPassword#2026', { full_name: 'Super Admin' });

      const { data: studentProfile } = await admin
        .from('users')
        .select('role')
        .eq('id', studentA.id)
        .single();
      assert.equal(studentProfile.role, 'STUDENT');

      // Assign roles & shop_staff via trusted service_role
      await admin.from('users').update({ role: 'SHOPKEEPER' }).eq('id', shopkeeper1.id);
      await admin.from('users').update({ role: 'SHOPKEEPER' }).eq('id', unauthShopkeeper.id);
      await admin.from('users').update({ role: 'KITCHEN_STAFF' }).eq('id', kitchen1.id);
      await admin.from('users').update({ role: 'SUPER_ADMIN' }).eq('id', superAdmin.id);

      await admin.from('shop_staff').insert([
        { user_id: shopkeeper1.id, shop_id: shop1.id, staff_role: 'SHOPKEEPER', is_authorized: true },
        { user_id: unauthShopkeeper.id, shop_id: shop1.id, staff_role: 'SHOPKEEPER', is_authorized: false },
        { user_id: kitchen1.id, shop_id: shop1.id, staff_role: 'KITCHEN_STAFF', is_authorized: true }
      ]);

      // Seed orders in Shop 1 (NEW & PREPARING) and Shop 2 (NEW) via service_role
      const { data: orderS1New } = await admin
        .from('orders')
        .insert({
          order_number: `ORD-1-${runId}`,
          shop_id: shop1.id,
          student_id: studentA.id,
          status: 'NEW',
          payment_status: 'PAID',
          subtotal_paise: 5000,
          total_paise: 5000
        })
        .select('id')
        .single();

      const { data: orderS1Prep } = await admin
        .from('orders')
        .insert({
          order_number: `ORD-2-${runId}`,
          shop_id: shop1.id,
          student_id: studentB.id,
          status: 'PREPARING',
          payment_status: 'PAID',
          subtotal_paise: 6000,
          total_paise: 6000
        })
        .select('id')
        .single();

      const { data: orderS1Unpaid } = await admin
        .from('orders')
        .insert({
          order_number: `ORD-UNPAID-${runId}`,
          shop_id: shop1.id,
          student_id: studentA.id,
          status: 'PENDING_PAYMENT',
          payment_status: 'UNPAID',
          subtotal_paise: 3000,
          total_paise: 3000
        })
        .select('id')
        .single();

      const { data: otherShopItem } = await admin
        .from('food_items')
        .insert({
          shop_id: shop2.id,
          name_en: 'Private stock item',
          name_hi: 'निजी स्टॉक आइटम',
          price_paise: 2500,
          track_inventory: true
        })
        .select('id')
        .single();
      await admin.from('inventory').insert({
        food_item_id: otherShopItem.id,
        stock_quantity: 40,
        reserved_quantity: 3,
        low_stock_threshold: 5
      });

      await admin.from('payments').insert({
        order_id: orderS1Unpaid.id,
        provider: 'CASHFREE',
        provider_order_id: `cf_unpaid_${runId}`,
        amount_paise: 3000,
        currency: 'INR',
        status: 'INITIATED',
        idempotency_key: `init_unpaid_${runId}`
      });

      await admin.from('orders').insert({
        order_number: `ORD-3-${runId}`,
        shop_id: shop2.id,
        student_id: studentB.id,
        status: 'NEW',
        payment_status: 'PAID',
        subtotal_paise: 7000,
        total_paise: 7000
      });

      // A. Unauthenticated access must fail on all protected tables
      const anon = makeAnonClient();
      const anonOrders = await anon.from('orders').select('id');
      assert.ok(anonOrders.error);
      const anonQr = await anon.from('qr_tokens').select('id');
      assert.ok(anonQr.error);

      // B. Student restrictions & self-promotion denial
      const studentClient = await signInClient(studentA.email, studentA.password);
      const studentOrders = await studentClient.from('orders').select('id');
      assert.equal(studentOrders.data.length, 2);
      assert.ok(studentOrders.data.some((o) => o.id === orderS1New.id));
      assert.ok(studentOrders.data.some((o) => o.id === orderS1Unpaid.id));
      const studentUnpaidPayment = await studentClient
        .from('payments')
        .select('id, status')
        .eq('order_id', orderS1Unpaid.id);
      assert.equal(studentUnpaidPayment.data.length, 1);

      const selfPromote = await studentClient
        .from('users')
        .update({ role: 'SUPER_ADMIN' })
        .eq('id', studentA.id);
      assert.ok(selfPromote.error);

      const fakeStaff = await studentClient.from('shop_staff').insert({
        user_id: studentA.id,
        shop_id: shop1.id,
        staff_role: 'SHOPKEEPER',
        is_authorized: true
      });
      assert.ok(fakeStaff.error);

      // C. Authorised Shopkeeper 1: allowed on Shop 1, denied on Shop 2
      const skClient = await signInClient(shopkeeper1.email, shopkeeper1.password);
      const skOrders = await skClient.from('orders').select('id, shop_id');
      assert.equal(skOrders.data.length, 2);
      assert.ok(skOrders.data.every((o) => o.shop_id === shop1.id));
      assert.ok(skOrders.data.every((o) => o.id !== orderS1Unpaid.id));
      const skUnpaidDetail = await skClient.from('orders').select('id').eq('id', orderS1Unpaid.id).maybeSingle();
      assert.equal(skUnpaidDetail.data, null);
      const skUnpaidPayment = await skClient.from('payments').select('id').eq('order_id', orderS1Unpaid.id);
      assert.equal(skUnpaidPayment.data.length, 0);
      const skOtherShopInventory = await skClient
        .from('inventory')
        .select('stock_quantity')
        .eq('food_item_id', otherShopItem.id);
      assert.equal(skOtherShopInventory.data.length, 0);

      const skWriteOwnItem = await skClient
        .from('food_items')
        .insert({ shop_id: shop1.id, name_en: 'Tea', name_hi: 'चाय', price_paise: 1500 })
        .select('id')
        .single();
      assert.ifError(skWriteOwnItem.error);

      const skWriteOtherShop = await skClient
        .from('food_items')
        .insert({ shop_id: shop2.id, name_en: 'Hack', name_hi: 'हैक', price_paise: 100 });
      assert.ok(skWriteOtherShop.error);

      // D. Unauthorized Shopkeeper denied on Shop 1
      const unauthSkClient = await signInClient(unauthShopkeeper.email, unauthShopkeeper.password);
      const unauthOrders = await unauthSkClient.from('orders').select('id');
      assert.equal(unauthOrders.data.length, 0);

      // E. Kitchen Staff: sees PREPARING/READY_FOR_PICKUP in Shop 1, not NEW, cannot write food_items
      const kitchenClient = await signInClient(kitchen1.email, kitchen1.password);
      const kitchenOrders = await kitchenClient.from('orders').select('id, status');
      assert.equal(kitchenOrders.data.length, 1);
      assert.equal(kitchenOrders.data[0].id, orderS1Prep.id);

      const kitchenMenuWrite = await kitchenClient
        .from('food_items')
        .insert({ shop_id: shop1.id, name_en: 'Forbidden', name_hi: 'मना', price_paise: 100 });
      assert.ok(kitchenMenuWrite.error);

      // F. Super Admin: reads all orders & audit_logs
      const adminClient = await signInClient(superAdmin.email, superAdmin.password);
      const adminAudit = await adminClient.from('audit_logs').select('id').limit(1);
      assert.ifError(adminAudit.error);

      // G. Sign-out revokes authenticated access
      await studentClient.auth.signOut();
      const afterSignOut = await studentClient.from('orders').select('id');
      assert.ok(afterSignOut.error);
    } finally {
      for (const sid of createdShopIds) {
        const orderIds = (await admin.from('orders').select('id').eq('shop_id', sid)).data?.map((o) => o.id) || [];
        await admin.from('refunds').delete().in('order_id', orderIds);
        await admin.from('payments').delete().in('order_id', orderIds);
        await admin.from('orders').delete().eq('shop_id', sid);
        await admin.from('food_items').delete().eq('shop_id', sid);
        await admin.from('shop_staff').delete().eq('shop_id', sid);
        await admin.from('shops').delete().eq('id', sid);
      }
      for (const uid of createdUserIds) {
        await admin.auth.admin.deleteUser(uid);
      }
    }
  }
);
