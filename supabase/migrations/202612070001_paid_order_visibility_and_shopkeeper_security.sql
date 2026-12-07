-- Restrict shop and kitchen staff to orders whose payment was verified server-side.
-- Students retain visibility of all of their own payment attempts and orders.

-- Inventory counts are visible to administrators and staff assigned to that shop.
-- Students retain the existing stock-aware ordering view for publicly listed items.
DROP POLICY IF EXISTS inventory_select_scoped ON public.inventory;
CREATE POLICY inventory_select_scoped ON public.inventory
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.food_items fi
      WHERE fi.id = food_item_id
        AND public.is_authorized_shop_staff(fi.shop_id)
    )
    OR EXISTS (
      SELECT 1
      FROM public.food_items fi
      INNER JOIN public.shops s ON s.id = fi.shop_id
      WHERE fi.id = food_item_id
        AND fi.is_hidden = FALSE
        AND fi.is_archived = FALSE
        AND s.is_active = TRUE
        AND public.current_user_role() = 'STUDENT'::public.user_role
    )
  );

-- The order row is the authoritative, server-updated paid state. Refund lifecycle states
-- remain visible as historical paid orders, while unverified attempts stay student-only.
DROP POLICY IF EXISTS orders_select_scoped ON public.orders;
CREATE POLICY orders_select_scoped ON public.orders
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
    OR (
      payment_status IN (
        'PAID'::public.payment_status,
        'REFUND_ELIGIBLE'::public.payment_status,
        'REFUND_PENDING'::public.payment_status,
        'REFUNDED'::public.payment_status
      )
      AND public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
    )
    OR (
      payment_status IN (
        'PAID'::public.payment_status,
        'REFUND_ELIGIBLE'::public.payment_status,
        'REFUND_PENDING'::public.payment_status,
        'REFUNDED'::public.payment_status
      )
      AND status IN (
        'ACCEPTED'::public.order_status,
        'PREPARING'::public.order_status,
        'READY_FOR_PICKUP'::public.order_status
      )
      AND public.is_authorized_shop_staff(shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
    )
  );

DROP POLICY IF EXISTS order_items_select_scoped ON public.order_items;
CREATE POLICY order_items_select_scoped ON public.order_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          public.is_super_admin()
          OR (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR (
            o.payment_status IN (
              'PAID'::public.payment_status,
              'REFUND_ELIGIBLE'::public.payment_status,
              'REFUND_PENDING'::public.payment_status,
              'REFUNDED'::public.payment_status
            )
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          )
          OR (
            o.payment_status IN (
              'PAID'::public.payment_status,
              'REFUND_ELIGIBLE'::public.payment_status,
              'REFUND_PENDING'::public.payment_status,
              'REFUNDED'::public.payment_status
            )
            AND o.status IN (
              'ACCEPTED'::public.order_status,
              'PREPARING'::public.order_status,
              'READY_FOR_PICKUP'::public.order_status
            )
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
          )
        )
    )
  );

-- Shop staff can see payment/refund rows only when the associated order has a verified
-- payment lifecycle state and the staff member is assigned to that order's shop.
DROP POLICY IF EXISTS payments_select_scoped ON public.payments;
CREATE POLICY payments_select_scoped ON public.payments
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR (
            o.payment_status IN (
              'PAID'::public.payment_status,
              'REFUND_ELIGIBLE'::public.payment_status,
              'REFUND_PENDING'::public.payment_status,
              'REFUNDED'::public.payment_status
            )
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          )
        )
    )
  );

DROP POLICY IF EXISTS refunds_select_scoped ON public.refunds;
CREATE POLICY refunds_select_scoped ON public.refunds
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR (
            o.payment_status IN (
              'PAID'::public.payment_status,
              'REFUND_ELIGIBLE'::public.payment_status,
              'REFUND_PENDING'::public.payment_status,
              'REFUNDED'::public.payment_status
            )
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          )
        )
    )
  );

DROP POLICY IF EXISTS order_events_select_scoped ON public.order_events;
CREATE POLICY order_events_select_scoped ON public.order_events
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR (
            o.payment_status IN (
              'PAID'::public.payment_status,
              'REFUND_ELIGIBLE'::public.payment_status,
              'REFUND_PENDING'::public.payment_status,
              'REFUNDED'::public.payment_status
            )
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          )
          OR (
            o.payment_status IN (
              'PAID'::public.payment_status,
              'REFUND_ELIGIBLE'::public.payment_status,
              'REFUND_PENDING'::public.payment_status,
              'REFUNDED'::public.payment_status
            )
            AND o.status IN (
              'ACCEPTED'::public.order_status,
              'PREPARING'::public.order_status,
              'READY_FOR_PICKUP'::public.order_status
            )
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
          )
        )
    )
  );

DROP POLICY IF EXISTS pickup_records_select_scoped ON public.pickup_records;
CREATE POLICY pickup_records_select_scoped ON public.pickup_records
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR (
            o.payment_status IN (
              'PAID'::public.payment_status,
              'REFUND_ELIGIBLE'::public.payment_status,
              'REFUND_PENDING'::public.payment_status,
              'REFUNDED'::public.payment_status
            )
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          )
        )
    )
  );

