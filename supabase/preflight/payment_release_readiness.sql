-- Read-only production/staging preflight for the Smriti payment recovery release.
-- Run with a restricted database account in a secure terminal. Results contain
-- internal order/payment identifiers; do not paste result rows into chat/issues.
BEGIN TRANSACTION READ ONLY;

-- 1. Applied local/remote migration ledger.
SELECT version
FROM supabase_migrations.schema_migrations
ORDER BY version;

-- 2. Duplicate rows covered by the unique active checkout index.
SELECT student_id, COUNT(*) AS pending_order_count
FROM public.orders
WHERE status = 'PENDING_PAYMENT'::public.order_status
  AND payment_status IN ('UNPAID'::public.payment_status, 'INITIATED'::public.payment_status,
                         'PENDING'::public.payment_status, 'FAILED'::public.payment_status)
GROUP BY student_id
HAVING COUNT(*) > 1
ORDER BY student_id;

-- 3. Pending checkouts whose provider mapping or tracked stock hold needs review.
WITH active AS (
  SELECT o.id, o.student_id, o.order_number, o.shop_id, o.status, o.payment_status,
         COALESCE((SELECT MAX(ir.expires_at) FROM public.inventory_reservations ir WHERE ir.order_id = o.id),
                  o.placed_at + INTERVAL '15 minutes') AS inferred_checkout_expiry
  FROM public.orders o
  WHERE o.status = 'PENDING_PAYMENT'::public.order_status
    AND o.payment_status IN ('UNPAID'::public.payment_status, 'INITIATED'::public.payment_status,
                             'PENDING'::public.payment_status, 'FAILED'::public.payment_status)
)
SELECT a.id AS order_id, a.student_id, a.order_number, a.shop_id, a.payment_status,
       a.inferred_checkout_expiry,
       p.provider_order_id, p.status AS ledger_status, p.amount_paise, p.currency,
       CASE WHEN a.inferred_checkout_expiry <= NOW() THEN 'EXPIRED_LOCAL_HOLD' ELSE 'LIVE_LOCAL_HOLD' END AS hold_age,
       EXISTS (
         SELECT 1 FROM public.order_items oi
         JOIN public.food_items fi ON fi.id = oi.food_item_id
         WHERE oi.order_id = a.id AND fi.track_inventory
           AND NOT EXISTS (
             SELECT 1 FROM public.inventory_reservations ir
             WHERE ir.order_id = a.id AND ir.food_item_id = oi.food_item_id
               AND ir.status = 'HELD'::public.reservation_status
               AND ir.quantity >= oi.quantity
           )
       ) AS tracked_allocation_missing
FROM active a
LEFT JOIN LATERAL (
  SELECT p.* FROM public.payments p WHERE p.order_id = a.id ORDER BY p.created_at DESC LIMIT 1
) p ON TRUE
WHERE p.id IS NULL OR p.provider_order_id IS NULL OR p.amount_paise IS DISTINCT FROM
      (SELECT o.total_paise FROM public.orders o WHERE o.id = a.id)
   OR p.currency IS DISTINCT FROM 'INR'
   OR EXISTS (
     SELECT 1 FROM public.order_items oi
     JOIN public.food_items fi ON fi.id = oi.food_item_id
     WHERE oi.order_id = a.id AND fi.track_inventory
       AND NOT EXISTS (
         SELECT 1 FROM public.inventory_reservations ir
         WHERE ir.order_id = a.id AND ir.food_item_id = oi.food_item_id
           AND ir.status = 'HELD'::public.reservation_status AND ir.quantity >= oi.quantity
       )
   )
ORDER BY a.student_id, a.id;

-- 4. Unique-index presence, validity, and exact predicate.
SELECT i.indisunique, i.indisready, i.indisvalid,
       pg_get_indexdef(i.indexrelid) AS definition,
       pg_get_expr(i.indpred, i.indrelid) AS predicate
FROM pg_index i
WHERE i.indexrelid = to_regclass('public.orders_one_active_checkout_per_student');

-- 5. Reservation totals versus tracked order holds and active public offer holds.
WITH expected AS (
  SELECT inv.food_item_id,
         COALESCE((SELECT SUM(ir.quantity) FROM public.inventory_reservations ir
                   WHERE ir.food_item_id = inv.food_item_id AND ir.status = 'HELD'::public.reservation_status), 0)
         + COALESCE((SELECT SUM(so.remaining_quantity) FROM public.surplus_offers so
                     WHERE so.food_item_id = inv.food_item_id AND so.status = 'ACTIVE'), 0) AS expected_reserved
  FROM public.inventory inv
)
SELECT inv.food_item_id, inv.stock_quantity, inv.reserved_quantity,
       expected.expected_reserved,
       inv.reserved_quantity - expected.expected_reserved AS delta
FROM public.inventory inv
JOIN expected USING (food_item_id)
WHERE inv.reserved_quantity IS DISTINCT FROM expected.expected_reserved
ORDER BY inv.food_item_id;

-- 6. Payment/order ledger consistency requiring review.
SELECT o.id AS order_id, o.order_number, o.status AS order_status,
       o.payment_status AS order_payment_status, p.id AS payment_id,
       p.provider_order_id, p.provider_payment_id, p.status AS payment_status,
       p.amount_paise, o.total_paise, p.currency, p.verified_at
FROM public.orders o
LEFT JOIN public.payments p ON p.order_id = o.id
WHERE (o.payment_status = 'PAID'::public.payment_status
       AND (p.id IS NULL OR p.status <> 'PAID'::public.payment_status OR p.verified_at IS NULL
            OR NULLIF(btrim(p.provider_payment_id), '') IS NULL OR p.amount_paise <> o.total_paise OR p.currency <> 'INR'))
   OR (p.status = 'PAID'::public.payment_status
       AND (p.verified_at IS NULL OR NULLIF(btrim(p.provider_payment_id), '') IS NULL
            OR p.amount_paise <> o.total_paise OR p.currency <> 'INR'))
