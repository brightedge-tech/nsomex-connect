-- Providers may publish their own storefront after identity approval and setup.
-- A complete storefront must have a profile image and a confirmed map pin.
CREATE OR REPLACE FUNCTION private.guard_provider_storefront_publication()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_application_status text;
BEGIN
  -- The setup RPC creates the initial storefront before the provider uploads
  -- the required profile image and confirms the map pin. Keep it as a draft.
  IF TG_OP = 'INSERT'
     AND NEW.publication_status = 'published'
     AND (NEW.logo_path IS NULL OR NEW.latitude IS NULL OR NEW.longitude IS NULL) THEN
    NEW.publication_status := 'draft';
    RETURN NEW;
  END IF;

  IF NEW.publication_status = 'published' THEN
    SELECT application.verification_status
      INTO v_application_status
    FROM public.provider_profiles AS provider
    JOIN public.provider_applications AS application
      ON application.id = provider.application_id
    WHERE provider.id = NEW.provider_id;

    IF v_application_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'Identity approval is required before publishing a storefront'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.logo_path IS NULL OR length(btrim(NEW.logo_path)) = 0 THEN
      RAISE EXCEPTION 'A storefront profile image is required before publishing'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN
      RAISE EXCEPTION 'A confirmed map location is required before publishing'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS provider_storefront_publication_guard
  ON public.provider_storefronts;

CREATE TRIGGER provider_storefront_publication_guard
  BEFORE INSERT OR UPDATE OF publication_status, logo_path, latitude, longitude
  ON public.provider_storefronts
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_provider_storefront_publication();

REVOKE ALL ON FUNCTION private.guard_provider_storefront_publication()
  FROM PUBLIC, anon, authenticated;
