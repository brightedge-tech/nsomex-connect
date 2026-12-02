CREATE TABLE public.marketplace_commercial_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  free_launch_enabled boolean NOT NULL DEFAULT true,
  payment_required boolean NOT NULL DEFAULT false,
  launch_ends_at timestamptz,
  grace_period_days integer NOT NULL DEFAULT 30
    CHECK (grace_period_days BETWEEN 0 AND 365),
  updated_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.marketplace_commercial_settings (singleton)
VALUES (true)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE public.marketplace_annual_fees (
  provider_type text PRIMARY KEY
    CHECK (provider_type IN ('service_provider', 'business', 'transportation', 'restaurant')),
  annual_fee_xaf integer NOT NULL CHECK (annual_fee_xaf BETWEEN 0 AND 1000000000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.marketplace_annual_fees (provider_type, annual_fee_xaf)
VALUES
  ('service_provider', 10000),
  ('business', 15000),
  ('transportation', 10000),
  ('restaurant', 10000)
ON CONFLICT (provider_type) DO NOTHING;

CREATE TABLE public.provider_annual_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL
    REFERENCES public.provider_profiles (id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('active', 'cancelled')),
  verified_payment_reference text NOT NULL
    CHECK (length(btrim(verified_payment_reference)) BETWEEN 1 AND 200),
  verified_payment_at timestamptz NOT NULL,
  valid_from timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_from = verified_payment_at),
  CHECK (valid_until = valid_from + interval '12 months'),
  UNIQUE (provider_id, verified_payment_reference)
);

CREATE INDEX provider_annual_subscriptions_provider_validity_idx
  ON public.provider_annual_subscriptions (provider_id, valid_until DESC, created_at DESC);

ALTER TABLE public.marketplace_commercial_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_annual_fees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_annual_subscriptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.marketplace_commercial_settings,
  public.marketplace_annual_fees,
  public.provider_annual_subscriptions
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.provider_annual_subscriptions TO authenticated;

CREATE POLICY provider_annual_subscriptions_read_owner_or_admin
  ON public.provider_annual_subscriptions FOR SELECT TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin());

