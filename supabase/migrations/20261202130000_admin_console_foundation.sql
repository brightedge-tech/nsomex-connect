ALTER TABLE public.service_categories
  ADD COLUMN IF NOT EXISTS name_fr text,
  ADD COLUMN IF NOT EXISTS description_fr text,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0
    CHECK (sort_order BETWEEN 0 AND 100000);

ALTER TABLE public.professions
  ADD COLUMN IF NOT EXISTS name_fr text,
  ADD COLUMN IF NOT EXISTS description_fr text,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0
    CHECK (sort_order BETWEEN 0 AND 100000);

ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS name_fr text,
  ADD COLUMN IF NOT EXISTS description_fr text,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0
    CHECK (sort_order BETWEEN 0 AND 100000);

CREATE TABLE public.admin_role_assignments (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (
    role IN ('super_admin', 'content_manager', 'business_manager', 'support_manager')
  ),
  is_active boolean NOT NULL DEFAULT true,
  assigned_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.admin_role_assignments (user_id, role)
SELECT profile.user_id, 'super_admin'
FROM public.profiles AS profile
WHERE profile.role = 'admin'
ON CONFLICT (user_id) DO NOTHING;

CREATE TABLE public.admin_media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_path text NOT NULL UNIQUE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  alt_text_en text NOT NULL CHECK (length(btrim(alt_text_en)) BETWEEN 1 AND 500),
  alt_text_fr text NOT NULL CHECK (length(btrim(alt_text_fr)) BETWEEN 1 AND 500),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
  created_by uuid NOT NULL REFERENCES auth.users (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.homepage_domain_cards (
  card_key text PRIMARY KEY CHECK (
    card_key IN ('services', 'businesses', 'restaurants', 'transport')
  ),
  title_en text NOT NULL CHECK (length(btrim(title_en)) BETWEEN 1 AND 100),
  title_fr text NOT NULL CHECK (length(btrim(title_fr)) BETWEEN 1 AND 100),
  description_en text NOT NULL CHECK (length(btrim(description_en)) BETWEEN 1 AND 500),
  description_fr text NOT NULL CHECK (length(btrim(description_fr)) BETWEEN 1 AND 500),
  image_asset_id uuid REFERENCES public.admin_media_assets (id) ON DELETE RESTRICT,
  is_visible boolean NOT NULL DEFAULT true,
  is_published boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 100000),
  updated_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.homepage_domain_cards (
  card_key, title_en, title_fr, description_en, description_fr, sort_order
)
VALUES
  ('services', 'Services', 'Services',
   'Find trusted local professionals.', 'Trouvez des professionnels locaux de confiance.', 1),
  ('businesses', 'Businesses', 'Entreprises',
   'Discover businesses and local shops.', 'Découvrez des entreprises et commerces locaux.', 2),
  ('restaurants', 'Restaurants', 'Restaurants',
   'Explore restaurants and food near you.', 'Explorez les restaurants et la cuisine près de chez vous.', 3),
  ('transport', 'Transport', 'Transport',
   'Find passenger, cargo and delivery services.', 'Trouvez des services de transport, de fret et de livraison.', 4)
ON CONFLICT (card_key) DO NOTHING;

CREATE TABLE public.homepage_sections (
  section_key text PRIMARY KEY CHECK (
    section_key IN (
      'nearby_professionals',
      'featured_businesses',
      'featured_restaurants',
      'featured_transport'
    )
  ),
  title_en text NOT NULL CHECK (length(btrim(title_en)) BETWEEN 1 AND 120),
  title_fr text NOT NULL CHECK (length(btrim(title_fr)) BETWEEN 1 AND 120),
  is_visible boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 100000),
  updated_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.homepage_sections (section_key, title_en, title_fr, sort_order)
VALUES
  ('nearby_professionals', 'Nearby Professionals', 'Professionnels à proximité', 1),
  ('featured_businesses', 'Featured Businesses', 'Entreprises à la une', 2),
  ('featured_restaurants', 'Featured Restaurants', 'Restaurants à la une', 3),
  ('featured_transport', 'Featured Transport Providers', 'Transporteurs à la une', 4)
ON CONFLICT (section_key) DO NOTHING;

CREATE TABLE public.homepage_featured_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section_key text NOT NULL REFERENCES public.homepage_sections (section_key) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 100000),
  is_active boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (section_key, provider_id)
);