-- Even if a stale or inconsistent row reaches ACCEPTED/PREPARING, staff cannot move an
-- order forward unless the authoritative order payment state is PAID.
CREATE OR REPLACE FUNCTION public.mark_order_preparing(p_order_id UUID)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_order public.orders;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(v_order.shop_id, ARRAY['SHOPKEEPER'::public.user_role, 'KITCHEN_STAFF'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised for this shop';
  END IF;

  IF v_order.payment_status <> 'PAID'::public.payment_status THEN
    RAISE EXCEPTION 'PAYMENT_REQUIRED: only server-verified paid orders can be prepared';
  END IF;

  IF v_order.status <> 'ACCEPTED'::public.order_status THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: only ACCEPTED orders can move to PREPARING';
  END IF;

  UPDATE public.orders
  SET status = 'PREPARING'::public.order_status
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, 'ACCEPTED'::public.order_status, 'PREPARING'::public.order_status, v_uid, public.current_user_role(), 'Preparation started');

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'ORDER_PREPARING', jsonb_build_object('order_number', v_order.order_number));

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_order_preparing(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_order_preparing(UUID) TO authenticated;

-- Preserve the existing atomic QR issuance at READY_FOR_PICKUP and require paid state first.
CREATE OR REPLACE FUNCTION public.mark_order_ready(p_order_id UUID)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_order public.orders;
  v_token_id UUID;
  v_nonce TEXT;
  v_token_hash TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(v_order.shop_id, ARRAY['SHOPKEEPER'::public.user_role, 'KITCHEN_STAFF'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised for this shop';
  END IF;

  IF v_order.payment_status <> 'PAID'::public.payment_status THEN
    RAISE EXCEPTION 'PAYMENT_REQUIRED: only server-verified paid orders can be marked ready';
  END IF;

  IF v_order.status <> 'PREPARING'::public.order_status THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: only PREPARING orders can be marked ready';
  END IF;

  UPDATE public.orders
  SET status = 'READY_FOR_PICKUP'::public.order_status
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  v_token_id := gen_random_uuid();
  v_nonce := encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_token_id::text || ':' || v_nonce, 'sha256'), 'hex');

  INSERT INTO public.qr_tokens (id, order_id, nonce, token_hash, status, expires_at)
  VALUES (
    v_token_id,
    v_order.id,
    v_nonce,
    v_token_hash,
    'ACTIVE'::public.qr_token_status,
    NOW() + INTERVAL '24 hours'
  )
  ON CONFLICT (order_id) DO NOTHING;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, 'PREPARING'::public.order_status, 'READY_FOR_PICKUP'::public.order_status, v_uid, public.current_user_role(), 'Ready for pickup');

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'ORDER_READY', jsonb_build_object('order_number', v_order.order_number));

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_order_ready(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_order_ready(UUID) TO authenticated;

-- Keep the existing summary response shape, but never compute or expose an unpaid-order count.
CREATE OR REPLACE FUNCTION public.get_daily_summary(
  p_shop_id UUID,
  p_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_target_date DATE := COALESCE(p_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date);
  v_start_utc TIMESTAMPTZ := (v_target_date::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_end_utc TIMESTAMPTZ := ((v_target_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_total_orders INTEGER := 0;
  v_completed_orders INTEGER := 0;
  v_rejected_cancelled_orders INTEGER := 0;
  v_gross_paise BIGINT := 0;
  v_refunded_paise BIGINT := 0;
  v_refund_pending_paise BIGINT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(p_shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: not authorised to view summary for this shop';
  END IF;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE status = 'COMPLETED'::public.order_status),
    COUNT(*) FILTER (WHERE status IN ('REJECTED'::public.order_status, 'CANCELLED'::public.order_status)),
    COALESCE(SUM(total_paise), 0)
  INTO
    v_total_orders,
    v_completed_orders,
    v_rejected_cancelled_orders,
    v_gross_paise
  FROM public.orders
  WHERE shop_id = p_shop_id
    AND placed_at >= v_start_utc
    AND placed_at < v_end_utc
    AND payment_status IN (
      'PAID'::public.payment_status,
      'REFUND_ELIGIBLE'::public.payment_status,
      'REFUND_PENDING'::public.payment_status,
      'REFUNDED'::public.payment_status
    );

  SELECT
    COALESCE(SUM(r.amount_paise) FILTER (WHERE r.status = 'SUCCESS'::public.refund_status), 0),
    COALESCE(SUM(r.amount_paise) FILTER (WHERE r.status IN ('PENDING_INITIATION'::public.refund_status, 'PROCESSING'::public.refund_status)), 0)
  INTO v_refunded_paise, v_refund_pending_paise
  FROM public.refunds r
  INNER JOIN public.orders o ON o.id = r.order_id
  WHERE o.shop_id = p_shop_id
    AND o.placed_at >= v_start_utc
    AND o.placed_at < v_end_utc
    AND o.payment_status IN (
      'PAID'::public.payment_status,
      'REFUND_ELIGIBLE'::public.payment_status,
      'REFUND_PENDING'::public.payment_status,
      'REFUNDED'::public.payment_status
    );

  RETURN jsonb_build_object(
    'business_date', v_target_date,
    'timezone', 'Asia/Kolkata',
    'total_orders', v_total_orders,
    'completed_orders', v_completed_orders,
    'rejected_cancelled_orders', v_rejected_cancelled_orders,
    'pending_payment_orders', 0,
    'gross_order_value_paise', v_gross_paise,
    'refund_amount_paise', v_refunded_paise,
    'refund_pending_paise', v_refund_pending_paise,
    'net_collected_paise', GREATEST(0, v_gross_paise - v_refunded_paise)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_daily_summary(UUID, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_summary(UUID, DATE) TO authenticated;
