-- Add order-specific handover without changing the existing universal pickup RPC.
-- The wrapper keeps both rows locked while it checks the selected order, then
-- calls the existing single-use confirmation in the same database transaction.
CREATE OR REPLACE FUNCTION public.confirm_pickup_qr_for_order(
  p_token_hash TEXT,
  p_staff_id UUID,
  p_shop_id UUID,
  p_expected_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_token public.qr_tokens;
  v_order public.orders;
BEGIN
  IF p_expected_order_id IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'INVALID', 'code', 'QR_EXPECTED_ORDER_REQUIRED');
  END IF;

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

  IF v_order.id <> p_expected_order_id THEN
    RETURN jsonb_build_object('ok', FALSE, 'outcome', 'MISMATCH', 'code', 'QR_ORDER_MISMATCH');
  END IF;

  -- Existing RPC independently checks active staff authorization, assigned shop,
  -- paid state, READY_FOR_PICKUP, token expiry, and single-use redemption.
  RETURN public.confirm_pickup_qr(p_token_hash, p_staff_id, p_shop_id);
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_pickup_qr_for_order(TEXT, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_pickup_qr_for_order(TEXT, UUID, UUID, UUID) TO service_role;
