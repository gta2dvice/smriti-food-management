-- Module 2 Migration 0004: Authentication Triggers, RBAC Helpers & Row Level Security (RLS)
-- Target: Supabase PostgreSQL 17
-- Security invariants:
--   1. Zero anon access to any public application table.
--   2. Zero recursive RLS policies (all role/shop lookups use SECURITY DEFINER helpers).
--   3. Frontend/JWT user_metadata is NEVER trusted for roles or permissions.
--   4. Users cannot self-promote roles or modify their own shop assignments.

-- ============================================================================
-- 1. LOCK DOWN DEFAULT PRIVILEGES
-- ============================================================================
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;

-- Grant minimal table privileges to authenticated (enforced by RLS below)
GRANT SELECT ON
  public.shops,
  public.counters,
  public.shop_staff,
  public.food_categories,
  public.food_items,
  public.inventory,
  public.orders,
  public.order_items,
  public.inventory_reservations,
  public.payments,
  public.refunds,
  public.order_events,
  public.pickup_records,
  public.audit_logs
TO authenticated;

GRANT SELECT, UPDATE (full_name, phone) ON public.users TO authenticated;
GRANT SELECT, INSERT, UPDATE (language, sound_enabled, voice_enabled) ON public.user_preferences TO authenticated;
GRANT SELECT, UPDATE (is_read) ON public.notifications TO authenticated;

-- Shopkeeper / Admin managed tables (row & shop-level scope enforced by RLS)
GRANT INSERT, UPDATE, DELETE ON
  public.food_categories,
  public.food_items,
  public.inventory
TO authenticated;

GRANT INSERT, UPDATE, DELETE ON
  public.shops,
  public.counters,
  public.shop_staff
TO authenticated;

-- qr_tokens & payment_webhook_events remain completely inaccessible to anon and authenticated.
-- Only service_role / SECURITY DEFINER server functions can touch them.

-- ============================================================================
-- 2. NON-RECURSIVE RBAC HELPER FUNCTIONS (SECURITY DEFINER)
-- ============================================================================

-- Returns the active role of the current authenticated user from public.users, or NULL.
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.id = auth.uid()
    AND u.is_active = TRUE
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

-- Returns TRUE only if the current authenticated user is an active SUPER_ADMIN.
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(public.current_user_role() = 'SUPER_ADMIN'::public.user_role, FALSE);
$$;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

-- Returns TRUE only if the caller is an active user whose role is in p_allowed_roles
-- AND who has an authorised shop_staff assignment for p_shop_id matching their role.
CREATE OR REPLACE FUNCTION public.is_authorized_shop_staff(
  p_shop_id UUID,
  p_allowed_roles public.user_role[] DEFAULT ARRAY['SHOPKEEPER'::public.user_role, 'KITCHEN_STAFF'::public.user_role]
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    INNER JOIN public.shop_staff ss
      ON ss.user_id = u.id
    WHERE u.id = auth.uid()
      AND u.is_active = TRUE
      AND u.role = ANY (p_allowed_roles)
      AND ss.shop_id = p_shop_id
      AND ss.staff_role = u.role
      AND ss.is_authorized = TRUE
  );
$$;

REVOKE ALL ON FUNCTION public.is_authorized_shop_staff(UUID, public.user_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_authorized_shop_staff(UUID, public.user_role[]) TO authenticated, service_role;

-- Lightweight unauthenticated health check (exposes zero table rows)
CREATE OR REPLACE FUNCTION public.health_ping()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object('ok', TRUE, 'timestamp', NOW());
$$;

REVOKE ALL ON FUNCTION public.health_ping() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.health_ping() TO anon, authenticated, service_role;

-- ============================================================================
-- 3. SIGNUP PROFILE TRIGGER & ANTI-ESCALATION GUARDS
-- ============================================================================

-- Automatically provisions a STUDENT profile + preference row on Supabase Auth signup.
-- Ignores any client-supplied role metadata. Safely handles missing/invalid metadata and duplicate IDs.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_full_name TEXT;
  v_email TEXT;
  v_phone TEXT;
  v_lang_raw TEXT;
  v_lang public.app_language;
BEGIN
  v_full_name := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''), '');
  v_email := NULLIF(btrim(NEW.email), '');
  v_phone := COALESCE(
    NULLIF(btrim(NEW.phone), ''),
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'phone'), '')
  );

  -- Avoid crashing signup if an unverified optional metadata phone collides with an existing user
  IF v_phone IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.users u WHERE u.phone = v_phone AND u.id <> NEW.id
  ) THEN
    v_phone := NULL;
  END IF;

  v_lang_raw := lower(COALESCE(NEW.raw_user_meta_data ->> 'language', 'en'));
  v_lang := CASE
    WHEN v_lang_raw = 'hi' THEN 'hi'::public.app_language
    ELSE 'en'::public.app_language
  END;

  INSERT INTO public.users (id, full_name, phone, email, role, is_active)
  VALUES (NEW.id, v_full_name, v_phone, v_email, 'STUDENT'::public.user_role, TRUE)
  ON CONFLICT (id) DO UPDATE
  SET
    email = COALESCE(EXCLUDED.email, public.users.email),
    phone = COALESCE(public.users.phone, EXCLUDED.phone),
    full_name = CASE
      WHEN public.users.full_name = '' THEN EXCLUDED.full_name
      ELSE public.users.full_name
    END;

  INSERT INTO public.user_preferences (user_id, language)
  VALUES (NEW.id, v_lang)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- Idempotent fallback RPC so an authenticated user whose auth.users row pre-dated this trigger
