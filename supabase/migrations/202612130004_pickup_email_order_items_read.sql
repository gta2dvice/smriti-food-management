-- The test pickup-email worker reads immutable order-item snapshots for the
-- authorized paid order. Keep its service-role access limited to those fields.
GRANT SELECT (order_id, name_snapshot_en, name_snapshot_hi, quantity, line_total_paise)
ON public.order_items TO service_role;
