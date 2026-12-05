-- Give the trusted admin-manage-staff Edge Function only the table privileges
-- its provisioning and authorization operations require. RLS remains enabled.

-- Shop and optional counter validation performed by the service-role client.
GRANT SELECT (id, is_active) ON public.shops TO service_role;
GRANT SELECT (id, shop_id) ON public.counters TO service_role;

-- Profile lookup and profile updates. INSERT is intentionally omitted:
-- auth.users creation invokes handle_new_auth_user(), a SECURITY DEFINER trigger
-- that creates the default STUDENT profile and preferences.
GRANT SELECT (id, email, role, is_active) ON public.users TO service_role;
GRANT UPDATE (full_name, phone, role, is_active) ON public.users TO service_role;

-- Provisioning uses INSERT .. ON CONFLICT DO UPDATE and returns the staff row;
-- authorization management also reads and updates assignments.
GRANT SELECT ON public.shop_staff TO service_role;
GRANT INSERT (user_id, shop_id, counter_id, staff_role, is_authorized, authorized_by)
  ON public.shop_staff TO service_role;
GRANT UPDATE (user_id, shop_id, counter_id, staff_role, is_authorized, authorized_by)
  ON public.shop_staff TO service_role;

-- Audit writes are performed by the trusted Edge Function only.
GRANT INSERT (actor_id, actor_role, action, entity_type, entity_id, metadata)
  ON public.audit_logs TO service_role;
