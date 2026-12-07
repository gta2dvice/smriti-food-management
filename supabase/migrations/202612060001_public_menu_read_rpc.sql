-- Read-only public menu access. The function returns approved display fields and
-- an orderability flag, never inventory records or quantities.
CREATE OR REPLACE FUNCTION public.get_public_menu()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'shops', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name_en', s.name_en,
        'name_hi', s.name_hi
      ) ORDER BY s.name_en)
      FROM public.shops s
      WHERE s.is_active = TRUE
    ), '[]'::jsonb),
    'categories', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', fc.id,
        'shop_id', fc.shop_id,
        'name_en', fc.name_en,
        'name_hi', fc.name_hi,
        'description_en', fc.description_en,
        'description_hi', fc.description_hi,
        'sort_order', fc.sort_order
      ) ORDER BY fc.sort_order, fc.name_en)
      FROM public.food_categories fc
      JOIN public.shops s ON s.id = fc.shop_id AND s.is_active = TRUE
      WHERE fc.is_active = TRUE AND fc.is_archived = FALSE
    ), '[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', fi.id,
        'shop_id', fi.shop_id,
        'category_id', fi.category_id,
        'name_en', fi.name_en,
        'name_hi', fi.name_hi,
        'description_en', fi.description_en,
        'description_hi', fi.description_hi,
        'price_paise', fi.price_paise,
        'image_url', fi.image_url,
        'is_available', (
          fi.is_available = TRUE
          AND (
            fi.track_inventory = FALSE
            OR EXISTS (
              SELECT 1
              FROM public.inventory inv
              WHERE inv.food_item_id = fi.id
                AND inv.stock_quantity > inv.reserved_quantity
            )
          )
        )
      ) ORDER BY fi.name_en)
      FROM public.food_items fi
      JOIN public.shops s ON s.id = fi.shop_id AND s.is_active = TRUE
      WHERE fi.is_hidden = FALSE
        AND fi.is_archived = FALSE
        AND (
          fi.category_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.food_categories fc
            WHERE fc.id = fi.category_id
              AND fc.shop_id = fi.shop_id
              AND fc.is_active = TRUE
              AND fc.is_archived = FALSE
          )
        )
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_menu() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_menu() TO anon, authenticated;

-- Ensure PostgREST can expose this function immediately after the migration commits.
NOTIFY pgrst, 'reload schema';
