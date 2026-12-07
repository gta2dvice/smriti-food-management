-- Allocate short, customer-facing pickup tokens only after a server-verified payment.
-- Internal order_number, order UUID, Cashfree identifiers, and QR token identifiers remain unchanged.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_token_number BIGINT,
  ADD COLUMN IF NOT EXISTS token_business_date DATE;

DO $$
BEGIN
  ALTER TABLE public.orders
    ADD CONSTRAINT orders_customer_token_pair_check
    CHECK (
      (customer_token_number IS NULL) = (token_business_date IS NULL)
      AND (customer_token_number IS NULL OR customer_token_number > 0)
    );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;

CREATE TABLE IF NOT EXISTS public.shop_daily_order_token_counters (
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE RESTRICT,
  token_business_date DATE NOT NULL,
  last_token_number BIGINT NOT NULL CHECK (last_token_number > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (shop_id, token_business_date)
);

ALTER TABLE public.shop_daily_order_token_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shop_daily_order_token_counters FROM PUBLIC, anon, authenticated;

-- Stable legacy token mapping: use the verified payment time in campus time,
-- then order placement as a deterministic fallback for older paid records.
WITH paid_orders AS (
  SELECT
    o.id,
    o.shop_id,
    (COALESCE(p.verified_at, o.placed_at) AT TIME ZONE 'Asia/Kolkata')::DATE AS business_date,
    COALESCE(p.verified_at, o.placed_at) AS ordering_time
  FROM public.orders o
  LEFT JOIN LATERAL (
    SELECT MAX(payment.verified_at) AS verified_at
    FROM public.payments payment
    WHERE payment.order_id = o.id
      AND payment.status IN (
        'PAID'::public.payment_status,
        'REFUND_ELIGIBLE'::public.payment_status,
        'REFUND_PENDING'::public.payment_status,
        'REFUNDED'::public.payment_status
      )
  ) p ON TRUE
  WHERE o.customer_token_number IS NULL
    AND (
      o.payment_status IN (
        'PAID'::public.payment_status,
        'REFUND_ELIGIBLE'::public.payment_status,
        'REFUND_PENDING'::public.payment_status,
        'REFUNDED'::public.payment_status
      )
      OR p.verified_at IS NOT NULL
    )
), numbered_orders AS (
  SELECT
    id,
    business_date,
    ROW_NUMBER() OVER (
      PARTITION BY shop_id, business_date
      ORDER BY ordering_time, id
    )::BIGINT AS token_number
  FROM paid_orders
)
UPDATE public.orders o
SET customer_token_number = numbered_orders.token_number,
    token_business_date = numbered_orders.business_date
FROM numbered_orders
WHERE o.id = numbered_orders.id;

CREATE UNIQUE INDEX IF NOT EXISTS orders_shop_daily_customer_token_unique
  ON public.orders (shop_id, token_business_date, customer_token_number)
  WHERE customer_token_number IS NOT NULL;

INSERT INTO public.shop_daily_order_token_counters (shop_id, token_business_date, last_token_number)
SELECT shop_id, token_business_date, MAX(customer_token_number)
FROM public.orders
WHERE customer_token_number IS NOT NULL
GROUP BY shop_id, token_business_date
ON CONFLICT (shop_id, token_business_date) DO UPDATE
SET last_token_number = GREATEST(
      public.shop_daily_order_token_counters.last_token_number,
      EXCLUDED.last_token_number
    ),
    updated_at = NOW();

CREATE OR REPLACE FUNCTION public.assign_verified_order_customer_token()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_verified_at TIMESTAMPTZ;
  v_business_date DATE;
  v_token_number BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.customer_token_number IS NOT NULL OR NEW.token_business_date IS NOT NULL THEN
      RAISE EXCEPTION 'Customer pickup tokens are assigned after payment verification';
    END IF;
    RETURN NEW;
  END IF;

  -- A token and its business date are immutable once assigned.
  IF OLD.customer_token_number IS NOT NULL THEN
    NEW.customer_token_number := OLD.customer_token_number;
    NEW.token_business_date := OLD.token_business_date;
    RETURN NEW;
  END IF;

  -- Clients or other callers cannot choose a token before the payment transition.
  IF NEW.customer_token_number IS NOT NULL OR NEW.token_business_date IS NOT NULL THEN
    RAISE EXCEPTION 'Customer pickup tokens are assigned after payment verification';
  END IF;

  IF NEW.payment_status <> 'PAID'::public.payment_status THEN
    RETURN NEW;
  END IF;

  SELECT MAX(payment.verified_at)
  INTO v_verified_at
  FROM public.payments payment
  WHERE payment.order_id = NEW.id
    AND payment.status = 'PAID'::public.payment_status
    AND payment.verified_at IS NOT NULL;

  IF v_verified_at IS NULL THEN
    RETURN NEW;
  END IF;

  v_business_date := (v_verified_at AT TIME ZONE 'Asia/Kolkata')::DATE;

  -- The unique counter row serializes concurrent payments for the same shop/day.
  INSERT INTO public.shop_daily_order_token_counters (
    shop_id, token_business_date, last_token_number
  ) VALUES (
    NEW.shop_id, v_business_date, 1
  )
  ON CONFLICT (shop_id, token_business_date) DO UPDATE
  SET last_token_number = public.shop_daily_order_token_counters.last_token_number + 1,
      updated_at = NOW()
  RETURNING last_token_number INTO v_token_number;

  NEW.customer_token_number := v_token_number;
  NEW.token_business_date := v_business_date;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_verified_order_customer_token() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_assign_verified_customer_token ON public.orders;
CREATE TRIGGER orders_assign_verified_customer_token
  BEFORE UPDATE OF payment_status, status, customer_token_number, token_business_date ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_verified_order_customer_token();

DROP TRIGGER IF EXISTS orders_restrict_customer_token_insert ON public.orders;
CREATE TRIGGER orders_restrict_customer_token_insert
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_verified_order_customer_token();

-- Include the token in new-order notification payloads after the payment processor
-- has transitioned the order and the token trigger has run.
CREATE OR REPLACE FUNCTION public.attach_order_token_to_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_token_number BIGINT;
  v_business_date DATE;
BEGIN
  IF NEW.order_id IS NULL OR NEW.type NOT IN ('ORDER_PLACED', 'NEW_SHOP_ORDER') THEN
    RETURN NEW;
  END IF;

  SELECT customer_token_number, token_business_date
  INTO v_token_number, v_business_date
  FROM public.orders
  WHERE id = NEW.order_id;

  IF v_token_number IS NOT NULL THEN
    NEW.payload := COALESCE(NEW.payload, '{}'::JSONB) || jsonb_build_object(
      'customer_token_number', v_token_number,
      'token_business_date', v_business_date
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.attach_order_token_to_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS notifications_attach_order_token ON public.notifications;
CREATE TRIGGER notifications_attach_order_token
  BEFORE INSERT ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.attach_order_token_to_notification();
