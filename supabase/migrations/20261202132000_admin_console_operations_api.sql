CREATE OR REPLACE FUNCTION public.admin_list_marketplace_providers(
  p_provider_type text,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_before_created_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 25
)
RETURNS TABLE (
  provider_id uuid,
  profile_id uuid,
  professional_name text,
  provider_type text,
  verification_status text,
  publication_status text,
  category_id uuid,
  category_name text,
  subcategory_id uuid,
  subcategory_name text,
  description text,
  email text,
  phone text,
  avatar_url text,
  logo_path text,
  cover_image_path text,
  business_address text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_permission text;
  v_search text := nullif(btrim(p_search), '');
BEGIN
  v_permission := CASE p_provider_type
    WHEN 'service_provider' THEN 'professionals:manage'
    WHEN 'business' THEN 'businesses:manage'
    WHEN 'restaurant' THEN 'restaurants:manage'
    WHEN 'transportation' THEN 'transport:manage'
    ELSE NULL
  END;
  IF v_permission IS NULL OR NOT private.admin_has_permission(v_permission) THEN
    RAISE EXCEPTION 'Marketplace management permission required' USING ERRCODE = '42501';
  END IF;
  IF (p_status IS NOT NULL AND p_status NOT IN (
       'pending', 'under_review', 'verified', 'rejected', 'suspended',
       'draft', 'published', 'removed'
     ))
     OR (p_before_created_at IS NULL) <> (p_before_id IS NULL)
     OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 50
     OR (v_search IS NOT NULL AND length(v_search) > 200) THEN
    RAISE EXCEPTION 'Invalid marketplace listing filters' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    provider.id,
    profile.id,
    provider.professional_name,
    storefront.provider_type,
    provider.verification_status,
    storefront.publication_status,
    storefront.category_id,
    category.name,
    storefront.subcategory_id,
    subcategory.name,
    provider.description,
    auth_user.email::text,
    profile.phone,
    profile.avatar_url,
    storefront.logo_path,
    storefront.cover_image_path,
    storefront.business_address,
    provider.created_at
  FROM public.provider_profiles AS provider
  JOIN public.profiles AS profile ON profile.id = provider.profile_id
  JOIN auth.users AS auth_user ON auth_user.id = profile.user_id
  JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
  LEFT JOIN public.service_categories AS category ON category.id = storefront.category_id
  LEFT JOIN public.service_categories AS subcategory ON subcategory.id = storefront.subcategory_id
  WHERE storefront.provider_type = p_provider_type
    AND (
      p_status IS NULL
      OR provider.verification_status = p_status
      OR storefront.publication_status = p_status
    )
    AND (
      v_search IS NULL
      OR provider.professional_name ILIKE '%' || v_search || '%'
      OR coalesce(provider.description, '') ILIKE '%' || v_search || '%'
      OR coalesce(profile.phone, '') ILIKE '%' || v_search || '%'
      OR coalesce(auth_user.email, '') ILIKE '%' || v_search || '%'
      OR coalesce(category.name, '') ILIKE '%' || v_search || '%'
      OR coalesce(subcategory.name, '') ILIKE '%' || v_search || '%'
    )
    AND (
      p_before_created_at IS NULL
      OR (provider.created_at, provider.id) < (p_before_created_at, p_before_id)
    )
  ORDER BY provider.created_at DESC, provider.id DESC
  LIMIT p_page_size;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_marketplace_listing(
  p_provider_id uuid,
  p_description text,
  p_category_id uuid,
  p_subcategory_id uuid,
  p_publication_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_type text;
  v_admin_profile_id uuid := private.current_profile_id();
  v_before jsonb;
  v_after jsonb;
  v_permission text;
BEGIN
  SELECT storefront.provider_type
  INTO v_type
  FROM public.provider_storefronts AS storefront
  WHERE storefront.provider_id = p_provider_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Marketplace listing not found' USING ERRCODE = 'P0002';
  END IF;
  v_permission := CASE v_type
    WHEN 'service_provider' THEN 'professionals:manage'
    WHEN 'business' THEN 'businesses:manage'
    WHEN 'restaurant' THEN 'restaurants:manage'
    WHEN 'transportation' THEN 'transport:manage'
    ELSE NULL
  END;
  IF v_permission IS NULL OR NOT private.admin_has_permission(v_permission) THEN
    RAISE EXCEPTION 'Marketplace management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_publication_status IS NULL OR p_publication_status NOT IN ('draft', 'published')
     OR (p_description IS NOT NULL AND length(p_description) > 10000)
     OR p_category_id IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM public.service_categories AS category
       WHERE category.id = p_category_id
         AND category.marketplace_type = v_type
         AND category.is_active
     )
     OR (
       p_subcategory_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM public.service_categories AS subcategory
         WHERE subcategory.id = p_subcategory_id
           AND subcategory.parent_category_id = p_category_id
           AND subcategory.marketplace_type = v_type
           AND subcategory.is_active
       )
     ) THEN
    RAISE EXCEPTION 'Invalid marketplace listing content' USING ERRCODE = '22023';
  END IF;
  IF p_publication_status = 'published' AND NOT EXISTS (
    SELECT 1
    FROM public.provider_profiles AS provider
    JOIN public.profiles AS profile ON profile.id = provider.profile_id
    JOIN public.provider_applications AS application
      ON application.id = provider.application_id
    WHERE provider.id = p_provider_id
      AND provider.verification_status = 'verified'
      AND application.verification_status = 'approved'
      AND profile.account_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Only active, verified listings can be published'
      USING ERRCODE = '23514';
  END IF;

  SELECT jsonb_build_object(
    'description', provider.description,
    'category_id', storefront.category_id,
    'subcategory_id', storefront.subcategory_id,
    'publication_status', storefront.publication_status
  )
  INTO v_before
  FROM public.provider_profiles AS provider
  JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
  WHERE provider.id = p_provider_id;

  UPDATE public.provider_profiles
  SET description = nullif(btrim(p_description), ''),
      updated_at = now()
  WHERE id = p_provider_id;
  UPDATE public.provider_storefronts
  SET category_id = p_category_id,
      subcategory_id = p_subcategory_id,
      publication_status = p_publication_status,
      updated_at = now()
  WHERE provider_id = p_provider_id;

  SELECT jsonb_build_object(
    'description', provider.description,
    'category_id', storefront.category_id,
    'subcategory_id', storefront.subcategory_id,
    'publication_status', storefront.publication_status
  )
  INTO v_after
  FROM public.provider_profiles AS provider
  JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
  WHERE provider.id = p_provider_id;

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    'listing.content_updated',
    'provider_profile',
    p_provider_id,
    jsonb_build_object('before', v_before, 'after', v_after)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_marketplace_inquiries(
  p_status text DEFAULT NULL,
  p_before_created_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 25
)
RETURNS TABLE (
  id uuid,
  inquiry_type text,
  transport_kind text,
  customer_name text,
  customer_phone text,
  provider_id uuid,
  provider_name text,
  status text,
  admin_note text,
  instructions text,
  pickup_location text,
  destination_location text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.admin_has_permission('enquiries:manage') THEN
    RAISE EXCEPTION 'Enquiry management permission required' USING ERRCODE = '42501';
  END IF;
  IF (p_status IS NOT NULL AND p_status NOT IN ('new', 'in_progress', 'resolved', 'dismissed'))
     OR (p_before_created_at IS NULL) <> (p_before_id IS NULL)
     OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid enquiry filters' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    inquiry.id,
    inquiry.inquiry_type,
    inquiry.transport_kind,
    coalesce(
      nullif(btrim(customer.display_name), ''),
      nullif(btrim(concat_ws(' ', customer.first_name, customer.last_name)), ''),
      'Customer'
    ),
    customer.phone,
    inquiry.provider_id,
    provider.professional_name,
    inquiry.admin_status,
    inquiry.admin_note,
    inquiry.instructions,
    inquiry.pickup_location,
    inquiry.destination_location,
    inquiry.created_at
  FROM public.marketplace_inquiries AS inquiry
  JOIN public.profiles AS customer ON customer.id = inquiry.customer_id
  JOIN public.provider_profiles AS provider ON provider.id = inquiry.provider_id
  WHERE p_status IS NULL OR inquiry.admin_status = p_status
  ORDER BY inquiry.created_at DESC, inquiry.id DESC
  LIMIT p_page_size;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_marketplace_inquiry(
  p_inquiry_id uuid,
  p_status text,
  p_admin_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_profile_id uuid := private.current_profile_id();
  v_before jsonb;
BEGIN
  IF NOT private.admin_has_permission('enquiries:manage') THEN
    RAISE EXCEPTION 'Enquiry management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_inquiry_id IS NULL OR p_status NOT IN ('new', 'in_progress', 'resolved', 'dismissed')
     OR (p_admin_note IS NOT NULL AND length(p_admin_note) > 5000) THEN
    RAISE EXCEPTION 'Invalid enquiry update' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object('status', inquiry.admin_status, 'note', inquiry.admin_note)
  INTO v_before
  FROM public.marketplace_inquiries AS inquiry
  WHERE inquiry.id = p_inquiry_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Enquiry not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.marketplace_inquiries
  SET admin_status = p_status,
      admin_note = nullif(btrim(p_admin_note), ''),
      admin_updated_by = auth.uid(),
      admin_updated_at = now()
  WHERE id = p_inquiry_id;

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    'enquiry.status_updated',
    'marketplace_inquiry',
    p_inquiry_id,
    jsonb_build_object(
      'before', v_before,
      'after', jsonb_build_object('status', p_status, 'note', nullif(btrim(p_admin_note), ''))
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_reports(
  p_status text DEFAULT NULL,
  p_page_size integer DEFAULT 50
)
RETURNS TABLE (
  id uuid,
  reason text,
  description text,
  status text,
  reporter_id uuid,
  reporter_name text,
  reported_user_id uuid,
  reported_name text,
  booking_id uuid,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.admin_has_permission('reports:manage') THEN
    RAISE EXCEPTION 'Report management permission required' USING ERRCODE = '42501';
  END IF;
  IF (p_status IS NOT NULL AND p_status NOT IN ('open', 'investigating', 'resolved', 'dismissed'))
     OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid report filters' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    report.id,
    report.reason,
    report.description,
    report.status,
    report.reporter_id,
    coalesce(
      nullif(btrim(reporter.display_name), ''),
      nullif(btrim(concat_ws(' ', reporter.first_name, reporter.last_name)), ''),
      'User'
    ),
    report.reported_user_id,
    coalesce(
      nullif(btrim(reported.display_name), ''),
      nullif(btrim(concat_ws(' ', reported.first_name, reported.last_name)), ''),
      'User'
    ),
    report.booking_id,
    report.created_at,
    report.updated_at
  FROM public.reports AS report
  JOIN public.profiles AS reporter ON reporter.id = report.reporter_id
  LEFT JOIN public.profiles AS reported ON reported.id = report.reported_user_id
  WHERE p_status IS NULL OR report.status = p_status
  ORDER BY report.created_at DESC, report.id DESC
  LIMIT p_page_size;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_report_status(
  p_report_id uuid,
  p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_profile_id uuid := private.current_profile_id();
  v_old_status text;
BEGIN
  IF NOT private.admin_has_permission('reports:manage') THEN
    RAISE EXCEPTION 'Report management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_report_id IS NULL OR p_status NOT IN ('open', 'investigating', 'resolved', 'dismissed') THEN
    RAISE EXCEPTION 'Invalid report status' USING ERRCODE = '22023';
  END IF;
  SELECT report.status INTO v_old_status
  FROM public.reports AS report
  WHERE report.id = p_report_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found' USING ERRCODE = 'P0002'; END IF;

  UPDATE public.reports
  SET status = p_status, updated_at = now()
  WHERE id = p_report_id;
  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    'report.status_updated',
    'report',
    p_report_id,
    jsonb_build_object('previous_status', v_old_status, 'new_status', p_status)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_bookings(
  p_status text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_page_size integer DEFAULT 100
)
RETURNS TABLE (
  booking_id uuid,
  status text,
  customer_name text,
  provider_name text,
  service_name text,
  scheduled_date date,
  scheduled_time time,
  agreed_price numeric,
  currency_code text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_search text := nullif(btrim(p_search), '');
BEGIN
  IF NOT private.admin_has_permission('bookings:manage') THEN
    RAISE EXCEPTION 'Booking management permission required' USING ERRCODE = '42501';
  END IF;
  IF (p_status IS NOT NULL AND p_status NOT IN (
       'pending', 'accepted', 'provider_on_way', 'arrived', 'in_progress',
       'provider_completed', 'completed', 'cancelled', 'disputed'
     ))
     OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 200
     OR (v_search IS NOT NULL AND length(v_search) > 200) THEN
    RAISE EXCEPTION 'Invalid booking filters' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    booking.id,
    booking.status,
    coalesce(
      nullif(btrim(customer.display_name), ''),
      nullif(btrim(concat_ws(' ', customer.first_name, customer.last_name)), ''),
      'Customer'
    ),
    provider.professional_name,
    service.name,
    booking.scheduled_date,
    booking.scheduled_time,
    booking.agreed_price,
    currency.code,
    booking.created_at
  FROM public.bookings AS booking
  JOIN public.profiles AS customer ON customer.id = booking.customer_id
  JOIN public.provider_profiles AS provider ON provider.id = booking.provider_id
  JOIN public.services AS service ON service.id = booking.service_id
  JOIN public.currencies AS currency ON currency.id = booking.currency_id
  WHERE (p_status IS NULL OR booking.status = p_status)
    AND (
      v_search IS NULL
      OR booking.id::text ILIKE '%' || v_search || '%'
      OR coalesce(customer.display_name, '') ILIKE '%' || v_search || '%'
      OR concat_ws(' ', customer.first_name, customer.last_name) ILIKE '%' || v_search || '%'
      OR provider.professional_name ILIKE '%' || v_search || '%'
      OR service.name ILIKE '%' || v_search || '%'
    )
  ORDER BY booking.created_at DESC, booking.id DESC
  LIMIT p_page_size;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_marketplace_providers(
  text, text, text, timestamptz, uuid, integer
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_marketplace_listing(
  uuid, text, uuid, uuid, text
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_marketplace_inquiries(
  text, timestamptz, uuid, integer
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_marketplace_inquiry(uuid, text, text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_reports(text, integer)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_report_status(uuid, text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_bookings(text, text, integer)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_list_marketplace_providers(
  text, text, text, timestamptz, uuid, integer
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_marketplace_listing(
  uuid, text, uuid, uuid, text
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_marketplace_inquiries(
  text, timestamptz, uuid, integer
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_marketplace_inquiry(uuid, text, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_reports(text, integer)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_report_status(uuid, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_bookings(text, text, integer)
  TO authenticated;