ORDER BY o.placed_at, o.id;

-- 7. SaveFood accounting and lifecycle consistency.
SELECT so.id AS offer_id, so.food_item_id, so.allocated_quantity, so.remaining_quantity,
       so.checkout_reserved_quantity, so.sold_quantity,
       COALESCE(sales.reserved_quantity, 0) AS sale_reserved_quantity,
       COALESCE(sales.paid_quantity, 0) AS sale_paid_quantity
FROM public.surplus_offers so
LEFT JOIN LATERAL (
  SELECT SUM(quantity) FILTER (WHERE status = 'RESERVED') AS reserved_quantity,
         SUM(quantity) FILTER (WHERE status = 'PAID') AS paid_quantity
  FROM public.surplus_offer_sales WHERE offer_id = so.id
) sales ON TRUE
WHERE so.allocated_quantity <> so.remaining_quantity + so.checkout_reserved_quantity + so.sold_quantity
   OR so.checkout_reserved_quantity <> COALESCE(sales.reserved_quantity, 0)
   OR so.sold_quantity <> COALESCE(sales.paid_quantity, 0)
ORDER BY so.id;

SELECT sale.id AS sale_id, sale.order_id, sale.food_item_id, sale.offer_id, sale.status AS sale_status,
       o.status AS order_status, o.payment_status, p.status AS payment_status,
       p.verified_at, ir.status AS reservation_status, ir.quantity AS reserved_quantity, sale.quantity
FROM public.surplus_offer_sales sale
JOIN public.orders o ON o.id = sale.order_id
LEFT JOIN public.payments p ON p.order_id = o.id
LEFT JOIN public.inventory_reservations ir
  ON ir.order_id = sale.order_id AND ir.food_item_id = sale.food_item_id
WHERE (sale.status = 'RESERVED' AND (ir.status IS DISTINCT FROM 'HELD'::public.reservation_status
                                     OR ir.quantity < sale.quantity))
   OR (sale.status = 'PAID' AND (o.payment_status <> 'PAID'::public.payment_status
                                 OR p.status <> 'PAID'::public.payment_status OR p.verified_at IS NULL))
ORDER BY sale.id;

-- 8. Refund consistency and durable provider-attempt history.
SELECT r.id AS refund_id, r.order_id, r.payment_id, r.refund_idempotency_key,
       r.amount_paise, r.status, r.provider_refund_id,
       p.status AS payment_status, o.payment_status AS order_payment_status
FROM public.refunds r
JOIN public.payments p ON p.id = r.payment_id AND p.order_id = r.order_id
JOIN public.orders o ON o.id = r.order_id
WHERE (r.status = 'SUCCESS' AND (p.status <> 'REFUNDED' OR o.payment_status <> 'REFUNDED'))
   OR (r.status = 'PROCESSING' AND p.status <> 'REFUND_PENDING')
ORDER BY r.created_at, r.id;

-- This same preflight can run before or after the recovery migration. psql's
-- conditional prevents references to the new table/column before it exists.
SELECT to_regclass('public.refund_provider_attempts') IS NOT NULL AS has_refund_attempt_history \gset
\if :has_refund_attempt_history
SELECT r.id AS refund_id, r.status, r.processing_started_at,
       COUNT(a.id) AS provider_attempt_count
FROM public.refunds r
LEFT JOIN public.refund_provider_attempts a ON a.refund_id = r.id
GROUP BY r.id
HAVING COUNT(a.id) = 0
ORDER BY r.created_at, r.id;
\else
\echo 'Recovery migration not applied: provider-attempt history check will run after migration.'
\endif

-- 9. Effective execute privileges for sensitive service-only and public read RPCs.
SELECT p.oid::regprocedure AS function_signature,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute,
       p.prosecdef AS security_definer, p.provolatile AS volatility
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('process_payment_event', 'record_cashfree_payment_failure',
                    'record_cashfree_payment_pending', 'ensure_order_inventory_allocations',
                    'begin_cashfree_payment_retry', 'finalize_expired_cashfree_checkout',
                    'claim_cashfree_refund', 'process_refund_event', 'release_expired_reservations',
                    'get_public_surplus_offers', 'get_public_shop_workload');

-- 10. Relevant triggers, RLS flags and policies.
SELECT c.relname AS table_name, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS trigger_definition
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal AND n.nspname = 'public'
  AND t.tgname IN ('trg_guard_provider_backed_checkout_cancellation',
                   'trg_restore_surplus_offer_allocation', 'trg_mark_surplus_offer_sale_paid',
                   'trg_orders_issue_qr_on_paid');

SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       pol.polname, pol.polcmd, pol.polroles, pg_get_expr(pol.polqual, pol.polrelid) AS using_expression,
       pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expression
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_policy pol ON pol.polrelid = c.oid
WHERE n.nspname = 'public'
  AND c.relname IN ('orders', 'payments', 'refunds', 'inventory', 'inventory_reservations',
                    'surplus_offers', 'surplus_offer_sales', 'refund_provider_attempts', 'qr_tokens')
ORDER BY c.relname, pol.polname;

-- 11. Confirm the public SaveFood RPC is STABLE, security-definer and granted
-- only for anonymous/authenticated execution; inspect source for approval.
SELECT p.oid::regprocedure AS function_signature, p.provolatile, p.prosecdef,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'get_public_surplus_offers';

COMMIT;