CREATE TABLE public.homepage_banners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_en text NOT NULL CHECK (length(btrim(title_en)) BETWEEN 1 AND 150),
  title_fr text NOT NULL CHECK (length(btrim(title_fr)) BETWEEN 1 AND 150),
  description_en text NOT NULL CHECK (length(btrim(description_en)) BETWEEN 1 AND 500),
  description_fr text NOT NULL CHECK (length(btrim(description_fr)) BETWEEN 1 AND 500),
  image_asset_id uuid REFERENCES public.admin_media_assets (id) ON DELETE RESTRICT,
  target_path text CHECK (target_path IS NULL OR length(target_path) BETWEEN 1 AND 300),
  is_visible boolean NOT NULL DEFAULT true,
  is_published boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 100000),
  updated_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE TABLE public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  provider_type text NOT NULL CHECK (
    provider_type IN ('service_provider', 'business', 'restaurant', 'transportation')
  ),
  plan_tier text NOT NULL CHECK (plan_tier IN ('free', 'premium', 'custom')),
  name_en text NOT NULL CHECK (length(btrim(name_en)) BETWEEN 1 AND 120),
  name_fr text NOT NULL CHECK (length(btrim(name_fr)) BETWEEN 1 AND 120),
  description_en text,
  description_fr text,
  price_amount numeric(12, 2) CHECK (price_amount IS NULL OR price_amount >= 0),
  currency_code text NOT NULL DEFAULT 'XAF' CHECK (currency_code ~ '^[A-Z]{3}$'),
  billing_interval text NOT NULL DEFAULT 'year'
    CHECK (billing_interval IN ('month', 'year', 'custom')),
  is_active boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.provider_subscription_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES public.provider_profiles (id) ON DELETE RESTRICT,
  plan_id uuid NOT NULL REFERENCES public.subscription_plans (id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('active', 'suspended', 'cancelled')),
  payment_status text NOT NULL CHECK (
    payment_status IN ('not_applicable', 'pending', 'verified', 'unpaid')
  ),
  grant_type text NOT NULL CHECK (grant_type IN ('administrator', 'customer_purchase')),
  verified_annual_subscription_id uuid
    REFERENCES public.provider_annual_subscriptions (id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  assigned_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > starts_at),
  CHECK (
    (payment_status = 'verified' AND verified_annual_subscription_id IS NOT NULL)
    OR (payment_status <> 'verified' AND verified_annual_subscription_id IS NULL)
  ),
  CHECK (
    grant_type <> 'customer_purchase'
    OR (payment_status = 'verified' AND verified_annual_subscription_id IS NOT NULL)
  )
);

CREATE INDEX provider_subscription_assignments_active_idx
  ON public.provider_subscription_assignments (provider_id, expires_at DESC)
  WHERE status = 'active';

CREATE TABLE public.provider_subscription_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id uuid NOT NULL REFERENCES public.provider_subscription_assignments (id) ON DELETE RESTRICT,
  provider_id uuid NOT NULL REFERENCES public.provider_profiles (id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 100),
  previous_state jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(previous_state) = 'object'),
  new_state jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(new_state) = 'object'),
  actor_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.promotion_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES public.provider_profiles (id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'paused', 'ended')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 1000),
  premium_exception boolean NOT NULL DEFAULT false,
  exception_reason text CHECK (
    exception_reason IS NULL OR length(btrim(exception_reason)) BETWEEN 1 AND 2000
  ),
  created_by uuid NOT NULL REFERENCES auth.users (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (
    (premium_exception AND exception_reason IS NOT NULL)
    OR (NOT premium_exception AND exception_reason IS NULL)
  )
);

CREATE TABLE public.promotion_placements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.promotion_campaigns (id) ON DELETE CASCADE,
  placement_key text NOT NULL CHECK (
    placement_key IN (
      'homepage_featured_professionals',
      'homepage_featured_businesses',
      'homepage_featured_restaurants',
      'homepage_featured_transport',
      'services_discovery',
      'businesses_discovery',
      'restaurants_discovery',
      'transport_discovery',
      'category_pages',
      'search_results',
      'related_recommendations'
    )
  ),
  category_id uuid REFERENCES public.service_categories (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (campaign_id, placement_key, category_id),
  CHECK (placement_key <> 'category_pages' OR category_id IS NOT NULL)
);

