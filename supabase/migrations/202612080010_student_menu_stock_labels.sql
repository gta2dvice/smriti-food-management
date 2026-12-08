-- Selling fast: three distinct paid orders in one hour, at least five units,
-- and at least as many purchased units as the remaining low-stock quantity.
-- Campus favourite: twenty units across ten distinct paid orders in seven days.
CREATE INDEX IF NOT EXISTS payments_verified_menu_sales ON public.payments (verified_at, order_id)
  WHERE status = 'PAID' AND verified_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.get_public_menu()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH paid_orders AS (
    SELECT o.id, o.shop_id, max(p.verified_at) AS verified_at
    FROM public.payments p JOIN public.orders o ON o.id = p.order_id
    WHERE p.status = 'PAID' AND p.verified_at >= now() - interval '7 days'
      AND o.payment_status = 'PAID' AND o.status IN ('NEW','ACCEPTED','PREPARING','READY_FOR_PICKUP','COMPLETED')
    GROUP BY o.id, o.shop_id
  ), sales AS (
    SELECT po.shop_id, oi.food_item_id, sum(oi.quantity) AS units, count(DISTINCT po.id) AS orders,
      sum(oi.quantity) FILTER (WHERE po.verified_at >= now() - interval '1 hour') AS recent_units,
      count(DISTINCT po.id) FILTER (WHERE po.verified_at >= now() - interval '1 hour') AS recent_orders
    FROM paid_orders po JOIN public.order_items oi ON oi.order_id = po.id
    GROUP BY po.shop_id, oi.food_item_id
  )
  SELECT jsonb_build_object(
    'shops', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name_en', s.name_en, 'name_hi', s.name_hi) ORDER BY s.name_en)
      FROM public.shops s WHERE s.is_active = TRUE
    ), '[]'::jsonb),
    'categories', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', fc.id, 'shop_id', fc.shop_id, 'name_en', fc.name_en, 'name_hi', fc.name_hi,
        'description_en', fc.description_en, 'description_hi', fc.description_hi, 'sort_order', fc.sort_order
      ) ORDER BY fc.sort_order, fc.name_en)
      FROM public.food_categories fc
      JOIN public.shops s ON s.id = fc.shop_id AND s.is_active = TRUE
      WHERE fc.is_active = TRUE AND fc.is_archived = FALSE
    ), '[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', fi.id, 'shop_id', fi.shop_id, 'category_id', fi.category_id,
        'name_en', fi.name_en, 'name_hi', fi.name_hi,
        'description_en', fi.description_en, 'description_hi', fi.description_hi,
        'price_paise', fi.price_paise, 'image_url', fi.image_url,
        'estimated_prep_minutes', fi.estimated_prep_minutes,
        'is_available', fi.is_available AND (NOT fi.track_inventory OR stock.available > 0),
        'remaining_quantity', CASE WHEN fi.track_inventory AND stock.available = 0 THEN 0
          WHEN fi.track_inventory AND fi.is_available AND stock.available BETWEEN 1 AND 9 THEN stock.available END,
        'selling_fast', COALESCE(fi.is_available AND fi.track_inventory AND stock.available BETWEEN 1 AND 9
          AND sales.recent_orders >= 3 AND sales.recent_units >= greatest(5, stock.available), FALSE),
        'campus_favourite', COALESCE(sales.units >= 20 AND sales.orders >= 10, FALSE)
      ) ORDER BY fi.name_en)
      FROM public.food_items fi
      LEFT JOIN public.inventory inv ON inv.food_item_id = fi.id
      CROSS JOIN LATERAL (SELECT greatest(0, inv.stock_quantity - inv.reserved_quantity) AS available) stock
      LEFT JOIN sales ON sales.shop_id = fi.shop_id AND sales.food_item_id = fi.id
      JOIN public.shops s ON s.id = fi.shop_id AND s.is_active = TRUE
      WHERE fi.is_hidden = FALSE AND fi.is_archived = FALSE
        AND (fi.category_id IS NULL OR EXISTS (
          SELECT 1 FROM public.food_categories fc
          WHERE fc.id = fi.category_id AND fc.shop_id = fi.shop_id
            AND fc.is_active = TRUE AND fc.is_archived = FALSE
        ))
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_menu() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_menu() TO anon, authenticated;


-- The curated RPC is the student stock read path, including Realtime clients.
DROP POLICY inventory_select_scoped ON public.inventory;
CREATE POLICY inventory_select_scoped ON public.inventory FOR SELECT TO authenticated
USING (public.is_super_admin() OR EXISTS (
  SELECT 1 FROM public.food_items fi WHERE fi.id = food_item_id AND public.is_authorized_shop_staff(fi.shop_id)
));

CREATE OR REPLACE FUNCTION public.get_public_surplus_offers()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_offers JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', so.id, 'food_item_id', fi.id, 'shop_id', so.shop_id,
    'name_en', fi.name_en, 'name_hi', fi.name_hi,
    'description_en', COALESCE(NULLIF(so.description_en, ''), fi.description_en),
    'description_hi', COALESCE(NULLIF(so.description_hi, ''), fi.description_hi),
    'image_url', fi.image_url, 'original_price_paise', so.original_price_paise,
    'discounted_price_paise', so.discounted_price_paise,
    'remaining_quantity', CASE WHEN so.remaining_quantity < 10 THEN so.remaining_quantity END,
    'savings_paise', so.original_price_paise - so.discounted_price_paise,
    'collection_deadline', so.collection_deadline
  ) ORDER BY so.collection_deadline, fi.name_en), '[]'::jsonb)
  INTO v_offers
  FROM public.surplus_offers so
  JOIN public.food_items fi ON fi.id = so.food_item_id
  JOIN public.shops s ON s.id = so.shop_id
  WHERE so.status = 'ACTIVE' AND so.collection_deadline > NOW() AND so.remaining_quantity > 0
    AND so.safety_confirmed AND s.is_active AND fi.is_available AND NOT fi.is_hidden AND NOT fi.is_archived
    AND (fi.category_id IS NULL OR EXISTS (SELECT 1 FROM public.food_categories fc WHERE fc.id = fi.category_id AND fc.shop_id = fi.shop_id AND fc.is_active AND NOT fc.is_archived))
    AND fi.price_paise = so.original_price_paise AND so.discounted_price_paise < fi.price_paise;
  RETURN jsonb_build_object('updated_at', NOW(), 'offers', v_offers);
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_surplus_offers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_surplus_offers() TO anon, authenticated;
