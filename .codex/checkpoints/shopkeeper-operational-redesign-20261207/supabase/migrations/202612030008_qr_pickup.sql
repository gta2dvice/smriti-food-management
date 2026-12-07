-- Module 6 Migration 0008: Cryptographic QR Issuance, Verification & Atomic Handover
-- Target: Supabase PostgreSQL 17
-- Security invariants:
--   1. qr_tokens remain inaccessible to anon/authenticated via RLS (server/Edge Function only).
--   2. Nonces use 256-bit CSPRNG (gen_random_bytes(32)); only SHA-256 token_hash is indexed.
--   3. confirm_pickup_qr executes inside a single row-locked transaction preventing concurrent double pickup.

-- ============================================================================
-- 1. UPDATE mark_order_ready TO ISSUE CRYPTOGRAPHIC QR TOKEN ATOMICALLY
-- ============================================================================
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

  IF v_order.status <> 'PREPARING'::public.order_status THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: only PREPARING orders can be marked ready';
  END IF;

  UPDATE public.orders
  SET status = 'READY_FOR_PICKUP'::public.order_status
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  -- Issue single-use pickup QR token for eligible PAID orders
  IF v_order.payment_status = 'PAID'::public.payment_status THEN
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
  END IF;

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
-- 2. SERVER-ONLY QR ISSUANCE BACKFILL / FETCH HELPER
-- ============================================================================
CREATE OR REPLACE FUNCTION public.ensure_order_qr_token(p_order_id UUID)
RETURNS public.qr_tokens
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_order public.orders;
  v_token public.qr_tokens;
  v_token_id UUID;
  v_nonce TEXT;
  v_token_hash TEXT;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order.status <> 'READY_FOR_PICKUP'::public.order_status
     OR v_order.payment_status <> 'PAID'::public.payment_status THEN
    RAISE EXCEPTION 'QR_INELIGIBLE: order is not ready and paid';
  END IF;

  SELECT * INTO v_token FROM public.qr_tokens WHERE order_id = p_order_id;
  IF FOUND THEN
    RETURN v_token;
  END IF;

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
  RETURNING * INTO v_token;

  RETURN v_token;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_order_qr_token(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_order_qr_token(UUID) TO service_role;

-- ============================================================================
-- 3. QR PREVIEW VERIFICATION (DOES NOT CONSUME TOKEN)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.verify_pickup_qr(
  p_token_hash TEXT,
  p_shop_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_token public.qr_tokens;
  v_order public.orders;
  v_pickup RECORD;
  v_items JSONB;
BEGIN
  SELECT * INTO v_token
  FROM public.qr_tokens
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'INVALID', 'code', 'QR_INVALID');
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_token.order_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'INVALID', 'code', 'QR_INVALID');
  END IF;

  IF p_shop_id IS NOT NULL AND v_order.shop_id <> p_shop_id THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'WRONG_SHOP', 'code', 'QR_WRONG_SHOP');
  END IF;

  IF v_token.status = 'USED'::public.qr_token_status OR v_order.status = 'COMPLETED'::public.order_status THEN
    SELECT pr.confirmed_at, u.full_name AS staff_name
    INTO v_pickup
    FROM public.pickup_records pr
    LEFT JOIN public.users u ON u.id = pr.verified_by
    WHERE pr.order_id = v_order.id;

    RETURN jsonb_build_object(
      'ok', FALSE,
      'outcome', 'ALREADY_COLLECTED',
      'code', 'QR_ALREADY_COLLECTED',
      'order_number', v_order.order_number,
      'collected_at', COALESCE(v_pickup.confirmed_at, v_token.used_at),
      'verified_by_name', v_pickup.staff_name
    );
  END IF;

  IF v_token.status IN ('REVOKED'::public.qr_token_status, 'EXPIRED'::public.qr_token_status)
     OR v_token.expires_at <= NOW() THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'EXPIRED', 'code', 'QR_EXPIRED');
  END IF;

  IF v_order.status <> 'READY_FOR_PICKUP'::public.order_status
     OR v_order.payment_status <> 'PAID'::public.payment_status THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'outcome', 'INELIGIBLE',
      'code', 'QR_INELIGIBLE',
      'order_status', v_order.status,
      'payment_status', v_order.payment_status
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', oi.id,
        'name_snapshot_en', oi.name_snapshot_en,
        'name_snapshot_hi', oi.name_snapshot_hi,
        'quantity', oi.quantity,
        'line_total_paise', oi.line_total_paise
      )
      ORDER BY oi.id
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.order_items oi
  WHERE oi.order_id = v_order.id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'outcome', 'VERIFIED',
    'code', 'QR_VERIFIED',
    'order', jsonb_build_object(
      'id', v_order.id,
      'order_number', v_order.order_number,
      'customer_name', v_order.customer_name_snapshot,
      'total_paise', v_order.total_paise,
      'payment_status', v_order.payment_status,
      'placed_at', v_order.placed_at,
      'special_instructions', v_order.special_instructions
    ),
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_pickup_qr(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_pickup_qr(TEXT, UUID) TO service_role;

-- ============================================================================
-- 4. ATOMIC SINGLE-USE QR HANDOVER CONFIRMATION
-- ============================================================================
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

  IF v_order.status <> 'READY_FOR_PICKUP'::public.order_status
     OR v_order.payment_status <> 'PAID'::public.payment_status THEN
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

  UPDATE public.orders
  SET status = 'COMPLETED'::public.order_status
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  INSERT INTO public.pickup_records (order_id, qr_token_id, verified_by, verified_at, confirmed_at)
  VALUES (v_order.id, v_token.id, p_staff_id, NOW(), NOW());

  INSERT INTO public.order_events (order_id, from_status, to_status, actor_id, actor_role, note)
  VALUES (
    v_order.id,
    'READY_FOR_PICKUP'::public.order_status,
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

REVOKE ALL ON FUNCTION public.confirm_pickup_qr(TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_pickup_qr(TEXT, UUID, UUID) TO service_role;