CREATE INDEX promotion_campaigns_active_window_idx
  ON public.promotion_campaigns (starts_at, ends_at, priority DESC)
  WHERE status = 'active';
CREATE INDEX promotion_placements_key_category_idx
  ON public.promotion_placements (placement_key, category_id, campaign_id);

CREATE TABLE public.promotion_analytics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.promotion_campaigns (id) ON DELETE RESTRICT,
  placement_key text NOT NULL,
  event_type text NOT NULL CHECK (
    event_type IN ('impression', 'profile_click', 'business_click')
  ),
  actor_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX promotion_analytics_campaign_time_idx
  ON public.promotion_analytics (campaign_id, created_at DESC);

ALTER TABLE public.marketplace_inquiries
  ADD COLUMN admin_status text NOT NULL DEFAULT 'new'
    CHECK (admin_status IN ('new', 'in_progress', 'resolved', 'dismissed')),
  ADD COLUMN admin_note text CHECK (admin_note IS NULL OR length(admin_note) <= 5000),
  ADD COLUMN admin_updated_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  ADD COLUMN admin_updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.admin_role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homepage_domain_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homepage_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homepage_featured_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homepage_banners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_subscription_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_subscription_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_placements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_analytics ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.admin_role_assignments,
  public.admin_media_assets,
  public.homepage_domain_cards,
  public.homepage_sections,
  public.homepage_featured_profiles,
  public.homepage_banners,
  public.subscription_plans,
  public.provider_subscription_assignments,
  public.provider_subscription_history,
  public.promotion_campaigns,
  public.promotion_placements,
  public.promotion_analytics
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.admin_role_assignments,
  public.admin_media_assets,
  public.homepage_domain_cards,
  public.homepage_sections,
  public.homepage_featured_profiles,
  public.homepage_banners,
  public.subscription_plans,
  public.provider_subscription_assignments,
  public.provider_subscription_history,
  public.promotion_campaigns,
  public.promotion_placements,
  public.promotion_analytics
TO authenticated;

INSERT INTO storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
VALUES (
  'admin-public-media',
  'admin-public-media',
  true,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    public = true,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']::text[];

CREATE POLICY admin_public_media_read
  ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'admin-public-media');

CREATE POLICY admin_public_media_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'admin-public-media'
    AND private.is_admin()
  );

CREATE POLICY admin_public_media_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'admin-public-media' AND private.is_admin())
  WITH CHECK (bucket_id = 'admin-public-media' AND private.is_admin());

CREATE POLICY admin_public_media_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'admin-public-media' AND private.is_admin());

CREATE OR REPLACE FUNCTION private.current_admin_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN assignment.user_id IS NOT NULL THEN
      CASE WHEN assignment.is_active THEN assignment.role ELSE NULL END
    WHEN profile.role = 'admin' THEN 'super_admin'
    ELSE NULL
  END
  FROM public.profiles AS profile
  LEFT JOIN public.admin_role_assignments AS assignment
    ON assignment.user_id = profile.user_id
  WHERE profile.user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.admin_has_permission(p_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE private.current_admin_role()
    WHEN 'super_admin' THEN true
    WHEN 'content_manager' THEN p_permission IN (
      'dashboard:view', 'homepage:manage', 'media:manage',
      'categories:manage', 'audit:read'
    )
    WHEN 'business_manager' THEN p_permission IN (
      'dashboard:view', 'professionals:manage', 'businesses:manage',
      'restaurants:manage', 'transport:manage', 'categories:manage',
      'promotions:manage', 'audit:read'
    )
    WHEN 'support_manager' THEN p_permission IN (
      'dashboard:view', 'bookings:manage', 'enquiries:manage',
      'reports:manage', 'audit:read'
    )
    ELSE false
  END;
$$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.current_admin_role() = 'super_admin';
$$;

REVOKE ALL ON FUNCTION private.current_admin_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.admin_has_permission(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.guard_profile_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.current_admin_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.admin_has_permission(text) TO authenticated;

CREATE OR REPLACE FUNCTION private.guard_profile_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT private.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only a Super Admin can change a profile role'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.account_status_reason IS DISTINCT FROM OLD.account_status_reason THEN
      RAISE EXCEPTION 'Only a Super Admin can change account status'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS admin_public_media_insert ON storage.objects;
DROP POLICY IF EXISTS admin_public_media_update ON storage.objects;
DROP POLICY IF EXISTS admin_public_media_delete ON storage.objects;
CREATE POLICY admin_public_media_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'admin-public-media'
    AND private.admin_has_permission('media:manage')
  );
CREATE POLICY admin_public_media_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'admin-public-media'
    AND private.admin_has_permission('media:manage')
  )
  WITH CHECK (
    bucket_id = 'admin-public-media'
    AND private.admin_has_permission('media:manage')
  );
