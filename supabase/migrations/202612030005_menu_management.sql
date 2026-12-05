-- Module 4 Migration 0005: Menu Categories, Food Items, Inventory RPCs & Storage Policies
-- Target: Supabase PostgreSQL 17

-- ============================================================================
-- 1. REFINE EXISTING MENU TABLES (REUSING 0002 SCHEMA)
-- ============================================================================

-- Add bilingual category descriptions & safe archive flag
ALTER TABLE public.food_categories
  ADD COLUMN IF NOT EXISTS description_en TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS description_hi TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.food_categories
  DROP CONSTRAINT IF EXISTS food_categories_names_nonempty,
  ADD CONSTRAINT food_categories_names_nonempty
    CHECK (length(btrim(name_en)) > 0 AND length(btrim(name_hi)) > 0);

-- Prevent duplicate non-archived category names within the same shop
CREATE UNIQUE INDEX IF NOT EXISTS idx_food_categories_unique_name_en
  ON public.food_categories (shop_id, lower(btrim(name_en)))
  WHERE is_archived = FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_categories_unique_name_hi
  ON public.food_categories (shop_id, btrim(name_hi))
  WHERE is_archived = FALSE;

-- Enforce positive item price (> 0 paise), non-empty names, and storage object path tracking
ALTER TABLE public.food_items
  ADD COLUMN IF NOT EXISTS image_path TEXT;

ALTER TABLE public.food_items
  DROP CONSTRAINT IF EXISTS food_items_price_positive,
  ADD CONSTRAINT food_items_price_positive CHECK (price_paise > 0);

ALTER TABLE public.food_items
  DROP CONSTRAINT IF EXISTS food_items_names_nonempty,
  ADD CONSTRAINT food_items_names_nonempty
    CHECK (length(btrim(name_en)) > 0 AND length(btrim(name_hi)) > 0);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_items_unique_name_en
  ON public.food_items (shop_id, lower(btrim(name_en)))
  WHERE is_archived = FALSE;

-- ============================================================================
-- 2. UPDATE CATEGORY SELECT RLS FOR ARCHIVED CATEGORIES
-- ============================================================================
DROP POLICY IF EXISTS food_categories_select_scoped ON public.food_categories;

CREATE POLICY food_categories_select_scoped ON public.food_categories
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
    OR (
      is_archived = FALSE
      AND public.is_authorized_shop_staff(shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
    )
    OR (
      is_active = TRUE
      AND is_archived = FALSE
      AND public.current_user_role() IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.is_active = TRUE)
    )
  );

DROP POLICY IF EXISTS food_items_select_scoped ON public.food_items;

CREATE POLICY food_items_select_scoped ON public.food_items
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
    OR (
      is_archived = FALSE
      AND public.is_authorized_shop_staff(shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
    )
    OR (
      is_hidden = FALSE
      AND is_archived = FALSE
      AND public.current_user_role() IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.is_active = TRUE)
      AND (
        category_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.food_categories fc
          WHERE fc.id = category_id
            AND fc.is_active = TRUE
            AND fc.is_archived = FALSE
        )
      )
    )
  );

-- ============================================================================
-- 3. TRANSACTIONAL MENU, INVENTORY & ARCHIVE RPCs
-- ============================================================================

