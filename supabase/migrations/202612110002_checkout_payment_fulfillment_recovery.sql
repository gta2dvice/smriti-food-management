-- Recover stale checkouts only after the trusted Cashfree integration has
-- confirmed that the provider order is terminal and has no unresolved attempts.
-- Successful payments either commit a complete allocation or enter the existing
-- auditable refund workflow. Browser roles cannot call these service RPCs.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS checkout_expires_at TIMESTAMPTZ;

ALTER TABLE public.orders
  ALTER COLUMN checkout_expires_at SET DEFAULT (NOW() + INTERVAL '15 minutes');

UPDATE public.orders o
SET checkout_expires_at = COALESCE(
  (SELECT MAX(ir.expires_at) FROM public.inventory_reservations ir WHERE ir.order_id = o.id),
  o.placed_at + INTERVAL '15 minutes'
)
WHERE o.checkout_expires_at IS NULL AND o.status = 'PENDING_PAYMENT'::public.order_status;

ALTER TABLE public.refunds
  ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.refund_provider_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_id UUID NOT NULL REFERENCES public.refunds(id) ON DELETE CASCADE,
  attempt_number SMALLINT NOT NULL CHECK (attempt_number > 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  provider_refund_id TEXT UNIQUE,
  status public.refund_status NOT NULL,
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (refund_id, attempt_number)
);
ALTER TABLE public.refund_provider_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.refund_provider_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.refund_provider_attempts TO service_role;

INSERT INTO public.refund_provider_attempts(
  refund_id, attempt_number, idempotency_key, provider_refund_id, status, raw_payload
)
SELECT r.id, 1, r.refund_idempotency_key, r.provider_refund_id, r.status, r.raw_payload
FROM public.refunds r
WHERE NOT EXISTS (SELECT 1 FROM public.refund_provider_attempts a WHERE a.refund_id = r.id);

-- Expiry cleanup may release only orders that are already outside the active
-- checkout state. Cashfree orders in any live state remain recoverable.
CREATE OR REPLACE FUNCTION public.release_expired_reservations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec RECORD;
  v_count INTEGER := 0;
BEGIN
  FOR v_rec IN
    SELECT ir.id, ir.order_id, ir.food_item_id, ir.quantity
    FROM public.inventory_reservations ir
    JOIN public.orders o ON o.id = ir.order_id
    WHERE ir.status = 'HELD'::public.reservation_status
      AND ir.expires_at <= NOW()
      AND o.status <> 'PENDING_PAYMENT'::public.order_status
    ORDER BY ir.food_item_id, ir.order_id
    FOR UPDATE OF ir SKIP LOCKED
  LOOP
    PERFORM 1 FROM public.inventory WHERE food_item_id = v_rec.food_item_id FOR UPDATE;
    UPDATE public.inventory
    SET reserved_quantity = GREATEST(0, reserved_quantity - v_rec.quantity), updated_at = NOW()
    WHERE food_item_id = v_rec.food_item_id;
    UPDATE public.inventory_reservations
    SET status = 'RELEASED'::public.reservation_status, updated_at = NOW()
    WHERE id = v_rec.id AND status = 'HELD'::public.reservation_status;
    IF FOUND THEN v_count := v_count + 1; END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.release_expired_reservations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_expired_reservations() TO service_role;

-- Prevent a student-side cancellation from freeing a paid provider order's
-- checkout slot. Trusted payment/finalization functions set this transaction
-- local marker only after provider verification.
CREATE OR REPLACE FUNCTION public.guard_provider_backed_checkout_cancellation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'PENDING_PAYMENT'::public.order_status
     AND NEW.status = 'CANCELLED'::public.order_status
     AND EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = OLD.id)
     AND current_setting('smriti.provider_checkout_resolution', TRUE) IS DISTINCT FROM OLD.id::text THEN
    RAISE EXCEPTION 'Payment status must be verified before cancelling this checkout';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_provider_backed_checkout_cancellation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_provider_backed_checkout_cancellation ON public.orders;
CREATE TRIGGER trg_guard_provider_backed_checkout_cancellation
BEFORE UPDATE OF status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.guard_provider_backed_checkout_cancellation();