CREATE POLICY admin_public_media_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'admin-public-media'
    AND private.admin_has_permission('media:manage')
  );

CREATE POLICY admin_role_assignments_self_or_super_admin_read
  ON public.admin_role_assignments FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR private.admin_has_permission('roles:manage')
  );
CREATE POLICY admin_media_assets_read
  ON public.admin_media_assets FOR SELECT TO authenticated
  USING (private.admin_has_permission('media:manage'));
CREATE POLICY homepage_domain_cards_public_read
  ON public.homepage_domain_cards FOR SELECT TO anon, authenticated
  USING (is_published AND is_visible);
CREATE POLICY homepage_domain_cards_admin_read
  ON public.homepage_domain_cards FOR SELECT TO authenticated
  USING (private.admin_has_permission('homepage:manage'));
CREATE POLICY homepage_sections_public_read
  ON public.homepage_sections FOR SELECT TO anon, authenticated
  USING (is_visible);
CREATE POLICY homepage_sections_admin_read
  ON public.homepage_sections FOR SELECT TO authenticated
  USING (private.admin_has_permission('homepage:manage'));
CREATE POLICY homepage_featured_profiles_public_read
  ON public.homepage_featured_profiles FOR SELECT TO anon, authenticated
  USING (
    is_active
    AND EXISTS (
      SELECT 1
      FROM public.provider_directory AS directory
      WHERE directory.provider_id = homepage_featured_profiles.provider_id
    )
  );
CREATE POLICY homepage_featured_profiles_admin_read
  ON public.homepage_featured_profiles FOR SELECT TO authenticated
  USING (private.admin_has_permission('homepage:manage'));
CREATE POLICY homepage_banners_public_read
  ON public.homepage_banners FOR SELECT TO anon, authenticated
  USING (is_published AND is_visible);
CREATE POLICY homepage_banners_admin_read
  ON public.homepage_banners FOR SELECT TO authenticated
  USING (private.admin_has_permission('homepage:manage'));
CREATE POLICY subscription_plans_public_read
  ON public.subscription_plans FOR SELECT TO anon, authenticated
  USING (is_active);
CREATE POLICY subscription_plans_admin_read
  ON public.subscription_plans FOR SELECT TO authenticated
  USING (private.admin_has_permission('subscriptions:manage'));
CREATE POLICY provider_subscription_assignments_owner_or_admin_read
  ON public.provider_subscription_assignments FOR SELECT TO authenticated
  USING (
    private.owns_provider(provider_id)
    OR private.admin_has_permission('subscriptions:manage')
  );
CREATE POLICY provider_subscription_history_admin_read
  ON public.provider_subscription_history FOR SELECT TO authenticated
  USING (private.admin_has_permission('subscriptions:manage'));
CREATE POLICY promotion_campaigns_admin_read
  ON public.promotion_campaigns FOR SELECT TO authenticated
  USING (private.admin_has_permission('promotions:manage'));
CREATE POLICY promotion_placements_admin_read
  ON public.promotion_placements FOR SELECT TO authenticated
  USING (private.admin_has_permission('promotions:manage'));
CREATE POLICY promotion_analytics_admin_read
  ON public.promotion_analytics FOR SELECT TO authenticated
  USING (private.admin_has_permission('promotions:manage'));
CREATE POLICY marketplace_inquiry_admin_status_support_read
  ON public.marketplace_inquiries FOR SELECT TO authenticated
  USING (private.admin_has_permission('enquiries:manage'));

GRANT SELECT ON public.homepage_domain_cards, public.homepage_sections,
  public.homepage_featured_profiles, public.homepage_banners,
  public.subscription_plans TO anon, authenticated;
GRANT SELECT ON public.service_categories, public.professions, public.services
  TO authenticated;