-- Create or update a food category safely within an authorised shop
CREATE OR REPLACE FUNCTION public.upsert_food_category(
  p_shop_id UUID,
  p_name_en TEXT,
  p_name_hi TEXT,
  p_description_en TEXT DEFAULT '',
  p_description_hi TEXT DEFAULT '',
  p_sort_order INTEGER DEFAULT 0,
  p_is_active BOOLEAN DEFAULT TRUE,
  p_category_id UUID DEFAULT NULL
)
RETURNS public.food_categories
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name_en TEXT := btrim(COALESCE(p_name_en, ''));
  v_name_hi TEXT := btrim(COALESCE(p_name_hi, ''));
  v_row public.food_categories;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(p_shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised to manage categories for this shop';
  END IF;

  IF length(v_name_en) = 0 OR length(v_name_hi) = 0 THEN
    RAISE EXCEPTION 'Category names in English and Hindi are required';
  END IF;

  IF p_category_id IS NULL THEN
    INSERT INTO public.food_categories (
      shop_id, name_en, name_hi, description_en, description_hi, sort_order, is_active, is_archived
    )
    VALUES (
      p_shop_id,
      v_name_en,
      v_name_hi,
      COALESCE(btrim(p_description_en), ''),
      COALESCE(btrim(p_description_hi), ''),
      COALESCE(p_sort_order, 0),
      COALESCE(p_is_active, TRUE),
      FALSE
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.food_categories
    SET
      name_en = v_name_en,
      name_hi = v_name_hi,
      description_en = COALESCE(btrim(p_description_en), ''),
      description_hi = COALESCE(btrim(p_description_hi), ''),
      sort_order = COALESCE(p_sort_order, 0),
      is_active = COALESCE(p_is_active, TRUE)
    WHERE id = p_category_id
      AND shop_id = p_shop_id
      AND is_archived = FALSE
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Category not found in this shop or already archived';
    END IF;
  END IF;

  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    public.current_user_role(),
    CASE WHEN p_category_id IS NULL THEN 'CATEGORY_CREATED' ELSE 'CATEGORY_UPDATED' END,
    'food_category',
    v_row.id,
    jsonb_build_object('shop_id', p_shop_id, 'name_en', v_row.name_en)
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_food_category(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, BOOLEAN, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_food_category(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, BOOLEAN, UUID) TO authenticated;

-- Safely archive a food category without destroying historical menu items
CREATE OR REPLACE FUNCTION public.archive_food_category(p_category_id UUID)
RETURNS public.food_categories
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_row public.food_categories;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_row FROM public.food_categories WHERE id = p_category_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Category not found';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(v_row.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised to archive categories for this shop';
  END IF;

  UPDATE public.food_categories
  SET is_archived = TRUE, is_active = FALSE
  WHERE id = p_category_id
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    public.current_user_role(),
    'CATEGORY_ARCHIVED',
    'food_category',
    v_row.id,
    jsonb_build_object('shop_id', v_row.shop_id)
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_food_category(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_food_category(UUID) TO authenticated;

-- Create or update a food item and its optional inventory record atomically
CREATE OR REPLACE FUNCTION public.upsert_food_item_with_inventory(
  p_shop_id UUID,
  p_category_id UUID,
  p_name_en TEXT,
  p_name_hi TEXT,
  p_description_en TEXT,
  p_description_hi TEXT,
  p_price_paise INTEGER,
  p_image_url TEXT,
  p_image_path TEXT,
  p_is_available BOOLEAN,
  p_is_hidden BOOLEAN,
  p_track_inventory BOOLEAN,
  p_stock_quantity INTEGER DEFAULT 0,
  p_low_stock_threshold INTEGER DEFAULT 5,
  p_item_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name_en TEXT := btrim(COALESCE(p_name_en, ''));
  v_name_hi TEXT := btrim(COALESCE(p_name_hi, ''));
  v_item public.food_items;
  v_inv public.inventory;
  v_reserved INTEGER := 0;
  v_stock INTEGER := COALESCE(p_stock_quantity, 0);
  v_effective_available BOOLEAN := COALESCE(p_is_available, TRUE);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(p_shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised to manage menu for this shop';
  END IF;

  IF length(v_name_en) = 0 OR length(v_name_hi) = 0 THEN
    RAISE EXCEPTION 'Food item names in English and Hindi are required';
  END IF;

  IF p_price_paise IS NULL OR p_price_paise <= 0 THEN
    RAISE EXCEPTION 'Price must be greater than zero';
  END IF;

  IF v_stock < 0 OR COALESCE(p_low_stock_threshold, 0) < 0 THEN
    RAISE EXCEPTION 'Stock quantities cannot be negative';
  END IF;

  IF p_category_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.food_categories fc
      WHERE fc.id = p_category_id
        AND fc.shop_id = p_shop_id
        AND fc.is_archived = FALSE
    ) THEN
      RAISE EXCEPTION 'Category does not belong to this shop or is archived';
    END IF;
  END IF;

  IF p_item_id IS NULL THEN
    IF COALESCE(p_track_inventory, FALSE) = TRUE AND v_stock <= 0 THEN
      v_effective_available := FALSE;
    END IF;

    INSERT INTO public.food_items (
      shop_id, category_id, name_en, name_hi, description_en, description_hi,
      price_paise, image_url, image_path, is_available, is_hidden, is_archived, track_inventory
    )
    VALUES (
      p_shop_id,
      p_category_id,
      v_name_en,
      v_name_hi,
      COALESCE(btrim(p_description_en), ''),
      COALESCE(btrim(p_description_hi), ''),
      p_price_paise,
      NULLIF(btrim(COALESCE(p_image_url, '')), ''),
      NULLIF(btrim(COALESCE(p_image_path, '')), ''),
      v_effective_available,
      COALESCE(p_is_hidden, FALSE),
      FALSE,
      COALESCE(p_track_inventory, FALSE)
    )
    RETURNING * INTO v_item;

    INSERT INTO public.inventory (food_item_id, stock_quantity, reserved_quantity, low_stock_threshold)
    VALUES (v_item.id, v_stock, 0, COALESCE(p_low_stock_threshold, 5))
    RETURNING * INTO v_inv;
  ELSE
    SELECT * INTO v_item
    FROM public.food_items
    WHERE id = p_item_id AND shop_id = p_shop_id AND is_archived = FALSE
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Food item not found in this shop or already archived';
    END IF;

    SELECT reserved_quantity INTO v_reserved
    FROM public.inventory
    WHERE food_item_id = p_item_id
    FOR UPDATE;

    v_reserved := COALESCE(v_reserved, 0);
    IF COALESCE(p_track_inventory, FALSE) = TRUE AND v_stock < v_reserved THEN
      RAISE EXCEPTION 'Stock quantity (%) cannot be lower than active reservations (%)', v_stock, v_reserved;
    END IF;

    IF COALESCE(p_track_inventory, FALSE) = TRUE AND (v_stock - v_reserved) <= 0 THEN
      v_effective_available := FALSE;
    END IF;

    UPDATE public.food_items
    SET
      category_id = p_category_id,
      name_en = v_name_en,
      name_hi = v_name_hi,
      description_en = COALESCE(btrim(p_description_en), ''),
      description_hi = COALESCE(btrim(p_description_hi), ''),
      price_paise = p_price_paise,
      image_url = NULLIF(btrim(COALESCE(p_image_url, '')), ''),
      image_path = NULLIF(btrim(COALESCE(p_image_path, '')), ''),
      is_available = v_effective_available,
      is_hidden = COALESCE(p_is_hidden, FALSE),
      track_inventory = COALESCE(p_track_inventory, FALSE)
    WHERE id = p_item_id
    RETURNING * INTO v_item;

    INSERT INTO public.inventory (food_item_id, stock_quantity, reserved_quantity, low_stock_threshold)
    VALUES (v_item.id, v_stock, v_reserved, COALESCE(p_low_stock_threshold, 5))
    ON CONFLICT (food_item_id) DO UPDATE
    SET
      stock_quantity = EXCLUDED.stock_quantity,
      low_stock_threshold = EXCLUDED.low_stock_threshold
    RETURNING * INTO v_inv;
  END IF;

  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    public.current_user_role(),
    CASE WHEN p_item_id IS NULL THEN 'MENU_ITEM_CREATED' ELSE 'MENU_ITEM_UPDATED' END,
    'food_item',
    v_item.id,
    jsonb_build_object(
      'shop_id', p_shop_id,
      'price_paise', v_item.price_paise,
      'is_available', v_item.is_available,
      'track_inventory', v_item.track_inventory
    )
  );

  RETURN jsonb_build_object('item', to_jsonb(v_item), 'inventory', to_jsonb(v_inv));
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_food_item_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, INTEGER, INTEGER, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_food_item_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, INTEGER, INTEGER, UUID) TO authenticated;

-- 1-tap availability / visibility control
CREATE OR REPLACE FUNCTION public.toggle_food_item_availability(
  p_item_id UUID,
  p_is_available BOOLEAN,
  p_is_hidden BOOLEAN DEFAULT NULL
)
RETURNS public.food_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_item public.food_items;
  v_avail_stock INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_item FROM public.food_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.is_archived THEN
    RAISE EXCEPTION 'Food item not found or archived';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(v_item.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised to update availability for this shop';
  END IF;

  IF p_is_available = TRUE AND v_item.track_inventory = TRUE THEN
    SELECT (stock_quantity - reserved_quantity)
    INTO v_avail_stock
    FROM public.inventory
    WHERE food_item_id = p_item_id;

    IF COALESCE(v_avail_stock, 0) <= 0 THEN
      RAISE EXCEPTION 'Cannot mark item available while tracked stock is zero';
    END IF;
  END IF;

  UPDATE public.food_items
  SET
    is_available = p_is_available,
    is_hidden = COALESCE(p_is_hidden, is_hidden)
  WHERE id = p_item_id
  RETURNING * INTO v_item;

  RETURN v_item;
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_food_item_availability(UUID, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_food_item_availability(UUID, BOOLEAN, BOOLEAN) TO authenticated;

-- Update stock quantity without auto-enabling manually disabled items
CREATE OR REPLACE FUNCTION public.update_food_item_stock(
  p_item_id UUID,
  p_track_inventory BOOLEAN,
  p_stock_quantity INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_item public.food_items;
  v_inv public.inventory;
  v_reserved INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_stock_quantity IS NULL OR p_stock_quantity < 0 THEN
    RAISE EXCEPTION 'Stock quantity cannot be negative';
  END IF;

  SELECT * INTO v_item FROM public.food_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.is_archived THEN
    RAISE EXCEPTION 'Food item not found or archived';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(v_item.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised to update inventory for this shop';
  END IF;

  SELECT reserved_quantity INTO v_reserved
  FROM public.inventory
  WHERE food_item_id = p_item_id
  FOR UPDATE;

  v_reserved := COALESCE(v_reserved, 0);
  IF p_track_inventory = TRUE AND p_stock_quantity < v_reserved THEN
    RAISE EXCEPTION 'Stock quantity (%) cannot be lower than active reservations (%)', p_stock_quantity, v_reserved;
  END IF;

  UPDATE public.food_items
  SET track_inventory = p_track_inventory
  WHERE id = p_item_id
  RETURNING * INTO v_item;

  INSERT INTO public.inventory (food_item_id, stock_quantity, reserved_quantity)
  VALUES (p_item_id, p_stock_quantity, v_reserved)
  ON CONFLICT (food_item_id) DO UPDATE
  SET stock_quantity = EXCLUDED.stock_quantity
  RETURNING * INTO v_inv;

  -- Re-read item after inventory trigger (which auto-disables if stock - reserved <= 0)
  SELECT * INTO v_item FROM public.food_items WHERE id = p_item_id;

  RETURN jsonb_build_object('item', to_jsonb(v_item), 'inventory', to_jsonb(v_inv));
END;
$$;

REVOKE ALL ON FUNCTION public.update_food_item_stock(UUID, BOOLEAN, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_food_item_stock(UUID, BOOLEAN, INTEGER) TO authenticated;

-- Archive a food item while preserving historical order_items references
CREATE OR REPLACE FUNCTION public.archive_food_item(p_item_id UUID)
RETURNS public.food_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_item public.food_items;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_item FROM public.food_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Food item not found';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(v_item.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised to archive items for this shop';
  END IF;

  UPDATE public.food_items
  SET is_archived = TRUE, is_available = FALSE, is_hidden = TRUE
  WHERE id = p_item_id
  RETURNING * INTO v_item;

  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    public.current_user_role(),
    'MENU_ITEM_ARCHIVED',
    'food_item',
    v_item.id,
    jsonb_build_object('shop_id', v_item.shop_id)
  );

  RETURN v_item;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_food_item(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_food_item(UUID) TO authenticated;

-- ============================================================================
-- 4. ENABLE SUPABASE REALTIME FOR LIVE MENU UPDATES
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.food_categories;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.food_items;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

-- ============================================================================
-- 5. SUPABASE STORAGE BUCKET & SHOP-SCOPED POLICIES (food-images)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'food-images',
  'food-images',
  TRUE,
  2097152, -- 2 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Allow authenticated students/staff to view food-images metadata
DROP POLICY IF EXISTS food_images_select_authenticated ON storage.objects;
CREATE POLICY food_images_select_authenticated ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'food-images');

-- Allow uploads only into <shop_id>/<filename> by an authorised SHOPKEEPER of that shop or SUPER_ADMIN
DROP POLICY IF EXISTS food_images_insert_shopkeeper ON storage.objects;
CREATE POLICY food_images_insert_shopkeeper ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (
      public.is_super_admin()
      OR public.is_authorized_shop_staff(
        ((storage.foldername(name))[1])::uuid,
        ARRAY['SHOPKEEPER'::public.user_role]
      )
    )
  );

DROP POLICY IF EXISTS food_images_update_shopkeeper ON storage.objects;
CREATE POLICY food_images_update_shopkeeper ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (
      public.is_super_admin()
      OR public.is_authorized_shop_staff(
        ((storage.foldername(name))[1])::uuid,
        ARRAY['SHOPKEEPER'::public.user_role]
      )
    )
  )
  WITH CHECK (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (
      public.is_super_admin()
      OR public.is_authorized_shop_staff(
        ((storage.foldername(name))[1])::uuid,
        ARRAY['SHOPKEEPER'::public.user_role]
      )
    )
  );

DROP POLICY IF EXISTS food_images_delete_shopkeeper ON storage.objects;
CREATE POLICY food_images_delete_shopkeeper ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (
      public.is_super_admin()
      OR public.is_authorized_shop_staff(
        ((storage.foldername(name))[1])::uuid,
        ARRAY['SHOPKEEPER'::public.user_role]
      )
    )
  );
