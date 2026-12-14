-- Include the per-item estimate prerequisite for installations without the broader campus migration.
-- The earlier migration also uses ADD COLUMN IF NOT EXISTS and the same authorized setter.
ALTER TABLE public.food_items
  ADD COLUMN IF NOT EXISTS estimated_prep_minutes SMALLINT
    CHECK (estimated_prep_minutes BETWEEN 1 AND 120);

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

ALTER TABLE public.orders ADD COLUMN preparation_due_at timestamptz;

CREATE INDEX orders_preparation_due_idx ON public.orders (preparation_due_at)
WHERE status = 'PREPARING' AND payment_status = 'PAID';

CREATE OR REPLACE FUNCTION public.accept_order(p_order_id UUID)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_order public.orders;
  v_minutes integer;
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
    OR public.is_authorized_shop_staff(v_order.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: only an authorised shopkeeper can accept orders';
  END IF;

  IF v_order.status IN ('PREPARING', 'READY_FOR_PICKUP', 'COMPLETED')
     AND v_order.payment_status = 'PAID' AND v_order.preparation_due_at IS NOT NULL THEN
    RETURN v_order;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.order_id = v_order.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'PAYMENT_REQUIRED: payment must be verified';
  END IF;

  IF v_order.status <> 'NEW'::public.order_status OR v_order.payment_status <> 'PAID'::public.payment_status THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: only paid NEW orders can be accepted';
  END IF;

  -- Mixed orders and missing estimates use the full preparation window.
  SELECT CASE WHEN count(*) = 1 AND max(fi.estimated_prep_minutes) <= 10 THEN 10 ELSE 15 END
    INTO v_minutes
  FROM public.order_items oi
  LEFT JOIN public.food_items fi ON fi.id = oi.food_item_id AND fi.shop_id = v_order.shop_id
  WHERE oi.order_id = v_order.id;

  UPDATE public.orders
  SET status = 'PREPARING', preparation_due_at = clock_timestamp() + make_interval(mins => v_minutes)
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, 'NEW'::public.order_status, 'ACCEPTED'::public.order_status, v_uid, public.current_user_role(), 'Order accepted'),
         (v_order.id, 'ACCEPTED', 'PREPARING', v_uid, public.current_user_role(), 'Automatic preparation started');

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'ORDER_ACCEPTED', jsonb_build_object('order_number', v_order.order_number)),
         (v_order.student_id, v_order.id, 'ORDER_PREPARING', jsonb_build_object('order_number', v_order.order_number));

  RETURN v_order;
END;
$$;

