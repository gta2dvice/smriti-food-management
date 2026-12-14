-- A shared-project test worker must claim only the explicitly allowlisted
-- order/account pair. The general production queue RPC is intentionally not
-- used by the test-email sender because it claims up to five customers' jobs.
CREATE OR REPLACE FUNCTION public.claim_pickup_ticket_email_for_test(
  p_order_id UUID,
  p_student_id UUID
)
RETURNS TABLE(id UUID, order_id UUID, attempt INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Expire only the selected test order's stale queue row; do not mutate any
  -- other customer's email jobs.
  UPDATE public.pickup_ticket_emails e
  SET status = 'FAILED', updated_at = now()
  WHERE e.order_id = p_order_id
    AND e.student_id = p_student_id
    AND e.status IN ('QUEUED', 'SENDING')
    AND e.updated_at <= now() - INTERVAL '2 minutes'
    AND (e.attempts >= 3 OR e.created_at <= now() - INTERVAL '1 hour');

  RETURN QUERY
  WITH claim AS (
    SELECT e.id
    FROM public.pickup_ticket_emails e
    JOIN public.orders o
      ON o.id = e.order_id AND o.student_id = e.student_id
    JOIN public.shops s
      ON s.id = o.shop_id AND s.pickup_email_enabled AND s.is_active
    JOIN public.users u
      ON u.id = e.student_id AND u.is_active AND u.role = 'STUDENT'
    JOIN auth.users a
      ON a.id = u.id AND a.email_confirmed_at IS NOT NULL AND a.email IS NOT NULL
    JOIN public.qr_tokens q
      ON q.order_id = o.id AND q.status = 'ACTIVE' AND q.expires_at > now()
    WHERE e.order_id = p_order_id
      AND e.student_id = p_student_id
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
    LIMIT 1
    FOR UPDATE OF e SKIP LOCKED
  )
  UPDATE public.pickup_ticket_emails e
  SET status = 'SENDING', updated_at = now(), attempts = e.attempts + 1
  FROM claim
  WHERE e.id = claim.id
  RETURNING e.id, e.order_id, e.attempts;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pickup_ticket_email_for_test(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pickup_ticket_email_for_test(UUID, UUID)
  TO service_role;
