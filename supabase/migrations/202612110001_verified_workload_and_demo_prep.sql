-- Configurable starting estimates for the Main Campus Canteen demo menu.
-- Only existing, non-archived items with no configured estimate are updated.
WITH prep(name_en, minutes) AS (
  VALUES
    ('Bottled Water', 1), ('Samosa', 3), ('Tea', 3), ('Fresh Lime Soda', 4),
    ('Coffee', 5), ('Cold Coffee', 5), ('Cheese Sandwich', 7),
    ('Chole Bhature', 10), ('Thali', 15), ('Dahi Puri', 5), ('French Fries', 7),
    ('Idli Sambhar', 6), ('Maggi', 8), ('Masala Dosa', 12), ('Paneer Roll', 9),
    ('Veg Burger', 9), ('Veg Momos', 9), ('Veg Pulao', 10), ('Veg Sandwich', 6)
)
UPDATE public.food_items AS item
SET estimated_prep_minutes = prep.minutes::smallint
FROM public.shops AS shop, prep
WHERE item.shop_id = shop.id
  AND shop.code = 'MAIN_CANTEEN'
  AND lower(btrim(item.name_en)) = lower(prep.name_en)
  AND NOT item.is_archived
  AND item.estimated_prep_minutes IS NULL;

-- Use the verified payment ledger for active and historical aggregates.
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
      AND EXISTS (
        SELECT 1
        FROM public.payments p
        WHERE p.order_id = o.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL
      )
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
      AND EXISTS (
        SELECT 1
        FROM public.payments p
        WHERE p.order_id = o.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL
      )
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
