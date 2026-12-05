-- Module 5 Migration 0007: Transactional Orders, Inventory Reservations, Payments, Refunds & Summary
-- Target: Supabase PostgreSQL 17
-- State Machine:
--   PENDING_PAYMENT -> NEW (payment verified) -> ACCEPTED -> PREPARING -> READY_FOR_PICKUP -> COMPLETED (Module 6)
--   PENDING_PAYMENT -> CANCELLED
--   NEW / ACCEPTED  -> REJECTED (triggers REFUND_ELIGIBLE + refunds row if PAID)
--   NEW             -> CANCELLED (student cancel before acceptance; triggers refund if PAID)

-- ============================================================================
-- 1. SCHEMA REFINEMENTS (REUSING 0002 TABLES)
-- ============================================================================
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS service_charge_paise INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_paise >= 0),
  ADD COLUMN IF NOT EXISTS customer_name_snapshot TEXT NOT NULL DEFAULT '';

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_total_math_check,
  ADD CONSTRAINT orders_total_math_check
    CHECK (total_paise = subtotal_paise + service_charge_paise);

-- Per-shop daily IST sequence for human-readable order numbers (e.g. ORD-20261203-0001)
CREATE TABLE IF NOT EXISTS public.shop_order_sequences (
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  business_date DATE NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  PRIMARY KEY (shop_id, business_date)
);

ALTER TABLE public.shop_order_sequences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shop_order_sequences FROM PUBLIC, anon, authenticated;

-- Update Kitchen Staff RLS visibility to include ACCEPTED alongside PREPARING and READY_FOR_PICKUP
DROP POLICY IF EXISTS orders_select_scoped ON public.orders;
CREATE POLICY orders_select_scoped ON public.orders
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
    OR (
      status IN ('ACCEPTED'::public.order_status, 'PREPARING'::public.order_status, 'READY_FOR_PICKUP'::public.order_status)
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
          OR public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          OR (
            o.status IN ('ACCEPTED'::public.order_status, 'PREPARING'::public.order_status, 'READY_FOR_PICKUP'::public.order_status)
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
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
          OR public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          OR (
            o.status IN ('ACCEPTED'::public.order_status, 'PREPARING'::public.order_status, 'READY_FOR_PICKUP'::public.order_status)
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
          )
        )
    )
  );

-- ============================================================================
-- 2. RESERVATION EXPIRY CLEANUP (15-MINUTE CHECKOUT HOLD)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.release_expired_reservations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec RECORD;
  v_released_orders UUID[] := ARRAY[]::UUID[];
  v_count INTEGER := 0;
  v_oid UUID;
BEGIN
  FOR v_rec IN
    SELECT ir.id, ir.order_id, ir.food_item_id, ir.quantity
    FROM public.inventory_reservations ir
    WHERE ir.status = 'HELD'::public.reservation_status
      AND ir.expires_at <= NOW()
    ORDER BY ir.food_item_id ASC
    FOR UPDATE OF ir SKIP LOCKED
  LOOP
    UPDATE public.inventory
    SET reserved_quantity = GREATEST(0, reserved_quantity - v_rec.quantity)
    WHERE food_item_id = v_rec.food_item_id;

    UPDATE public.inventory_reservations
    SET status = 'RELEASED'::public.reservation_status
    WHERE id = v_rec.id;

    v_released_orders := array_append(v_released_orders, v_rec.order_id);
    v_count := v_count + 1;
  END LOOP;

  -- Cancel expired unpaid orders whose reservations were released
  FOR v_oid IN SELECT DISTINCT unnest(v_released_orders)
  LOOP
    UPDATE public.orders
    SET status = 'CANCELLED'::public.order_status,
        payment_status = CASE
          WHEN payment_status = 'INITIATED' THEN 'FAILED'::public.payment_status
          ELSE payment_status
        END
    WHERE id = v_oid
      AND status = 'PENDING_PAYMENT'::public.order_status
      AND payment_status IN ('UNPAID'::public.payment_status, 'INITIATED'::public.payment_status, 'FAILED'::public.payment_status);

    IF FOUND THEN
      INSERT INTO public.order_events (order_id, from_status, to_status, note)
      VALUES (v_oid, 'PENDING_PAYMENT'::public.order_status, 'CANCELLED'::public.order_status, 'Checkout reservation expired');
    END IF;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.release_expired_reservations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_expired_reservations() TO service_role;

