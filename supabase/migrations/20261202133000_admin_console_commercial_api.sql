CREATE OR REPLACE FUNCTION private.provider_has_active_premium(p_provider_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.provider_subscription_assignments AS assignment
    JOIN public.subscription_plans AS plan ON plan.id = assignment.plan_id
    WHERE assignment.provider_id = p_provider_id
      AND assignment.status = 'active'
      AND assignment.starts_at <= now()
      AND assignment.expires_at > now()
      AND assignment.payment_status IN ('verified', 'not_applicable')
      AND plan.plan_tier = 'premium'
  )
  OR EXISTS (
    SELECT 1
    FROM public.provider_annual_subscriptions AS subscription
    WHERE subscription.provider_id = p_provider_id
      AND subscription.status = 'active'
      AND subscription.valid_from <= now()
      AND subscription.valid_until > now()
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_list_subscription_plans()
RETURNS TABLE (
  id uuid,
  code text,
  provider_type text,
  plan_tier text,
  name_en text,
  name_fr text,
  description_en text,
  description_fr text,
  price_amount numeric,
  currency_code text,
  billing_interval text,
  is_active boolean,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.admin_has_permission('subscriptions:manage') THEN
    RAISE EXCEPTION 'Subscription management permission required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT plan.id, plan.code, plan.provider_type, plan.plan_tier,
    plan.name_en, plan.name_fr, plan.description_en, plan.description_fr,
    plan.price_amount, plan.currency_code, plan.billing_interval,
    plan.is_active, plan.created_at, plan.updated_at
  FROM public.subscription_plans AS plan
  ORDER BY plan.provider_type, plan.plan_tier, plan.name_en;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_subscription_plan(
  p_id uuid,
  p_code text,
  p_provider_type text,
  p_plan_tier text,
  p_name_en text,
  p_name_fr text,
  p_description_en text,
  p_description_fr text,
  p_price_amount numeric,
  p_currency_code text,
  p_billing_interval text,
  p_is_active boolean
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
BEGIN
  IF NOT private.admin_has_permission('subscriptions:manage') THEN
    RAISE EXCEPTION 'Subscription management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_code IS NULL OR p_code !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     OR p_provider_type NOT IN ('service_provider', 'business', 'restaurant', 'transportation')
     OR p_plan_tier NOT IN ('free', 'premium', 'custom')
     OR length(btrim(coalesce(p_name_en, ''))) NOT BETWEEN 1 AND 120
     OR length(btrim(coalesce(p_name_fr, ''))) NOT BETWEEN 1 AND 120
     OR (p_price_amount IS NOT NULL AND p_price_amount < 0)
     OR p_currency_code IS NULL OR p_currency_code !~ '^[A-Z]{3}$'
     OR p_billing_interval NOT IN ('month', 'year', 'custom')
     OR p_is_active IS NULL
     OR (p_plan_tier = 'free' AND p_price_amount IS DISTINCT FROM 0) THEN
    RAISE EXCEPTION 'Invalid subscription plan' USING ERRCODE = '22023';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT to_jsonb(plan) INTO v_old
    FROM public.subscription_plans AS plan
    WHERE plan.id = p_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Subscription plan not found' USING ERRCODE = 'P0002'; END IF;
  END IF;

  INSERT INTO public.subscription_plans (
    id, code, provider_type, plan_tier, name_en, name_fr,
    description_en, description_fr, price_amount, currency_code,
    billing_interval, is_active, created_by, updated_at
  )
  VALUES (
    v_id, p_code, p_provider_type, p_plan_tier, btrim(p_name_en), btrim(p_name_fr),
    nullif(btrim(p_description_en), ''), nullif(btrim(p_description_fr), ''),
    p_price_amount, p_currency_code, p_billing_interval, p_is_active,
    auth.uid(), now()
  )
  ON CONFLICT (id) DO UPDATE
  SET code = EXCLUDED.code,
      provider_type = EXCLUDED.provider_type,
      plan_tier = EXCLUDED.plan_tier,
      name_en = EXCLUDED.name_en,
      name_fr = EXCLUDED.name_fr,
      description_en = EXCLUDED.description_en,
      description_fr = EXCLUDED.description_fr,
      price_amount = EXCLUDED.price_amount,
      currency_code = EXCLUDED.currency_code,
      billing_interval = EXCLUDED.billing_interval,
      is_active = EXCLUDED.is_active,
      updated_at = now()
  RETURNING to_jsonb(subscription_plans) INTO v_new;

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    CASE WHEN p_id IS NULL THEN 'subscription.plan_created' ELSE 'subscription.plan_updated' END,
    'subscription_plan',
    v_id,
    jsonb_build_object('before', v_old, 'after', v_new)
  );
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_provider_subscriptions(p_search text DEFAULT NULL)
RETURNS TABLE (
  assignment_id uuid,
  provider_id uuid,
  provider_name text,
  provider_type text,
  plan_id uuid,
  plan_name text,
  plan_tier text,
  status text,
  payment_status text,
  starts_at timestamptz,
  expires_at timestamptz,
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
  IF NOT private.admin_has_permission('subscriptions:manage') THEN
    RAISE EXCEPTION 'Subscription management permission required' USING ERRCODE = '42501';
  END IF;
  IF v_search IS NOT NULL AND length(v_search) > 200 THEN
    RAISE EXCEPTION 'Search text must not exceed 200 characters' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT assignment.id, assignment.provider_id, provider.professional_name,
    plan.provider_type, plan.id, plan.name_en, plan.plan_tier, assignment.status,
    assignment.payment_status, assignment.starts_at, assignment.expires_at, assignment.created_at
  FROM public.provider_subscription_assignments AS assignment
  JOIN public.provider_profiles AS provider ON provider.id = assignment.provider_id
  JOIN public.subscription_plans AS plan ON plan.id = assignment.plan_id
  WHERE v_search IS NULL
    OR provider.professional_name ILIKE '%' || v_search || '%'
  ORDER BY assignment.created_at DESC
  LIMIT 200;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_assign_provider_subscription(
  p_provider_id uuid,
  p_plan_id uuid,
  p_starts_at timestamptz,
  p_expires_at timestamptz,
  p_status text DEFAULT 'active',
  p_payment_status text DEFAULT 'not_applicable',
  p_verified_annual_subscription_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_admin_profile_id uuid := private.current_profile_id();
  v_provider_type text;
  v_oldest_payment_provider uuid;
BEGIN
  IF NOT private.admin_has_permission('subscriptions:manage') THEN
    RAISE EXCEPTION 'Subscription management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_provider_id IS NULL OR p_plan_id IS NULL
     OR p_starts_at IS NULL OR p_expires_at IS NULL OR p_expires_at <= p_starts_at
     OR p_status NOT IN ('active', 'suspended', 'cancelled')
     OR p_payment_status NOT IN ('not_applicable', 'pending', 'verified', 'unpaid') THEN
    RAISE EXCEPTION 'Invalid subscription assignment' USING ERRCODE = '22023';
  END IF;

  SELECT storefront.provider_type INTO v_provider_type
  FROM public.provider_storefronts AS storefront
  WHERE storefront.provider_id = p_provider_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Provider listing not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.subscription_plans AS plan
    WHERE plan.id = p_plan_id
      AND plan.provider_type = v_provider_type
      AND plan.is_active
  ) THEN
    RAISE EXCEPTION 'An active plan for this provider type is required'
      USING ERRCODE = '23514';
  END IF;
  IF p_payment_status = 'verified' THEN
    SELECT subscription.provider_id INTO v_oldest_payment_provider
    FROM public.provider_annual_subscriptions AS subscription
    WHERE subscription.id = p_verified_annual_subscription_id
      AND subscription.status = 'active'
      AND subscription.verified_payment_reference IS NOT NULL
      AND subscription.valid_from <= now()
      AND subscription.valid_until > now();
    IF v_oldest_payment_provider IS DISTINCT FROM p_provider_id THEN
      RAISE EXCEPTION 'A matching verified payment record is required'
        USING ERRCODE = '23514';
    END IF;
  ELSIF p_verified_annual_subscription_id IS NOT NULL THEN
    RAISE EXCEPTION 'A payment record can only accompany verified payment status'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.provider_subscription_assignments (
    id, provider_id, plan_id, status, payment_status, grant_type,
    verified_annual_subscription_id, starts_at, expires_at, assigned_by
  )
  VALUES (
    v_id, p_provider_id, p_plan_id, p_status, p_payment_status, 'administrator',
    p_verified_annual_subscription_id, p_starts_at, p_expires_at, auth.uid()
  );
  INSERT INTO public.provider_subscription_history (
    assignment_id, provider_id, action, new_state, actor_id
  )
  VALUES (
    v_id, p_provider_id, 'assigned',
    jsonb_build_object(
      'plan_id', p_plan_id, 'status', p_status, 'payment_status', p_payment_status,
      'starts_at', p_starts_at, 'expires_at', p_expires_at
    ),
    auth.uid()
  );
  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    'subscription.assigned',
    'provider_subscription',
    v_id,
    jsonb_build_object(
      'provider_id', p_provider_id, 'plan_id', p_plan_id,
      'payment_status', p_payment_status, 'expires_at', p_expires_at
    )
  );
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_provider_subscription(
  p_assignment_id uuid,
  p_status text,
  p_expires_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_assignment public.provider_subscription_assignments%ROWTYPE;
BEGIN
  IF NOT private.admin_has_permission('subscriptions:manage') THEN
    RAISE EXCEPTION 'Subscription management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_assignment_id IS NULL OR p_status NOT IN ('active', 'suspended', 'cancelled')
     OR p_expires_at IS NULL THEN
    RAISE EXCEPTION 'Invalid subscription update' USING ERRCODE = '22023';
  END IF;

  SELECT assignment.* INTO v_assignment
  FROM public.provider_subscription_assignments AS assignment
  WHERE assignment.id = p_assignment_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription assignment not found' USING ERRCODE = 'P0002'; END IF;
  IF p_expires_at <= v_assignment.starts_at THEN
    RAISE EXCEPTION 'Expiry must be after the start date' USING ERRCODE = '22023';
  END IF;

  UPDATE public.provider_subscription_assignments
  SET status = p_status, expires_at = p_expires_at, updated_at = now()
  WHERE id = p_assignment_id;
  INSERT INTO public.provider_subscription_history (
    assignment_id, provider_id, action, previous_state, new_state, actor_id
  )
  VALUES (
    p_assignment_id,
    v_assignment.provider_id,
    'updated',
    jsonb_build_object('status', v_assignment.status, 'expires_at', v_assignment.expires_at),
    jsonb_build_object('status', p_status, 'expires_at', p_expires_at),
    auth.uid()
  );
  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    private.current_profile_id(),
    'subscription.updated',
    'provider_subscription',
    p_assignment_id,
    jsonb_build_object('status', p_status, 'expires_at', p_expires_at)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_promotion_campaign(
  p_campaign_id uuid,
  p_provider_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_priority smallint,
  p_status text,
  p_premium_exception_reason text,
  p_placements jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid := coalesce(p_campaign_id, gen_random_uuid());
  v_provider_type text;
  v_admin_profile_id uuid := private.current_profile_id();
  v_before jsonb;
  v_exception_reason text := nullif(btrim(p_premium_exception_reason), '');
  v_placement jsonb;
  v_placement_key text;
  v_category_id uuid;
  v_expected_type text;
BEGIN
  IF NOT private.admin_has_permission('promotions:manage') THEN
    RAISE EXCEPTION 'Promotion management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_provider_id IS NULL OR p_starts_at IS NULL OR p_ends_at IS NULL
     OR p_ends_at <= p_starts_at
     OR p_priority IS NULL OR p_priority NOT BETWEEN 0 AND 1000
     OR p_status IS NULL OR p_status NOT IN ('draft', 'active', 'paused', 'ended')
     OR (p_status = 'active' AND p_ends_at <= now())
     OR p_placements IS NULL OR jsonb_typeof(p_placements) <> 'array'
     OR jsonb_array_length(p_placements) < 1 OR jsonb_array_length(p_placements) > 25
     OR (v_exception_reason IS NOT NULL AND length(v_exception_reason) > 2000) THEN
    RAISE EXCEPTION 'Invalid promotion campaign' USING ERRCODE = '22023';
  END IF;
  IF v_exception_reason IS NOT NULL
     AND private.current_admin_role() <> 'super_admin' THEN
    RAISE EXCEPTION 'Only a Super Admin can approve a premium exception'
      USING ERRCODE = '42501';
  END IF;

  SELECT storefront.provider_type
  INTO v_provider_type
  FROM public.provider_profiles AS provider
  JOIN public.profiles AS profile ON profile.id = provider.profile_id
  JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
  JOIN public.provider_applications AS application
    ON application.id = provider.application_id
  WHERE provider.id = p_provider_id
    AND provider.verification_status = 'verified'
    AND application.verification_status = 'approved'
    AND profile.account_status = 'active'
    AND storefront.publication_status = 'published'
  FOR UPDATE OF provider;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only active, verified and published profiles can be promoted'
      USING ERRCODE = '23514';
  END IF;
  IF p_status = 'active'
     AND NOT private.provider_has_active_premium(p_provider_id)
     AND v_exception_reason IS NULL THEN
    RAISE EXCEPTION 'An active Premium subscription is required for promotion'
      USING ERRCODE = '23514';
  END IF;

  IF p_campaign_id IS NOT NULL THEN
    SELECT to_jsonb(campaign) INTO v_before
    FROM public.promotion_campaigns AS campaign
    WHERE campaign.id = p_campaign_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Campaign not found' USING ERRCODE = 'P0002'; END IF;
  END IF;

  FOR v_placement IN SELECT value FROM jsonb_array_elements(p_placements)
  LOOP
    IF jsonb_typeof(v_placement) <> 'object' THEN
      RAISE EXCEPTION 'Each promotion placement must be an object'
        USING ERRCODE = '22023';
    END IF;
    v_placement_key := v_placement ->> 'placement_key';
    v_category_id := nullif(v_placement ->> 'category_id', '')::uuid;
    IF v_placement_key NOT IN (
      'homepage_featured_professionals', 'homepage_featured_businesses',
      'homepage_featured_restaurants', 'homepage_featured_transport',
      'services_discovery', 'businesses_discovery', 'restaurants_discovery',
      'transport_discovery', 'category_pages', 'search_results',
      'related_recommendations'
    ) THEN
      RAISE EXCEPTION 'Unsupported promotion placement' USING ERRCODE = '22023';
    END IF;

    v_expected_type := CASE v_placement_key
      WHEN 'homepage_featured_professionals' THEN 'service_provider'
      WHEN 'services_discovery' THEN 'service_provider'
      WHEN 'homepage_featured_businesses' THEN 'business'
      WHEN 'businesses_discovery' THEN 'business'
      WHEN 'homepage_featured_restaurants' THEN 'restaurant'
      WHEN 'restaurants_discovery' THEN 'restaurant'
      WHEN 'homepage_featured_transport' THEN 'transportation'
      WHEN 'transport_discovery' THEN 'transportation'
      ELSE v_provider_type
    END;
    IF v_expected_type <> v_provider_type THEN
      RAISE EXCEPTION 'Promotion placement does not match the provider type'
        USING ERRCODE = '23514';
    END IF;
    IF v_placement_key = 'category_pages' AND v_category_id IS NULL THEN
      RAISE EXCEPTION 'Choose a category for a category-page placement'
        USING ERRCODE = '22023';
    END IF;
    IF v_placement_key IN (
      'homepage_featured_professionals', 'homepage_featured_businesses',
      'homepage_featured_restaurants', 'homepage_featured_transport'
    ) AND v_category_id IS NOT NULL THEN
      RAISE EXCEPTION 'Homepage placements cannot be limited to a category'
        USING ERRCODE = '22023';
    END IF;
    IF v_category_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.service_categories AS category
      WHERE category.id = v_category_id
        AND category.marketplace_type = v_provider_type
        AND category.is_active
        AND (
          EXISTS (
            SELECT 1 FROM public.provider_storefronts AS storefront
            WHERE storefront.provider_id = p_provider_id
              AND category.id IN (storefront.category_id, storefront.subcategory_id)
          )
          OR (
            v_provider_type = 'service_provider'
            AND EXISTS (
            SELECT 1
            FROM public.provider_professions AS provider_profession
            JOIN public.professions AS profession
              ON profession.id = provider_profession.profession_id
            WHERE provider_profession.provider_id = p_provider_id
              AND profession.category_id = category.id
              AND profession.is_active
              AND provider_profession.verification_status = 'verified'
          )
          )
        )
    ) THEN
      RAISE EXCEPTION 'Promotion category must be active and relevant to the profile'
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  INSERT INTO public.promotion_campaigns (
    id, provider_id, status, starts_at, ends_at, priority,
    premium_exception, exception_reason, created_by, updated_at
  )
  VALUES (
    v_id, p_provider_id, p_status, p_starts_at, p_ends_at, p_priority,
    v_exception_reason IS NOT NULL, v_exception_reason, auth.uid(), now()
  )
  ON CONFLICT (id) DO UPDATE
  SET provider_id = EXCLUDED.provider_id,
      status = EXCLUDED.status,
      starts_at = EXCLUDED.starts_at,
      ends_at = EXCLUDED.ends_at,
      priority = EXCLUDED.priority,
      premium_exception = EXCLUDED.premium_exception,
      exception_reason = EXCLUDED.exception_reason,
      updated_at = now();

  DELETE FROM public.promotion_placements AS placement
  WHERE placement.campaign_id = v_id;
  INSERT INTO public.promotion_placements (campaign_id, placement_key, category_id)
  SELECT v_id, entry.value ->> 'placement_key',
    nullif(entry.value ->> 'category_id', '')::uuid
  FROM jsonb_array_elements(p_placements) AS entry(value);

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    v_admin_profile_id,
    CASE WHEN p_campaign_id IS NULL THEN 'promotion.campaign_created' ELSE 'promotion.campaign_updated' END,
    'promotion_campaign',
    v_id,
    jsonb_build_object(
      'provider_id', p_provider_id, 'status', p_status,
      'starts_at', p_starts_at, 'ends_at', p_ends_at,
      'priority', p_priority, 'premium_exception', v_exception_reason IS NOT NULL,
      'placements', p_placements
    )
  );
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_promotion_campaigns(p_status text DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  provider_id uuid,
  provider_name text,
  provider_type text,
  status text,
  starts_at timestamptz,
  ends_at timestamptz,
  priority smallint,
  premium_exception boolean,
  exception_reason text,
  placements jsonb,
  impressions bigint,
  clicks bigint,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.admin_has_permission('promotions:manage') THEN
    RAISE EXCEPTION 'Promotion management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('draft', 'active', 'paused', 'ended') THEN
    RAISE EXCEPTION 'Invalid campaign status' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    campaign.id,
    campaign.provider_id,
    provider.professional_name,
    storefront.provider_type,
    campaign.status,
    campaign.starts_at,
    campaign.ends_at,
    campaign.priority,
    campaign.premium_exception,
    campaign.exception_reason,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'placement_key', placement.placement_key,
        'category_id', placement.category_id,
        'category_name', category.name
      ) ORDER BY placement.placement_key, placement.category_id)
      FROM public.promotion_placements AS placement
      LEFT JOIN public.service_categories AS category ON category.id = placement.category_id
      WHERE placement.campaign_id = campaign.id
    ), '[]'::jsonb),
    count(*) FILTER (WHERE analytics.event_type = 'impression'),
    count(*) FILTER (WHERE analytics.event_type IN ('profile_click', 'business_click')),
    campaign.created_at
  FROM public.promotion_campaigns AS campaign
  JOIN public.provider_profiles AS provider ON provider.id = campaign.provider_id
  JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
  LEFT JOIN public.promotion_analytics AS analytics ON analytics.campaign_id = campaign.id
  WHERE p_status IS NULL OR campaign.status = p_status
  GROUP BY campaign.id, provider.professional_name, storefront.provider_type
  ORDER BY campaign.created_at DESC
  LIMIT 200;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_promotion_status(
  p_campaign_id uuid,
  p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_campaign public.promotion_campaigns%ROWTYPE;
BEGIN
  IF NOT private.admin_has_permission('promotions:manage') THEN
    RAISE EXCEPTION 'Promotion management permission required' USING ERRCODE = '42501';
  END IF;
  IF p_campaign_id IS NULL OR p_status IS NULL
     OR p_status NOT IN ('draft', 'active', 'paused', 'ended') THEN
    RAISE EXCEPTION 'Invalid promotion status' USING ERRCODE = '22023';
  END IF;

  SELECT campaign.* INTO v_campaign
  FROM public.promotion_campaigns AS campaign
  WHERE campaign.id = p_campaign_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campaign not found' USING ERRCODE = 'P0002'; END IF;
  IF p_status = 'active'
     AND NOT v_campaign.premium_exception
     AND NOT private.provider_has_active_premium(v_campaign.provider_id) THEN
    RAISE EXCEPTION 'An active Premium subscription is required for promotion'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.promotion_campaigns
  SET status = p_status, updated_at = now()
  WHERE id = p_campaign_id;
  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, target_id, metadata
  )
  VALUES (
    private.current_profile_id(),
    'promotion.campaign_status_updated',
    'promotion_campaign',
    p_campaign_id,
    jsonb_build_object('previous_status', v_campaign.status, 'new_status', p_status)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_promotion_analytics(p_campaign_id uuid)
RETURNS TABLE (
  placement_key text,
  event_type text,
  event_count bigint,
  distinct_users bigint,
  first_event_at timestamptz,
  last_event_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.admin_has_permission('promotions:manage') THEN
    RAISE EXCEPTION 'Promotion management permission required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.promotion_campaigns AS campaign WHERE campaign.id = p_campaign_id
  ) THEN
    RAISE EXCEPTION 'Campaign not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN QUERY
  SELECT
    analytics.placement_key,
    analytics.event_type,
    count(*),
    count(DISTINCT analytics.actor_id),
    min(analytics.created_at),
    max(analytics.created_at)
  FROM public.promotion_analytics AS analytics
  WHERE analytics.campaign_id = p_campaign_id
  GROUP BY analytics.placement_key, analytics.event_type
  ORDER BY analytics.placement_key, analytics.event_type;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_sponsored_marketplace_providers(
  p_provider_type text,
  p_placement_key text,
  p_search text DEFAULT NULL,
  p_category_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 5,
  p_language text DEFAULT 'en',
  p_country_id uuid DEFAULT NULL,
  p_region_id uuid DEFAULT NULL,
  p_city_id uuid DEFAULT NULL,
  p_available_only boolean DEFAULT false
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
  campaign_id uuid,
  placement_key text,
  sponsored boolean,
  priority smallint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_provider_type IS NULL
     OR p_provider_type NOT IN ('service_provider', 'business', 'restaurant', 'transportation')
     OR p_placement_key IS NULL
     OR p_placement_key NOT IN (
       'homepage_featured_professionals', 'homepage_featured_businesses',
       'homepage_featured_restaurants', 'homepage_featured_transport',
       'services_discovery', 'businesses_discovery', 'restaurants_discovery',
       'transport_discovery', 'category_pages', 'search_results',
       'related_recommendations'
     )
     OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 5
     OR coalesce(p_language, 'en') NOT IN ('en', 'fr')
     OR (p_search IS NOT NULL AND length(btrim(p_search)) > 200)
     OR (p_placement_key = 'category_pages' AND p_category_id IS NULL)
     OR (p_placement_key = 'search_results' AND nullif(btrim(p_search), '') IS NULL)
     OR p_available_only IS NULL
     OR (p_region_id IS NOT NULL AND p_country_id IS NULL)
     OR (p_city_id IS NOT NULL AND p_region_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid sponsored provider search' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH eligible AS (
    SELECT
      directory.provider_id,
      directory.professional_name,
      directory.description,
      directory.years_experience,
      directory.avatar_url,
      directory.availability_status,
      directory.service_mode,
      directory.created_at,
      storefront.provider_type,
      storefront.category_id,
      CASE WHEN p_language = 'fr' THEN coalesce(category.name_fr, category.name)
        ELSE category.name END AS category_name,
      directory.logo_path,
      directory.cover_image_path,
      campaign.id AS campaign_id,
      placement.placement_key,
      campaign.priority,
      row_number() OVER (
        PARTITION BY directory.provider_id
        ORDER BY campaign.priority DESC, campaign.created_at DESC, campaign.id
      ) AS provider_rank
    FROM public.promotion_campaigns AS campaign
    JOIN public.promotion_placements AS placement ON placement.campaign_id = campaign.id
    JOIN public.provider_directory AS directory ON directory.provider_id = campaign.provider_id
    JOIN public.provider_profiles AS provider ON provider.id = directory.provider_id
    JOIN public.profiles AS profile ON profile.id = provider.profile_id
    JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
    JOIN public.provider_applications AS application ON application.id = provider.application_id
    LEFT JOIN public.service_categories AS category ON category.id = storefront.category_id
    WHERE campaign.status = 'active'
      AND campaign.starts_at <= now()
      AND campaign.ends_at > now()
      AND placement.placement_key = p_placement_key
      AND (placement.category_id IS NULL OR placement.category_id = p_category_id)
      AND (p_category_id IS NULL OR (
        storefront.category_id = p_category_id
        OR storefront.subcategory_id = p_category_id
        OR EXISTS (
          SELECT 1
          FROM public.provider_professions AS provider_profession
          JOIN public.professions AS profession ON profession.id = provider_profession.profession_id
          WHERE provider_profession.provider_id = provider.id
            AND profession.category_id = p_category_id
            AND provider_profession.verification_status = 'verified'
        )
      ))
      AND storefront.provider_type = p_provider_type
      AND (NOT p_available_only OR directory.availability_status = 'available')
      AND provider.verification_status = 'verified'
      AND profile.account_status = 'active'
      AND application.verification_status = 'approved'
      AND (
        campaign.premium_exception
        OR private.provider_has_active_premium(provider.id)
      )
      AND (
        p_country_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.provider_public_service_areas AS service_area
          WHERE service_area.provider_id = provider.id
            AND service_area.country_id = p_country_id
            AND (p_region_id IS NULL OR service_area.region_id = p_region_id)
            AND (p_city_id IS NULL OR service_area.city_id = p_city_id)
        )
      )
      AND (
        CASE placement.placement_key
          WHEN 'homepage_featured_professionals' THEN storefront.provider_type = 'service_provider'
          WHEN 'services_discovery' THEN storefront.provider_type = 'service_provider'
          WHEN 'homepage_featured_businesses' THEN storefront.provider_type = 'business'
          WHEN 'businesses_discovery' THEN storefront.provider_type = 'business'
          WHEN 'homepage_featured_restaurants' THEN storefront.provider_type = 'restaurant'
          WHEN 'restaurants_discovery' THEN storefront.provider_type = 'restaurant'
          WHEN 'homepage_featured_transport' THEN storefront.provider_type = 'transportation'
          WHEN 'transport_discovery' THEN storefront.provider_type = 'transportation'
          ELSE true
        END
      )
      AND (
        nullif(btrim(p_search), '') IS NULL
        OR directory.professional_name ILIKE '%' || btrim(p_search) || '%'
        OR coalesce(directory.description, '') ILIKE '%' || btrim(p_search) || '%'
        OR coalesce(category.name, '') ILIKE '%' || btrim(p_search) || '%'
        OR EXISTS (
          SELECT 1
          FROM public.provider_professions AS provider_profession
          JOIN public.professions AS profession ON profession.id = provider_profession.profession_id
          WHERE provider_profession.provider_id = provider.id
            AND profession.is_active
            AND profession.name ILIKE '%' || btrim(p_search) || '%'
        )
      )
  )
  SELECT
    eligible.provider_id,
    eligible.professional_name,
    eligible.description,
    eligible.years_experience,
    eligible.avatar_url,
    eligible.availability_status,
    eligible.service_mode,
    eligible.created_at,
    ARRAY(
      SELECT DISTINCT CASE WHEN p_language = 'fr'
        THEN coalesce(profession.name_fr, profession.name)
        ELSE profession.name
      END
      FROM public.provider_professions AS provider_profession
      JOIN public.professions AS profession
        ON profession.id = provider_profession.profession_id
        AND profession.is_active
      WHERE provider_profession.provider_id = eligible.provider_id
        AND provider_profession.verification_status = 'verified'
      ORDER BY 1
    ),
    ARRAY(
      SELECT DISTINCT concat_ws(', ', area.city_name, area.region_name, area.country_name)
      FROM public.provider_public_service_areas AS area
      WHERE area.provider_id = eligible.provider_id
      ORDER BY 1
    ),
    'verified'::text,
    eligible.provider_type,
    eligible.category_id,
    eligible.category_name,
    eligible.logo_path,
    eligible.cover_image_path,
    eligible.campaign_id,
    eligible.placement_key,
    true,
    eligible.priority
  FROM eligible
  WHERE eligible.provider_rank = 1
  ORDER BY eligible.priority DESC, eligible.created_at DESC, eligible.provider_id
  LIMIT p_page_size;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_promotion_event(
  p_campaign_id uuid,
  p_placement_key text,
  p_event_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_campaign_id IS NULL
     OR p_event_type NOT IN ('impression', 'profile_click', 'business_click')
     OR p_placement_key NOT IN (
       'homepage_featured_professionals', 'homepage_featured_businesses',
       'homepage_featured_restaurants', 'homepage_featured_transport',
       'services_discovery', 'businesses_discovery', 'restaurants_discovery',
       'transport_discovery', 'category_pages', 'search_results',
       'related_recommendations'
     ) THEN
    RAISE EXCEPTION 'Invalid promotion analytics event' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.promotion_campaigns AS campaign
    JOIN public.promotion_placements AS placement ON placement.campaign_id = campaign.id
    JOIN public.provider_profiles AS provider ON provider.id = campaign.provider_id
    JOIN public.profiles AS profile ON profile.id = provider.profile_id
    JOIN public.provider_applications AS application ON application.id = provider.application_id
    JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
    WHERE campaign.id = p_campaign_id
      AND placement.placement_key = p_placement_key
      AND campaign.status = 'active'
      AND campaign.starts_at <= now()
      AND campaign.ends_at > now()
      AND provider.verification_status = 'verified'
      AND profile.account_status = 'active'
      AND application.verification_status = 'approved'
      AND storefront.publication_status = 'published'
      AND (
        campaign.premium_exception
        OR private.provider_has_active_premium(provider.id)
      )
  ) THEN
    RAISE EXCEPTION 'Promotion is not currently eligible for tracking'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.promotion_analytics (
    campaign_id, placement_key, event_type, actor_id
  )
  VALUES (p_campaign_id, p_placement_key, p_event_type, auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION private.provider_has_active_premium(uuid)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.admin_list_subscription_plans()
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_subscription_plan(
  uuid, text, text, text, text, text, text, text, numeric, text, text, boolean
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_provider_subscriptions(text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_assign_provider_subscription(
  uuid, uuid, timestamptz, timestamptz, text, text, uuid
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_provider_subscription(uuid, text, timestamptz)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_promotion_campaign(
  uuid, uuid, timestamptz, timestamptz, smallint, text, text, jsonb
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_promotion_campaigns(text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_promotion_status(uuid, text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_get_promotion_analytics(uuid)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_sponsored_marketplace_providers(
  text, text, text, uuid, integer, text, uuid, uuid, uuid, boolean
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_promotion_event(uuid, text, text)
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.admin_list_subscription_plans()
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_subscription_plan(
  uuid, text, text, text, text, text, text, text, numeric, text, text, boolean
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_provider_subscriptions(text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_assign_provider_subscription(
  uuid, uuid, timestamptz, timestamptz, text, text, uuid
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_provider_subscription(uuid, text, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_promotion_campaign(
  uuid, uuid, timestamptz, timestamptz, smallint, text, text, jsonb
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_promotion_campaigns(text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_promotion_status(uuid, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_promotion_analytics(uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_sponsored_marketplace_providers(
  text, text, text, uuid, integer, text, uuid, uuid, uuid, boolean
) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_promotion_event(uuid, text, text)
  TO anon, authenticated;