-- Existing accepted/preparing orders remain eligible for immediate QR collection.
REVOKE EXECUTE ON FUNCTION public.mark_order_ready(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.mark_order_preparing(uuid) FROM authenticated;

CREATE FUNCTION public.finish_due_order_preparations()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH due AS (
    UPDATE public.orders o
    SET status = 'READY_FOR_PICKUP'
    WHERE o.status = 'PREPARING' AND o.payment_status = 'PAID'
      AND o.preparation_due_at <= statement_timestamp()
      AND EXISTS (
        SELECT 1 FROM public.payments p
        WHERE p.order_id = o.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL
      )
    RETURNING o.id, o.student_id, o.order_number
  ), events AS (
    INSERT INTO public.order_events (order_id, from_status, to_status, note)
    SELECT id, 'PREPARING', 'READY_FOR_PICKUP', 'Preparation timer elapsed' FROM due
  )
  INSERT INTO public.notifications (user_id, order_id, type, payload)
  SELECT student_id, id, 'ORDER_READY', jsonb_build_object('order_number', order_number) FROM due;
$$;

REVOKE ALL ON FUNCTION public.finish_due_order_preparations() FROM PUBLIC, anon, authenticated;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
SELECT cron.schedule('smriti-finish-order-preparations', '5 seconds',
  'SELECT public.finish_due_order_preparations()');

CREATE OR REPLACE FUNCTION public.inspect_order_qr(
  p_token_hash TEXT,
  p_shop_id UUID,
  p_expected_order_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_token public.qr_tokens;
  v_order public.orders;
  v_items JSONB;
  v_payment_verified_at TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_token FROM public.qr_tokens WHERE token_hash = p_token_hash;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'code', 'QR_INVALID');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = v_token.order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'code', 'QR_INVALID');
  END IF;
  IF v_order.shop_id IS DISTINCT FROM p_shop_id THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'WRONG_SHOP', 'code', 'QR_WRONG_SHOP');
  END IF;
  IF v_order.payment_status = 'REFUNDED' THEN
    RETURN jsonb_build_object('ok', FALSE, 'code', 'QR_REFUNDED');
  END IF;
  IF v_order.payment_status IN ('REFUND_ELIGIBLE', 'REFUND_PENDING') THEN
    RETURN jsonb_build_object('ok', FALSE, 'code', 'QR_REFUND_IN_PROGRESS');
  END IF;
  SELECT MAX(p.verified_at) INTO v_payment_verified_at
  FROM public.payments p
  WHERE p.order_id = v_order.id AND p.status = 'PAID';

  IF v_order.payment_status <> 'PAID' OR v_payment_verified_at IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'code', 'QR_UNPAID');
  END IF;
  IF v_token.status = 'USED' OR v_order.status = 'COMPLETED' THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'ALREADY_COLLECTED', 'code', 'QR_ALREADY_COLLECTED');
  END IF;
  IF v_token.status = 'EXPIRED' OR v_token.expires_at <= NOW() THEN
    RETURN jsonb_build_object('ok', FALSE, 'code', 'QR_EXPIRED');
  END IF;
  IF v_token.status <> 'ACTIVE' THEN
    RETURN jsonb_build_object('ok', FALSE, 'code', 'QR_REVOKED');
  END IF;
  IF v_order.status NOT IN ('NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP') THEN
    RETURN jsonb_build_object('ok', FALSE, 'code', 'QR_INELIGIBLE');
  END IF;

  IF p_expected_order_id IS NOT NULL AND v_order.id <> p_expected_order_id THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'MISMATCH', 'code', 'QR_ORDER_MISMATCH',
      'scanned_token_number', v_order.customer_token_number);
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', oi.id,
    'name_en', oi.name_snapshot_en,
    'name_hi', oi.name_snapshot_hi,
    'quantity', oi.quantity,
    'unit_price_paise', oi.unit_price_paise,
    'line_total_paise', oi.line_total_paise
  ) ORDER BY oi.id), '[]'::JSONB)
  INTO v_items
  FROM public.order_items oi WHERE oi.order_id = v_order.id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'outcome', 'INSPECTED',
    'order', jsonb_build_object(
      'id', v_order.id,
      'order_number', v_order.order_number,
      'customer_name', v_order.customer_name_snapshot,
      'payment_verified_at', v_payment_verified_at,
      'customer_token_number', v_order.customer_token_number,
      'token_business_date', v_order.token_business_date,
      'status', v_order.status,
      'preparation_due_at', v_order.preparation_due_at,
      'payment_status', v_order.payment_status,
      'total_paise', v_order.total_paise,
      'placed_at', v_order.placed_at,
      'special_instructions', v_order.special_instructions
    ),
    'items', v_items
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_pickup_qr(
  p_token_hash TEXT,
  p_staff_id UUID,
  p_shop_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_token public.qr_tokens;
  v_order public.orders;
  v_staff_role public.user_role;
  v_previous_status public.order_status;
  v_is_staff_ok BOOLEAN := FALSE;
BEGIN
  IF p_staff_id IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'UNAUTHORIZED', 'code', 'UNAUTHORIZED');
  END IF;

  SELECT role INTO v_staff_role
  FROM public.users
  WHERE id = p_staff_id AND is_active = TRUE;

  IF v_staff_role = 'SUPER_ADMIN'::public.user_role THEN
    v_is_staff_ok := TRUE;
  ELSIF v_staff_role = 'SHOPKEEPER'::public.user_role AND p_shop_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.shop_staff ss
      WHERE ss.user_id = p_staff_id
        AND ss.shop_id = p_shop_id
        AND ss.staff_role = 'SHOPKEEPER'::public.user_role
        AND ss.is_authorized = TRUE
    ) INTO v_is_staff_ok;
  END IF;

  IF NOT v_is_staff_ok THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'FORBIDDEN', 'code', 'FORBIDDEN');
  END IF;

  -- Lock token row first, then order row, serializing concurrent scans
  SELECT * INTO v_token
  FROM public.qr_tokens
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'INVALID', 'code', 'QR_INVALID');
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_token.order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'INVALID', 'code', 'QR_INVALID');
  END IF;

  IF p_shop_id IS NOT NULL AND v_order.shop_id <> p_shop_id THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'WRONG_SHOP', 'code', 'QR_WRONG_SHOP');
  END IF;

  IF v_token.status = 'USED'::public.qr_token_status OR v_order.status = 'COMPLETED'::public.order_status THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'outcome', 'ALREADY_COLLECTED',
      'code', 'QR_ALREADY_COLLECTED',
      'order_number', v_order.order_number,
      'collected_at', v_token.used_at
    );
  END IF;

  IF v_token.status IN ('REVOKED'::public.qr_token_status, 'EXPIRED'::public.qr_token_status)
     OR v_token.expires_at <= NOW() THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'EXPIRED', 'code', 'QR_EXPIRED');
  END IF;

  IF v_order.status NOT IN ('ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP')
     OR v_order.payment_status <> 'PAID' OR NOT EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.order_id = v_order.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL
  ) THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'outcome', 'INELIGIBLE',
      'code', 'QR_INELIGIBLE',
      'order_status', v_order.status,
      'payment_status', v_order.payment_status
    );
  END IF;

  -- Single-use atomic update
  UPDATE public.qr_tokens
  SET status = 'USED'::public.qr_token_status,
      used_at = NOW()
  WHERE id = v_token.id
    AND status = 'ACTIVE'::public.qr_token_status;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'ALREADY_COLLECTED', 'code', 'QR_ALREADY_COLLECTED');
  END IF;

  v_previous_status := v_order.status;
  UPDATE public.orders
  SET status = 'COMPLETED'::public.order_status
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  INSERT INTO public.pickup_records (order_id, qr_token_id, verified_by, verified_at, confirmed_at)
  VALUES (v_order.id, v_token.id, p_staff_id, NOW(), NOW());

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (
    v_order.id,
    v_previous_status,
    'COMPLETED'::public.order_status,
    p_staff_id,
    v_staff_role,
    'Pickup QR verified and handover confirmed'
  );

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'ORDER_COMPLETED', jsonb_build_object('order_number', v_order.order_number));

  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  VALUES (
    p_staff_id,
    v_staff_role,
    'QR_PICKUP_CONFIRMED',
    'order',
    v_order.id,
    jsonb_build_object('shop_id', v_order.shop_id, 'qr_token_id', v_token.id)
  );

  RETURN jsonb_build_object(
    'ok', TRUE,
    'outcome', 'COMPLETED',
    'code', 'QR_COMPLETED',
    'order_id', v_order.id,
    'order_number', v_order.order_number
  );
END;
$$;
