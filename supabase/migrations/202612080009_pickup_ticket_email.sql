ALTER TABLE public.shops ADD COLUMN pickup_email_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE public.pickup_ticket_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id),
  student_id UUID NOT NULL REFERENCES public.users(id),
  automatic BOOLEAN NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'SENDING', 'SENT', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX pickup_ticket_email_automatic
  ON public.pickup_ticket_emails(order_id) WHERE automatic;
CREATE INDEX pickup_ticket_email_student ON public.pickup_ticket_emails(student_id, created_at DESC);
CREATE INDEX pickup_ticket_email_order ON public.pickup_ticket_emails(order_id, created_at DESC);
CREATE INDEX pickup_ticket_email_queue ON public.pickup_ticket_emails(updated_at) WHERE status IN ('QUEUED', 'SENDING');

ALTER TABLE public.pickup_ticket_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pickup_ticket_emails FROM PUBLIC, anon, authenticated;
GRANT SELECT (order_id, status, created_at) ON public.pickup_ticket_emails TO authenticated;
GRANT ALL ON public.pickup_ticket_emails TO service_role;
CREATE POLICY pickup_ticket_email_owner ON public.pickup_ticket_emails FOR SELECT TO authenticated
  USING (public.current_user_role() = 'STUDENT' AND student_id = auth.uid());

-- Lock the student row so an automatic enqueue and simultaneous resends share limits.
CREATE FUNCTION public.request_pickup_ticket_email(p_order_id UUID, p_student_id UUID, p_automatic BOOLEAN)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM public.users WHERE id = p_student_id AND is_active AND role = 'STUDENT' FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'INELIGIBLE'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.orders o
    JOIN public.shops s ON s.id = o.shop_id AND s.pickup_email_enabled AND s.is_active
    JOIN auth.users u ON u.id = o.student_id AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
    JOIN public.qr_tokens q ON q.order_id = o.id AND q.status = 'ACTIVE' AND q.expires_at > now()
    WHERE o.id = p_order_id AND o.student_id = p_student_id
      AND o.status IN ('NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP') AND o.payment_status = 'PAID'
      AND EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = o.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL)
  ) THEN RETURN 'INELIGIBLE'; END IF;

  IF NOT p_automatic AND (
    EXISTS (SELECT 1 FROM public.pickup_ticket_emails WHERE order_id = p_order_id
      AND (status IN ('QUEUED', 'SENDING') OR created_at > now() - INTERVAL '2 minutes'))
    OR (SELECT count(*) FROM public.pickup_ticket_emails WHERE order_id = p_order_id) >= 4
    OR (SELECT count(*) FROM public.pickup_ticket_emails WHERE student_id = p_student_id
      AND created_at > now() - INTERVAL '1 hour' AND NOT automatic) >= 5
  ) THEN RETURN 'RATE_LIMITED'; END IF;

  INSERT INTO public.pickup_ticket_emails(order_id, student_id, automatic)
  VALUES (p_order_id, p_student_id, p_automatic)
  ON CONFLICT (order_id) WHERE automatic DO NOTHING;
  RETURN 'QUEUED';
END;
$$;

-- Use the existing verified order transition, after its QR trigger.
CREATE FUNCTION public.queue_paid_pickup_ticket_email()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.shops WHERE id = NEW.shop_id AND pickup_email_enabled) THEN
    PERFORM public.request_pickup_ticket_email(NEW.id, NEW.student_id, TRUE);
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Pickup email enqueue failed (%)', SQLSTATE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_orders_queue_pickup_ticket_email
AFTER UPDATE OF payment_status ON public.orders
FOR EACH ROW WHEN (NEW.payment_status = 'PAID' AND OLD.payment_status IS DISTINCT FROM 'PAID')
EXECUTE FUNCTION public.queue_paid_pickup_ticket_email();

CREATE FUNCTION public.claim_pickup_ticket_emails()
RETURNS TABLE(id UUID, order_id UUID, recipient TEXT, attempt INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.pickup_ticket_emails e SET status = 'FAILED', updated_at = now()
  WHERE e.status IN ('QUEUED', 'SENDING') AND e.updated_at <= now() - INTERVAL '2 minutes'
    AND (e.attempts >= 3 OR e.created_at <= now() - INTERVAL '1 hour');
  RETURN QUERY
  WITH claim AS (
    SELECT e.id, a.email
    FROM public.pickup_ticket_emails e
    JOIN public.orders o ON o.id = e.order_id AND o.student_id = e.student_id
    JOIN public.shops s ON s.id = o.shop_id AND s.pickup_email_enabled AND s.is_active
    JOIN public.users u ON u.id = e.student_id AND u.is_active AND u.role = 'STUDENT'
    JOIN auth.users a ON a.id = u.id AND a.email_confirmed_at IS NOT NULL AND a.email IS NOT NULL
    JOIN public.qr_tokens q ON q.order_id = o.id AND q.status = 'ACTIVE' AND q.expires_at > now()
    WHERE o.status IN ('NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP') AND o.payment_status = 'PAID'
      AND EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = o.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL)
      AND e.created_at > now() - INTERVAL '1 hour' AND e.attempts < 3
      AND (e.status = 'QUEUED' OR (e.status = 'SENDING' AND e.updated_at <= now() - INTERVAL '2 minutes'))
    ORDER BY e.created_at
    LIMIT 5 FOR UPDATE OF e SKIP LOCKED
  )
  UPDATE public.pickup_ticket_emails e
  SET status = 'SENDING', updated_at = now(), attempts = e.attempts + 1
  FROM claim WHERE e.id = claim.id
  RETURNING e.id, e.order_id, claim.email::TEXT, e.attempts;
END;
$$;

CREATE FUNCTION public.get_pickup_ticket_email_counts()
RETURNS TABLE(status TEXT, total BIGINT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT public.is_super_admin() THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT e.status, COUNT(*) FROM public.pickup_ticket_emails e
    WHERE e.created_at >= now() - INTERVAL '24 hours' GROUP BY e.status;
END;
$$;

REVOKE ALL ON FUNCTION public.request_pickup_ticket_email(UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_pickup_ticket_emails() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_paid_pickup_ticket_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_pickup_ticket_email(UUID, UUID, BOOLEAN),
  public.claim_pickup_ticket_emails() TO service_role;
REVOKE ALL ON FUNCTION public.get_pickup_ticket_email_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pickup_ticket_email_counts() TO authenticated;
