-- Trigger functions are invoked by their attached table triggers, not through
-- PostgREST RPC. Remove PostgreSQL's default PUBLIC execute grants explicitly.
REVOKE ALL ON FUNCTION public.issue_pickup_qr_when_order_paid() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_surplus_offer_allocation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_surplus_offer_sale_paid() FROM PUBLIC, anon, authenticated;
