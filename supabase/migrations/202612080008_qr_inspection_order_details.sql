-- Order inspection is separate from the strict, atomic pickup workflow.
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
  IF p_expected_order_id IS NOT NULL AND v_order.id <> p_expected_order_id THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'MISMATCH', 'code', 'QR_ORDER_MISMATCH');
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

REVOKE ALL ON FUNCTION public.inspect_order_qr(TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inspect_order_qr(TEXT, UUID, UUID) TO service_role;
