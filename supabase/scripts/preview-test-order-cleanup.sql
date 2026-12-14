-- READ-ONLY preview. This script performs no deletes or updates.
-- Add only order UUIDs already identified as test records to the array below.
-- Run from the Supabase SQL Editor in a read-only transaction.

BEGIN TRANSACTION READ ONLY;

WITH requested_orders AS (
  SELECT unnest(ARRAY[]::uuid[]) AS order_id
)
SELECT
  o.id AS order_id,
  o.student_id,
  o.shop_id,
  o.order_number,
  o.status AS order_status,
  o.payment_status,
  o.placed_at,
  o.subtotal_paise,
  o.total_paise,
  items.rows AS order_items,
  payments.rows AS payments,
  payments.webhook_event_count,
  refunds.rows AS refunds,
  reservations.rows AS inventory_reservations,
  qr.rows AS qr_credentials,
  pickups.rows AS pickup_records,
  emails.rows AS pickup_email_queue,
  ratings.rows AS ratings,
  surplus.rows AS surplus_sales,
  history.order_event_count,
  history.notification_count,
  history.audit_log_count
FROM requested_orders requested
JOIN public.orders o ON o.id = requested.order_id
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'item_id', oi.id,
    'food_item_id', oi.food_item_id,
    'name_en', oi.name_snapshot_en,
    'name_hi', oi.name_snapshot_hi,
    'quantity', oi.quantity,
    'line_total_paise', oi.line_total_paise
  ) ORDER BY oi.id), '[]'::jsonb) AS rows
  FROM public.order_items oi WHERE oi.order_id = o.id
) items
CROSS JOIN LATERAL (
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'payment_id', p.id,
      'provider', p.provider,
      'status', p.status,
      'amount_paise', p.amount_paise,
      'currency', p.currency,
      'provider_order_id_present', p.provider_order_id IS NOT NULL,
      'provider_payment_id_present', p.provider_payment_id IS NOT NULL,
      'verified_at', p.verified_at
    ) ORDER BY p.created_at), '[]'::jsonb) AS rows,
    (SELECT count(*) FROM public.payment_webhook_events e
      WHERE e.provider_order_id IN (SELECT p2.provider_order_id FROM public.payments p2 WHERE p2.order_id = o.id)
    ) AS webhook_event_count
  FROM public.payments p WHERE p.order_id = o.id
) payments
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'refund_id', r.id,
    'amount_paise', r.amount_paise,
    'status', r.status,
    'provider_refund_id_present', r.provider_refund_id IS NOT NULL,
    'created_at', r.created_at,
    'settled_at', r.settled_at
  ) ORDER BY r.created_at), '[]'::jsonb) AS rows
  FROM public.refunds r WHERE r.order_id = o.id
) refunds
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'reservation_id', ir.id,
    'food_item_id', ir.food_item_id,
    'quantity', ir.quantity,
    'status', ir.status,
    'expires_at', ir.expires_at
  ) ORDER BY ir.food_item_id), '[]'::jsonb) AS rows
  FROM public.inventory_reservations ir WHERE ir.order_id = o.id
) reservations
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'token_id', q.id,
    'status', q.status,
    'issued_at', q.issued_at,
    'expires_at', q.expires_at,
    'used_at', q.used_at
  )), '[]'::jsonb) AS rows
  FROM public.qr_tokens q WHERE q.order_id = o.id
) qr
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'pickup_record_id', pr.id,
    'verified_at', pr.verified_at,
    'confirmed_at', pr.confirmed_at
  )), '[]'::jsonb) AS rows
  FROM public.pickup_records pr WHERE pr.order_id = o.id
) pickups
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'email_queue_id', e.id,
    'status', e.status,
    'automatic', e.automatic,
    'attempts', e.attempts,
    'created_at', e.created_at
  ) ORDER BY e.created_at), '[]'::jsonb) AS rows
  FROM public.pickup_ticket_emails e WHERE e.order_id = o.id
) emails
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'rating_id', r.id,
    'rating', r.rating,
    'created_at', r.created_at
  )), '[]'::jsonb) AS rows
  FROM public.order_ratings r WHERE r.order_id = o.id
) ratings
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'sale_id', s.id,
    'offer_id', s.offer_id,
    'food_item_id', s.food_item_id,
    'quantity', s.quantity,
    'status', s.status,
    'paid_at', s.paid_at
  )), '[]'::jsonb) AS rows
  FROM public.surplus_offer_sales s WHERE s.order_id = o.id
) surplus
CROSS JOIN LATERAL (
  SELECT
    (SELECT count(*) FROM public.order_events ev WHERE ev.order_id = o.id) AS order_event_count,
    (SELECT count(*) FROM public.notifications n WHERE n.order_id = o.id) AS notification_count,
    (SELECT count(*) FROM public.audit_logs a WHERE a.entity_type = 'order' AND a.entity_id = o.id) AS audit_log_count
) history
ORDER BY o.placed_at, o.id;

ROLLBACK;
