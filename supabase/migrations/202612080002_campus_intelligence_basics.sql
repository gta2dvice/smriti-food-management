-- Campus intelligence: optional, shop-configured prep estimates and privacy-safe
-- public workload aggregates. No customer, order, or stock rows are exposed.

ALTER TABLE public.food_items
  ADD COLUMN IF NOT EXISTS estimated_prep_minutes SMALLINT
    CHECK (estimated_prep_minutes BETWEEN 1 AND 120);

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS prep_capacity_work_minutes_per_10m SMALLINT
    CHECK (prep_capacity_work_minutes_per_10m BETWEEN 1 AND 600),
  ADD COLUMN IF NOT EXISTS prep_concurrent_orders SMALLINT
    CHECK (prep_concurrent_orders BETWEEN 1 AND 20);

CREATE OR REPLACE FUNCTION public.get_public_menu()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
        'is_available', (
          fi.is_available = TRUE AND (
            fi.track_inventory = FALSE OR EXISTS (
              SELECT 1 FROM public.inventory inv
              WHERE inv.food_item_id = fi.id AND inv.stock_quantity > inv.reserved_quantity
            )
          )
        )
      ) ORDER BY fi.name_en)
      FROM public.food_items fi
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

CREATE OR REPLACE FUNCTION public.set_food_item_prep_time(
  p_item_id UUID,
  p_minutes SMALLINT
)
RETURNS SMALLINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shop_id UUID;
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'SHOPKEEPER'::public.user_role THEN
    RAISE EXCEPTION 'Shopkeeper authorization required';
  END IF;
  IF p_minutes IS NOT NULL AND p_minutes NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Preparation time must be between 1 and 120 minutes';
  END IF;
  SELECT shop_id INTO v_shop_id FROM public.food_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.shop_staff ss
    WHERE ss.user_id = auth.uid() AND ss.shop_id = v_shop_id
      AND ss.staff_role = 'SHOPKEEPER'::public.user_role AND ss.is_authorized
  ) THEN
    RAISE EXCEPTION 'Shop access denied';
  END IF;
  UPDATE public.food_items SET estimated_prep_minutes = p_minutes, updated_at = NOW()
  WHERE id = p_item_id;
  RETURN p_minutes;
END;
$$;

REVOKE ALL ON FUNCTION public.set_food_item_prep_time(UUID, SMALLINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_food_item_prep_time(UUID, SMALLINT) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_shop_prep_capacity(
  p_shop_id UUID,
  p_work_minutes_per_10m SMALLINT
)
RETURNS SMALLINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'SHOPKEEPER'::public.user_role THEN
    RAISE EXCEPTION 'Shopkeeper authorization required';
  END IF;
  IF p_work_minutes_per_10m IS NOT NULL AND p_work_minutes_per_10m NOT BETWEEN 1 AND 600 THEN
    RAISE EXCEPTION 'Preparation capacity must be between 1 and 600 work minutes per 10 minutes';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.shop_staff ss
    WHERE ss.user_id = auth.uid() AND ss.shop_id = p_shop_id
      AND ss.staff_role = 'SHOPKEEPER'::public.user_role AND ss.is_authorized
  ) THEN
    RAISE EXCEPTION 'Shop access denied';
  END IF;
  UPDATE public.shops SET prep_capacity_work_minutes_per_10m = p_work_minutes_per_10m,
    updated_at = NOW()
  WHERE id = p_shop_id;
  RETURN p_work_minutes_per_10m;
END;
$$;

REVOKE ALL ON FUNCTION public.set_shop_prep_capacity(UUID, SMALLINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_shop_prep_capacity(UUID, SMALLINT) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_shop_prep_concurrency(
  p_shop_id UUID,
  p_concurrent_orders SMALLINT
)
RETURNS SMALLINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'SHOPKEEPER'::public.user_role THEN
    RAISE EXCEPTION 'Shopkeeper authorization required';
  END IF;
  IF p_concurrent_orders IS NOT NULL AND p_concurrent_orders NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'Concurrent order capacity must be between 1 and 20';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.shop_staff ss
    WHERE ss.user_id = auth.uid() AND ss.shop_id = p_shop_id
      AND ss.staff_role = 'SHOPKEEPER'::public.user_role AND ss.is_authorized
  ) THEN
    RAISE EXCEPTION 'Shop access denied';
  END IF;
  UPDATE public.shops SET prep_concurrent_orders = p_concurrent_orders, updated_at = NOW()
  WHERE id = p_shop_id;
  RETURN p_concurrent_orders;
END;
$$;