-- Validate every tracked allocation and reacquire previously released holds in
-- one subtransaction. Returning false rolls back partial reacquisition.
CREATE OR REPLACE FUNCTION public.ensure_order_inventory_allocations(
  p_order_id UUID,
  p_extend_until TIMESTAMPTZ DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_req RECORD;
  v_item public.food_items;
  v_inventory public.inventory;
  v_res public.inventory_reservations;
  v_sale public.surplus_offer_sales;
  v_offer public.surplus_offers;
  v_has_res BOOLEAN;
  v_has_sale BOOLEAN;
  v_regular_quantity INTEGER;
  v_additional_quantity INTEGER;
BEGIN
  BEGIN
    FOR v_req IN
      SELECT oi.food_item_id, SUM(oi.quantity)::INTEGER AS quantity
      FROM public.order_items oi
      WHERE oi.order_id = p_order_id
      GROUP BY oi.food_item_id
      ORDER BY oi.food_item_id
    LOOP
      SELECT * INTO v_item
      FROM public.food_items
      WHERE id = v_req.food_item_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
      END IF;

      SELECT * INTO v_inventory
      FROM public.inventory
      WHERE food_item_id = v_req.food_item_id
      FOR UPDATE;

      SELECT * INTO v_res
      FROM public.inventory_reservations
      WHERE order_id = p_order_id AND food_item_id = v_req.food_item_id
      FOR UPDATE;
      v_has_res := FOUND;

      SELECT * INTO v_sale
      FROM public.surplus_offer_sales
      WHERE order_id = p_order_id AND food_item_id = v_req.food_item_id
      FOR UPDATE;
      v_has_sale := FOUND;

      IF NOT v_item.track_inventory AND NOT v_has_res AND NOT v_has_sale THEN
        CONTINUE;
      END IF;
      IF v_inventory.food_item_id IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
      END IF;

      IF v_has_sale AND v_sale.status = 'PAID' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
      END IF;

      IF v_has_sale AND v_sale.status = 'RESERVED' THEN
        -- A reserved SaveFood sale must still have its exact aggregate hold.
        IF NOT v_has_res OR v_res.status <> 'HELD'
           OR v_res.quantity <> v_req.quantity
           OR v_inventory.reserved_quantity < v_req.quantity THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
        END IF;
        IF p_extend_until IS NOT NULL THEN
          UPDATE public.inventory_reservations
          SET expires_at = p_extend_until, updated_at = NOW()
          WHERE id = v_res.id;
        END IF;
        CONTINUE;
      END IF;

      IF v_has_sale AND v_sale.status <> 'RELEASED' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
      END IF;

      IF v_has_sale THEN
        SELECT * INTO v_offer
        FROM public.surplus_offers
        WHERE id = v_sale.offer_id
        FOR UPDATE;
        IF NOT FOUND OR v_offer.status <> 'ACTIVE'
           OR v_offer.collection_deadline <= NOW()
           OR v_offer.remaining_quantity < v_sale.quantity THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
        END IF;
        IF v_has_res AND v_res.status = 'HELD' THEN
          -- A released sale and a live reservation cannot both represent the
          -- same allocation; require operator review instead of guessing.
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
        END IF;
        v_additional_quantity := v_req.quantity;
        IF v_inventory.stock_quantity - v_inventory.reserved_quantity + v_sale.quantity < v_additional_quantity THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
        END IF;
        -- Move the offer allocation back into this order, then reserve the full
        -- order line. The net inventory hold is regular quantity plus the
        -- restored SaveFood quantity, without double-counting the offer.
        UPDATE public.surplus_offers
        SET remaining_quantity = remaining_quantity - v_sale.quantity,
            checkout_reserved_quantity = checkout_reserved_quantity + v_sale.quantity,
            updated_at = NOW()
        WHERE id = v_offer.id;
        UPDATE public.inventory
        SET reserved_quantity = reserved_quantity - v_sale.quantity, updated_at = NOW()
        WHERE food_item_id = v_req.food_item_id
          AND reserved_quantity >= v_sale.quantity;
        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
        END IF;
        UPDATE public.inventory
        SET reserved_quantity = reserved_quantity + v_req.quantity, updated_at = NOW()
        WHERE food_item_id = v_req.food_item_id;
        IF v_has_res THEN
          UPDATE public.inventory_reservations
          SET quantity = v_req.quantity,
              status = 'HELD'::public.reservation_status,
              expires_at = COALESCE(p_extend_until, NOW() + INTERVAL '15 minutes'),
              updated_at = NOW()
          WHERE id = v_res.id;
        ELSE
          INSERT INTO public.inventory_reservations(order_id, food_item_id, quantity, status, expires_at)
          VALUES (p_order_id, v_req.food_item_id, v_req.quantity, 'HELD'::public.reservation_status,
                  COALESCE(p_extend_until, NOW() + INTERVAL '15 minutes'));
        END IF;
        UPDATE public.surplus_offer_sales
        SET status = 'RESERVED', paid_at = NULL
        WHERE id = v_sale.id;
        CONTINUE;
      END IF;

      IF v_has_res AND v_res.status = 'COMMITTED' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
      END IF;
      IF v_has_res AND v_res.status = 'HELD' THEN
        IF v_res.quantity > v_req.quantity
           OR v_inventory.reserved_quantity < v_res.quantity THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
        END IF;
        v_additional_quantity := v_req.quantity - v_res.quantity;
      ELSE
        v_additional_quantity := v_req.quantity;
      END IF;

      IF v_inventory.stock_quantity - v_inventory.reserved_quantity < v_additional_quantity THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ALLOCATION_UNAVAILABLE';
      END IF;
      IF v_additional_quantity > 0 THEN
        UPDATE public.inventory
        SET reserved_quantity = reserved_quantity + v_additional_quantity, updated_at = NOW()
        WHERE food_item_id = v_req.food_item_id;
      END IF;
      IF v_has_res THEN
        UPDATE public.inventory_reservations
        SET quantity = v_req.quantity,
            status = 'HELD'::public.reservation_status,
            expires_at = COALESCE(p_extend_until, v_res.expires_at),
            updated_at = NOW()
        WHERE id = v_res.id;
      ELSE
        INSERT INTO public.inventory_reservations(order_id, food_item_id, quantity, status, expires_at)
        VALUES (p_order_id, v_req.food_item_id, v_req.quantity, 'HELD'::public.reservation_status,
                COALESCE(p_extend_until, NOW() + INTERVAL '15 minutes'));
      END IF;
    END LOOP;
    RETURN TRUE;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    RETURN FALSE;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_order_inventory_allocations(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_order_inventory_allocations(UUID, TIMESTAMPTZ) TO service_role;

-- Retry/resume is permitted only after Edge Functions have checked that all
-- provider attempts are terminal failures or absent on an ACTIVE Cashfree order.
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
  v_expiry TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id = p_student_id FOR SHARE;
  IF NOT FOUND OR NOT v_user.is_active OR v_user.role <> 'STUDENT'::public.user_role THEN
    RAISE EXCEPTION 'Payment retry is unavailable';
  END IF;

  SELECT * INTO v_payment FROM public.payments
  WHERE order_id = p_order_id ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment retry is unavailable'; END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.student_id <> p_student_id
     OR v_order.status <> 'PENDING_PAYMENT'::public.order_status
     OR v_order.payment_status NOT IN ('UNPAID'::public.payment_status, 'FAILED'::public.payment_status, 'INITIATED'::public.payment_status)
     OR v_payment.status NOT IN ('FAILED'::public.payment_status, 'INITIATED'::public.payment_status)
     OR v_payment.currency <> 'INR' OR v_payment.amount_paise <> v_order.total_paise THEN
    RAISE EXCEPTION 'Payment retry is unavailable';
  END IF;

  -- Reopen only within the original Cashfree checkout window. Extending a
  -- local stock hold cannot extend the already-created provider session.
  v_expiry := v_order.checkout_expires_at;
  IF v_expiry IS NULL OR v_expiry <= NOW() THEN
    RAISE EXCEPTION 'Checkout has expired';
  END IF;

  IF NOT public.ensure_order_inventory_allocations(v_order.id, v_expiry) THEN
    RAISE EXCEPTION 'Checkout inventory is no longer available';
  END IF;

  UPDATE public.payments
  SET status = 'INITIATED'::public.payment_status, provider_payment_id = NULL, updated_at = NOW()
  WHERE id = v_payment.id;
  UPDATE public.orders
  SET payment_status = 'INITIATED'::public.payment_status,
      updated_at = NOW()
  WHERE id = v_order.id;
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_cashfree_payment_retry(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_cashfree_payment_retry(UUID, UUID) TO service_role;

-- Finalize only explicit provider-terminal evidence. Pending, unknown, or
-- successful attempts keep the unique active-checkout slot occupied.
CREATE OR REPLACE FUNCTION public.finalize_expired_cashfree_checkout(
  p_order_id UUID,
  p_provider_order_id TEXT,
  p_provider_order_status TEXT,
  p_provider_attempts JSONB,
  p_evidence JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.payments;
  v_order public.orders;
  v_res RECORD;
  v_attempt JSONB;
BEGIN
  IF upper(COALESCE(p_provider_order_status, '')) NOT IN ('EXPIRED', 'TERMINATED')
     OR jsonb_typeof(COALESCE(p_provider_attempts, 'null'::jsonb)) <> 'array' THEN
    RETURN jsonb_build_object('finalized', FALSE, 'reason', 'provider_state_unresolved');
  END IF;
  FOR v_attempt IN SELECT value FROM jsonb_array_elements(p_provider_attempts)
  LOOP
    IF upper(COALESCE(v_attempt ->> 'payment_status', '')) NOT IN
       ('FAILED', 'USER_DROPPED', 'NOT_ATTEMPTED', 'VOID', 'CANCELLED') THEN
      RETURN jsonb_build_object('finalized', FALSE, 'reason', 'payment_attempt_unresolved');
    END IF;
  END LOOP;

  SELECT * INTO v_payment FROM public.payments
  WHERE order_id = p_order_id ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_payment.provider_order_id <> p_provider_order_id THEN
    RETURN jsonb_build_object('finalized', FALSE, 'reason', 'provider_order_mismatch');
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.id <> v_payment.order_id THEN
    RETURN jsonb_build_object('finalized', FALSE, 'reason', 'order_mismatch');
  END IF;
  IF v_order.status <> 'PENDING_PAYMENT'::public.order_status THEN
    RETURN jsonb_build_object('finalized', TRUE, 'duplicate', TRUE, 'order_status', v_order.status);
  END IF;
  IF v_payment.status IN ('PAID'::public.payment_status, 'REFUND_ELIGIBLE'::public.payment_status,
                          'REFUND_PENDING'::public.payment_status, 'REFUNDED'::public.payment_status)
     OR EXISTS (
       SELECT 1 FROM public.payment_webhook_events e
       WHERE e.provider_order_id = p_provider_order_id
         AND e.event_type IN ('PAYMENT_SUCCESS_WEBHOOK', 'VERIFY_SUCCESS', 'RECONCILE_SUCCESS',
                              'INITIATE_VERIFY_SUCCESS', 'RETRY_VERIFY_SUCCESS')
         AND e.processing_status IN ('PROCESSED', 'RECEIVED')
     ) THEN
    RETURN jsonb_build_object('finalized', FALSE, 'reason', 'successful_payment_requires_verification');
  END IF;

  PERFORM set_config('smriti.provider_checkout_resolution', v_order.id::text, TRUE);
  UPDATE public.payments
  SET status = 'FAILED'::public.payment_status, raw_payload = COALESCE(p_evidence, raw_payload), updated_at = NOW()
  WHERE id = v_payment.id;
  UPDATE public.orders
  SET status = 'CANCELLED'::public.order_status,
      payment_status = 'FAILED'::public.payment_status, updated_at = NOW()
  WHERE id = v_order.id;
  INSERT INTO public.order_events(order_id, from_status, to_status, note)
  VALUES (v_order.id, 'PENDING_PAYMENT'::public.order_status, 'CANCELLED'::public.order_status,
          'Cashfree order verified terminal with no unresolved payment attempts');

  FOR v_res IN
    SELECT * FROM public.inventory_reservations
    WHERE order_id = v_order.id AND status = 'HELD'::public.reservation_status
    ORDER BY food_item_id FOR UPDATE
  LOOP
    UPDATE public.inventory
    SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity), updated_at = NOW()
    WHERE food_item_id = v_res.food_item_id;
    UPDATE public.inventory_reservations
    SET status = 'RELEASED'::public.reservation_status, updated_at = NOW()
    WHERE id = v_res.id;
  END LOOP;

  INSERT INTO public.notifications(user_id, order_id, type, payload)
  VALUES (v_order.student_id, v_order.id, 'PAYMENT_FAILED',
          jsonb_build_object('order_number', v_order.order_number));
  RETURN jsonb_build_object('finalized', TRUE, 'duplicate', FALSE, 'order_status', 'CANCELLED');
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_expired_cashfree_checkout(UUID, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_expired_cashfree_checkout(UUID, TEXT, TEXT, JSONB, JSONB) TO service_role;

-- Claim a refund with a short recovery lease. A timed-out worker may retry the
-- same provider refund ID/idempotency key; concurrent workers cannot claim it.
CREATE OR REPLACE FUNCTION public.claim_cashfree_refund(p_refund_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_refund public.refunds;
  v_attempt public.refund_provider_attempts;
  v_attempt_no SMALLINT;
  v_attempt_key TEXT;
BEGIN
  SELECT * INTO v_refund FROM public.refunds WHERE id = p_refund_id FOR UPDATE;
  IF NOT FOUND OR v_refund.status = 'SUCCESS'::public.refund_status THEN
    RETURN jsonb_build_object('claimed', FALSE);
  END IF;
  IF v_refund.status = 'PROCESSING'::public.refund_status
     AND v_refund.processing_started_at >= NOW() - INTERVAL '2 minutes' THEN
    RETURN jsonb_build_object('claimed', FALSE, 'processing', TRUE);
  END IF;

  IF v_refund.status = 'FAILED'::public.refund_status THEN
    SELECT COALESCE(MAX(attempt_number), 0) + 1 INTO v_attempt_no
    FROM public.refund_provider_attempts WHERE refund_id = v_refund.id;
    v_attempt_key := v_refund.refund_idempotency_key || '_retry_' || v_attempt_no::text;
    INSERT INTO public.refund_provider_attempts(refund_id, attempt_number, idempotency_key, status)
    VALUES (v_refund.id, v_attempt_no, v_attempt_key, 'PROCESSING'::public.refund_status);
  ELSIF v_refund.status = 'PROCESSING'::public.refund_status THEN
    SELECT * INTO v_attempt FROM public.refund_provider_attempts
    WHERE refund_id = v_refund.id ORDER BY attempt_number DESC LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed', FALSE); END IF;
    v_attempt_key := v_attempt.idempotency_key;
    UPDATE public.refund_provider_attempts SET status = 'PROCESSING'::public.refund_status, updated_at = NOW()
    WHERE id = v_attempt.id;
  ELSE
    SELECT * INTO v_attempt FROM public.refund_provider_attempts
    WHERE refund_id = v_refund.id AND idempotency_key = v_refund.refund_idempotency_key
    FOR UPDATE;
    IF NOT FOUND THEN
      SELECT COALESCE(MAX(attempt_number), 0) + 1 INTO v_attempt_no
      FROM public.refund_provider_attempts WHERE refund_id = v_refund.id;
      v_attempt_key := v_refund.refund_idempotency_key;
      INSERT INTO public.refund_provider_attempts(refund_id, attempt_number, idempotency_key, status)
      VALUES (v_refund.id, v_attempt_no, v_attempt_key, 'PROCESSING'::public.refund_status);
    ELSE
      v_attempt_key := v_attempt.idempotency_key;
      UPDATE public.refund_provider_attempts SET status = 'PROCESSING'::public.refund_status, updated_at = NOW()
      WHERE id = v_attempt.id;
    END IF;
  END IF;

  UPDATE public.refunds SET status = 'PROCESSING'::public.refund_status, processing_started_at = NOW()
  WHERE id = v_refund.id;
  RETURN jsonb_build_object('claimed', TRUE, 'idempotency_key', v_attempt_key);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_cashfree_refund(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_cashfree_refund(UUID) TO service_role;

-- Provider success/failure transitions are monotonic. A success is never
-- downgraded, and a failed refund remains explicitly eligible for retry.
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
  v_attempt public.refund_provider_attempts;
  v_latest_attempt_no SMALLINT;
  v_refund_id UUID;
BEGIN
  IF NULLIF(btrim(p_refund_idempotency_key), '') IS NULL
     OR p_refund_status NOT IN ('PROCESSING'::public.refund_status, 'FAILED'::public.refund_status, 'SUCCESS'::public.refund_status)
     OR (p_refund_status IN ('PROCESSING'::public.refund_status, 'SUCCESS'::public.refund_status)
         AND NULLIF(btrim(p_provider_refund_id), '') IS NULL) THEN
    RAISE EXCEPTION 'Invalid provider refund result';
  END IF;

  SELECT refund_id INTO v_refund_id FROM public.refund_provider_attempts
  WHERE idempotency_key = p_refund_idempotency_key;
  IF NOT FOUND AND p_provider_refund_id IS NOT NULL THEN
    SELECT refund_id INTO v_refund_id FROM public.refund_provider_attempts
    WHERE provider_refund_id = p_provider_refund_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refund attempt not found'; END IF;
  -- Match claim_cashfree_refund's parent-first lock order.
  SELECT * INTO v_refund FROM public.refunds WHERE id = v_refund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refund record not found'; END IF;
  SELECT * INTO v_attempt FROM public.refund_provider_attempts
  WHERE (idempotency_key = p_refund_idempotency_key AND refund_id = v_refund.id)
     OR (p_provider_refund_id IS NOT NULL AND provider_refund_id = p_provider_refund_id AND refund_id = v_refund.id)
  ORDER BY CASE WHEN idempotency_key = p_refund_idempotency_key THEN 0 ELSE 1 END
  LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refund attempt not found'; END IF;
  IF p_provider_refund_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.refund_provider_attempts a
    WHERE a.provider_refund_id = p_provider_refund_id AND a.id <> v_attempt.id
  ) THEN RAISE EXCEPTION 'Provider refund ID already mapped'; END IF;
  IF v_refund.status = 'SUCCESS'::public.refund_status THEN RETURN v_refund; END IF;

  UPDATE public.refund_provider_attempts
  SET status = p_refund_status,
      provider_refund_id = COALESCE(NULLIF(btrim(p_provider_refund_id), ''), provider_refund_id),
      raw_payload = COALESCE(p_raw_payload, raw_payload), updated_at = NOW()
  WHERE id = v_attempt.id
  RETURNING * INTO v_attempt;
  SELECT MAX(attempt_number) INTO v_latest_attempt_no
  FROM public.refund_provider_attempts WHERE refund_id = v_refund.id;

  UPDATE public.refunds
  SET status = CASE WHEN p_refund_status = 'SUCCESS'::public.refund_status
                    THEN 'SUCCESS'::public.refund_status ELSE p_refund_status END,
      provider_refund_id = CASE WHEN p_refund_status = 'SUCCESS'::public.refund_status
                                THEN COALESCE(NULLIF(btrim(p_provider_refund_id), ''), provider_refund_id)
                                ELSE provider_refund_id END,
      raw_payload = COALESCE(p_raw_payload, raw_payload),
      settled_at = CASE WHEN p_refund_status = 'SUCCESS'::public.refund_status THEN NOW() ELSE settled_at END,
      processing_started_at = CASE WHEN p_refund_status = 'PROCESSING'::public.refund_status THEN NOW() ELSE NULL END
  WHERE id = v_refund.id
    AND (p_refund_status = 'SUCCESS'::public.refund_status OR v_attempt.attempt_number = v_latest_attempt_no)
  RETURNING * INTO v_refund;

  IF NOT FOUND THEN RETURN v_refund; END IF;

  IF p_refund_status = 'SUCCESS'::public.refund_status THEN
    UPDATE public.payments SET status = 'REFUNDED'::public.payment_status, updated_at = NOW() WHERE id = v_refund.payment_id;
    UPDATE public.orders SET payment_status = 'REFUNDED'::public.payment_status, updated_at = NOW() WHERE id = v_refund.order_id;
  ELSIF p_refund_status = 'PROCESSING'::public.refund_status THEN
    UPDATE public.payments SET status = 'REFUND_PENDING'::public.payment_status, updated_at = NOW() WHERE id = v_refund.payment_id;
    UPDATE public.orders SET payment_status = 'REFUND_PENDING'::public.payment_status, updated_at = NOW() WHERE id = v_refund.order_id;
  ELSE
    UPDATE public.payments SET status = 'REFUND_ELIGIBLE'::public.payment_status, updated_at = NOW()
    WHERE id = v_refund.payment_id AND status = 'REFUND_PENDING'::public.payment_status;
    UPDATE public.orders SET payment_status = 'REFUND_ELIGIBLE'::public.payment_status, updated_at = NOW()
    WHERE id = v_refund.order_id AND payment_status = 'REFUND_PENDING'::public.payment_status;
  END IF;
  RETURN v_refund;
END;
$$;

REVOKE ALL ON FUNCTION public.process_refund_event(TEXT, TEXT, public.refund_status, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_refund_event(TEXT, TEXT, public.refund_status, JSONB) TO service_role;

-- Strict provider evidence and allocation validation before fulfillment.
CREATE OR REPLACE FUNCTION public.process_payment_event(
  p_provider_order_id TEXT,
  p_provider_payment_id TEXT,
  p_event_key TEXT,
  p_event_type TEXT,
  p_payment_outcome TEXT,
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
  v_allocated BOOLEAN;
BEGIN
  IF NULLIF(btrim(p_provider_order_id), '') IS NULL
     OR NULLIF(btrim(p_provider_payment_id), '') IS NULL
     OR NULLIF(btrim(p_event_key), '') IS NULL
     OR p_payment_outcome NOT IN ('SUCCESS', 'FAILED', 'PENDING') THEN
    RETURN jsonb_build_object('rejected', TRUE, 'reason', 'missing_provider_identity');
  END IF;

  INSERT INTO public.payment_webhook_events(
    provider_event_key, provider_order_id, event_type, signature_valid, raw_payload, processing_status
  ) VALUES (
    p_event_key, p_provider_order_id, p_event_type, TRUE, COALESCE(p_raw_payload, '{}'::jsonb), 'RECEIVED'
  ) ON CONFLICT (provider_event_key) DO NOTHING
  RETURNING id INTO v_event_id;
  IF v_event_id IS NULL THEN
    RETURN jsonb_build_object('duplicate', TRUE, 'status', 'IGNORED');
  END IF;

  SELECT * INTO v_payment FROM public.payments
  WHERE provider_order_id = p_provider_order_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE public.payment_webhook_events SET processing_status = 'FAILED', error_message = 'Payment mapping not found', processed_at = NOW() WHERE id = v_event_id;
    RETURN jsonb_build_object('rejected', TRUE, 'reason', 'payment_mapping_not_found');
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = v_payment.order_id FOR UPDATE;
  IF NOT FOUND OR v_order.id <> v_payment.order_id THEN
    UPDATE public.payment_webhook_events SET processing_status = 'FAILED', error_message = 'Internal order mapping mismatch', processed_at = NOW() WHERE id = v_event_id;
    RETURN jsonb_build_object('rejected', TRUE, 'reason', 'order_mapping_mismatch');
  END IF;

  IF v_payment.status IN ('PAID'::public.payment_status, 'REFUND_ELIGIBLE'::public.payment_status,
                          'REFUND_PENDING'::public.payment_status, 'REFUNDED'::public.payment_status) THEN
    UPDATE public.payment_webhook_events SET processing_status = 'IGNORED', error_message = 'Payment already finalized', processed_at = NOW() WHERE id = v_event_id;
    RETURN jsonb_build_object('duplicate', TRUE, 'order_id', v_order.id, 'order_status', v_order.status,
                              'payment_status', v_order.payment_status);
  END IF;

  IF p_payment_outcome = 'SUCCESS' AND (
    p_amount_paise IS NULL OR p_amount_paise <= 0 OR p_amount_paise IS DISTINCT FROM v_payment.amount_paise
    OR v_order.total_paise IS DISTINCT FROM v_payment.amount_paise
    OR upper(COALESCE(NULLIF(btrim(p_currency), ''), '')) <> 'INR'
    OR EXISTS (SELECT 1 FROM public.payments p WHERE p.provider_payment_id = p_provider_payment_id AND p.id <> v_payment.id)
  ) THEN
    UPDATE public.payment_webhook_events SET processing_status = 'FAILED',
      error_message = 'Provider payment ID, amount, currency, or order mapping mismatch', processed_at = NOW()
    WHERE id = v_event_id;
    INSERT INTO public.audit_logs(action, entity_type, entity_id, metadata)
    VALUES ('PAYMENT_PROVIDER_EVIDENCE_MISMATCH', 'payment', v_payment.id,
      jsonb_build_object('provider_order_id', p_provider_order_id, 'provider_payment_id', p_provider_payment_id,
                         'amount_paise', p_amount_paise, 'currency', p_currency));
    RETURN jsonb_build_object('rejected', TRUE, 'reason', 'provider_evidence_mismatch');
  END IF;

  IF p_payment_outcome = 'SUCCESS' THEN
    v_allocated := FALSE;
    IF v_order.status = 'PENDING_PAYMENT'::public.order_status THEN
      v_allocated := public.ensure_order_inventory_allocations(v_order.id, NULL);
    END IF;

    UPDATE public.payments SET
      status = CASE WHEN v_order.status = 'PENDING_PAYMENT'::public.order_status AND v_allocated
                    THEN 'PAID'::public.payment_status ELSE 'REFUND_ELIGIBLE'::public.payment_status END,
      provider_payment_id = p_provider_payment_id,
      raw_payload = COALESCE(p_raw_payload, '{}'::jsonb), verified_at = NOW(), updated_at = NOW()
    WHERE id = v_payment.id RETURNING * INTO v_payment;

    IF v_order.status = 'PENDING_PAYMENT'::public.order_status AND v_allocated THEN
      FOR v_res IN
        SELECT ir.* FROM public.inventory_reservations ir
        WHERE ir.order_id = v_order.id AND ir.status = 'HELD'::public.reservation_status
        ORDER BY ir.food_item_id FOR UPDATE
      LOOP
        UPDATE public.inventory SET
          stock_quantity = stock_quantity - v_res.quantity,
          reserved_quantity = reserved_quantity - v_res.quantity,
          updated_at = NOW()
        WHERE food_item_id = v_res.food_item_id
          AND stock_quantity >= v_res.quantity AND reserved_quantity >= v_res.quantity;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Allocation changed while committing verified payment';
        END IF;
        UPDATE public.inventory_reservations SET status = 'COMMITTED'::public.reservation_status, updated_at = NOW()
        WHERE id = v_res.id;
      END LOOP;

      UPDATE public.orders SET status = 'NEW'::public.order_status,
        payment_status = 'PAID'::public.payment_status, updated_at = NOW()
      WHERE id = v_order.id RETURNING * INTO v_order;
      INSERT INTO public.order_events(order_id, from_status, to_status, note)
      VALUES (v_order.id, 'PENDING_PAYMENT'::public.order_status, 'NEW'::public.order_status, 'Cashfree payment verified');
      INSERT INTO public.notifications(user_id, order_id, type, payload)
      VALUES (v_order.student_id, v_order.id, 'ORDER_PLACED', jsonb_build_object('order_number', v_order.order_number));
      FOR v_staff IN SELECT user_id FROM public.shop_staff
        WHERE shop_id = v_order.shop_id AND staff_role = 'SHOPKEEPER'::public.user_role AND is_authorized = TRUE
      LOOP
        INSERT INTO public.notifications(user_id, order_id, type, payload)
        VALUES (v_staff.user_id, v_order.id, 'NEW_SHOP_ORDER', jsonb_build_object('order_number', v_order.order_number));
      END LOOP;
    ELSE
      -- The captured amount is retained in the verified ledger but is never
      -- placed in the kitchen queue when its order/stock cannot be fulfilled.
      IF v_order.status = 'PENDING_PAYMENT'::public.order_status THEN
        PERFORM set_config('smriti.provider_checkout_resolution', v_order.id::text, TRUE);
        UPDATE public.orders SET status = 'CANCELLED'::public.order_status,
          payment_status = 'REFUND_ELIGIBLE'::public.payment_status, updated_at = NOW()
        WHERE id = v_order.id RETURNING * INTO v_order;
        INSERT INTO public.order_events(order_id, from_status, to_status, note)
        VALUES (v_order.id, 'PENDING_PAYMENT'::public.order_status, 'CANCELLED'::public.order_status,
                'Verified payment could not reacquire the complete inventory allocation');
      ELSE
        UPDATE public.orders SET payment_status = 'REFUND_ELIGIBLE'::public.payment_status, updated_at = NOW()
        WHERE id = v_order.id RETURNING * INTO v_order;
      END IF;
      FOR v_res IN
        SELECT * FROM public.inventory_reservations
        WHERE order_id = v_order.id AND status = 'HELD'::public.reservation_status
        ORDER BY food_item_id FOR UPDATE
      LOOP
        UPDATE public.inventory SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity), updated_at = NOW()
        WHERE food_item_id = v_res.food_item_id;
        UPDATE public.inventory_reservations SET status = 'RELEASED'::public.reservation_status, updated_at = NOW()
        WHERE id = v_res.id;
      END LOOP;
      INSERT INTO public.refunds(payment_id, order_id, refund_idempotency_key, amount_paise, reason, status)
      VALUES (v_payment.id, v_order.id, 'refund_' || v_payment.id::text, v_payment.amount_paise,
              'Verified payment cannot be fulfilled; safe refund required', 'PENDING_INITIATION'::public.refund_status)
      ON CONFLICT (refund_idempotency_key) DO NOTHING;
      INSERT INTO public.notifications(user_id, order_id, type, payload)
      VALUES (v_order.student_id, v_order.id, 'DELAYED_PAYMENT_REFUND', jsonb_build_object('order_number', v_order.order_number));
      INSERT INTO public.audit_logs(action, entity_type, entity_id, metadata)
      VALUES ('PAID_ORDER_UNFULFILLABLE_REFUND_REQUIRED', 'order', v_order.id,
              jsonb_build_object('payment_id', v_payment.id, 'provider_payment_id', p_provider_payment_id));
    END IF;

  ELSIF p_payment_outcome = 'FAILED' THEN
    UPDATE public.payments SET status = 'FAILED'::public.payment_status,
      provider_payment_id = p_provider_payment_id, raw_payload = COALESCE(p_raw_payload, '{}'::jsonb), updated_at = NOW()
    WHERE id = v_payment.id;
    IF v_order.status = 'PENDING_PAYMENT'::public.order_status THEN
      UPDATE public.orders SET payment_status = 'FAILED'::public.payment_status, updated_at = NOW()
      WHERE id = v_order.id RETURNING * INTO v_order;
    END IF;
  ELSE
    UPDATE public.payments SET status = 'PENDING'::public.payment_status,
      provider_payment_id = p_provider_payment_id, raw_payload = COALESCE(p_raw_payload, '{}'::jsonb), updated_at = NOW()
    WHERE id = v_payment.id;
    IF v_order.status = 'PENDING_PAYMENT'::public.order_status THEN
      UPDATE public.orders SET payment_status = 'PENDING'::public.payment_status, updated_at = NOW()
      WHERE id = v_order.id RETURNING * INTO v_order;
    END IF;
  END IF;

  UPDATE public.payment_webhook_events SET processing_status = 'PROCESSED', processed_at = NOW()
  WHERE id = v_event_id;
  RETURN jsonb_build_object('duplicate', FALSE, 'order_id', v_order.id,
    'order_status', v_order.status, 'payment_status', v_order.payment_status,
    'fulfillable', v_order.status = 'NEW'::public.order_status,
    'refund_required', v_order.payment_status = 'REFUND_ELIGIBLE'::public.payment_status);
END;
$$;

REVOKE ALL ON FUNCTION public.process_payment_event(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_payment_event(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, JSONB) TO service_role;

-- Public SaveFood reads are stable and side-effect-free. Expose only whether a
-- valid offer can currently be ordered; checkout remains authoritative for the
-- exact quantity and continues to enforce offer and inventory limits.
CREATE OR REPLACE FUNCTION public.get_public_surplus_offers()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'updated_at', NOW(),
    'offers', COALESCE(jsonb_agg(jsonb_build_object(
      'id', so.id,
      'food_item_id', fi.id,
      'shop_id', so.shop_id,
      'name_en', fi.name_en,
      'name_hi', fi.name_hi,
      'description_en', COALESCE(NULLIF(so.description_en, ''), fi.description_en),
      'description_hi', COALESCE(NULLIF(so.description_hi, ''), fi.description_hi),
      'image_url', fi.image_url,
      'original_price_paise', so.original_price_paise,
      'discounted_price_paise', so.discounted_price_paise,
      'is_available', (so.remaining_quantity > 0),
      'savings_paise', so.original_price_paise - so.discounted_price_paise,
      'collection_deadline', so.collection_deadline
    ) ORDER BY so.collection_deadline, fi.name_en), '[]'::jsonb)
  )
  FROM public.surplus_offers so
  JOIN public.food_items fi ON fi.id = so.food_item_id
  JOIN public.shops s ON s.id = so.shop_id
  WHERE so.status = 'ACTIVE' AND so.collection_deadline > NOW() AND so.remaining_quantity > 0
    AND so.safety_confirmed AND s.is_active AND fi.is_available AND NOT fi.is_hidden AND NOT fi.is_archived
    AND (fi.category_id IS NULL OR EXISTS (
      SELECT 1 FROM public.food_categories fc
      WHERE fc.id = fi.category_id AND fc.shop_id = fi.shop_id AND fc.is_active AND NOT fc.is_archived
    ))
    AND fi.price_paise = so.original_price_paise AND so.discounted_price_paise < fi.price_paise;
$$;

REVOKE ALL ON FUNCTION public.get_public_surplus_offers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_surplus_offers() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
