CREATE POLICY service_categories_admin_manager_read
  ON public.service_categories FOR SELECT TO authenticated
  USING (private.admin_has_permission('categories:manage'));
CREATE POLICY professions_admin_manager_read
  ON public.professions FOR SELECT TO authenticated
  USING (private.admin_has_permission('categories:manage'));
CREATE POLICY services_admin_manager_read
  ON public.services FOR SELECT TO authenticated
  USING (private.admin_has_permission('categories:manage'));

CREATE OR REPLACE FUNCTION public.admin_get_console_context()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := private.current_admin_role();
  v_permissions text[] := ARRAY[]::text[];
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(array_agg(permission), ARRAY[]::text[])
  INTO v_permissions
  FROM unnest(ARRAY[
    'dashboard:view', 'homepage:manage', 'media:manage',
    'professionals:manage', 'businesses:manage', 'restaurants:manage',
    'transport:manage', 'subscriptions:manage', 'promotions:manage',
    'categories:manage', 'bookings:manage', 'enquiries:manage',
    'reports:manage', 'audit:read', 'roles:manage'
  ]) AS permission
  WHERE private.admin_has_permission(permission);

  RETURN jsonb_build_object(
    'role', v_role,
    'permissions', to_jsonb(v_permissions),
    'user_id', auth.uid()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_users_with_roles()
RETURNS TABLE (
  user_id uuid,
  email text,
  display_name text,
  role text,
  is_active boolean,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.admin_has_permission('roles:manage') THEN
    RAISE EXCEPTION 'Super Admin access required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    assignment.user_id,
    auth_user.email::text,
    coalesce(
      nullif(btrim(profile.display_name), ''),
      nullif(btrim(concat_ws(' ', profile.first_name, profile.last_name)), '')
    ),
    assignment.role,
    assignment.is_active,
    assignment.created_at
  FROM public.admin_role_assignments AS assignment
  JOIN auth.users AS auth_user ON auth_user.id = assignment.user_id
  JOIN public.profiles AS profile ON profile.user_id = assignment.user_id
  ORDER BY assignment.created_at DESC, assignment.user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_search_role_candidates(p_search text DEFAULT NULL)
RETURNS TABLE (
  user_id uuid,
  email text,
  display_name text,
  role text,
  is_active boolean,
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
  IF NOT private.admin_has_permission('roles:manage') THEN
    RAISE EXCEPTION 'Super Admin access required' USING ERRCODE = '42501';
  END IF;
  IF v_search IS NOT NULL AND length(v_search) > 200 THEN
    RAISE EXCEPTION 'Search text must not exceed 200 characters'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    auth_user.id,
    auth_user.email::text,
    coalesce(
      nullif(btrim(profile.display_name), ''),
      nullif(btrim(concat_ws(' ', profile.first_name, profile.last_name)), '')
    ),
    coalesce(assignment.role, CASE WHEN profile.role = 'admin' THEN 'super_admin' END),
    coalesce(assignment.is_active, profile.role = 'admin'),
    auth_user.created_at
  FROM auth.users AS auth_user
  JOIN public.profiles AS profile ON profile.user_id = auth_user.id
  LEFT JOIN public.admin_role_assignments AS assignment
    ON assignment.user_id = auth_user.id
  WHERE v_search IS NULL
    OR auth_user.email ILIKE '%' || v_search || '%'
    OR profile.display_name ILIKE '%' || v_search || '%'
    OR concat_ws(' ', profile.first_name, profile.last_name) ILIKE '%' || v_search || '%'
  ORDER BY auth_user.created_at DESC, auth_user.id
  LIMIT 50;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_role(
  p_user_id uuid,
  p_role text,
  p_is_active boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_profile_id uuid := private.current_profile_id();
  v_previous jsonb;
  v_target_exists boolean;
  v_remaining_super_admins bigint;
BEGIN
  IF NOT private.admin_has_permission('roles:manage') THEN
    RAISE EXCEPTION 'Super Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL
     OR p_role NOT IN ('super_admin', 'content_manager', 'business_manager', 'support_manager')
     OR p_is_active IS NULL THEN
    RAISE EXCEPTION 'Invalid administrator role assignment' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id)
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'User account not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT jsonb_build_object('role', assignment.role, 'is_active', assignment.is_active)
  INTO v_previous
  FROM public.admin_role_assignments AS assignment
  WHERE assignment.user_id = p_user_id
  FOR UPDATE;

  IF p_role <> 'super_admin' OR NOT p_is_active THEN
    SELECT count(DISTINCT candidate.user_id)
    INTO v_remaining_super_admins
    FROM (
      SELECT assignment.user_id
      FROM public.admin_role_assignments AS assignment
      WHERE assignment.role = 'super_admin'
        AND assignment.is_active
        AND assignment.user_id <> p_user_id
      UNION
      SELECT profile.user_id
      FROM public.profiles AS profile
      WHERE profile.role = 'admin'
        AND profile.user_id <> p_user_id
        AND NOT EXISTS (
          SELECT 1
          FROM public.admin_role_assignments AS assignment
          WHERE assignment.user_id = profile.user_id
        )
    ) AS candidate;
    IF v_remaining_super_admins = 0 THEN
      RAISE EXCEPTION 'At least one active Super Admin must remain'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  INSERT INTO public.admin_role_assignments (user_id, role, is_active, assigned_by)
  VALUES (p_user_id, p_role, p_is_active, auth.uid())
  ON CONFLICT (user_id) DO UPDATE
  SET role = EXCLUDED.role,
      is_active = EXCLUDED.is_active,
      assigned_by = EXCLUDED.assigned_by,
      updated_at = now();

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    'admin.role_assigned',
    'admin_user',
    p_user_id,
    jsonb_build_object(
      'before', coalesce(v_previous, '{}'::jsonb),
      'after', jsonb_build_object('role', p_role, 'is_active', p_is_active)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_dashboard_metrics()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.admin_has_permission('dashboard:view') THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'total_users', (SELECT count(*) FROM public.profiles),
    'total_professionals', (
      SELECT count(*)
      FROM public.provider_storefronts AS storefront
      WHERE storefront.provider_type = 'service_provider'
    ),
    'total_businesses', (
      SELECT count(*)
      FROM public.provider_storefronts AS storefront
      WHERE storefront.provider_type = 'business'
    ),
    'total_restaurants', (
      SELECT count(*)
      FROM public.provider_storefronts AS storefront
      WHERE storefront.provider_type = 'restaurant'
    ),
    'total_transport_providers', (
      SELECT count(*)
      FROM public.provider_storefronts AS storefront
      WHERE storefront.provider_type = 'transportation'
    ),
    'total_bookings', (SELECT count(*) FROM public.bookings),
    'pending_bookings', (
      SELECT count(*) FROM public.bookings AS booking WHERE booking.status = 'pending'
    ),
    'new_enquiries', (
      SELECT count(*)
      FROM public.marketplace_inquiries AS inquiry
      WHERE inquiry.admin_status = 'new'
    ),
    'pending_business_approvals', (
      SELECT count(*)
      FROM public.provider_applications AS application
      WHERE application.provider_type IN ('business', 'restaurant')
        AND application.verification_status IN ('pending', 'requires_documents')
    ),
    'pending_professional_approvals', (
      SELECT count(*)
      FROM public.provider_applications AS application
      WHERE application.provider_type = 'individual'
        AND application.verification_status IN ('pending', 'requires_documents')
    ),
    'active_premium_subscriptions', (
      SELECT count(DISTINCT subscription.provider_id)
      FROM (
        SELECT assignment.provider_id
        FROM public.provider_subscription_assignments AS assignment
        JOIN public.subscription_plans AS plan ON plan.id = assignment.plan_id
        WHERE assignment.status = 'active'
          AND assignment.starts_at <= now()
          AND assignment.expires_at > now()
          AND plan.plan_tier = 'premium'
          AND assignment.payment_status IN ('verified', 'not_applicable')
        UNION
        SELECT annual.provider_id
        FROM public.provider_annual_subscriptions AS annual
        WHERE annual.status = 'active'
          AND annual.valid_from <= now()
          AND annual.valid_until > now()
      ) AS subscription
    ),
    'active_campaigns', (
      SELECT count(*)
      FROM public.promotion_campaigns AS campaign
      WHERE campaign.status = 'active'
        AND campaign.starts_at <= now()
        AND campaign.ends_at > now()
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_audit_events(p_limit integer DEFAULT 50)
RETURNS TABLE (
  id bigint,
  admin_user_id uuid,
  admin_name text,
  action text,
  target_type text,
  target_id uuid,
  metadata jsonb,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.admin_has_permission('audit:read') THEN
    RAISE EXCEPTION 'Administrator audit access required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Audit page size must be between 1 and 100' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    action.id,
    action.admin_user_id,
    coalesce(
      nullif(btrim(profile.display_name), ''),
      nullif(btrim(concat_ws(' ', profile.first_name, profile.last_name)), ''),
      auth_user.email,
      'Administrator'
    ),
    action.action,
    action.target_type,
    action.target_id,
    action.metadata,
    action.created_at
  FROM public.admin_actions AS action
  JOIN public.profiles AS profile ON profile.id = action.admin_user_id
  LEFT JOIN auth.users AS auth_user ON auth_user.id = profile.user_id
  ORDER BY action.created_at DESC, action.id DESC
  LIMIT p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_public_homepage_content(p_language text DEFAULT 'en')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_language text := coalesce(p_language, 'en');
BEGIN
  IF v_language NOT IN ('en', 'fr') THEN
    RAISE EXCEPTION 'Unsupported homepage language' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'domain_cards', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'card_key', card.card_key,
        'title', CASE WHEN v_language = 'fr' THEN card.title_fr ELSE card.title_en END,
        'description', CASE WHEN v_language = 'fr' THEN card.description_fr ELSE card.description_en END,
        'image_path', media.storage_path,
        'sort_order', card.sort_order
      ) ORDER BY card.sort_order, card.card_key)
      FROM public.homepage_domain_cards AS card
      LEFT JOIN public.admin_media_assets AS media ON media.id = card.image_asset_id
      WHERE card.is_published AND card.is_visible
    ), '[]'::jsonb),
    'sections', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'section_key', section.section_key,
        'title', CASE WHEN v_language = 'fr' THEN section.title_fr ELSE section.title_en END,
        'sort_order', section.sort_order
      ) ORDER BY section.sort_order, section.section_key)
      FROM public.homepage_sections AS section
      WHERE section.is_visible
    ), '[]'::jsonb),
    'banners', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', banner.id,
        'title', CASE WHEN v_language = 'fr' THEN banner.title_fr ELSE banner.title_en END,
        'description', CASE WHEN v_language = 'fr' THEN banner.description_fr ELSE banner.description_en END,
        'image_path', media.storage_path,
        'target_path', banner.target_path,
        'sort_order', banner.sort_order
      ) ORDER BY banner.sort_order, banner.id)
      FROM public.homepage_banners AS banner
      LEFT JOIN public.admin_media_assets AS media ON media.id = banner.image_asset_id
      WHERE banner.is_published AND banner.is_visible
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_homepage_card(
  p_card_key text,
  p_title_en text,
  p_title_fr text,
  p_description_en text,
  p_description_fr text,
  p_image_asset_id uuid,
  p_is_visible boolean,
  p_sort_order integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_profile_id uuid := private.current_profile_id();
BEGIN
  IF NOT private.admin_has_permission('homepage:manage') THEN
    RAISE EXCEPTION 'Homepage content permission required' USING ERRCODE = '42501';
  END IF;
  IF p_card_key NOT IN ('services', 'businesses', 'restaurants', 'transport')
     OR length(btrim(coalesce(p_title_en, ''))) NOT BETWEEN 1 AND 100
     OR length(btrim(coalesce(p_title_fr, ''))) NOT BETWEEN 1 AND 100
     OR length(btrim(coalesce(p_description_en, ''))) NOT BETWEEN 1 AND 500
     OR length(btrim(coalesce(p_description_fr, ''))) NOT BETWEEN 1 AND 500
     OR p_is_visible IS NULL OR p_sort_order NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'Invalid homepage card content' USING ERRCODE = '22023';
  END IF;
  IF p_image_asset_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.admin_media_assets AS media WHERE media.id = p_image_asset_id
  ) THEN
    RAISE EXCEPTION 'Selected media asset does not exist' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.homepage_domain_cards
  SET title_en = btrim(p_title_en),
      title_fr = btrim(p_title_fr),
      description_en = btrim(p_description_en),
      description_fr = btrim(p_description_fr),
      image_asset_id = p_image_asset_id,
      is_visible = p_is_visible,
      is_published = true,
      sort_order = p_sort_order,
      updated_by = auth.uid(),
      updated_at = now(),
      published_at = now()
  WHERE card_key = p_card_key;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Homepage card not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    'homepage.card_published',
    'homepage_domain_card',
    NULL,
    jsonb_build_object('card_key', p_card_key, 'visible', p_is_visible, 'sort_order', p_sort_order)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_homepage_section(
  p_section_key text,
  p_title_en text,
  p_title_fr text,
  p_is_visible boolean,
  p_sort_order integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_profile_id uuid := private.current_profile_id();
BEGIN
  IF NOT private.admin_has_permission('homepage:manage') THEN
    RAISE EXCEPTION 'Homepage content permission required' USING ERRCODE = '42501';
  END IF;
  IF p_section_key NOT IN (
       'nearby_professionals', 'featured_businesses',
       'featured_restaurants', 'featured_transport'
     )
     OR length(btrim(coalesce(p_title_en, ''))) NOT BETWEEN 1 AND 120
     OR length(btrim(coalesce(p_title_fr, ''))) NOT BETWEEN 1 AND 120
     OR p_is_visible IS NULL OR p_sort_order NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'Invalid homepage section content' USING ERRCODE = '22023';
  END IF;

  UPDATE public.homepage_sections
  SET title_en = btrim(p_title_en),
      title_fr = btrim(p_title_fr),
      is_visible = p_is_visible,
      sort_order = p_sort_order,
      updated_by = auth.uid(),
      updated_at = now(),
      published_at = now()
  WHERE section_key = p_section_key;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Homepage section not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, metadata
  )
  VALUES (
    v_admin_profile_id,
    'homepage.section_published',
    'homepage_section',
    jsonb_build_object('section_key', p_section_key, 'visible', p_is_visible, 'sort_order', p_sort_order)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_homepage_banner(
  p_id uuid,
  p_title_en text,
  p_title_fr text,
  p_description_en text,
  p_description_fr text,
  p_image_asset_id uuid,
  p_target_path text,
  p_is_visible boolean,
  p_is_published boolean,
  p_sort_order integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid := coalesce(p_id, gen_random_uuid());
  v_admin_profile_id uuid := private.current_profile_id();
BEGIN
  IF NOT private.admin_has_permission('homepage:manage') THEN
    RAISE EXCEPTION 'Homepage content permission required' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_title_en, ''))) NOT BETWEEN 1 AND 150
     OR length(btrim(coalesce(p_title_fr, ''))) NOT BETWEEN 1 AND 150
     OR length(btrim(coalesce(p_description_en, ''))) NOT BETWEEN 1 AND 500
     OR length(btrim(coalesce(p_description_fr, ''))) NOT BETWEEN 1 AND 500
     OR p_is_visible IS NULL OR p_is_published IS NULL
     OR p_sort_order IS NULL OR p_sort_order NOT BETWEEN 0 AND 100000
     OR (
       p_target_path IS NOT NULL
       AND (p_target_path !~ '^/[A-Za-z0-9/_?=&.-]*$' OR p_target_path LIKE '//%')
     ) THEN
    RAISE EXCEPTION 'Invalid homepage banner content' USING ERRCODE = '22023';
  END IF;
  IF p_image_asset_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.admin_media_assets AS media WHERE media.id = p_image_asset_id
  ) THEN
    RAISE EXCEPTION 'Selected media asset does not exist' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.homepage_banners (
    id, title_en, title_fr, description_en, description_fr, image_asset_id,
    target_path, is_visible, is_published, sort_order, updated_by,
    updated_at, published_at
  )
  VALUES (
    v_id, btrim(p_title_en), btrim(p_title_fr), btrim(p_description_en),
    btrim(p_description_fr), p_image_asset_id, p_target_path, p_is_visible,
    p_is_published, p_sort_order, auth.uid(), now(),
    CASE WHEN p_is_published THEN now() ELSE NULL END
  )
  ON CONFLICT (id) DO UPDATE
  SET title_en = EXCLUDED.title_en,
      title_fr = EXCLUDED.title_fr,
      description_en = EXCLUDED.description_en,
      description_fr = EXCLUDED.description_fr,
      image_asset_id = EXCLUDED.image_asset_id,
      target_path = EXCLUDED.target_path,
      is_visible = EXCLUDED.is_visible,
      is_published = EXCLUDED.is_published,
      sort_order = EXCLUDED.sort_order,
      updated_by = EXCLUDED.updated_by,
      updated_at = EXCLUDED.updated_at,
      published_at = EXCLUDED.published_at;

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    CASE WHEN p_is_published THEN 'homepage.banner_published' ELSE 'homepage.banner_saved' END,
    'homepage_banner',
    v_id,
    jsonb_build_object('visible', p_is_visible, 'sort_order', p_sort_order)
  );
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_register_media_asset(
  p_storage_path text,
  p_title text,
  p_alt_text_en text,
  p_alt_text_fr text,
  p_mime_type text,
  p_byte_size bigint
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  IF NOT private.admin_has_permission('media:manage') THEN
    RAISE EXCEPTION 'Media management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_storage_path IS NULL
     OR p_storage_path !~ '^assets/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'
     OR length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 200
     OR length(btrim(coalesce(p_alt_text_en, ''))) NOT BETWEEN 1 AND 500
     OR length(btrim(coalesce(p_alt_text_fr, ''))) NOT BETWEEN 1 AND 500
     OR p_mime_type NOT IN ('image/jpeg', 'image/png', 'image/webp')
     OR p_byte_size IS NULL OR p_byte_size NOT BETWEEN 1 AND 10485760 THEN
    RAISE EXCEPTION 'Invalid media asset metadata' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.admin_media_assets (
    id, storage_path, title, alt_text_en, alt_text_fr, mime_type, byte_size, created_by
  )
  VALUES (
    v_id, p_storage_path, btrim(p_title), btrim(p_alt_text_en), btrim(p_alt_text_fr),
    p_mime_type, p_byte_size, auth.uid()
  );
  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    private.current_profile_id(),
    'media.asset_uploaded',
    'admin_media_asset',
    v_id,
    jsonb_build_object('title', btrim(p_title), 'mime_type', p_mime_type, 'byte_size', p_byte_size)
  );
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_media_asset(p_asset_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_storage_path text;
BEGIN
  IF NOT private.admin_has_permission('media:manage') THEN
    RAISE EXCEPTION 'Media management permission required' USING ERRCODE = '42501';
  END IF;
  SELECT media.storage_path
  INTO v_storage_path
  FROM public.admin_media_assets AS media
  WHERE media.id = p_asset_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Media asset not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.homepage_domain_cards AS card
       WHERE card.image_asset_id = p_asset_id
     )
     OR EXISTS (
       SELECT 1 FROM public.homepage_banners AS banner
       WHERE banner.image_asset_id = p_asset_id
     ) THEN
    RAISE EXCEPTION 'Media asset is still in use' USING ERRCODE = '23503';
  END IF;

  DELETE FROM public.admin_media_assets WHERE id = p_asset_id;
  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    private.current_profile_id(),
    'media.asset_deleted',
    'admin_media_asset',
    p_asset_id,
    jsonb_build_object('storage_path', v_storage_path)
  );
  RETURN v_storage_path;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_homepage_featured_profile(
  p_section_key text,
  p_provider_id uuid,
  p_is_active boolean,
  p_sort_order integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_expected_type text;
  v_admin_profile_id uuid := private.current_profile_id();
BEGIN
  IF NOT private.admin_has_permission('homepage:manage') THEN
    RAISE EXCEPTION 'Homepage content permission required' USING ERRCODE = '42501';
  END IF;
  IF p_section_key NOT IN (
       'nearby_professionals', 'featured_businesses',
       'featured_restaurants', 'featured_transport'
     )
     OR p_provider_id IS NULL OR p_is_active IS NULL
     OR p_sort_order IS NULL OR p_sort_order NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'Invalid homepage featured profile' USING ERRCODE = '22023';
  END IF;

  v_expected_type := CASE p_section_key
    WHEN 'nearby_professionals' THEN 'service_provider'
    WHEN 'featured_businesses' THEN 'business'
    WHEN 'featured_restaurants' THEN 'restaurant'
    ELSE 'transportation'
  END;

  IF p_is_active AND NOT EXISTS (
    SELECT 1
    FROM public.provider_profiles AS provider
    JOIN public.profiles AS profile ON profile.id = provider.profile_id
    JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
    JOIN public.provider_applications AS application
      ON application.id = provider.application_id
    WHERE provider.id = p_provider_id
      AND storefront.provider_type = v_expected_type
      AND storefront.publication_status = 'published'
      AND provider.verification_status = 'verified'
      AND application.verification_status = 'approved'
      AND profile.account_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Only active, verified listings of the matching type can be featured'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.homepage_featured_profiles (
    section_key, provider_id, sort_order, is_active, updated_by
  )
  VALUES (p_section_key, p_provider_id, p_sort_order, p_is_active, auth.uid())
  ON CONFLICT (section_key, provider_id) DO UPDATE
  SET sort_order = EXCLUDED.sort_order,
      is_active = EXCLUDED.is_active,
      updated_by = EXCLUDED.updated_by,
      updated_at = now();

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    CASE WHEN p_is_active THEN 'homepage.profile_featured' ELSE 'homepage.profile_unfeatured' END,
    'provider_profile',
    p_provider_id,
    jsonb_build_object('section_key', p_section_key, 'sort_order', p_sort_order)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_homepage_featured_profiles(
  p_section_key text,
  p_language text DEFAULT 'en'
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
  verification_status text,
  provider_type text,
  category_id uuid,
  category_name text,
  logo_path text,
  cover_image_path text,
  sort_order integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_section_key NOT IN (
       'nearby_professionals', 'featured_businesses',
       'featured_restaurants', 'featured_transport'
     )
     OR coalesce(p_language, 'en') NOT IN ('en', 'fr') THEN
    RAISE EXCEPTION 'Invalid homepage featured section' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    directory.provider_id,
    directory.professional_name,
    directory.description,
    directory.years_experience,
    directory.avatar_url,
    directory.availability_status,
    directory.service_mode,
    directory.created_at,
    ARRAY(
      SELECT DISTINCT CASE WHEN p_language = 'fr'
        THEN coalesce(profession.name_fr, profession.name)
        ELSE profession.name
      END
      FROM public.provider_professions AS provider_profession
      JOIN public.professions AS profession
        ON profession.id = provider_profession.profession_id
        AND profession.is_active
      WHERE provider_profession.provider_id = directory.provider_id
      ORDER BY 1
    ),
    ARRAY(
      SELECT DISTINCT concat_ws(', ', area.city_name, area.region_name, area.country_name)
      FROM public.provider_public_service_areas AS area
      WHERE area.provider_id = directory.provider_id
      ORDER BY 1
    ),
    directory.verification_status,
    directory.provider_type,
    directory.category_id,
    CASE WHEN p_language = 'fr' THEN coalesce(category.name_fr, category.name)
      ELSE category.name
    END,
    directory.logo_path,
    directory.cover_image_path,
    featured.sort_order
  FROM public.homepage_featured_profiles AS featured
  JOIN public.provider_directory AS directory
    ON directory.provider_id = featured.provider_id
  JOIN public.provider_profiles AS provider
    ON provider.id = directory.provider_id
  JOIN public.profiles AS profile ON profile.id = provider.profile_id
  LEFT JOIN public.service_categories AS category
    ON category.id = directory.category_id
  WHERE featured.section_key = p_section_key
    AND featured.is_active
    AND profile.account_status = 'active'
    AND provider.verification_status = 'verified'
  ORDER BY featured.sort_order, featured.created_at DESC
  LIMIT 20;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_marketplace_catalog_item(
  p_entity text,
  p_id uuid,
  p_parent_id uuid,
  p_marketplace_type text,
  p_name_en text,
  p_name_fr text,
  p_slug text,
  p_description_en text,
  p_description_fr text,
  p_is_active boolean,
  p_sort_order integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid := coalesce(p_id, gen_random_uuid());
  v_admin_profile_id uuid := private.current_profile_id();
  v_old jsonb;
  v_new jsonb;
  v_action text;
BEGIN
  IF NOT private.admin_has_permission('categories:manage') THEN
    RAISE EXCEPTION 'Category management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_entity NOT IN ('category', 'profession', 'service')
     OR length(btrim(coalesce(p_name_en, ''))) NOT BETWEEN 1 AND 200
     OR length(btrim(coalesce(p_name_fr, ''))) NOT BETWEEN 1 AND 200
     OR p_slug IS NULL OR p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     OR p_is_active IS NULL OR p_sort_order IS NULL
     OR p_sort_order NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'Invalid catalog item' USING ERRCODE = '22023';
  END IF;
  IF p_entity = 'category' THEN
    IF p_marketplace_type NOT IN (
         'business', 'restaurant', 'service_provider', 'transportation'
       )
       OR (p_parent_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.service_categories AS parent
         WHERE parent.id = p_parent_id
           AND parent.marketplace_type = p_marketplace_type
       )) THEN
      RAISE EXCEPTION 'Invalid marketplace category parent or type'
        USING ERRCODE = '22023';
    END IF;
    IF p_id IS NULL THEN
      INSERT INTO public.service_categories (
        id, marketplace_type, parent_category_id, name, name_fr,
        slug, description, description_fr, is_active, sort_order
      )
      VALUES (
        v_id, p_marketplace_type, p_parent_id, btrim(p_name_en), btrim(p_name_fr),
        p_slug, nullif(btrim(p_description_en), ''), nullif(btrim(p_description_fr), ''),
        p_is_active, p_sort_order
      )
      RETURNING to_jsonb(service_categories) INTO v_new;
      v_action := 'catalog.category_created';
    ELSE
      SELECT to_jsonb(category) INTO v_old
      FROM public.service_categories AS category WHERE category.id = p_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Category not found' USING ERRCODE = 'P0002'; END IF;
      UPDATE public.service_categories AS category
      SET marketplace_type = p_marketplace_type,
          parent_category_id = p_parent_id,
          name = btrim(p_name_en),
          name_fr = btrim(p_name_fr),
          slug = p_slug,
          description = nullif(btrim(p_description_en), ''),
          description_fr = nullif(btrim(p_description_fr), ''),
          is_active = p_is_active,
          sort_order = p_sort_order,
          updated_at = now()
      WHERE category.id = p_id
      RETURNING to_jsonb(category) INTO v_new;
      v_action := 'catalog.category_updated';
    END IF;
  ELSIF p_entity = 'profession' THEN
    IF p_parent_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.service_categories AS category
      WHERE category.id = p_parent_id
        AND category.marketplace_type = 'service_provider'
    ) THEN
      RAISE EXCEPTION 'A service category is required for a profession' USING ERRCODE = '22023';
    END IF;
    IF p_id IS NULL THEN
      INSERT INTO public.professions (
        id, category_id, name, name_fr, slug, description, description_fr, is_active, sort_order
      )
      VALUES (
        v_id, p_parent_id, btrim(p_name_en), btrim(p_name_fr), p_slug,
        nullif(btrim(p_description_en), ''), nullif(btrim(p_description_fr), ''),
        p_is_active, p_sort_order
      )
      RETURNING to_jsonb(professions) INTO v_new;
      v_action := 'catalog.profession_created';
    ELSE
      SELECT to_jsonb(profession) INTO v_old
      FROM public.professions AS profession WHERE profession.id = p_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Profession not found' USING ERRCODE = 'P0002'; END IF;
      UPDATE public.professions AS profession
      SET category_id = p_parent_id,
          name = btrim(p_name_en),
          name_fr = btrim(p_name_fr),
          slug = p_slug,
          description = nullif(btrim(p_description_en), ''),
          description_fr = nullif(btrim(p_description_fr), ''),
          is_active = p_is_active,
          sort_order = p_sort_order,
          updated_at = now()
      WHERE profession.id = p_id
      RETURNING to_jsonb(profession) INTO v_new;
      v_action := 'catalog.profession_updated';
    END IF;
  ELSE
    IF p_parent_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.professions AS profession
      WHERE profession.id = p_parent_id
    ) THEN
      RAISE EXCEPTION 'A profession is required for a service' USING ERRCODE = '22023';
    END IF;
    IF p_id IS NULL THEN
      INSERT INTO public.services (
        id, profession_id, name, name_fr, slug, description, description_fr, is_active, sort_order
      )
      VALUES (
        v_id, p_parent_id, btrim(p_name_en), btrim(p_name_fr), p_slug,
        nullif(btrim(p_description_en), ''), nullif(btrim(p_description_fr), ''),
        p_is_active, p_sort_order
      )
      RETURNING to_jsonb(services) INTO v_new;
      v_action := 'catalog.service_created';
    ELSE
      SELECT to_jsonb(service) INTO v_old
      FROM public.services AS service WHERE service.id = p_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Service not found' USING ERRCODE = 'P0002'; END IF;
      UPDATE public.services AS service
      SET profession_id = p_parent_id,
          name = btrim(p_name_en),
          name_fr = btrim(p_name_fr),
          slug = p_slug,
          description = nullif(btrim(p_description_en), ''),
          description_fr = nullif(btrim(p_description_fr), ''),
          is_active = p_is_active,
          sort_order = p_sort_order,
          updated_at = now()
      WHERE service.id = p_id
      RETURNING to_jsonb(service) INTO v_new;
      v_action := 'catalog.service_updated';
    END IF;
  END IF;

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id, v_action, p_entity, v_id,
    jsonb_build_object('before', v_old, 'after', v_new)
  );
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_console_context() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_users_with_roles() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_search_role_candidates(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_user_role(uuid, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_dashboard_metrics() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_audit_events(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_public_homepage_content(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_save_homepage_card(
  text, text, text, text, text, uuid, boolean, integer
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_homepage_section(
  text, text, text, boolean, integer
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_homepage_banner(
  uuid, text, text, text, text, uuid, text, boolean, boolean, integer
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_register_media_asset(
  text, text, text, text, text, bigint
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_media_asset(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_homepage_featured_profile(
  text, uuid, boolean, integer
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_homepage_featured_profiles(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_save_marketplace_catalog_item(
  text, uuid, uuid, text, text, text, text, text, text, boolean, integer
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_get_console_context() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_users_with_roles() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_search_role_candidates(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(uuid, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_metrics() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_audit_events(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_homepage_content(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_homepage_card(
  text, text, text, text, text, uuid, boolean, integer
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_homepage_section(
  text, text, text, boolean, integer
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_homepage_banner(
  uuid, text, text, text, text, uuid, text, boolean, boolean, integer
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_register_media_asset(
  text, text, text, text, text, bigint
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_media_asset(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_homepage_featured_profile(
  text, uuid, boolean, integer
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_homepage_featured_profiles(text, text)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_marketplace_catalog_item(
  text, uuid, uuid, text, text, text, text, text, text, boolean, integer
) TO authenticated;
