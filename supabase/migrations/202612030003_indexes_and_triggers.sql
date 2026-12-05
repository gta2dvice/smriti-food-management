-- Module 1 Migration 0003: Performance Indexes and Integrity Triggers

-- Indexes for common shopkeeper, student, payment, and QR lookups
CREATE INDEX idx_counters_shop_id ON public.counters (shop_id);
CREATE INDEX idx_shop_staff_user_id ON public.shop_staff (user_id);
CREATE INDEX idx_shop_staff_shop_auth ON public.shop_staff (shop_id, is_authorized);

CREATE INDEX idx_food_categories_shop_sort ON public.food_categories (shop_id, sort_order);
CREATE INDEX idx_food_items_shop_avail ON public.food_items (shop_id, is_available, is_hidden, is_archived);
CREATE INDEX idx_food_items_category ON public.food_items (category_id);

CREATE INDEX idx_orders_shop_status_placed ON public.orders (shop_id, status, placed_at DESC);
CREATE INDEX idx_orders_student_placed ON public.orders (student_id, placed_at DESC);
CREATE INDEX idx_orders_placed_at ON public.orders (placed_at DESC);

CREATE INDEX idx_order_items_order_id ON public.order_items (order_id);
CREATE INDEX idx_inventory_res_expires ON public.inventory_reservations (status, expires_at);

CREATE INDEX idx_payments_order_id ON public.payments (order_id);
CREATE INDEX idx_payments_status_created ON public.payments (status, created_at);
CREATE INDEX idx_refunds_order_id ON public.refunds (order_id);
CREATE INDEX idx_order_events_order_created ON public.order_events (order_id, created_at ASC);
CREATE INDEX idx_notifications_user_unread ON public.notifications (user_id, is_read, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON public.audit_logs (entity_type, entity_id, created_at DESC);

-- Generic updated_at maintenance trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_user_preferences_updated_at BEFORE UPDATE ON public.user_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_shops_updated_at BEFORE UPDATE ON public.shops
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_counters_updated_at BEFORE UPDATE ON public.counters
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_shop_staff_updated_at BEFORE UPDATE ON public.shop_staff
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_food_categories_updated_at BEFORE UPDATE ON public.food_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_food_items_updated_at BEFORE UPDATE ON public.food_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_inventory_updated_at BEFORE UPDATE ON public.inventory
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_orders_updated_at BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_inventory_res_updated_at BEFORE UPDATE ON public.inventory_reservations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_payments_updated_at BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Automatically disable a food item when tracked available inventory reaches 0.
-- Does not auto-enable manually disabled items or overwrite inventory quantities.
CREATE OR REPLACE FUNCTION public.sync_inventory_availability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.stock_quantity - NEW.reserved_quantity) <= 0 THEN
    UPDATE public.food_items
    SET is_available = FALSE
    WHERE id = NEW.food_item_id
      AND track_inventory = TRUE
      AND is_available = TRUE;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_inventory_auto_unavailable
  AFTER INSERT OR UPDATE OF stock_quantity, reserved_quantity ON public.inventory
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_inventory_availability();

-- Prevent enabling availability on a tracked food item whose available stock is 0
CREATE OR REPLACE FUNCTION public.guard_food_item_inventory_availability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_available_stock INTEGER;
BEGIN
  IF NEW.track_inventory = TRUE AND NEW.is_available = TRUE THEN
    SELECT (stock_quantity - reserved_quantity)
    INTO v_available_stock
    FROM public.inventory
    WHERE food_item_id = NEW.id;

    IF FOUND AND v_available_stock <= 0 THEN
      NEW.is_available := FALSE;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_food_item_inventory_guard
  BEFORE INSERT OR UPDATE OF is_available, track_inventory ON public.food_items
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_food_item_inventory_availability();