REVOKE ALL ON FUNCTION public.set_shop_prep_concurrency(UUID, SMALLINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_shop_prep_concurrency(UUID, SMALLINT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_public_shop_workload()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH paid_active AS (
    SELECT o.id, o.shop_id, o.status
    FROM public.orders o
    WHERE o.payment_status = 'PAID'::public.payment_status
      AND o.status IN (
        'NEW'::public.order_status,
        'ACCEPTED'::public.order_status,
        'PREPARING'::public.order_status,
        'READY_FOR_PICKUP'::public.order_status
      )
  ), prep_orders AS (
    SELECT pa.id, pa.shop_id,
      COALESCE(SUM(oi.quantity * fi.estimated_prep_minutes), 0)::integer AS work_minutes,
      BOOL_AND(fi.estimated_prep_minutes IS NOT NULL) AS has_estimates
    FROM paid_active pa
    LEFT JOIN public.order_items oi ON oi.order_id = pa.id
    LEFT JOIN public.food_items fi ON fi.id = oi.food_item_id
    WHERE pa.status IN (
      'NEW'::public.order_status,
      'ACCEPTED'::public.order_status,
      'PREPARING'::public.order_status
    )
    GROUP BY pa.id, pa.shop_id
  ), historical_preparation AS (
    SELECT o.shop_id,
      COUNT(*)::integer AS sample_count,
      AVG(EXTRACT(EPOCH FROM (events.ready_at - events.preparing_at)) / 60.0)::numeric AS avg_minutes,
      percentile_cont(0.75) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (events.ready_at - events.preparing_at)) / 60.0)::numeric AS p75_minutes
    FROM public.orders o
    JOIN LATERAL (
      SELECT
        MAX(oe.created_at) FILTER (WHERE oe.to_status = 'PREPARING'::public.order_status) AS preparing_at,
        MAX(oe.created_at) FILTER (WHERE oe.to_status = 'READY_FOR_PICKUP'::public.order_status) AS ready_at
      FROM public.order_events oe
      WHERE oe.order_id = o.id
    ) events ON events.preparing_at IS NOT NULL AND events.ready_at > events.preparing_at
    WHERE o.payment_status = 'PAID'::public.payment_status
      AND o.status IN ('READY_FOR_PICKUP'::public.order_status, 'COMPLETED'::public.order_status)
      AND events.ready_at >= NOW() - INTERVAL '30 days'
    GROUP BY o.shop_id
  ), aggregate_workload AS (
    SELECT s.id AS shop_id,
      COUNT(pa.id) FILTER (WHERE pa.status IN ('NEW'::public.order_status, 'ACCEPTED'::public.order_status, 'PREPARING'::public.order_status))::integer AS prep_order_count,
      COUNT(pa.id) FILTER (WHERE pa.status = 'READY_FOR_PICKUP'::public.order_status)::integer AS pickup_order_count,
      COUNT(po.id) FILTER (WHERE po.has_estimates IS NOT TRUE)::integer AS unestimated_order_count,
      COALESCE(SUM(po.work_minutes), 0)::integer AS estimated_work_minutes,
      COALESCE(hp.sample_count, 0)::integer AS historical_sample_count,
      hp.avg_minutes,
      hp.p75_minutes
    FROM public.shops s
    LEFT JOIN paid_active pa ON pa.shop_id = s.id
    LEFT JOIN prep_orders po ON po.id = pa.id
    LEFT JOIN historical_preparation hp ON hp.shop_id = s.id
    WHERE s.is_active
    GROUP BY s.id, hp.sample_count, hp.avg_minutes, hp.p75_minutes
  )
  SELECT jsonb_build_object(
    'updated_at', NOW(),
    'shops', COALESCE(jsonb_agg(jsonb_build_object(
      'shop_id', s.id,
      'prep_order_count', aw.prep_order_count,
      'pickup_order_count', aw.pickup_order_count,
      'historical_sample_count', aw.historical_sample_count,
      'historical_avg_prep_minutes', CASE WHEN aw.historical_sample_count >= 5 THEN ROUND(aw.avg_minutes)::integer ELSE NULL END,
      'workload_level', CASE
        WHEN aw.prep_order_count >= 6 THEN 'VERY_BUSY'
        WHEN aw.prep_order_count >= 3 THEN 'MODERATE'
        ELSE 'LESS_BUSY'
      END,
      'wait_min_minutes', CASE
        WHEN aw.prep_order_count = 0 THEN 0
        WHEN s.prep_capacity_work_minutes_per_10m IS NOT NULL
          AND aw.unestimated_order_count = 0
          THEN CEIL(aw.estimated_work_minutes::numeric * 10 / s.prep_capacity_work_minutes_per_10m)::integer
        WHEN s.prep_concurrent_orders IS NOT NULL AND aw.historical_sample_count >= 5
          THEN CEIL(aw.avg_minutes * CEIL(aw.prep_order_count::numeric / s.prep_concurrent_orders))::integer
        ELSE NULL
      END,
      'wait_max_minutes', CASE
        WHEN aw.prep_order_count = 0 THEN 0
        WHEN s.prep_capacity_work_minutes_per_10m IS NOT NULL
          AND aw.unestimated_order_count = 0
          THEN CEIL(aw.estimated_work_minutes::numeric * 13 / s.prep_capacity_work_minutes_per_10m)::integer
        WHEN s.prep_concurrent_orders IS NOT NULL AND aw.historical_sample_count >= 5
          THEN CEIL(aw.p75_minutes * CEIL(aw.prep_order_count::numeric / s.prep_concurrent_orders))::integer
        ELSE NULL
      END,
      'estimate_available', (aw.prep_order_count = 0 OR (s.prep_capacity_work_minutes_per_10m IS NOT NULL AND aw.unestimated_order_count = 0) OR (s.prep_concurrent_orders IS NOT NULL AND aw.historical_sample_count >= 5))
    ) ORDER BY s.name_en), '[]'::jsonb)
  )
  FROM public.shops s
  JOIN aggregate_workload aw ON aw.shop_id = s.id
  WHERE s.is_active;
$$;

REVOKE ALL ON FUNCTION public.get_public_shop_workload() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_shop_workload() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
