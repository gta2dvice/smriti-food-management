-- Prepared only; do not run until explicitly approved.
-- Applies only if the fresh recount is still exactly the reviewed state.
BEGIN;

DO $$
DECLARE
  v_item_id CONSTANT UUID := '1e4556f6-c85e-48b7-bb74-533d6a2d84c4';
  v_stock INTEGER;
  v_reserved INTEGER;
  v_held INTEGER;
  v_rows INTEGER;
  v_committed INTEGER;
  v_order_number TEXT;
  v_order_status TEXT;
  v_payment_status TEXT;
  v_updated INTEGER;
BEGIN
  SELECT inv.stock_quantity, inv.reserved_quantity
    INTO STRICT v_stock, v_reserved
  FROM public.inventory AS inv
  JOIN public.food_items AS fi ON fi.id = inv.food_item_id
  WHERE fi.id = v_item_id
    AND fi.shop_id = '11111111-1111-4111-8111-111111111111'
    AND fi.name_en = 'Cheese Sandwich'
    AND fi.track_inventory = TRUE
  FOR UPDATE OF inv;

  SELECT COALESCE(SUM(quantity), 0)::INTEGER
    INTO v_held
  FROM public.inventory_reservations
  WHERE food_item_id = v_item_id
    AND status = 'HELD'::public.reservation_status;

  SELECT COUNT(*)::INTEGER,
         COALESCE(SUM(ir.quantity) FILTER (WHERE ir.status = 'COMMITTED'::public.reservation_status), 0)::INTEGER,
         MAX(o.order_number) FILTER (WHERE ir.status = 'COMMITTED'::public.reservation_status),
         MAX(o.status::TEXT) FILTER (WHERE ir.status = 'COMMITTED'::public.reservation_status),
         MAX(o.payment_status::TEXT) FILTER (WHERE ir.status = 'COMMITTED'::public.reservation_status)
    INTO v_rows, v_committed, v_order_number, v_order_status, v_payment_status
  FROM public.inventory_reservations AS ir
  JOIN public.orders AS o ON o.id = ir.order_id
  WHERE ir.food_item_id = v_item_id;

  IF to_regclass('public.surplus_offers') IS NOT NULL
     OR to_regclass('public.surplus_offer_sales') IS NOT NULL THEN
    RAISE EXCEPTION 'SaveFood allocation tables now exist; recount all allocation sources before correction.';
  END IF;

  IF v_stock <> 6 OR v_reserved <> 2 OR v_held <> 0
     OR v_rows <> 1 OR v_committed <> 2
     OR v_order_number <> 'ORD-20261213-0004'
     OR v_order_status <> 'NEW' OR v_payment_status <> 'PAID' THEN
    RAISE EXCEPTION 'Inventory state changed since review; no correction applied.';
  END IF;

  UPDATE public.inventory
     SET reserved_quantity = v_held,
         updated_at = NOW()
   WHERE food_item_id = v_item_id
     AND stock_quantity = v_stock
     AND reserved_quantity = v_reserved;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one inventory row update; no correction applied.';
  END IF;
END;
$$;

COMMIT;
