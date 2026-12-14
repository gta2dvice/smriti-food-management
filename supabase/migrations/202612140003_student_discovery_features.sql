-- Student discovery support: private favourites and privacy-safe historical aggregates.
-- This migration is intentionally separate from payment, inventory, QR and email migrations.

CREATE TABLE IF NOT EXISTS public.student_favorites (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  food_item_id UUID NOT NULL REFERENCES public.food_items(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, food_item_id)
);

ALTER TABLE public.student_favorites ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON public.student_favorites TO authenticated;

DROP POLICY IF EXISTS student_favorites_select_own ON public.student_favorites;
CREATE POLICY student_favorites_select_own ON public.student_favorites
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.current_user_role() = 'STUDENT'::public.user_role);

DROP POLICY IF EXISTS student_favorites_insert_own ON public.student_favorites;
CREATE POLICY student_favorites_insert_own ON public.student_favorites
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.current_user_role() = 'STUDENT'::public.user_role);

DROP POLICY IF EXISTS student_favorites_delete_own ON public.student_favorites;
CREATE POLICY student_favorites_delete_own ON public.student_favorites
  FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND public.current_user_role() = 'STUDENT'::public.user_role);

CREATE TABLE IF NOT EXISTS public.student_feature_excluded_orders (
  order_id UUID PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 240),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.student_feature_excluded_orders IS
  'Super Admin managed list of known test or invalid orders excluded from student popularity and historical traffic aggregates.';

ALTER TABLE public.student_feature_excluded_orders ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE (reason), DELETE ON public.student_feature_excluded_orders TO authenticated;

DROP POLICY IF EXISTS student_feature_excluded_orders_admin_only ON public.student_feature_excluded_orders;
CREATE POLICY student_feature_excluded_orders_admin_only ON public.student_feature_excluded_orders
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE INDEX IF NOT EXISTS idx_orders_shop_placed_status_payment
  ON public.orders (shop_id, placed_at DESC)
  WHERE status = 'COMPLETED'::public.order_status AND payment_status = 'PAID'::public.payment_status;

CREATE OR REPLACE FUNCTION public.get_student_popular_items(p_shop_id UUID)
RETURNS TABLE (food_item_id UUID, verified_order_count BIGINT, collected_units BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT oi.food_item_id,
         COUNT(DISTINCT o.id)::BIGINT AS verified_order_count,
         SUM(oi.quantity)::BIGINT AS collected_units
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  JOIN public.food_items fi ON fi.id = oi.food_item_id AND fi.shop_id = o.shop_id
  JOIN public.shops s ON s.id = o.shop_id AND s.is_active = TRUE
  WHERE o.shop_id = p_shop_id
    AND o.status = 'COMPLETED'::public.order_status
    AND o.payment_status = 'PAID'::public.payment_status
    AND o.placed_at >= statement_timestamp() - INTERVAL '7 days'
    AND fi.is_hidden = FALSE AND fi.is_archived = FALSE AND fi.is_available = TRUE
    AND EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.order_id = o.id AND p.status = 'PAID'::public.payment_status AND p.verified_at IS NOT NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.refunds r
      WHERE r.order_id = o.id AND r.status = 'SUCCESS'::public.refund_status
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.student_feature_excluded_orders x WHERE x.order_id = o.id
    )
  GROUP BY oi.food_item_id
  HAVING COUNT(DISTINCT o.id) >= 5 AND SUM(oi.quantity) >= 10
  ORDER BY collected_units DESC, verified_order_count DESC, oi.food_item_id;
$$;

REVOKE ALL ON FUNCTION public.get_student_popular_items(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_student_popular_items(UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_student_historical_shop_traffic(p_shop_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH eligible_orders AS (
    SELECT o.id,
           (o.placed_at AT TIME ZONE 'Asia/Kolkata') AS local_placed_at,
           date_trunc('week', o.placed_at AT TIME ZONE 'Asia/Kolkata')::DATE AS local_week
    FROM public.orders o
    JOIN public.shops s ON s.id = o.shop_id AND s.is_active = TRUE
    WHERE o.shop_id = p_shop_id
      AND o.status = 'COMPLETED'::public.order_status
      AND o.payment_status = 'PAID'::public.payment_status
      AND o.placed_at >= statement_timestamp() - INTERVAL '12 weeks'
      AND EXISTS (
        SELECT 1 FROM public.payments p
        WHERE p.order_id = o.id AND p.status = 'PAID'::public.payment_status AND p.verified_at IS NOT NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.refunds r
        WHERE r.order_id = o.id AND r.status = 'SUCCESS'::public.refund_status
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.student_feature_excluded_orders x WHERE x.order_id = o.id
      )
  ), sample_size AS (
    SELECT COUNT(DISTINCT id)::INTEGER AS order_count,
           COUNT(DISTINCT local_week)::INTEGER AS observed_weeks
    FROM eligible_orders
  ), traffic_buckets AS (
    SELECT EXTRACT(DOW FROM local_placed_at)::INTEGER AS weekday,
           (FLOOR((EXTRACT(HOUR FROM local_placed_at) * 60 + EXTRACT(MINUTE FROM local_placed_at)) / 30) * 30)::INTEGER AS interval_start_minute,
           COUNT(*)::INTEGER AS order_count,
           COUNT(DISTINCT local_week)::INTEGER AS observation_weeks
    FROM eligible_orders
    GROUP BY weekday, interval_start_minute
    HAVING COUNT(DISTINCT local_week) >= 3
  ), quiet_periods AS (
    SELECT weekday, interval_start_minute, observation_weeks,
           ROUND(order_count::NUMERIC / observation_weeks, 2) AS average_orders_per_observed_week
    FROM traffic_buckets
    ORDER BY average_orders_per_observed_week, weekday, interval_start_minute
    LIMIT 6
  )
  SELECT jsonb_build_object(
    'sufficient', (SELECT order_count >= 20 AND observed_weeks >= 3 FROM sample_size),
    'method', 'Completed, verified and collected orders over 12 weeks; 30-minute Asia/Kolkata buckets with at least three observed weeks, ranked by average orders per observed week.',
    'periods', CASE
      WHEN (SELECT order_count >= 20 AND observed_weeks >= 3 FROM sample_size)
      THEN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'weekday', weekday,
          'interval_start_minute', interval_start_minute,
          'observation_weeks', observation_weeks,
          'average_orders_per_observed_week', average_orders_per_observed_week
        ) ORDER BY average_orders_per_observed_week, weekday, interval_start_minute)
        FROM quiet_periods
      ), '[]'::JSONB)
      ELSE '[]'::JSONB
    END
  );
$$;

REVOKE ALL ON FUNCTION public.get_student_historical_shop_traffic(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_student_historical_shop_traffic(UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
