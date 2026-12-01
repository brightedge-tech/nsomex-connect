CREATE OR REPLACE FUNCTION public.search_public_providers_with_status(
  p_search text DEFAULT NULL,
  p_profession_id uuid DEFAULT NULL,
  p_country_id uuid DEFAULT NULL,
  p_region_id uuid DEFAULT NULL,
  p_city_id uuid DEFAULT NULL,
  p_service_id uuid DEFAULT NULL,
  p_available_only boolean DEFAULT false,
  p_before_created_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 20
)
RETURNS TABLE (
  provider_id uuid,
  professional_name text,
  description text,
  years_experience smallint,
  avatar_url text,
  availability_status text,
  service_mode text,
  created_at timestamptz,
  profession_names text[],
  service_area_labels text[],
  verification_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    directory.provider_id,
    directory.professional_name,
    directory.description,
    directory.years_experience,
    directory.avatar_url,
    directory.availability_status,
    directory.service_mode,
    directory.created_at,
    directory.profession_names,
    directory.service_area_labels,
    provider.verification_status
  FROM public.search_public_providers(
    p_search,
    p_profession_id,
    p_country_id,
    p_region_id,
    p_city_id,
    p_service_id,
    p_available_only,
    p_before_created_at,
    p_before_id,
    p_page_size
  ) AS directory
  JOIN public.provider_profiles AS provider
    ON provider.id = directory.provider_id
  WHERE private.provider_is_publicly_visible(provider.id);
$$;

REVOKE ALL ON FUNCTION public.search_public_providers_with_status(
  text,
  uuid,
  uuid,
  uuid,
  uuid,
  uuid,
  boolean,
  timestamptz,
  uuid,
  integer
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_public_providers_with_status(
  text,
  uuid,
  uuid,
  uuid,
  uuid,
  uuid,
  boolean,
  timestamptz,
  uuid,
  integer
) TO anon, authenticated;