-- can initialise their STUDENT profile without ever escalating privileges.
CREATE OR REPLACE FUNCTION public.ensure_my_profile()
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_auth RECORD;
  v_profile public.users;
  v_lang public.app_language := 'en';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_profile FROM public.users WHERE id = v_uid;
  IF FOUND THEN
    RETURN v_profile;
  END IF;

  SELECT id, email, phone, raw_user_meta_data
  INTO v_auth
  FROM auth.users
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auth user not found';
  END IF;

  IF lower(COALESCE(v_auth.raw_user_meta_data ->> 'language', 'en')) = 'hi' THEN
    v_lang := 'hi'::public.app_language;
  END IF;

  INSERT INTO public.users (id, full_name, email, phone, role, is_active)
  VALUES (
    v_uid,
    COALESCE(NULLIF(btrim(v_auth.raw_user_meta_data ->> 'full_name'), ''), ''),
    NULLIF(btrim(v_auth.email), ''),
    NULLIF(btrim(v_auth.phone), ''),
    'STUDENT'::public.user_role,
    TRUE
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_preferences (user_id, language)
  VALUES (v_uid, v_lang)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_profile FROM public.users WHERE id = v_uid;
  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_my_profile() TO authenticated;

-- Defense-in-depth trigger preventing any non-admin client from modifying role or active status
CREATE OR REPLACE FUNCTION public.guard_user_sensitive_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Allow trusted database owner / Supabase service_role operations
  IF current_user IN ('postgres', 'supabase_admin')
     OR current_setting('request.jwt.claim.role', TRUE) = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_super_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Forbidden: role changes require server-side super_admin authorization';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Forbidden: account activation changes require super_admin authorization';
    END IF;
  END IF;

  -- Prevent a super_admin from accidentally deactivating or demoting themselves in-app
  IF NEW.id = auth.uid() AND (NEW.is_active = FALSE OR NEW.role IS DISTINCT FROM OLD.role) THEN
    RAISE EXCEPTION 'Forbidden: cannot demote or deactivate your own active account';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_user_sensitive_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_user_sensitive_columns ON public.users;
CREATE TRIGGER trg_guard_user_sensitive_columns
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_user_sensitive_columns();

-- ============================================================================
-- 4. ENABLE ROW LEVEL SECURITY ON ALL 19 TABLES
-- ============================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pickup_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 5. RLS POLICIES (RESTRICTIVE, ROLE & SHOP SCOPED)
-- ============================================================================

-- ---- users ----
CREATE POLICY users_select_own_or_admin ON public.users
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_super_admin());

CREATE POLICY users_update_own_safe_fields ON public.users
  FOR UPDATE TO authenticated
  USING (id = auth.uid() AND is_active = TRUE)
  WITH CHECK (id = auth.uid() AND is_active = TRUE);

CREATE POLICY users_admin_update ON public.users
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ---- user_preferences ----
CREATE POLICY user_prefs_select_own ON public.user_preferences
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY user_prefs_insert_own ON public.user_preferences
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY user_prefs_update_own ON public.user_preferences
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ---- shops ----
CREATE POLICY shops_select_active_or_staff_or_admin ON public.shops
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(id)
    OR (is_active = TRUE AND public.current_user_role() IS NOT NULL)
  );

CREATE POLICY shops_admin_all ON public.shops
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ---- counters ----
CREATE POLICY counters_select_scoped ON public.counters
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id)
    OR (
      is_active = TRUE
      AND public.current_user_role() IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.is_active = TRUE)
    )
  );

CREATE POLICY counters_admin_all ON public.counters
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ---- shop_staff ----
CREATE POLICY shop_staff_select_own_or_admin ON public.shop_staff
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_super_admin());

