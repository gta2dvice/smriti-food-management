-- Email-only release: keep permanent queue diagnostics private to trusted
-- workers, and add an owner/order-scoped claim for student-triggered delivery.
-- This migration does not backfill or enqueue historical orders.
ALTER TABLE public.pickup_ticket_emails
  ADD COLUMN IF NOT EXISTS last_error_code TEXT;

-- The dispatch cutoff intentionally excludes every queue item that existed
-- before this email-only release. No old paid orders are backfilled or drained.
CREATE TABLE IF NOT EXISTS public.pickup_ticket_email_dispatch_config (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  dispatch_after TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.pickup_ticket_email_dispatch_config(singleton)
VALUES (TRUE)
ON CONFLICT (singleton) DO NOTHING;
ALTER TABLE public.pickup_ticket_email_dispatch_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pickup_ticket_email_dispatch_config
  FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the established batch claim rules, adding only the release cutoff
-- and private error-state bookkeeping. The trusted dispatcher still sends no
-- more than five owner-verified rows per run.
CREATE OR REPLACE FUNCTION public.claim_pickup_ticket_emails()
RETURNS TABLE(id UUID, order_id UUID, recipient TEXT, attempt INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.pickup_ticket_emails e
  SET status = 'FAILED',
      last_error_code = COALESCE(e.last_error_code, 'RETRY_LIMIT_REACHED'),
      updated_at = now()
  WHERE e.created_at >= (
      SELECT c.dispatch_after
      FROM public.pickup_ticket_email_dispatch_config c
      WHERE c.singleton
    )
    AND e.status IN ('QUEUED', 'SENDING')
    AND e.updated_at <= now() - INTERVAL '2 minutes'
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
    WHERE e.created_at >= (
        SELECT c.dispatch_after
        FROM public.pickup_ticket_email_dispatch_config c
        WHERE c.singleton
      )
      AND o.status IN ('NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP')
      AND o.payment_status = 'PAID'
      AND EXISTS (
        SELECT 1 FROM public.payments p
        WHERE p.order_id = o.id AND p.status = 'PAID' AND p.verified_at IS NOT NULL
      )
      AND e.created_at > now() - INTERVAL '1 hour'
      AND e.attempts < 3
      AND (
        e.status = 'QUEUED'
        OR (e.status = 'SENDING' AND e.updated_at <= now() - INTERVAL '2 minutes')
      )
    ORDER BY e.created_at
    LIMIT 5
    FOR UPDATE OF e SKIP LOCKED
  )
  UPDATE public.pickup_ticket_emails e
  SET status = 'SENDING',
      updated_at = now(),
      attempts = e.attempts + 1,
      last_error_code = NULL
  FROM claim
  WHERE e.id = claim.id
  RETURNING e.id, e.order_id, claim.email::TEXT, e.attempts;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_pickup_ticket_email_for_student(
  p_order_id UUID,
  p_student_id UUID,
  p_automatic BOOLEAN
)
RETURNS TABLE(id UUID, order_id UUID, recipient TEXT, attempt INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Stop retries for this one queue row after the existing three-attempt or
  -- one-hour policy. No other student's queue records are changed here.
  UPDATE public.pickup_ticket_emails e
  SET status = 'FAILED',
      last_error_code = COALESCE(e.last_error_code, 'RETRY_LIMIT_REACHED'),
      updated_at = now()
  WHERE e.order_id = p_order_id
    AND e.student_id = p_student_id
    AND e.automatic = p_automatic
    AND e.created_at >= (
      SELECT c.dispatch_after
      FROM public.pickup_ticket_email_dispatch_config c
      WHERE c.singleton
    )
    AND e.status IN ('QUEUED', 'SENDING')
    AND e.updated_at <= now() - INTERVAL '2 minutes'
    AND (e.attempts >= 3 OR e.created_at <= now() - INTERVAL '1 hour');

  RETURN QUERY
  WITH claim AS (
    SELECT e.id, a.email
    FROM public.pickup_ticket_emails e
    JOIN public.orders o
      ON o.id = e.order_id AND o.student_id = e.student_id
    JOIN public.shops s
      ON s.id = o.shop_id AND s.is_active AND s.pickup_email_enabled
    JOIN public.users u
      ON u.id = e.student_id AND u.is_active AND u.role = 'STUDENT'
    JOIN auth.users a
      ON a.id = u.id AND a.email_confirmed_at IS NOT NULL AND a.email IS NOT NULL
    JOIN public.qr_tokens q
      ON q.order_id = o.id AND q.status = 'ACTIVE' AND q.expires_at > now()
    WHERE e.order_id = p_order_id
      AND e.student_id = p_student_id
      AND e.automatic = p_automatic
      AND e.created_at >= (
        SELECT c.dispatch_after
        FROM public.pickup_ticket_email_dispatch_config c
        WHERE c.singleton
      )
      AND o.status IN ('NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP')
      AND o.payment_status = 'PAID'
      AND EXISTS (
        SELECT 1
        FROM public.payments p
        WHERE p.order_id = o.id
          AND p.status = 'PAID'
          AND p.verified_at IS NOT NULL
      )
      AND e.created_at > now() - INTERVAL '1 hour'
      AND e.attempts < 3
      AND (
        e.status = 'QUEUED'
        OR (e.status = 'SENDING' AND e.updated_at <= now() - INTERVAL '2 minutes')
      )
    ORDER BY e.created_at
    LIMIT 1
    FOR UPDATE OF e SKIP LOCKED
  )
  UPDATE public.pickup_ticket_emails e
  SET status = 'SENDING',
      updated_at = now(),
      attempts = e.attempts + 1,
      last_error_code = NULL
  FROM claim
  WHERE e.id = claim.id
  RETURNING e.id, e.order_id, claim.email::TEXT, e.attempts;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pickup_ticket_email_for_student(UUID, UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pickup_ticket_email_for_student(UUID, UUID, BOOLEAN)
  TO service_role;
