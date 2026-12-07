import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

test('202612030005_menu_management.sql enforces duplicate prevention, positive prices, and shop-scoped RPCs', () => {
  const sql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612030005_menu_management.sql'),
    'utf8'
  );

  // Duplicate category & item protection
  assert.match(sql, /idx_food_categories_unique_name_en/);
  assert.match(sql, /idx_food_categories_unique_name_hi/);
  assert.match(sql, /idx_food_items_unique_name_en/);

  // Positive price & non-negative stock
  assert.match(sql, /CHECK \(price_paise > 0\)/);
  assert.match(sql, /Stock quantities cannot be negative/);

  // Cross-shop category validation & shopkeeper authorization in every RPC
  assert.match(sql, /Category does not belong to this shop or is archived/);
  const fnCount = (sql.match(/CREATE OR REPLACE FUNCTION/g) || []).length;
  const searchPathCount = (sql.match(/SET search_path = public, pg_temp/g) || []).length;
  const authGuardCount = (sql.match(/is_authorized_shop_staff\(/g) || []).length;
  assert.equal(fnCount, 6);
  assert.equal(searchPathCount, 6);
  assert.ok(authGuardCount >= 6);

  // Manual unavailability preserved: update_food_item_stock does not set is_available = TRUE
  const stockFnMatch = sql.match(/CREATE OR REPLACE FUNCTION public\.update_food_item_stock[\s\S]*?\$\$;/);
  assert.ok(stockFnMatch);
  assert.doesNotMatch(stockFnMatch[0], /is_available\s*=\s*TRUE/i);

  // Student visibility excludes inactive/archived categories and archived/hidden items
  assert.match(sql, /fc\.is_active = TRUE\s+AND fc\.is_archived = FALSE/);

  // Storage bucket & folder-scoped shopkeeper policies
  assert.match(sql, /'food-images'/);
  assert.match(sql, /2097152/);
  assert.match(sql, /ARRAY\['image\/jpeg', 'image\/png', 'image\/webp'\]/);
  assert.match(sql, /\(storage\.foldername\(name\)\)\[1\]/);
});

test('public menu RPC is read-only and exposes no inventory quantities or private tables', () => {
  const sql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612060001_public_menu_read_rpc.sql'),
    'utf8'
  );

  assert.match(sql, /RETURNS JSONB[\s\S]*?LANGUAGE sql[\s\S]*?STABLE[\s\S]*?SECURITY DEFINER/i);
  assert.match(sql, /SET search_path = pg_catalog, public/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_public_menu\(\) FROM PUBLIC/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_public_menu\(\) TO anon, authenticated/i);
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/i);
  assert.match(sql, /s\.is_active = TRUE/);
  assert.match(sql, /fi\.is_hidden = FALSE[\s\S]*?fi\.is_archived = FALSE/);
  assert.match(sql, /inv\.stock_quantity > inv\.reserved_quantity/);
  assert.doesNotMatch(sql, /'stock_quantity'|'reserved_quantity'|'low_stock_threshold'/i);
  assert.doesNotMatch(sql, /public\.(users|orders|payments|shop_staff|inventory_reservations)/i);
  assert.doesNotMatch(sql, /GRANT\s+SELECT[\s\S]*?TO\s+anon/i);
});