CREATE OR REPLACE FUNCTION public.admin_get_marketplace_commercial_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'free_launch_enabled', settings.free_launch_enabled,
    'payment_required', settings.payment_required,
    'launch_ends_at', settings.launch_ends_at,
    'grace_period_days', settings.grace_period_days,
    'annual_fees', (
      SELECT jsonb_object_agg(fee.provider_type, fee.annual_fee_xaf)
      FROM public.marketplace_annual_fees AS fee
    )
  )
  INTO v_result
  FROM public.marketplace_commercial_settings AS settings
  WHERE settings.singleton;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_marketplace_commercial_settings(
  p_free_launch_enabled boolean,
  p_payment_required boolean,
  p_launch_ends_at timestamptz,
  p_grace_period_days integer,
  p_annual_fees jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_profile_id uuid;
  v_fee record;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_free_launch_enabled IS NULL OR p_payment_required IS NULL
     OR p_grace_period_days IS NULL
     OR p_grace_period_days NOT BETWEEN 0 AND 365
     OR p_annual_fees IS NULL
     OR jsonb_typeof(p_annual_fees) <> 'object'
     OR jsonb_object_length(p_annual_fees) <> 4 THEN
    RAISE EXCEPTION 'Invalid marketplace commercial settings' USING ERRCODE = '22023';
  END IF;

  FOR v_fee IN
    SELECT entry.key AS provider_type, entry.value AS fee_value
    FROM jsonb_each(p_annual_fees) AS entry
  LOOP
    IF v_fee.provider_type NOT IN (
      'service_provider', 'business', 'transportation', 'restaurant'
    ) OR jsonb_typeof(v_fee.fee_value) <> 'number'
      OR (v_fee.fee_value #>> '{}') !~ '^[0-9]{1,10}$'
      OR (v_fee.fee_value #>> '{}')::numeric > 1000000000 THEN
      RAISE EXCEPTION 'Invalid annual fee schedule' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT profile.id
  INTO v_admin_profile_id
  FROM public.profiles AS profile
  WHERE profile.user_id = auth.uid();

  UPDATE public.marketplace_commercial_settings
  SET free_launch_enabled = p_free_launch_enabled,
      payment_required = p_payment_required,
      launch_ends_at = p_launch_ends_at,
      grace_period_days = p_grace_period_days,
      updated_by = v_admin_profile_id,
      updated_at = now()
  WHERE singleton;

  UPDATE public.marketplace_annual_fees AS fee
  SET annual_fee_xaf = (p_annual_fees ->> fee.provider_type)::integer,
      updated_at = now()
  WHERE p_annual_fees ? fee.provider_type;

  INSERT INTO public.admin_actions (
    admin_user_id, action, target_type, metadata
  )
  VALUES (
    v_admin_profile_id,
    'marketplace.commercial_settings_updated',
    'marketplace_commercial_settings',
    jsonb_build_object(
      'free_launch_enabled', p_free_launch_enabled,
      'payment_required', p_payment_required,
      'launch_ends_at', p_launch_ends_at,
      'grace_period_days', p_grace_period_days,
      'annual_fees', p_annual_fees
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_provider_marketplace_access(p_provider_id uuid)
RETURNS TABLE (
  free_launch_active boolean,
  payment_required boolean,
  launch_ends_at timestamptz,
  annual_fee_xaf integer,
  subscription_status text,
  paid_until timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.owns_provider(p_provider_id) THEN
    RAISE EXCEPTION 'Provider profile access is required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    settings.free_launch_enabled
      AND (settings.launch_ends_at IS NULL OR settings.launch_ends_at > now()),
    settings.payment_required,
    settings.launch_ends_at,
    fee.annual_fee_xaf,
    CASE
      WHEN settings.free_launch_enabled
        AND (settings.launch_ends_at IS NULL OR settings.launch_ends_at > now())
        THEN 'free_launch'
      WHEN NOT settings.payment_required THEN 'payment_not_required'
      WHEN subscription.status = 'cancelled' THEN 'cancelled'
      WHEN subscription.valid_until IS NULL THEN 'not_subscribed'
      WHEN subscription.valid_until > now() THEN 'active'
      WHEN subscription.valid_until + make_interval(days => settings.grace_period_days) > now()
        THEN 'grace_period'
      ELSE 'expired'
    END,
    subscription.valid_until
  FROM public.marketplace_commercial_settings AS settings
  JOIN public.provider_storefronts AS storefront
    ON storefront.provider_id = p_provider_id
  JOIN public.marketplace_annual_fees AS fee
    ON fee.provider_type = storefront.provider_type
  LEFT JOIN LATERAL (
    SELECT annual.status, annual.valid_until
    FROM public.provider_annual_subscriptions AS annual
    WHERE annual.provider_id = p_provider_id
    ORDER BY annual.valid_until DESC, annual.created_at DESC
    LIMIT 1
  ) AS subscription ON true
  WHERE settings.singleton;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_provider_subscription_statuses(
  p_before_created_at timestamptz DEFAULT NULL,
  p_before_provider_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 25
)
RETURNS TABLE (
  provider_id uuid,
  provider_name text,
  provider_type text,
  verification_status text,
  publication_status text,
  subscription_status text,
  annual_fee_xaf integer,
  paid_until timestamptz,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 50
     OR ((p_before_created_at IS NULL) <> (p_before_provider_id IS NULL)) THEN
    RAISE EXCEPTION 'Invalid subscription page cursor' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    provider.id,
    provider.professional_name,
    storefront.provider_type,
    provider.verification_status,
    storefront.publication_status,
    CASE
      WHEN settings.free_launch_enabled
        AND (settings.launch_ends_at IS NULL OR settings.launch_ends_at > now())
        THEN 'free_launch'
      WHEN NOT settings.payment_required THEN 'payment_not_required'
      WHEN subscription.status = 'cancelled' THEN 'cancelled'
      WHEN subscription.valid_until IS NULL THEN 'not_subscribed'
      WHEN subscription.valid_until > now() THEN 'active'
      WHEN subscription.valid_until + make_interval(days => settings.grace_period_days) > now()
        THEN 'grace_period'
      ELSE 'expired'
    END,
    fee.annual_fee_xaf,
    subscription.valid_until,
    provider.created_at
  FROM public.provider_profiles AS provider
  JOIN public.provider_storefronts AS storefront
    ON storefront.provider_id = provider.id
  JOIN public.marketplace_commercial_settings AS settings
    ON settings.singleton
  JOIN public.marketplace_annual_fees AS fee
    ON fee.provider_type = storefront.provider_type
  LEFT JOIN LATERAL (
    SELECT annual.status, annual.valid_until
    FROM public.provider_annual_subscriptions AS annual
    WHERE annual.provider_id = provider.id
    ORDER BY annual.valid_until DESC, annual.created_at DESC
    LIMIT 1
  ) AS subscription ON true
  WHERE p_before_created_at IS NULL
     OR (provider.created_at, provider.id) < (p_before_created_at, p_before_provider_id)
  ORDER BY provider.created_at DESC, provider.id DESC
  LIMIT p_page_size;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_marketplace_commercial_settings()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_update_marketplace_commercial_settings(
  boolean, boolean, timestamptz, integer, jsonb
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_my_provider_marketplace_access(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_provider_subscription_statuses(
  timestamptz, uuid, integer
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_get_marketplace_commercial_settings()
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_marketplace_commercial_settings(
  boolean, boolean, timestamptz, integer, jsonb
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_provider_marketplace_access(uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_provider_subscription_statuses(
  timestamptz, uuid, integer
) TO authenticated;

CREATE INDEX IF NOT EXISTS provider_products_marketplace_page_idx
  ON public.provider_products (created_at DESC, id DESC)
  WHERE publication_status = 'published';

CREATE OR REPLACE FUNCTION public.search_marketplace_products(
  p_search text DEFAULT NULL,
  p_location text DEFAULT NULL,
  p_category_id uuid DEFAULT NULL,
  p_availability text DEFAULT NULL,
  p_minimum_price numeric DEFAULT NULL,
  p_maximum_price numeric DEFAULT NULL,
  p_before_created_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 20
)
RETURNS TABLE (
  id uuid,
  provider_id uuid,
  category_id uuid,
  name text,
  description text,
  price numeric,
  pricing_type text,
  stock_status text,
  currency_code text,
  provider_name text,
  verification_status text,
  created_at timestamptz,
  image_path text
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_search text := nullif(btrim(p_search), '');
  v_location text := nullif(btrim(p_location), '');
BEGIN
  IF p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 50
     OR ((p_before_created_at IS NULL) <> (p_before_id IS NULL))
     OR (v_search IS NOT NULL AND length(v_search) > 200)
     OR (v_location IS NOT NULL AND length(v_location) > 120)
     OR (p_availability IS NOT NULL
       AND p_availability NOT IN ('available', 'limited', 'out_of_stock', 'preorder'))
     OR (p_minimum_price IS NOT NULL AND p_minimum_price < 0)
     OR (p_maximum_price IS NOT NULL AND p_maximum_price < 0)
     OR (p_minimum_price IS NOT NULL AND p_maximum_price IS NOT NULL
       AND p_minimum_price > p_maximum_price) THEN
    RAISE EXCEPTION 'Invalid product search filters' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    product.id,
    product.provider_id,
    product.category_id,
    product.name,
    product.description,
    product.price,
    product.pricing_type,
    product.stock_status,
    currency.code,
    directory.professional_name,
    directory.verification_status,
    product.created_at,
    (
      SELECT image.storage_path
      FROM public.provider_product_images AS image
      WHERE image.product_id = product.id
      ORDER BY image.sort_order, image.id
      LIMIT 1
    )
  FROM public.provider_products AS product
  JOIN public.provider_directory AS directory
    ON directory.provider_id = product.provider_id
   AND directory.provider_type = 'business'
  LEFT JOIN public.service_categories AS category
    ON category.id = product.category_id
  LEFT JOIN public.currencies AS currency
    ON currency.id = product.currency_id
  WHERE product.publication_status = 'published'
    AND (p_category_id IS NULL OR product.category_id = p_category_id)
    AND (p_availability IS NULL OR product.stock_status = p_availability)
    AND (p_minimum_price IS NULL OR product.price >= p_minimum_price)
    AND (p_maximum_price IS NULL OR product.price <= p_maximum_price)
    AND (v_location IS NULL OR strpos(lower(coalesce(directory.business_address, '')), lower(v_location)) > 0)
    AND (
      v_search IS NULL
      OR strpos(lower(product.name), lower(v_search)) > 0
      OR strpos(lower(coalesce(product.description, '')), lower(v_search)) > 0
      OR strpos(lower(directory.professional_name), lower(v_search)) > 0
      OR strpos(lower(coalesce(category.name, '')), lower(v_search)) > 0
    )
    AND (
      p_before_created_at IS NULL
      OR (product.created_at, product.id) < (p_before_created_at, p_before_id)
    )
  ORDER BY product.created_at DESC, product.id DESC
  LIMIT p_page_size;
END;
$$;

REVOKE ALL ON FUNCTION public.search_marketplace_products(
  text, text, uuid, text, numeric, numeric, timestamptz, uuid, integer
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_marketplace_products(
  text, text, uuid, text, numeric, numeric, timestamptz, uuid, integer
) TO anon, authenticated;