CREATE POLICY shop_staff_admin_insert ON public.shop_staff
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin());

CREATE POLICY shop_staff_admin_update ON public.shop_staff
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE POLICY shop_staff_admin_delete ON public.shop_staff
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- ---- food_categories ----
CREATE POLICY food_categories_select_scoped ON public.food_categories
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id)
    OR (
      is_active = TRUE
      AND public.current_user_role() IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.is_active = TRUE)
    )
  );

CREATE POLICY food_categories_write_shopkeeper_or_admin ON public.food_categories
  FOR ALL TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  )
  WITH CHECK (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  );

-- ---- food_items ----
CREATE POLICY food_items_select_scoped ON public.food_items
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
    OR (
      is_archived = FALSE
      AND public.is_authorized_shop_staff(shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
    )
    OR (
      is_hidden = FALSE
      AND is_archived = FALSE
      AND public.current_user_role() IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.is_active = TRUE)
    )
  );

CREATE POLICY food_items_write_shopkeeper_or_admin ON public.food_items
  FOR ALL TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  )
  WITH CHECK (
    public.is_super_admin()
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
  );

-- ---- inventory ----
CREATE POLICY inventory_select_scoped ON public.inventory
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.food_items fi
      WHERE fi.id = food_item_id
        AND (
          public.is_authorized_shop_staff(fi.shop_id)
          OR (fi.is_hidden = FALSE AND fi.is_archived = FALSE AND public.current_user_role() IS NOT NULL)
        )
    )
  );

CREATE POLICY inventory_write_shopkeeper_or_admin ON public.inventory
  FOR ALL TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.food_items fi
      WHERE fi.id = food_item_id
        AND public.is_authorized_shop_staff(fi.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
    )
  )
  WITH CHECK (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.food_items fi
      WHERE fi.id = food_item_id
        AND public.is_authorized_shop_staff(fi.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
    )
  );

-- ---- orders (read-only via RLS; all state transitions via RPC / Edge Functions) ----
CREATE POLICY orders_select_scoped ON public.orders
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
    OR public.is_authorized_shop_staff(shop_id, ARRAY['SHOPKEEPER'::public.user_role])
    OR (
      status IN ('PREPARING'::public.order_status, 'READY_FOR_PICKUP'::public.order_status)
      AND public.is_authorized_shop_staff(shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
    )
  );

-- ---- order_items (mirrors orders visibility; zero direct client writes) ----
CREATE POLICY order_items_select_scoped ON public.order_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          public.is_super_admin()
          OR (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          OR (
            o.status IN ('PREPARING'::public.order_status, 'READY_FOR_PICKUP'::public.order_status)
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
          )
        )
    )
  );

-- ---- inventory_reservations (admin audit read only) ----
CREATE POLICY inventory_reservations_admin_select ON public.inventory_reservations
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

-- ---- payments (student own order, shopkeeper own shop, admin; zero direct writes) ----
CREATE POLICY payments_select_scoped ON public.payments
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
        )
    )
  );

-- ---- payment_webhook_events (server/service_role only — zero client policies) ----
-- Intentionally no policies for anon or authenticated.

-- ---- refunds ----
CREATE POLICY refunds_select_scoped ON public.refunds
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
        )
    )
  );

-- ---- qr_tokens (server/Edge Function only — zero client policies) ----
-- Intentionally no policies for anon or authenticated.

-- ---- order_events ----
CREATE POLICY order_events_select_scoped ON public.order_events
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
          OR (
            o.status IN ('PREPARING'::public.order_status, 'READY_FOR_PICKUP'::public.order_status)
            AND public.is_authorized_shop_staff(o.shop_id, ARRAY['KITCHEN_STAFF'::public.user_role])
          )
        )
    )
  );

-- ---- pickup_records ----
CREATE POLICY pickup_records_select_scoped ON public.pickup_records
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND (
          (o.student_id = auth.uid() AND public.current_user_role() IS NOT NULL)
          OR public.is_authorized_shop_staff(o.shop_id, ARRAY['SHOPKEEPER'::public.user_role])
        )
    )
  );

-- ---- notifications ----
CREATE POLICY notifications_select_own ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.current_user_role() IS NOT NULL);

CREATE POLICY notifications_update_own_read ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.current_user_role() IS NOT NULL)
  WITH CHECK (user_id = auth.uid() AND public.current_user_role() IS NOT NULL);

-- ---- audit_logs (super_admin read only; zero client writes) ----
CREATE POLICY audit_logs_admin_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_super_admin());
