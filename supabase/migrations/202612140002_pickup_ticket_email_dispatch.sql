-- Use the existing hosted Supabase pg_cron/pg_net services to retry only
-- eligible queued pickup-ticket emails. No historical orders are enqueued.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE EXCEPTION 'Email dispatch requires the existing Supabase pg_cron extension.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE EXCEPTION 'Email dispatch requires the existing Supabase pg_net extension.';
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'Email dispatch requires Supabase Vault.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.invoke_pickup_ticket_email_dispatch()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault, net
AS $$
DECLARE
  v_project_url TEXT;
  v_project_api_key TEXT;
  v_dispatch_secret TEXT;
  v_request_id BIGINT;
BEGIN
  SELECT decrypted_secret INTO v_project_url
  FROM vault.decrypted_secrets
  WHERE name = 'smriti_pickup_ticket_email_url';

  SELECT decrypted_secret INTO v_project_api_key
  FROM vault.decrypted_secrets
  WHERE name = 'smriti_pickup_ticket_email_api_key';

  SELECT decrypted_secret INTO v_dispatch_secret
  FROM vault.decrypted_secrets
  WHERE name = 'smriti_pickup_ticket_email_dispatch_secret';

  IF v_project_url IS NULL OR v_project_api_key IS NULL OR v_dispatch_secret IS NULL THEN
    RAISE WARNING 'Pickup email dispatch secrets are not configured.';
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := rtrim(v_project_url, '/') || '/functions/v1/pickup-ticket-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', v_project_api_key,
      'x-smriti-email-dispatch', v_dispatch_secret
    ),
    body := '{"dispatch":true}'::JSONB,
    timeout_milliseconds := 5000
  ) INTO v_request_id;

  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.invoke_pickup_ticket_email_dispatch()
  FROM PUBLIC, anon, authenticated, service_role;

SELECT cron.schedule(
  'smriti-pickup-ticket-email-dispatch-v1',
  '* * * * *',
  'SELECT public.invoke_pickup_ticket_email_dispatch();'
);
