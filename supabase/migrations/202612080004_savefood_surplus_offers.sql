-- SaveFood offers reserve existing tracked inventory and are priced only in a
-- trusted order RPC. Public reads return offer/menu display fields, not stock rows.

CREATE TABLE public.surplus_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  food_item_id UUID NOT NULL REFERENCES public.food_items(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  original_price_paise INTEGER NOT NULL CHECK (original_price_paise > 0),
  discounted_price_paise INTEGER NOT NULL CHECK (discounted_price_paise > 0 AND discounted_price_paise < original_price_paise),
  allocated_quantity INTEGER NOT NULL CHECK (allocated_quantity > 0),
  remaining_quantity INTEGER NOT NULL CHECK (remaining_quantity >= 0),
  checkout_reserved_quantity INTEGER NOT NULL DEFAULT 0 CHECK (checkout_reserved_quantity >= 0),
  sold_quantity INTEGER NOT NULL DEFAULT 0 CHECK (sold_quantity >= 0),
  collection_deadline TIMESTAMPTZ NOT NULL,
  description_en TEXT NOT NULL DEFAULT '' CHECK (char_length(description_en) <= 240),
  description_hi TEXT NOT NULL DEFAULT '' CHECK (char_length(description_hi) <= 240),
  safety_confirmed BOOLEAN NOT NULL CHECK (safety_confirmed = TRUE),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ENDED', 'EXPIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.surplus_offer_sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  food_item_id UUID NOT NULL REFERENCES public.food_items(id) ON DELETE RESTRICT,
  offer_id UUID NOT NULL REFERENCES public.surplus_offers(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  original_unit_price_paise INTEGER NOT NULL CHECK (original_unit_price_paise > 0),
  discounted_unit_price_paise INTEGER NOT NULL CHECK (discounted_unit_price_paise > 0),
  savings_paise INTEGER NOT NULL CHECK (savings_paise >= 0),
  status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED', 'PAID', 'RELEASED')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, food_item_id),
  CHECK (discounted_unit_price_paise < original_unit_price_paise),
  CHECK (savings_paise = (original_unit_price_paise - discounted_unit_price_paise) * quantity)
);

ALTER TABLE public.surplus_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.surplus_offer_sales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.surplus_offers, public.surplus_offer_sales FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.surplus_offers, public.surplus_offer_sales TO service_role;
CREATE UNIQUE INDEX idx_surplus_offer_one_active_item ON public.surplus_offers(food_item_id) WHERE status = 'ACTIVE';
CREATE INDEX idx_surplus_offer_public ON public.surplus_offers(shop_id, collection_deadline) WHERE status = 'ACTIVE' AND remaining_quantity > 0;
CREATE INDEX idx_surplus_sales_paid_offer ON public.surplus_offer_sales(offer_id, paid_at) WHERE status = 'PAID';

CREATE OR REPLACE FUNCTION public.expire_surplus_offers()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_offer RECORD;
  v_count INTEGER := 0;
BEGIN
  FOR v_offer IN
    SELECT id, food_item_id
    FROM public.surplus_offers
    WHERE status = 'ACTIVE' AND collection_deadline <= NOW()
    ORDER BY food_item_id, id
  LOOP
    PERFORM 1 FROM public.food_items WHERE id = v_offer.food_item_id FOR UPDATE;
    PERFORM 1 FROM public.inventory WHERE food_item_id = v_offer.food_item_id FOR UPDATE;
    SELECT id, food_item_id, remaining_quantity, status, collection_deadline INTO v_offer
    FROM public.surplus_offers WHERE id = v_offer.id FOR UPDATE SKIP LOCKED;
    IF NOT FOUND OR v_offer.status <> 'ACTIVE' OR v_offer.collection_deadline > NOW() THEN CONTINUE; END IF;
    UPDATE public.inventory
    SET reserved_quantity = GREATEST(0, reserved_quantity - v_offer.remaining_quantity), updated_at = NOW()
    WHERE food_item_id = v_offer.food_item_id;
    UPDATE public.surplus_offers
    SET remaining_quantity = 0, status = 'EXPIRED', updated_at = NOW()
    WHERE id = v_offer.id;
    v_count := v_count + 1;
  END LOOP;
  UPDATE public.surplus_offers
  SET status = 'EXPIRED', updated_at = NOW()
  WHERE status = 'ACTIVE' AND collection_deadline <= NOW();
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_surplus_offers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_surplus_offers() TO service_role;

CREATE OR REPLACE FUNCTION public.create_surplus_offer(
  p_shop_id UUID,
  p_food_item_id UUID,
  p_quantity INTEGER,
  p_discounted_price_paise INTEGER,
  p_collection_deadline TIMESTAMPTZ,
  p_description_en TEXT DEFAULT '',
  p_description_hi TEXT DEFAULT '',
  p_safety_confirmed BOOLEAN DEFAULT FALSE
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item public.food_items;
  v_stock INTEGER;
  v_reserved INTEGER;
  v_offer_id UUID;
BEGIN
  IF auth.uid() IS NULL OR public.current_user_role() IS DISTINCT FROM 'SHOPKEEPER'::public.user_role
    OR NOT public.is_authorized_shop_staff(p_shop_id, ARRAY['SHOPKEEPER'::public.user_role]) THEN
    RAISE EXCEPTION 'Shopkeeper authorization required';
  END IF;
  PERFORM public.expire_surplus_offers();
  IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 10000 OR p_safety_confirmed IS DISTINCT FROM TRUE
    OR p_collection_deadline IS NULL OR p_collection_deadline <= NOW()
    OR char_length(COALESCE(p_description_en, '')) > 240 OR char_length(COALESCE(p_description_hi, '')) > 240 THEN
    RAISE EXCEPTION 'Invalid offer details or food suitability was not confirmed';
  END IF;

  SELECT * INTO v_item FROM public.food_items
  WHERE id = p_food_item_id AND shop_id = p_shop_id
  FOR UPDATE;
  IF NOT FOUND OR v_item.is_archived OR v_item.is_hidden OR NOT v_item.is_available OR NOT v_item.track_inventory THEN
    RAISE EXCEPTION 'SURPLUS_UNAVAILABLE: choose an available item with tracked stock';
  END IF;
  IF v_item.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.food_categories WHERE id = v_item.category_id AND shop_id = p_shop_id AND is_active AND NOT is_archived
  ) THEN
    RAISE EXCEPTION 'SURPLUS_UNAVAILABLE: food category is not published';
  END IF;
  IF p_discounted_price_paise IS NULL OR p_discounted_price_paise <= 0 OR p_discounted_price_paise >= v_item.price_paise THEN
    RAISE EXCEPTION 'Discounted price must be lower than the current menu price';
  END IF;

  SELECT stock_quantity, reserved_quantity INTO v_stock, v_reserved
  FROM public.inventory WHERE food_item_id = p_food_item_id FOR UPDATE;
  IF NOT FOUND OR COALESCE(v_stock - v_reserved, 0) < p_quantity THEN
    RAISE EXCEPTION 'SURPLUS_UNAVAILABLE: surplus quantity exceeds current unreserved stock';
  END IF;
  UPDATE public.inventory SET reserved_quantity = reserved_quantity + p_quantity, updated_at = NOW()
  WHERE food_item_id = p_food_item_id;
  INSERT INTO public.surplus_offers (
    shop_id, food_item_id, created_by, original_price_paise, discounted_price_paise,
    allocated_quantity, remaining_quantity, collection_deadline,
    description_en, description_hi, safety_confirmed
  ) VALUES (
    p_shop_id, p_food_item_id, auth.uid(), v_item.price_paise, p_discounted_price_paise,
    p_quantity, p_quantity, p_collection_deadline,
    btrim(COALESCE(p_description_en, '')), btrim(COALESCE(p_description_hi, '')), TRUE
  ) RETURNING id INTO v_offer_id;
  RETURN v_offer_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_surplus_offer(UUID, UUID, INTEGER, INTEGER, TIMESTAMPTZ, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_surplus_offer(UUID, UUID, INTEGER, INTEGER, TIMESTAMPTZ, TEXT, TEXT, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_surplus_offer(
  p_offer_id UUID,
  p_remaining_quantity INTEGER,
  p_discounted_price_paise INTEGER,
  p_collection_deadline TIMESTAMPTZ,
  p_description_en TEXT DEFAULT '',
  p_description_hi TEXT DEFAULT ''
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shop_id UUID;
  v_item_id UUID;
  v_offer public.surplus_offers;
  v_item public.food_items;
  v_inventory public.inventory;
  v_delta INTEGER;
BEGIN
  SELECT shop_id, food_item_id INTO v_shop_id, v_item_id FROM public.surplus_offers WHERE id = p_offer_id;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF public.current_user_role() IS DISTINCT FROM 'SHOPKEEPER'::public.user_role
    OR NOT public.is_authorized_shop_staff(v_shop_id, ARRAY['SHOPKEEPER'::public.user_role]) THEN
    RAISE EXCEPTION 'Shopkeeper authorization required';
  END IF;
  SELECT * INTO v_item FROM public.food_items WHERE id = v_item_id FOR UPDATE;
  SELECT * INTO v_inventory FROM public.inventory WHERE food_item_id = v_item_id FOR UPDATE;
  SELECT * INTO v_offer FROM public.surplus_offers WHERE id = p_offer_id FOR UPDATE;
  IF v_offer.status <> 'ACTIVE' OR v_offer.collection_deadline <= NOW() OR p_collection_deadline <= NOW()
    OR p_remaining_quantity IS NULL OR p_remaining_quantity NOT BETWEEN 0 AND 10000
    OR p_discounted_price_paise <= 0 OR p_discounted_price_paise >= v_item.price_paise
    OR v_item.price_paise <> v_offer.original_price_paise
    OR v_item.is_archived OR v_item.is_hidden OR NOT v_item.is_available OR NOT v_item.track_inventory
    OR (v_item.category_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.food_categories fc WHERE fc.id = v_item.category_id AND fc.shop_id = v_shop_id AND fc.is_active AND NOT fc.is_archived
    ))
    OR char_length(COALESCE(p_description_en, '')) > 240 OR char_length(COALESCE(p_description_hi, '')) > 240 THEN
    RAISE EXCEPTION 'SURPLUS_UNAVAILABLE: offer cannot be edited with these values';
  END IF;
  v_delta := p_remaining_quantity - v_offer.remaining_quantity;
  IF v_delta > 0 AND COALESCE(v_inventory.stock_quantity - v_inventory.reserved_quantity, 0) < v_delta THEN
    RAISE EXCEPTION 'SURPLUS_UNAVAILABLE: not enough unreserved stock';
  END IF;
  IF v_delta <> 0 THEN
    UPDATE public.inventory
    SET reserved_quantity = reserved_quantity + v_delta, updated_at = NOW()
    WHERE food_item_id = v_item_id;
  END IF;
  UPDATE public.surplus_offers
  SET allocated_quantity = allocated_quantity + v_delta,
      remaining_quantity = p_remaining_quantity,
      discounted_price_paise = p_discounted_price_paise,
      collection_deadline = p_collection_deadline,
      description_en = btrim(COALESCE(p_description_en, '')),
      description_hi = btrim(COALESCE(p_description_hi, '')),
      updated_at = NOW()
  WHERE id = p_offer_id;
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.update_surplus_offer(UUID, INTEGER, INTEGER, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_surplus_offer(UUID, INTEGER, INTEGER, TIMESTAMPTZ, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.end_surplus_offer(p_offer_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shop_id UUID;
  v_item_id UUID;
  v_offer public.surplus_offers;
BEGIN
  SELECT shop_id, food_item_id INTO v_shop_id, v_item_id FROM public.surplus_offers WHERE id = p_offer_id;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF public.current_user_role() IS DISTINCT FROM 'SHOPKEEPER'::public.user_role
    OR NOT public.is_authorized_shop_staff(v_shop_id, ARRAY['SHOPKEEPER'::public.user_role]) THEN
    RAISE EXCEPTION 'Shopkeeper authorization required';
  END IF;
  PERFORM 1 FROM public.food_items WHERE id = v_item_id FOR UPDATE;
  PERFORM 1 FROM public.inventory WHERE food_item_id = v_item_id FOR UPDATE;
  SELECT * INTO v_offer FROM public.surplus_offers WHERE id = p_offer_id FOR UPDATE;
  IF v_offer.status <> 'ACTIVE' THEN RETURN FALSE; END IF;
  UPDATE public.inventory SET reserved_quantity = GREATEST(0, reserved_quantity - v_offer.remaining_quantity), updated_at = NOW()
  WHERE food_item_id = v_item_id;
  UPDATE public.surplus_offers SET remaining_quantity = 0, status = 'ENDED', updated_at = NOW()
  WHERE id = p_offer_id;
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.end_surplus_offer(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_surplus_offer(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_public_surplus_offers()
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_offers JSONB;
BEGIN
  PERFORM public.expire_surplus_offers();
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', so.id, 'food_item_id', fi.id, 'shop_id', so.shop_id,
    'name_en', fi.name_en, 'name_hi', fi.name_hi,
    'description_en', COALESCE(NULLIF(so.description_en, ''), fi.description_en),
    'description_hi', COALESCE(NULLIF(so.description_hi, ''), fi.description_hi),
    'image_url', fi.image_url, 'original_price_paise', so.original_price_paise,
    'discounted_price_paise', so.discounted_price_paise,
    'remaining_quantity', so.remaining_quantity,
    'savings_paise', so.original_price_paise - so.discounted_price_paise,
    'collection_deadline', so.collection_deadline
  ) ORDER BY so.collection_deadline, fi.name_en), '[]'::jsonb)
  INTO v_offers
  FROM public.surplus_offers so
  JOIN public.food_items fi ON fi.id = so.food_item_id
  JOIN public.shops s ON s.id = so.shop_id
  WHERE so.status = 'ACTIVE' AND so.collection_deadline > NOW() AND so.remaining_quantity > 0
    AND so.safety_confirmed AND s.is_active AND fi.is_available AND NOT fi.is_hidden AND NOT fi.is_archived
    AND (fi.category_id IS NULL OR EXISTS (SELECT 1 FROM public.food_categories fc WHERE fc.id = fi.category_id AND fc.shop_id = fi.shop_id AND fc.is_active AND NOT fc.is_archived))
    AND fi.price_paise = so.original_price_paise AND so.discounted_price_paise < fi.price_paise;
  RETURN jsonb_build_object('updated_at', NOW(), 'offers', v_offers);
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_surplus_offers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_surplus_offers() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_shop_surplus_offers(p_shop_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_offers JSONB;
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'SHOPKEEPER'::public.user_role
    OR NOT public.is_authorized_shop_staff(p_shop_id, ARRAY['SHOPKEEPER'::public.user_role]) THEN
    RAISE EXCEPTION 'Shopkeeper authorization required';
  END IF;
  PERFORM public.expire_surplus_offers();
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', so.id, 'food_item_id', so.food_item_id, 'name_en', fi.name_en, 'name_hi', fi.name_hi,
    'original_price_paise', so.original_price_paise, 'discounted_price_paise', so.discounted_price_paise,
    'allocated_quantity', so.allocated_quantity, 'remaining_quantity', so.remaining_quantity,
    'checkout_reserved_quantity', so.checkout_reserved_quantity, 'sold_quantity', so.sold_quantity,
    'collection_deadline', so.collection_deadline, 'description_en', so.description_en,
    'description_hi', so.description_hi, 'status', so.status
  ) ORDER BY so.created_at DESC), '[]'::jsonb)
  INTO v_offers
  FROM public.surplus_offers so JOIN public.food_items fi ON fi.id = so.food_item_id
  WHERE so.shop_id = p_shop_id;
  RETURN v_offers;
END;
$$;

REVOKE ALL ON FUNCTION public.get_shop_surplus_offers(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shop_surplus_offers(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.restore_surplus_offer_allocation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sale public.surplus_offer_sales;
  v_offer public.surplus_offers;
BEGIN
  IF OLD.status = 'HELD'::public.reservation_status AND NEW.status = 'RELEASED'::public.reservation_status THEN
    SELECT * INTO v_sale FROM public.surplus_offer_sales
    WHERE order_id = NEW.order_id AND food_item_id = NEW.food_item_id AND status = 'RESERVED'
    FOR UPDATE;
    IF FOUND THEN
      SELECT * INTO v_offer FROM public.surplus_offers WHERE id = v_sale.offer_id FOR UPDATE;
      IF v_offer.status = 'ACTIVE' AND v_offer.collection_deadline > NOW() THEN
        UPDATE public.surplus_offers
        SET checkout_reserved_quantity = GREATEST(0, checkout_reserved_quantity - NEW.quantity),
            remaining_quantity = remaining_quantity + NEW.quantity, updated_at = NOW()
        WHERE id = v_offer.id;
        UPDATE public.inventory SET reserved_quantity = reserved_quantity + NEW.quantity, updated_at = NOW()
        WHERE food_item_id = NEW.food_item_id;
      ELSE
        UPDATE public.surplus_offers
        SET checkout_reserved_quantity = GREATEST(0, checkout_reserved_quantity - NEW.quantity),
            updated_at = NOW()
        WHERE id = v_offer.id;
        IF v_offer.status = 'ACTIVE' AND v_offer.collection_deadline <= NOW() THEN
          UPDATE public.inventory SET reserved_quantity = GREATEST(0, reserved_quantity - v_offer.remaining_quantity), updated_at = NOW()
          WHERE food_item_id = NEW.food_item_id;
          UPDATE public.surplus_offers SET remaining_quantity = 0, status = 'EXPIRED', updated_at = NOW()
          WHERE id = v_offer.id;
        END IF;
      END IF;
      UPDATE public.surplus_offer_sales SET status = 'RELEASED' WHERE id = v_sale.id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_surplus_offer_allocation() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_restore_surplus_offer_allocation
AFTER UPDATE OF status ON public.inventory_reservations
FOR EACH ROW EXECUTE FUNCTION public.restore_surplus_offer_allocation();

CREATE OR REPLACE FUNCTION public.mark_surplus_offer_sale_paid()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sale RECORD;
BEGIN
  IF NEW.payment_status = 'PAID'::public.payment_status AND OLD.payment_status IS DISTINCT FROM 'PAID'::public.payment_status THEN
    FOR v_sale IN SELECT * FROM public.surplus_offer_sales WHERE order_id = NEW.id AND status = 'RESERVED' FOR UPDATE
    LOOP
      UPDATE public.surplus_offers
      SET checkout_reserved_quantity = GREATEST(0, checkout_reserved_quantity - v_sale.quantity),
          sold_quantity = sold_quantity + v_sale.quantity, updated_at = NOW()
      WHERE id = v_sale.offer_id;
      UPDATE public.surplus_offer_sales SET status = 'PAID', paid_at = NOW() WHERE id = v_sale.id;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_surplus_offer_sale_paid() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_mark_surplus_offer_sale_paid
AFTER UPDATE OF payment_status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.mark_surplus_offer_sale_paid();

CREATE OR REPLACE FUNCTION public.create_order_with_surplus_items(
  p_shop_id UUID,
  p_counter_id UUID DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::jsonb,
  p_special_instructions TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line RECORD;
  v_item public.food_items;
  v_inventory public.inventory;
  v_offer public.surplus_offers;
  v_order_result JSONB;
  v_order_id UUID;
  v_order_json JSONB;
  v_clean_items JSONB;
  v_subtotal INTEGER;
  v_service_charge INTEGER;
BEGIN
  IF auth.uid() IS NULL OR public.current_user_role() IS DISTINCT FROM 'STUDENT'::public.user_role THEN
    RAISE EXCEPTION 'Student sign in required';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart cannot be empty';
  END IF;
  PERFORM public.expire_surplus_offers();

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) elem
    GROUP BY elem ->> 'food_item_id'
    HAVING COUNT(*) > 1 AND BOOL_OR(NULLIF(elem ->> 'surplus_offer_id', '') IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'SURPLUS_UNAVAILABLE: a discounted item cannot appear in multiple cart lines';
  END IF;

  FOR v_line IN
    SELECT (elem ->> 'food_item_id')::uuid AS food_item_id,
      (elem ->> 'surplus_offer_id')::uuid AS offer_id,
      COALESCE((elem ->> 'quantity')::integer, 0) AS quantity
    FROM jsonb_array_elements(p_items) elem
    WHERE NULLIF(elem ->> 'surplus_offer_id', '') IS NOT NULL
    ORDER BY (elem ->> 'food_item_id')::uuid
  LOOP
    SELECT * INTO v_item FROM public.food_items WHERE id = v_line.food_item_id FOR UPDATE;
    SELECT * INTO v_inventory FROM public.inventory WHERE food_item_id = v_line.food_item_id FOR UPDATE;
    SELECT * INTO v_offer FROM public.surplus_offers WHERE id = v_line.offer_id FOR UPDATE;
    IF NOT FOUND OR v_offer.shop_id <> p_shop_id OR v_offer.food_item_id <> v_line.food_item_id
      OR v_offer.status <> 'ACTIVE' OR v_offer.collection_deadline <= NOW()
      OR v_offer.remaining_quantity < v_line.quantity OR v_line.quantity <= 0
      OR v_item.shop_id <> p_shop_id OR v_item.price_paise <> v_offer.original_price_paise
      OR v_offer.discounted_price_paise >= v_item.price_paise OR v_item.is_archived OR v_item.is_hidden
      OR NOT v_item.is_available OR NOT v_item.track_inventory THEN
      RAISE EXCEPTION 'SURPLUS_UNAVAILABLE: offer or reserved quantity is no longer valid';
    END IF;
    UPDATE public.surplus_offers
    SET remaining_quantity = remaining_quantity - v_line.quantity,
        checkout_reserved_quantity = checkout_reserved_quantity + v_line.quantity,
        updated_at = NOW()
    WHERE id = v_offer.id;
    UPDATE public.inventory
    SET reserved_quantity = reserved_quantity - v_line.quantity, updated_at = NOW()
    WHERE food_item_id = v_line.food_item_id AND reserved_quantity >= v_line.quantity;
    IF NOT FOUND THEN RAISE EXCEPTION 'SURPLUS_UNAVAILABLE: reserved offer stock is no longer available'; END IF;
  END LOOP;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'food_item_id', elem ->> 'food_item_id', 'quantity', elem ->> 'quantity'
  )), '[]'::jsonb)
  INTO v_clean_items FROM jsonb_array_elements(p_items) elem;
  v_order_result := public.create_order_with_items(p_shop_id, p_counter_id, v_clean_items, p_special_instructions);
  v_order_id := (v_order_result -> 'order' ->> 'id')::uuid;

  FOR v_line IN
    SELECT (elem ->> 'food_item_id')::uuid AS food_item_id,
      (elem ->> 'surplus_offer_id')::uuid AS offer_id,
      COALESCE((elem ->> 'quantity')::integer, 0) AS quantity
    FROM jsonb_array_elements(p_items) elem
    WHERE NULLIF(elem ->> 'surplus_offer_id', '') IS NOT NULL
  LOOP
    SELECT * INTO v_offer FROM public.surplus_offers WHERE id = v_line.offer_id;
    UPDATE public.order_items
    SET unit_price_paise = v_offer.discounted_price_paise,
        line_total_paise = v_offer.discounted_price_paise * quantity
    WHERE order_id = v_order_id AND food_item_id = v_line.food_item_id;
    INSERT INTO public.surplus_offer_sales (
      order_id, food_item_id, offer_id, quantity,
      original_unit_price_paise, discounted_unit_price_paise, savings_paise
    ) VALUES (
      v_order_id, v_line.food_item_id, v_line.offer_id, v_line.quantity,
      v_offer.original_price_paise, v_offer.discounted_price_paise,
      (v_offer.original_price_paise - v_offer.discounted_price_paise) * v_line.quantity
    );
  END LOOP;

  SELECT service_charge_paise INTO v_service_charge FROM public.orders WHERE id = v_order_id;
  SELECT COALESCE(SUM(line_total_paise), 0)::integer INTO v_subtotal FROM public.order_items WHERE order_id = v_order_id;
  UPDATE public.orders SET subtotal_paise = v_subtotal, total_paise = v_subtotal + v_service_charge, updated_at = NOW()
  WHERE id = v_order_id;
  SELECT to_jsonb(o) INTO v_order_json FROM public.orders o WHERE id = v_order_id;
  RETURN jsonb_set(v_order_result, '{order}', v_order_json, TRUE);
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_surplus_items(UUID, UUID, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order_with_surplus_items(UUID, UUID, JSONB, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_admin_surplus_analytics()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF auth.uid() IS NULL OR public.current_user_role() IS DISTINCT FROM 'SUPER_ADMIN'::public.user_role THEN
    RAISE EXCEPTION 'Super Admin authorization required';
  END IF;
  SELECT jsonb_build_object(
    'units_sold', COALESCE(SUM(s.quantity), 0)::integer,
    'revenue_paise', COALESCE(SUM(s.discounted_unit_price_paise * s.quantity), 0)::bigint,
    'student_savings_paise', COALESCE(SUM(s.savings_paise), 0)::bigint,
    'redemptions', COUNT(DISTINCT s.order_id)::integer
  ) INTO v_result
  FROM public.surplus_offer_sales s
  JOIN public.orders o ON o.id = s.order_id
  WHERE s.status = 'PAID' AND o.payment_status = 'PAID'::public.payment_status;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_surplus_analytics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_surplus_analytics() TO authenticated;

NOTIFY pgrst, 'reload schema';
