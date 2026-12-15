-- Make rejection and menu changes one transaction, using the existing authorized RPCs.
CREATE FUNCTION public.reject_order_with_unavailable_items(
  p_order_id uuid,
  p_reason text,
  p_item_ids uuid[]
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders;
  v_item_id uuid;
BEGIN
  IF coalesce(cardinality(p_item_ids), 0) = 0 THEN
    RAISE EXCEPTION 'Select at least one unavailable item';
  END IF;

  -- The existing rejection RPC checks identity, shop and status and locks the order.
  -- Any later exception rolls back its stock restoration, refund and notification.
  v_order := public.reject_order(p_order_id, p_reason);

  FOR v_item_id IN SELECT DISTINCT item_id FROM unnest(p_item_ids) AS selected(item_id) ORDER BY item_id
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.order_items oi
      JOIN public.food_items fi ON fi.id = oi.food_item_id AND fi.shop_id = v_order.shop_id
      WHERE oi.order_id = v_order.id AND oi.food_item_id = v_item_id
    ) THEN
      RAISE EXCEPTION 'The selected food item does not belong to this order';
    END IF;

    PERFORM public.toggle_food_item_availability(v_item_id, false, null);
  END LOOP;

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_order_with_unavailable_items(uuid, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_order_with_unavailable_items(uuid, text, uuid[]) TO authenticated;
