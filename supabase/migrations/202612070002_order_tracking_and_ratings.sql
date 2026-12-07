-- Student order progress uses only the caller's own active, paid orders and aggregate counts.
-- Queue position is deterministic: verified payment time, then stable UUID tie-breaker.

CREATE INDEX IF NOT EXISTS idx_orders_paid_active_queue
  ON public.orders (shop_id, placed_at, id)
  WHERE payment_status = 'PAID'::public.payment_status
    AND status IN (
      'NEW'::public.order_status,
      'ACCEPTED'::public.order_status,
      'PREPARING'::public.order_status
    );
CREATE INDEX IF NOT EXISTS idx_payments_verified_order
  ON public.payments (order_id, verified_at)
  WHERE status = 'PAID'::public.payment_status;

CREATE TABLE public.order_ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  feedback TEXT CHECK (feedback IS NULL OR char_length(feedback) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.order_ratings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.order_ratings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.order_ratings TO authenticated;
GRANT INSERT (order_id, rating, feedback) ON TABLE public.order_ratings TO authenticated;
GRANT ALL ON TABLE public.order_ratings TO service_role;

CREATE POLICY order_ratings_select_owner_or_admin ON public.order_ratings
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (
      public.current_user_role() = 'STUDENT'::public.user_role
      AND EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.id = order_id
          AND o.student_id = auth.uid()
      )
    )
  );

CREATE POLICY order_ratings_insert_completed_owner ON public.order_ratings
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() = 'STUDENT'::public.user_role
    AND EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND o.student_id = auth.uid()
        AND o.status = 'COMPLETED'::public.order_status
        AND o.payment_status = 'PAID'::public.payment_status
    )
  );

CREATE OR REPLACE FUNCTION public.get_my_order_queue_estimates()
RETURNS TABLE (order_id UUID, orders_ahead INTEGER)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL OR public.current_user_role() <> 'STUDENT'::public.user_role THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH active_orders AS (
    SELECT o.id,
           o.shop_id,
           o.student_id,
           COALESCE(
             (SELECT MAX(p.verified_at)
              FROM public.payments p
              WHERE p.order_id = o.id
                AND p.status = 'PAID'::public.payment_status),
             o.placed_at
           ) AS queue_entered_at
    FROM public.orders o
    WHERE o.payment_status = 'PAID'::public.payment_status
      AND o.status IN (
        'NEW'::public.order_status,
        'ACCEPTED'::public.order_status,
        'PREPARING'::public.order_status
      )
  )
  SELECT mine.id,
         COUNT(ahead.id)::INTEGER AS orders_ahead
  FROM active_orders mine
  LEFT JOIN active_orders ahead
    ON ahead.shop_id = mine.shop_id
   AND (ahead.queue_entered_at, ahead.id) < (mine.queue_entered_at, mine.id)
  WHERE mine.student_id = v_uid
  GROUP BY mine.id, mine.queue_entered_at
  ORDER BY mine.queue_entered_at, mine.id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_order_queue_estimates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_order_queue_estimates() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_shop_rating_summary(p_shop_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_summary JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_authorized_shop_staff(
    p_shop_id,
    ARRAY['SHOPKEEPER'::public.user_role]
  ) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT jsonb_build_object(
    'average_rating', ROUND(AVG(r.rating)::NUMERIC, 1),
    'rating_count', COUNT(*)::INTEGER
  )
  INTO v_summary
  FROM public.order_ratings r
  INNER JOIN public.orders o ON o.id = r.order_id
  WHERE o.shop_id = p_shop_id
    AND o.status = 'COMPLETED'::public.order_status
    AND o.payment_status = 'PAID'::public.payment_status;

  RETURN COALESCE(v_summary, jsonb_build_object('average_rating', NULL, 'rating_count', 0));
END;
$$;

REVOKE ALL ON FUNCTION public.get_shop_rating_summary(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shop_rating_summary(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_admin_rating_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_summary JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT jsonb_build_object(
    'average_rating', ROUND(AVG(r.rating)::NUMERIC, 1),
    'rating_count', COUNT(*)::INTEGER
  )
  INTO v_summary
  FROM public.order_ratings r
  INNER JOIN public.orders o ON o.id = r.order_id
  WHERE o.status = 'COMPLETED'::public.order_status
    AND o.payment_status = 'PAID'::public.payment_status;

  RETURN COALESCE(v_summary, jsonb_build_object('average_rating', NULL, 'rating_count', 0));
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_rating_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_rating_summary() TO authenticated;