-- ============================================================================
-- 3. TRANSACTIONAL ORDER CREATION & INVENTORY RESERVATION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_order_with_items(
  p_shop_id UUID,
  p_counter_id UUID DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::jsonb,
  p_special_instructions TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role public.user_role;
  v_customer_name TEXT;
  v_counter_id UUID := p_counter_id;
  v_today_ist DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_seq INTEGER;
  v_order_number TEXT;
  v_order public.orders;
  v_subtotal INTEGER := 0;
  v_service_charge INTEGER := 0;
  v_total INTEGER := 0;
  v_req RECORD;
  v_item RECORD;
  v_avail_stock INTEGER;
  v_expires_at TIMESTAMPTZ := NOW() + INTERVAL '15 minutes';
  v_line_total INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.current_user_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Account is inactive or missing';
  END IF;

  -- Release expired checkout holds first so stale holds never block genuine buyers
  PERFORM public.release_expired_reservations();

  SELECT COALESCE(NULLIF(btrim(full_name), ''), split_part(COALESCE(email, 'Student'), '@', 1))
  INTO v_customer_name
  FROM public.users
  WHERE id = v_uid;

  IF NOT EXISTS (SELECT 1 FROM public.shops WHERE id = p_shop_id AND is_active = TRUE) THEN
    RAISE EXCEPTION 'Shop is not active';
  END IF;

  IF v_counter_id IS NULL THEN
    SELECT id INTO v_counter_id
    FROM public.counters
    WHERE shop_id = p_shop_id AND is_active = TRUE
    ORDER BY created_at ASC
    LIMIT 1;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.counters
      WHERE id = v_counter_id AND shop_id = p_shop_id AND is_active = TRUE
    ) THEN
      RAISE EXCEPTION 'Counter does not belong to this shop or is inactive';
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart cannot be empty';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS elem
    WHERE COALESCE((elem ->> 'quantity')::integer, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Item quantity must be greater than zero';
  END IF;

  -- Generate daily IST order sequence safely
  INSERT INTO public.shop_order_sequences (shop_id, business_date, last_seq)
  VALUES (p_shop_id, v_today_ist, 1)
  ON CONFLICT (shop_id, business_date) DO UPDATE
  SET last_seq = public.shop_order_sequences.last_seq + 1
  RETURNING last_seq INTO v_seq;

  v_order_number := 'ORD-' || to_char(v_today_ist, 'YYYYMMDD') || '-' || lpad(v_seq::text, 4, '0');

  -- Insert preliminary order row first (totals updated after locking & computing DB prices)
  INSERT INTO public.orders (
    order_number, shop_id, counter_id, student_id, customer_name_snapshot,
    status, payment_status, subtotal_paise, service_charge_paise, total_paise, special_instructions
  )
  VALUES (
    v_order_number, p_shop_id, v_counter_id, v_uid, COALESCE(v_customer_name, 'Student'),
    'PENDING_PAYMENT'::public.order_status, 'UNPAID'::public.payment_status,
    0, 0, 0, NULLIF(btrim(COALESCE(p_special_instructions, '')), '')
  )
  RETURNING * INTO v_order;

  -- Aggregate quantities by food_item_id and lock in deterministic UUID order (deadlock-free)
  FOR v_req IN
    SELECT
      (elem ->> 'food_item_id')::uuid AS food_item_id,
      SUM((elem ->> 'quantity')::integer)::integer AS quantity
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem ->> 'food_item_id')::uuid
    ORDER BY (elem ->> 'food_item_id')::uuid ASC
  LOOP
    SELECT
      fi.*,
      inv.stock_quantity,
      inv.reserved_quantity,
      fc.is_active AS category_is_active,
      fc.is_archived AS category_is_archived
    INTO v_item
    FROM public.food_items fi
    LEFT JOIN public.inventory inv ON inv.food_item_id = fi.id
    LEFT JOIN public.food_categories fc ON fc.id = fi.category_id
    WHERE fi.id = v_req.food_item_id
    FOR UPDATE OF fi;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Food item not found: %', v_req.food_item_id;
    END IF;

    IF v_item.shop_id <> p_shop_id THEN
      RAISE EXCEPTION 'All items in an order must belong to the same shop';
    END IF;

    IF v_item.is_archived OR v_item.is_hidden OR NOT v_item.is_available THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE: % is currently unavailable', v_item.name_en;
    END IF;

    IF v_item.category_id IS NOT NULL AND (NOT v_item.category_is_active OR v_item.category_is_archived) THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE: category for % is inactive', v_item.name_en;
    END IF;

    IF v_item.track_inventory THEN
      -- Lock inventory row explicitly
      PERFORM 1 FROM public.inventory WHERE food_item_id = v_item.id FOR UPDATE;
      SELECT (stock_quantity - reserved_quantity) INTO v_avail_stock
      FROM public.inventory
      WHERE food_item_id = v_item.id;

      IF COALESCE(v_avail_stock, 0) < v_req.quantity THEN
        RAISE EXCEPTION 'INSUFFICIENT_STOCK: insufficient stock for %', v_item.name_en;
      END IF;

      UPDATE public.inventory
      SET reserved_quantity = reserved_quantity + v_req.quantity
      WHERE food_item_id = v_item.id;

      INSERT INTO public.inventory_reservations (order_id, food_item_id, quantity, status, expires_at)
      VALUES (v_order.id, v_item.id, v_req.quantity, 'HELD'::public.reservation_status, v_expires_at);
    END IF;

    v_line_total := v_item.price_paise * v_req.quantity;
    v_subtotal := v_subtotal + v_line_total;

    INSERT INTO public.order_items (
      order_id, food_item_id, name_snapshot_en, name_snapshot_hi,
      unit_price_paise, quantity, line_total_paise
    )
    VALUES (
      v_order.id, v_item.id, v_item.name_en, v_item.name_hi,
      v_item.price_paise, v_req.quantity, v_line_total
    );
  END LOOP;

  v_total := v_subtotal + v_service_charge;

  UPDATE public.orders
  SET subtotal_paise = v_subtotal,
      service_charge_paise = v_service_charge,
      total_paise = v_total
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, NULL, 'PENDING_PAYMENT'::public.order_status, v_uid, v_role, 'Order created');

  RETURN jsonb_build_object(
    'order', to_jsonb(v_order),
    'reservation_expires_at', v_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_items(UUID, UUID, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order_with_items(UUID, UUID, JSONB, TEXT) TO authenticated;

-- ============================================================================
-- 4. STUDENT CANCELLATION & PAYMENT / REFUND WEBHOOK PROCESSORS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.cancel_order_by_student(
  p_order_id UUID,
  p_reason TEXT DEFAULT 'Cancelled by student'
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_order public.orders;
  v_prev_status public.order_status;
  v_res RECORD;
  v_payment public.payments;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.student_id <> v_uid THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order.status NOT IN ('PENDING_PAYMENT'::public.order_status, 'NEW'::public.order_status) THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: order can no longer be cancelled after acceptance';
  END IF;

  v_prev_status := v_order.status;

  -- Release held or committed inventory
  FOR v_res IN
    SELECT * FROM public.inventory_reservations
    WHERE order_id = p_order_id
      AND status IN ('HELD'::public.reservation_status, 'COMMITTED'::public.reservation_status)
    FOR UPDATE
  LOOP
    IF v_res.status = 'HELD' THEN
      UPDATE public.inventory
      SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity)
      WHERE food_item_id = v_res.food_item_id;
    ELSE
      UPDATE public.inventory
      SET stock_quantity = stock_quantity + v_res.quantity
      WHERE food_item_id = v_res.food_item_id;
    END IF;

    UPDATE public.inventory_reservations
    SET status = 'RELEASED'::public.reservation_status
    WHERE id = v_res.id;
  END LOOP;

  IF v_order.payment_status = 'PAID'::public.payment_status THEN
    SELECT * INTO v_payment
    FROM public.payments
    WHERE order_id = v_order.id AND status = 'PAID'::public.payment_status
    ORDER BY created_at DESC
    LIMIT 1;

    UPDATE public.orders
    SET status = 'CANCELLED'::public.order_status,
        payment_status = 'REFUND_ELIGIBLE'::public.payment_status
    WHERE id = v_order.id
    RETURNING * INTO v_order;

    IF FOUND AND v_payment.id IS NOT NULL THEN
      INSERT INTO public.refunds (
        payment_id, order_id, refund_idempotency_key, amount_paise, reason, status, initiated_by
      )
      VALUES (
        v_payment.id, v_order.id, 'refund_' || v_payment.id::text, v_payment.amount_paise,
        COALESCE(NULLIF(btrim(p_reason), ''), 'Cancelled by student'),
        'PENDING_INITIATION'::public.refund_status, v_uid
      )
      ON CONFLICT (refund_idempotency_key) DO NOTHING;
    END IF;
  ELSE
    UPDATE public.orders
    SET status = 'CANCELLED'::public.order_status
    WHERE id = v_order.id
    RETURNING * INTO v_order;
  END IF;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, v_prev_status, 'CANCELLED'::public.order_status, v_uid, 'STUDENT'::public.user_role, p_reason);

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_order_by_student(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_order_by_student(UUID, TEXT) TO authenticated;

-- Authoritative server-only processor called by cashfree-webhook & cashfree-verify Edge Functions
CREATE OR REPLACE FUNCTION public.process_payment_event(
  p_provider_order_id TEXT,
  p_provider_payment_id TEXT,
  p_event_key TEXT,
  p_event_type TEXT,
  p_payment_outcome TEXT, -- 'SUCCESS' | 'FAILED' | 'PENDING'
  p_amount_paise INTEGER,
  p_currency TEXT,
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
  v_res RECORD;
  v_staff RECORD;
BEGIN
  -- 1. Idempotency guard on webhook / verification event key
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
    SET processing_status = 'FAILED', error_message = 'Payment record not found', processed_at = NOW()
    WHERE id = v_event_id;
    RAISE EXCEPTION 'Payment not found for provider_order_id %', p_provider_order_id;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_payment.order_id
  FOR UPDATE;

  -- Ignore duplicate success if already paid or refunded
  IF v_payment.status IN ('PAID'::public.payment_status, 'REFUND_ELIGIBLE'::public.payment_status, 'REFUND_PENDING'::public.payment_status, 'REFUNDED'::public.payment_status) THEN
    UPDATE public.payment_webhook_events
    SET processing_status = 'IGNORED', error_message = 'Payment already finalized', processed_at = NOW()
    WHERE id = v_event_id;
    RETURN jsonb_build_object('duplicate', TRUE, 'order_id', v_order.id, 'order_status', v_order.status);
  END IF;

  IF p_payment_outcome = 'SUCCESS' THEN
    -- Strict amount & currency validation before marking paid
    IF upper(COALESCE(p_currency, '')) <> 'INR' OR p_amount_paise IS DISTINCT FROM v_payment.amount_paise THEN
      UPDATE public.payment_webhook_events
      SET processing_status = 'FAILED',
          error_message = format('Amount/currency mismatch: got %s %s, expected %s INR', p_amount_paise, p_currency, v_payment.amount_paise),
          processed_at = NOW()
      WHERE id = v_event_id;

      INSERT INTO public.audit_logs (action, entity_type, entity_id, metadata)
      VALUES (
        'PAYMENT_AMOUNT_MISMATCH', 'payment', v_payment.id,
        jsonb_build_object('expected_paise', v_payment.amount_paise, 'received_paise', p_amount_paise, 'currency', p_currency)
      );

      RAISE EXCEPTION 'Payment amount or currency mismatch';
    END IF;

    UPDATE public.payments
    SET status = 'PAID'::public.payment_status,
        provider_payment_id = COALESCE(NULLIF(p_provider_payment_id, ''), provider_payment_id),
        raw_payload = p_raw_payload,
        verified_at = NOW()
    WHERE id = v_payment.id;

    IF v_order.status = 'PENDING_PAYMENT'::public.order_status THEN
      -- Commit held reservations -> deduct physical stock
      FOR v_res IN
        SELECT * FROM public.inventory_reservations
        WHERE order_id = v_order.id AND status = 'HELD'::public.reservation_status
        FOR UPDATE
      LOOP
        UPDATE public.inventory
        SET stock_quantity = stock_quantity - v_res.quantity,
            reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity)
        WHERE food_item_id = v_res.food_item_id;

        UPDATE public.inventory_reservations
        SET status = 'COMMITTED'::public.reservation_status
        WHERE id = v_res.id;
      END LOOP;

      UPDATE public.orders
      SET status = 'NEW'::public.order_status,
          payment_status = 'PAID'::public.payment_status
      WHERE id = v_order.id
      RETURNING * INTO v_order;

      INSERT INTO public.order_events (order_id, from_status, to_status, note)
      VALUES (v_order.id, 'PENDING_PAYMENT'::public.order_status, 'NEW'::public.order_status, 'Cashfree payment verified');

      -- Notify student & authorised shopkeepers
      INSERT INTO public.notifications (user_id, order_id, type, payload)
      VALUES (v_order.student_id, v_order.id, 'ORDER_PLACED', jsonb_build_object('order_number', v_order.order_number));

      FOR v_staff IN
        SELECT user_id FROM public.shop_staff
        WHERE shop_id = v_order.shop_id AND staff_role = 'SHOPKEEPER'::public.user_role AND is_authorized = TRUE
      LOOP
        INSERT INTO public.notifications (user_id, order_id, type, payload)
        VALUES (v_staff.user_id, v_order.id, 'NEW_SHOP_ORDER', jsonb_build_object('order_number', v_order.order_number));
      END LOOP;
    ELSE
      -- Delayed payment success after expiry/cancellation: NEVER resurrect order; trigger refund eligibility
      UPDATE public.orders
      SET payment_status = 'REFUND_ELIGIBLE'::public.payment_status
      WHERE id = v_order.id
      RETURNING * INTO v_order;

      INSERT INTO public.refunds (
        payment_id, order_id, refund_idempotency_key, amount_paise, reason, status
      )
      VALUES (
        v_payment.id, v_order.id, 'refund_' || v_payment.id::text, v_payment.amount_paise,
        'Delayed payment received after order cancellation/expiry',
        'PENDING_INITIATION'::public.refund_status
      )
      ON CONFLICT (refund_idempotency_key) DO NOTHING;

      INSERT INTO public.notifications (user_id, order_id, type, payload)
      VALUES (v_order.student_id, v_order.id, 'DELAYED_PAYMENT_REFUND', jsonb_build_object('order_number', v_order.order_number));

      INSERT INTO public.audit_logs (action, entity_type, entity_id, metadata)
      VALUES (
        'DELAYED_PAYMENT_FLAGGED_FOR_REFUND', 'order', v_order.id,
        jsonb_build_object('payment_id', v_payment.id, 'order_status', v_order.status)
      );
    END IF;

  ELSIF p_payment_outcome = 'FAILED' THEN
    UPDATE public.payments
    SET status = 'FAILED'::public.payment_status,
        provider_payment_id = COALESCE(NULLIF(p_provider_payment_id, ''), provider_payment_id),
        raw_payload = p_raw_payload
    WHERE id = v_payment.id;

    -- Release any held reservations
    FOR v_res IN
      SELECT * FROM public.inventory_reservations
      WHERE order_id = v_order.id AND status = 'HELD'::public.reservation_status
      FOR UPDATE
    LOOP
      UPDATE public.inventory
      SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity)
      WHERE food_item_id = v_res.food_item_id;

      UPDATE public.inventory_reservations
      SET status = 'RELEASED'::public.reservation_status
      WHERE id = v_res.id;
    END LOOP;

    IF v_order.status = 'PENDING_PAYMENT'::public.order_status THEN
      UPDATE public.orders
      SET status = 'CANCELLED'::public.order_status,
          payment_status = 'FAILED'::public.payment_status
      WHERE id = v_order.id
      RETURNING * INTO v_order;

      INSERT INTO public.order_events (order_id, from_status, to_status, note)
      VALUES (v_order.id, 'PENDING_PAYMENT'::public.order_status, 'CANCELLED'::public.order_status, 'Payment failed');

      INSERT INTO public.notifications (user_id, order_id, type, payload)
      VALUES (v_order.student_id, v_order.id, 'PAYMENT_FAILED', jsonb_build_object('order_number', v_order.order_number));
    END IF;

  ELSE
    -- PENDING
    UPDATE public.payments
    SET status = 'PENDING'::public.payment_status,
        raw_payload = p_raw_payload
    WHERE id = v_payment.id;

    IF v_order.payment_status IN ('UNPAID'::public.payment_status, 'INITIATED'::public.payment_status) THEN
      UPDATE public.orders
      SET payment_status = 'PENDING'::public.payment_status
      WHERE id = v_order.id
      RETURNING * INTO v_order;
    END IF;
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

REVOKE ALL ON FUNCTION public.process_payment_event(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_payment_event(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, JSONB) TO service_role;

-- Authoritative server-only refund status processor
CREATE OR REPLACE FUNCTION public.process_refund_event(
  p_refund_idempotency_key TEXT,
  p_provider_refund_id TEXT,
  p_refund_status public.refund_status,
  p_raw_payload JSONB
)
RETURNS public.refunds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_refund public.refunds;
BEGIN
  SELECT * INTO v_refund
  FROM public.refunds
  WHERE refund_idempotency_key = p_refund_idempotency_key
     OR (p_provider_refund_id IS NOT NULL AND provider_refund_id = p_provider_refund_id)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Refund record not found';
  END IF;

  -- Do not regress an already SUCCESS refund
  IF v_refund.status = 'SUCCESS'::public.refund_status THEN
    RETURN v_refund;
  END IF;

  UPDATE public.refunds
  SET status = p_refund_status,
      provider_refund_id = COALESCE(NULLIF(p_provider_refund_id, ''), provider_refund_id),
      raw_payload = COALESCE(p_raw_payload, raw_payload),
      settled_at = CASE WHEN p_refund_status = 'SUCCESS'::public.refund_status THEN NOW() ELSE settled_at END
  WHERE id = v_refund.id
  RETURNING * INTO v_refund;

  IF p_refund_status = 'SUCCESS'::public.refund_status THEN
    UPDATE public.payments SET status = 'REFUNDED'::public.payment_status WHERE id = v_refund.payment_id;
    UPDATE public.orders SET payment_status = 'REFUNDED'::public.payment_status WHERE id = v_refund.order_id;
  ELSIF p_refund_status = 'PROCESSING'::public.refund_status THEN
    UPDATE public.payments SET status = 'REFUND_PENDING'::public.payment_status WHERE id = v_refund.payment_id;
    UPDATE public.orders SET payment_status = 'REFUND_PENDING'::public.payment_status WHERE id = v_refund.order_id;
  END IF;

  RETURN v_refund;
END;
$$;

REVOKE ALL ON FUNCTION public.process_refund_event(TEXT, TEXT, public.refund_status, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_refund_event(TEXT, TEXT, public.refund_status, JSONB) TO service_role;

-- ============================================================================
-- 5. SHOPKEEPER / KITCHEN STATE MACHINE RPCs (NO QR ISSUANCE YET — MODULE 6)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.accept_order(p_order_id UUID)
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
    OR public.is_authorized_shop_staff(v_order.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: only an authorised shopkeeper can accept orders';
  END IF;

  IF v_order.status <> 'NEW'::public.order_status OR v_order.payment_status <> 'PAID'::public.payment_status THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: only paid NEW orders can be accepted';
  END IF;

  UPDATE public.orders
  SET status = 'ACCEPTED'::public.order_status
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, 'NEW'::public.order_status, 'ACCEPTED'::public.order_status, v_uid, public.current_user_role(), 'Order accepted');

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'ORDER_ACCEPTED', jsonb_build_object('order_number', v_order.order_number));

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_order(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_order(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_order(p_order_id UUID, p_reason TEXT)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_reason TEXT := btrim(COALESCE(p_reason, ''));
  v_order public.orders;
  v_prev_status public.order_status;
  v_res RECORD;
  v_payment public.payments;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF length(v_clean_reason) < 2 THEN
    RAISE EXCEPTION 'A rejection reason is required';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(v_order.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  ) THEN
    RAISE EXCEPTION 'Forbidden: only an authorised shopkeeper can reject orders';
  END IF;

  IF v_order.status NOT IN ('NEW'::public.order_status, 'ACCEPTED'::public.order_status) THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: cannot reject order in status %', v_order.status;
  END IF;

  v_prev_status := v_order.status;

  -- Restore committed tracked stock if rejected before cooking starts
  FOR v_res IN
    SELECT * FROM public.inventory_reservations
    WHERE order_id = p_order_id AND status = 'COMMITTED'::public.reservation_status
    FOR UPDATE
  LOOP
    UPDATE public.inventory
    SET stock_quantity = stock_quantity + v_res.quantity
    WHERE food_item_id = v_res.food_item_id;

    UPDATE public.inventory_reservations
    SET status = 'RELEASED'::public.reservation_status
    WHERE id = v_res.id;
  END LOOP;

  IF v_order.payment_status = 'PAID'::public.payment_status THEN
    SELECT * INTO v_payment
    FROM public.payments
    WHERE order_id = v_order.id AND status = 'PAID'::public.payment_status
    ORDER BY created_at DESC
    LIMIT 1;

    UPDATE public.orders
    SET status = 'REJECTED'::public.order_status,
        payment_status = 'REFUND_ELIGIBLE'::public.payment_status,
        rejection_reason = v_clean_reason
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    IF v_payment.id IS NOT NULL THEN
      INSERT INTO public.refunds (
        payment_id, order_id, refund_idempotency_key, amount_paise, reason, status, initiated_by
      )
      VALUES (
        v_payment.id, v_order.id, 'refund_' || v_payment.id::text, v_payment.amount_paise,
        v_clean_reason, 'PENDING_INITIATION'::public.refund_status, v_uid
      )
      ON CONFLICT (refund_idempotency_key) DO NOTHING;
    END IF;
  ELSE
    UPDATE public.orders
    SET status = 'REJECTED'::public.order_status,
        rejection_reason = v_clean_reason
    WHERE id = p_order_id
    RETURNING * INTO v_order;
  END IF;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, v_prev_status, 'REJECTED'::public.order_status, v_uid, public.current_user_role(), v_clean_reason);

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (
    v_order.student_id, v_order.id, 'ORDER_REJECTED',
    jsonb_build_object('order_number', v_order.order_number, 'reason', v_clean_reason)
  );

  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid, public.current_user_role(), 'ORDER_REJECTED', 'order', v_order.id,
    jsonb_build_object('shop_id', v_order.shop_id, 'reason', v_clean_reason)
  );

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_order(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_order(UUID, TEXT) TO authenticated;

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

CREATE OR REPLACE FUNCTION public.mark_order_ready(p_order_id UUID)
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

  IF v_order.status <> 'PREPARING'::public.order_status THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: only PREPARING orders can be marked ready';
  END IF;

  UPDATE public.orders
  SET status = 'READY_FOR_PICKUP'::public.order_status
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (v_order.id, 'PREPARING'::public.order_status, 'READY_FOR_PICKUP'::public.order_status, v_uid, public.current_user_role(), 'Ready for pickup');

  INSERT INTO public.notifications (user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'ORDER_READY', jsonb_build_object('order_number', v_order.order_number));

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_order_ready(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_order_ready(UUID) TO authenticated;

-- ============================================================================
-- 6. SHOPKEEPER DAILY SUMMARY (ASIA/KOLKATA BUSINESS DATES)
-- ============================================================================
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
  v_pending_payment_orders INTEGER := 0;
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
    COUNT(*) FILTER (WHERE status <> 'PENDING_PAYMENT'::public.order_status OR payment_status <> 'UNPAID'::public.payment_status),
    COUNT(*) FILTER (WHERE status = 'COMPLETED'::public.order_status),
    COUNT(*) FILTER (WHERE status IN ('REJECTED'::public.order_status, 'CANCELLED'::public.order_status)),
    COUNT(*) FILTER (WHERE payment_status IN ('INITIATED'::public.payment_status, 'PENDING'::public.payment_status)),
    COALESCE(SUM(total_paise) FILTER (
      WHERE payment_status IN ('PAID'::public.payment_status, 'REFUND_ELIGIBLE'::public.payment_status, 'REFUND_PENDING'::public.payment_status, 'REFUNDED'::public.payment_status)
    ), 0)
  INTO
    v_total_orders,
    v_completed_orders,
    v_rejected_cancelled_orders,
    v_pending_payment_orders,
    v_gross_paise
  FROM public.orders
  WHERE shop_id = p_shop_id
    AND placed_at >= v_start_utc
    AND placed_at < v_end_utc;

  SELECT
    COALESCE(SUM(r.amount_paise) FILTER (WHERE r.status = 'SUCCESS'::public.refund_status), 0),
    COALESCE(SUM(r.amount_paise) FILTER (WHERE r.status IN ('PENDING_INITIATION'::public.refund_status, 'PROCESSING'::public.refund_status)), 0)
  INTO v_refunded_paise, v_refund_pending_paise
  FROM public.refunds r
  INNER JOIN public.orders o ON o.id = r.order_id
  WHERE o.shop_id = p_shop_id
    AND o.placed_at >= v_start_utc
    AND o.placed_at < v_end_utc;

  RETURN jsonb_build_object(
    'business_date', v_target_date,
    'timezone', 'Asia/Kolkata',
    'total_orders', v_total_orders,
    'completed_orders', v_completed_orders,
    'rejected_cancelled_orders', v_rejected_cancelled_orders,
    'pending_payment_orders', v_pending_payment_orders,
    'gross_order_value_paise', v_gross_paise,
    'refund_amount_paise', v_refunded_paise,
    'refund_pending_paise', v_refund_pending_paise,
    'net_collected_paise', GREATEST(0, v_gross_paise - v_refunded_paise)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_daily_summary(UUID, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_summary(UUID, DATE) TO authenticated;

-- ============================================================================
-- 7. ENABLE REALTIME FOR ORDERS, PAYMENTS, REFUNDS & NOTIFICATIONS
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.payments;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.refunds;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;
