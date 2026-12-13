-- A direct API call must not bypass the post-approval phone OTP step.
CREATE OR REPLACE FUNCTION private.guard_provider_profile_activation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone_confirmed_at timestamptz;
  v_application_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required'
      USING ERRCODE = '42501';
  END IF;

  SELECT user_row.phone_confirmed_at
    INTO v_phone_confirmed_at
  FROM auth.users AS user_row
  WHERE user_row.id = auth.uid();

  IF v_phone_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'Verify the registered phone number before provider storefront setup'
      USING ERRCODE = '42501';
  END IF;

  SELECT application.verification_status
    INTO v_application_status
  FROM public.provider_applications AS application
  WHERE application.id = NEW.application_id
    AND application.user_id = auth.uid();

  IF v_application_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'An approved identity application is required'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS provider_profile_activation_guard
  ON public.provider_profiles;

CREATE TRIGGER provider_profile_activation_guard
  BEFORE INSERT ON public.provider_profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_provider_profile_activation();

REVOKE ALL ON FUNCTION private.guard_provider_profile_activation()
  FROM PUBLIC, anon, authenticated;
