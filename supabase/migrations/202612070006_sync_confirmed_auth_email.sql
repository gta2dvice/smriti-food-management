-- Keep the public profile email in step with the verified Supabase Auth email.
-- Supabase updates auth.users.email only after its configured email-confirmation flow succeeds.
CREATE OR REPLACE FUNCTION public.sync_confirmed_auth_email_to_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.users
  SET email = NEW.email
  WHERE id = NEW.id
    AND email IS DISTINCT FROM NEW.email;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_confirmed_auth_email_to_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW
  WHEN (OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public.sync_confirmed_auth_email_to_profile();
