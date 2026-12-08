/**
 * Live Supabase PostgreSQL & Storage Integration Tests for Module 4 (Menu, Inventory & Storage).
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
  'Live Module 4: categories, items, stock-zero auto-disable, manual unavailability, cross-shop denial, storage RLS & student visibility',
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
      const email = `m4-${label}-${runId}@example.com`;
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
        .insert({ code: `M4_S1_${runId}`, name_en: 'Shop 1', name_hi: 'दुकान 1' })
        .select('*')
        .single();
      const { data: s2 } = await admin
        .from('shops')
        .insert({ code: `M4_S2_${runId}`, name_en: 'Shop 2', name_hi: 'दुकान 2' })
        .select('*')
        .single();
      shopIds.push(s1.id, s2.id);

      const sk1 = await makeUser('sk1', 'SHOPKEEPER', s1.id);
      const student = await makeUser('student', 'STUDENT');

      // 1. Category create & duplicate rejection
      const cat1 = await sk1.client.rpc('upsert_food_category', {
        p_shop_id: s1.id,
        p_name_en: 'Snacks',
        p_name_hi: 'नाश्ता'
      });
      assert.ifError(cat1.error);

      const dupCat = await sk1.client.rpc('upsert_food_category', {
        p_shop_id: s1.id,
        p_name_en: 'snacks',
        p_name_hi: 'अन्य'
      });
      assert.ok(dupCat.error);

      // 2. Cross-shop denial
      const crossShopCat = await sk1.client.rpc('upsert_food_category', {
        p_shop_id: s2.id,
        p_name_en: 'Hack',
        p_name_hi: 'हैक'
      });
      assert.ok(crossShopCat.error);

      // 3. Item creation, stock=0 auto-unavailable, manual unavailable preservation
      const itemRes = await sk1.client.rpc('upsert_food_item_with_inventory', {
        p_shop_id: s1.id,
        p_category_id: cat1.data.id,
        p_name_en: 'Samosa',
        p_name_hi: 'समोसा',
        p_description_en: 'Crispy',
        p_description_hi: 'गरमागरम',
        p_price_paise: 2000,
        p_image_url: null,
        p_image_path: null,
        p_is_available: true,
        p_is_hidden: false,
        p_track_inventory: true,
        p_stock_quantity: 5
      });
      assert.ifError(itemRes.error);
      const itemId = itemRes.data.item.id;

      const guest = createClient(URL, ANON_KEY, { auth: { persistSession: false } });
      for (let available = 10; available >= 1; available--) {
        const updated = await sk1.client.rpc('update_food_item_stock', {
          p_item_id: itemId, p_track_inventory: true, p_stock_quantity: available
        });
        assert.ifError(updated.error);
        const menu = await guest.rpc('get_public_menu');
        assert.ifError(menu.error);
        const item = menu.data.items.find((entry) => entry.id === itemId);
        assert.equal(item.remaining_quantity, available < 10 ? available : null);
        assert.equal(item.selling_fast, false);
        assert.equal(item.campus_favourite, false);
        assert.equal('stock_quantity' in item || 'reserved_quantity' in item, false);
      }
      const rawInventory = await student.client.from('inventory').select('food_item_id').eq('food_item_id', itemId);
      assert.ifError(rawInventory.error);
      assert.deepEqual(rawInventory.data, []);

      // Stock -> 0 auto-disables
      const zeroRes = await sk1.client.rpc('update_food_item_stock', {
        p_item_id: itemId,
        p_track_inventory: true,
        p_stock_quantity: 0
      });
      assert.equal(zeroRes.data.item.is_available, false);

      // Restocking does NOT auto-re-enable manually/auto disabled item
      const restockRes = await sk1.client.rpc('update_food_item_stock', {
        p_item_id: itemId,
        p_track_inventory: true,
        p_stock_quantity: 10
      });
      assert.equal(restockRes.data.item.is_available, false);

      // Student visibility of active item vs archived item
      const visibleItems = await student.client.from('food_items').select('id').eq('shop_id', s1.id);
      assert.equal(visibleItems.data.length, 1);

      await sk1.client.rpc('archive_food_item', { p_item_id: itemId });
      const afterArchive = await student.client.from('food_items').select('id').eq('shop_id', s1.id);
      assert.equal(afterArchive.data.length, 0);

      // Storage cross-shop upload denied
      const dummyBytes = new Uint8Array([137, 80, 78, 71]);
      const badUpload = await sk1.client.storage
        .from('food-images')
        .upload(`${s2.id}/test.png`, dummyBytes, { contentType: 'image/png' });
      assert.ok(badUpload.error);
    } finally {
      for (const sid of shopIds) {
        await admin.from('food_items').delete().eq('shop_id', sid);
        await admin.from('food_categories').delete().eq('shop_id', sid);
        await admin.from('shop_staff').delete().eq('shop_id', sid);
        await admin.from('shops').delete().eq('id', sid);
      }
      for (const uid of userIds) {
        await admin.auth.admin.deleteUser(uid);
      }
    }
  }
);
