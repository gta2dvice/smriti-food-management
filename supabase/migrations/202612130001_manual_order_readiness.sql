-- Record the acceptance time after locking the order and validating payment.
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
  v_accepted_at timestamptz;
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

  v_accepted_at := clock_timestamp();

  UPDATE public.orders
  SET status = 'PREPARING', preparation_due_at = v_accepted_at + make_interval(mins => v_minutes)
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note, created_at)
  VALUES (v_order.id, 'NEW'::public.order_status, 'ACCEPTED'::public.order_status, v_uid, public.current_user_role(), 'Order accepted', v_accepted_at),
         (v_order.id, 'ACCEPTED', 'PREPARING', v_uid, public.current_user_role(), 'Automatic preparation started', v_accepted_at);

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'ORDER_ACCEPTED', jsonb_build_object('order_number', v_order.order_number)),
         (v_order.student_id, v_order.id, 'ORDER_PREPARING', jsonb_build_object('order_number', v_order.order_number));

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_order(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_order_ready(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_accepted_at timestamptz;
  v_previous_status public.order_status;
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
    RAISE EXCEPTION 'Forbidden: not authorised for this shop';
  END IF;

  IF v_order.payment_status <> 'PAID' OR NOT EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.order_id = v_order.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'PAYMENT_REQUIRED: payment must be verified';
  END IF;

  -- The scheduler or another device may have already marked this order ready.
  IF v_order.status = 'READY_FOR_PICKUP' THEN
    RETURN v_order;
  END IF;
  IF v_order.status NOT IN ('ACCEPTED', 'PREPARING') THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: only accepted or preparing orders can be marked ready';
  END IF;

  SELECT max(created_at) INTO v_accepted_at
  FROM public.order_events
  WHERE order_id = v_order.id AND to_status = 'ACCEPTED';

  IF v_accepted_at IS NULL OR clock_timestamp() < v_accepted_at + interval '10 seconds' THEN
    RAISE EXCEPTION 'READINESS_TOO_EARLY: wait at least 10 seconds after accepting the order';
  END IF;

  v_previous_status := v_order.status;
  UPDATE public.orders
  SET status = 'READY_FOR_PICKUP'
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, v_previous_status, 'READY_FOR_PICKUP', v_uid, public.current_user_role(), 'Shopkeeper marked order ready');

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'ORDER_READY', jsonb_build_object('order_number', v_order.order_number));

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_order_ready(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_order_ready(uuid) TO authenticated;
