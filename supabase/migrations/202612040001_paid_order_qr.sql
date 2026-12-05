-- Issue the pickup QR as soon as an order becomes paid.
-- Existing webhook/payment-event idempotency plus qr_tokens.order_id uniqueness
-- ensures retries cannot create duplicate tokens.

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

  IF v_order.payment_status <> 'PAID'::public.payment_status THEN
    RAISE EXCEPTION 'QR_INELIGIBLE: order is not paid';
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

CREATE OR REPLACE FUNCTION public.issue_pickup_qr_when_order_paid()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  PERFORM public.ensure_order_qr_token(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_orders_issue_qr_on_paid
AFTER UPDATE OF payment_status ON public.orders
FOR EACH ROW
WHEN (
  NEW.payment_status = 'PAID'::public.payment_status
  AND OLD.payment_status IS DISTINCT FROM 'PAID'::public.payment_status
)
EXECUTE FUNCTION public.issue_pickup_qr_when_order_paid();
