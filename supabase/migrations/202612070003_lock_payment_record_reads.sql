-- Payment/refund rows include provider raw_payload and idempotency data. The browser
-- uses the authenticated order's payment_status instead; only server Edge Functions
-- need direct access to the provider ledger.

DROP POLICY IF EXISTS payments_select_scoped ON public.payments;
DROP POLICY IF EXISTS refunds_select_scoped ON public.refunds;

REVOKE ALL ON TABLE public.payments, public.refunds FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.payments, public.refunds TO service_role;
