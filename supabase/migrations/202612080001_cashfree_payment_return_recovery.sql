-- Cashfree return recovery. Failures stay retryable while original stock holds
-- remain valid; paid-order processing remains unchanged.

CREATE OR REPLACE FUNCTION public.record_cashfree_payment_failure(
  p_provider_order_id TEXT,
  p_provider_payment_id TEXT,
  p_event_key TEXT,
  p_event_type TEXT,
  p_raw_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_id UUID;
  v_payment public.payments;
  v_order public.orders;
  v_order_id UUID;
BEGIN
  INSERT INTO public.payment_webhook_events (
    provider_event_key, provider_order_id, event_type, signature_valid, raw_payload, processing_status
  )
  VALUES (
    p_event_key, p_provider_order_id, p_event_type, TRUE, COALESCE(p_raw_payload, '{}'::jsonb), 'RECEIVED'
  )
  ON CONFLICT (provider_event_key) DO NOTHING
  RETURNING id INTO v_event_id;

  IF v_event_id IS NULL THEN
    RETURN jsonb_build_object('duplicate', TRUE, 'status', 'IGNORED');
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE provider_order_id = p_provider_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    UPDATE public.payment_webhook_events
    SET processing_status = 'FAILED', error_message = 'Payment not found', processed_at = NOW()
    WHERE id = v_event_id;
    RAISE EXCEPTION 'Payment record not found';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_payment.order_id
  FOR UPDATE;
  v_order_id := v_order.id;

  IF v_payment.status IN (
    'PAID'::public.payment_status,
    'REFUND_ELIGIBLE'::public.payment_status,
    'REFUND_PENDING'::public.payment_status,
    'REFUNDED'::public.payment_status
  ) THEN
    UPDATE public.payment_webhook_events
    SET processing_status = 'IGNORED', error_message = 'Payment already finalized', processed_at = NOW()
    WHERE id = v_event_id;
    RETURN jsonb_build_object('duplicate', TRUE, 'order_id', v_order.id, 'payment_status', v_order.payment_status);
  END IF;

  -- A verification response and webhook can report the same old failed attempt
  -- under different event keys. Ignore that late duplicate after a retry starts.
  IF NULLIF(p_provider_payment_id, '') IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.payment_webhook_events prior_event
    WHERE prior_event.id <> v_event_id
      AND prior_event.provider_order_id = p_provider_order_id
      AND prior_event.event_type IN (
        'VERIFY_FAILED', 'VERIFY_USER_DROPPED', 'RECONCILE_FAILED', 'RECONCILE_USER_DROPPED',
        'PAYMENT_FAILED_WEBHOOK', 'PAYMENT_USER_DROPPED_WEBHOOK'
      )
      AND prior_event.processing_status IN ('PROCESSED', 'IGNORED')
      AND COALESCE(
        prior_event.raw_payload ->> 'cf_payment_id',
        prior_event.raw_payload #>> '{data,payment,cf_payment_id}'
      ) = p_provider_payment_id
  ) THEN
    UPDATE public.payment_webhook_events
    SET processing_status = 'IGNORED', error_message = 'Failure belongs to an earlier payment attempt', processed_at = NOW()
    WHERE id = v_event_id;
    RETURN jsonb_build_object('duplicate', TRUE, 'order_id', v_order.id, 'payment_status', v_order.payment_status);
  END IF;

  UPDATE public.payments
  SET status = 'FAILED'::public.payment_status,
      provider_payment_id = COALESCE(NULLIF(p_provider_payment_id, ''), provider_payment_id),
      raw_payload = COALESCE(p_raw_payload, '{}'::jsonb)
  WHERE id = v_payment.id;

  IF v_order.status = 'PENDING_PAYMENT'::public.order_status
     AND v_order.payment_status <> 'FAILED'::public.payment_status THEN
    UPDATE public.orders
    SET payment_status = 'FAILED'::public.payment_status
    WHERE id = v_order.id
    RETURNING * INTO v_order;

    INSERT INTO public.notifications (user_id, order_id, type, payload)
    VALUES (v_order.student_id, v_order.id, 'PAYMENT_FAILED', jsonb_build_object('order_number', v_order.order_number));
  ELSE
    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id;
  END IF;

  -- Leave the order in PENDING_PAYMENT and its reservations HELD until retry
  -- or the existing 15-minute reservation expiry releases them.
  UPDATE public.payment_webhook_events
  SET processing_status = 'PROCESSED', processed_at = NOW()
  WHERE id = v_event_id;

  RETURN jsonb_build_object(
    'duplicate', FALSE,
    'order_id', v_order.id,
    'order_status', v_order.status,
    'payment_status', v_order.payment_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_cashfree_payment_failure(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_cashfree_payment_failure(TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.record_cashfree_payment_pending(
  p_provider_order_id TEXT,
  p_provider_payment_id TEXT,
  p_event_key TEXT,
  p_event_type TEXT,
  p_raw_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_id UUID;
  v_payment public.payments;
  v_order public.orders;
BEGIN
  INSERT INTO public.payment_webhook_events (
    provider_event_key, provider_order_id, event_type, signature_valid, raw_payload, processing_status
  )
  VALUES (
    p_event_key, p_provider_order_id, p_event_type, TRUE, COALESCE(p_raw_payload, '{}'::jsonb), 'RECEIVED'
  )
  ON CONFLICT (provider_event_key) DO NOTHING
  RETURNING id INTO v_event_id;

  IF v_event_id IS NULL THEN
    RETURN jsonb_build_object('duplicate', TRUE, 'status', 'IGNORED');
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE provider_order_id = p_provider_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    UPDATE public.payment_webhook_events
    SET processing_status = 'FAILED', error_message = 'Payment not found', processed_at = NOW()
    WHERE id = v_event_id;
    RAISE EXCEPTION 'Payment record not found';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_payment.order_id
  FOR UPDATE;

  IF v_payment.status IN (
    'PAID'::public.payment_status,
    'REFUND_ELIGIBLE'::public.payment_status,
    'REFUND_PENDING'::public.payment_status,
    'REFUNDED'::public.payment_status
  ) THEN
    UPDATE public.payment_webhook_events
    SET processing_status = 'IGNORED', error_message = 'Payment already finalized', processed_at = NOW()
    WHERE id = v_event_id;
    RETURN jsonb_build_object('duplicate', TRUE, 'order_id', v_order.id, 'payment_status', v_order.payment_status);
  END IF;

  UPDATE public.payments
  SET status = 'PENDING'::public.payment_status,
      provider_payment_id = COALESCE(NULLIF(p_provider_payment_id, ''), provider_payment_id),
      raw_payload = COALESCE(p_raw_payload, '{}'::jsonb)
  WHERE id = v_payment.id;

  IF v_order.status = 'PENDING_PAYMENT'::public.order_status
     AND v_order.payment_status NOT IN (
       'PAID'::public.payment_status,
       'REFUND_ELIGIBLE'::public.payment_status,
       'REFUND_PENDING'::public.payment_status,
       'REFUNDED'::public.payment_status
     ) THEN
    UPDATE public.orders
    SET payment_status = 'PENDING'::public.payment_status
    WHERE id = v_order.id
    RETURNING * INTO v_order;
  END IF;

  UPDATE public.payment_webhook_events
  SET processing_status = 'PROCESSED', processed_at = NOW()
  WHERE id = v_event_id;

  RETURN jsonb_build_object(
    'duplicate', FALSE,
    'order_id', v_order.id,
    'order_status', v_order.status,
    'payment_status', v_order.payment_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_cashfree_payment_pending(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_cashfree_payment_pending(TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.begin_cashfree_payment_retry(p_order_id UUID, p_student_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user public.users;
  v_payment public.payments;
  v_order public.orders;
BEGIN
  SELECT * INTO v_user
  FROM public.users
  WHERE id = p_student_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_user.is_active OR v_user.role <> 'STUDENT'::public.user_role THEN
    RAISE EXCEPTION 'Payment retry is unavailable';
  END IF;

  -- Lock payment first to match process_payment_event and avoid lock inversion.
  SELECT * INTO v_payment
  FROM public.payments
  WHERE order_id = p_order_id
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment retry is unavailable';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.student_id <> p_student_id
     OR v_order.status <> 'PENDING_PAYMENT'::public.order_status
     OR v_order.payment_status <> 'FAILED'::public.payment_status
     OR v_payment.status <> 'FAILED'::public.payment_status THEN
    RAISE EXCEPTION 'Payment retry is unavailable';
  END IF;

  IF EXISTS (
       SELECT 1 FROM public.inventory_reservations
       WHERE order_id = v_order.id
         AND (status <> 'HELD'::public.reservation_status OR expires_at <= NOW())
     ) OR EXISTS (
       SELECT 1
       FROM public.order_items oi
       JOIN public.food_items fi ON fi.id = oi.food_item_id
       WHERE oi.order_id = v_order.id
         AND fi.track_inventory = TRUE
         AND NOT EXISTS (
           SELECT 1
           FROM public.inventory_reservations ir
           WHERE ir.order_id = v_order.id
             AND ir.food_item_id = oi.food_item_id
             AND ir.status = 'HELD'::public.reservation_status
             AND ir.expires_at > NOW()
         )
     ) THEN
    RAISE EXCEPTION 'Payment retry reservation has expired';
  END IF;

  UPDATE public.payments
  SET status = 'INITIATED'::public.payment_status,
      provider_payment_id = NULL
  WHERE id = v_payment.id;

  UPDATE public.orders
  SET payment_status = 'INITIATED'::public.payment_status
  WHERE id = v_order.id;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_cashfree_payment_retry(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_cashfree_payment_retry(UUID, UUID) TO service_role;
