ALTER TABLE public.provider_applications
  DROP CONSTRAINT IF EXISTS provider_applications_provider_type_check;

ALTER TABLE public.provider_applications
  ADD CONSTRAINT provider_applications_provider_type_check
  CHECK (provider_type IN ('individual', 'business', 'restaurant', 'transportation'));

ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS application_id uuid
  REFERENCES public.provider_applications (id) ON DELETE SET NULL;

ALTER TABLE public.provider_profiles
  DROP CONSTRAINT IF EXISTS provider_profiles_profile_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS provider_profiles_application_id_key
  ON public.provider_profiles (application_id)
  WHERE application_id IS NOT NULL;

UPDATE public.provider_profiles AS provider
SET application_id = latest_application.id
FROM (
  SELECT DISTINCT ON (profile.id)
    profile.id AS profile_id,
    application.id
  FROM public.profiles AS profile
  JOIN public.provider_applications AS application
    ON application.user_id = profile.user_id
  ORDER BY
    profile.id,
    (application.verification_status = 'approved') DESC,
    application.created_at DESC,
    application.id DESC
) AS latest_application
WHERE provider.profile_id = latest_application.profile_id
  AND provider.application_id IS NULL;

ALTER TABLE public.service_categories
  ADD COLUMN IF NOT EXISTS marketplace_type text NOT NULL DEFAULT 'service_provider'
  CHECK (marketplace_type IN ('business', 'restaurant', 'service_provider', 'transportation'));

ALTER TABLE public.service_categories
  ADD COLUMN IF NOT EXISTS parent_category_id uuid
  REFERENCES public.service_categories (id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS service_categories_marketplace_parent_idx
  ON public.service_categories (marketplace_type, parent_category_id, name)
  WHERE is_active;

INSERT INTO public.service_categories (name, slug, description, marketplace_type)
VALUES
  ('Services', 'services', 'Professional and local services', 'service_provider'),
  ('Businesses and shops', 'businesses-and-shops', 'Businesses and retail storefronts', 'business'),
  ('Restaurants and food', 'restaurants-and-food', 'Restaurants, cafes, and food vendors', 'restaurant'),
  ('Transportation and logistics', 'transportation-and-logistics', 'Passenger and cargo transport', 'transportation')
ON CONFLICT (slug) DO UPDATE
SET marketplace_type = EXCLUDED.marketplace_type;

CREATE TABLE public.provider_memberships (
  provider_id uuid NOT NULL
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  profile_id uuid NOT NULL
    REFERENCES public.profiles (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'manager')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, profile_id)
);

INSERT INTO public.provider_memberships (provider_id, profile_id, role)
SELECT provider.id, provider.profile_id, 'owner'
FROM public.provider_profiles AS provider
ON CONFLICT (provider_id, profile_id) DO NOTHING;

ALTER TABLE public.provider_memberships ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.provider_memberships TO authenticated;

CREATE OR REPLACE FUNCTION private.owns_provider(p_provider_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.provider_profiles AS provider
    WHERE provider.id = p_provider_id
      AND private.owns_profile(provider.profile_id)
  )
  OR auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.provider_memberships AS membership
    JOIN public.profiles AS profile
      ON profile.id = membership.profile_id
    WHERE membership.provider_id = p_provider_id
      AND membership.role IN ('owner', 'manager')
      AND private.owns_profile(profile.id)
  );
$$;

CREATE OR REPLACE FUNCTION private.owns_provider_as_owner(p_provider_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles AS provider
      WHERE provider.id = p_provider_id
        AND private.owns_profile(provider.profile_id)
    )
    OR EXISTS (
      SELECT 1
      FROM public.provider_memberships AS membership
      JOIN public.profiles AS profile
        ON profile.id = membership.profile_id
      WHERE membership.provider_id = p_provider_id
        AND membership.role = 'owner'
        AND private.owns_profile(profile.id)
    )
  );
$$;

REVOKE ALL ON FUNCTION private.owns_provider_as_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.owns_provider_as_owner(uuid) TO authenticated;

CREATE POLICY provider_memberships_read_self_or_owner
  ON public.provider_memberships FOR SELECT TO authenticated
  USING (
    private.owns_profile(profile_id)
    OR private.owns_provider(provider_id)
    OR private.is_admin()
  );

CREATE POLICY provider_memberships_insert_owner
  ON public.provider_memberships FOR INSERT TO authenticated
  WITH CHECK (
    role = 'manager'
    AND (private.owns_provider_as_owner(provider_id) OR private.is_admin())
  );

CREATE POLICY provider_memberships_update_owner
  ON public.provider_memberships FOR UPDATE TO authenticated
  USING (private.owns_provider_as_owner(provider_id) OR private.is_admin())
  WITH CHECK (
    role = 'manager'
    AND (private.owns_provider_as_owner(provider_id) OR private.is_admin())
  );

CREATE POLICY provider_memberships_delete_owner
  ON public.provider_memberships FOR DELETE TO authenticated
  USING (
    role <> 'owner'
    AND (private.owns_provider_as_owner(provider_id) OR private.is_admin())
  );

CREATE TABLE public.user_provider_context (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_provider_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_provider_context FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_my_provider_profiles()
RETURNS TABLE (
  provider_id uuid,
  professional_name text,
  verification_status text,
  publication_status text,
  provider_type text,
  application_id uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT provider.id,
         provider.professional_name,
         provider.verification_status,
         storefront.publication_status,
         storefront.provider_type,
         provider.application_id
  FROM public.provider_profiles AS provider
  JOIN public.provider_storefronts AS storefront
    ON storefront.provider_id = provider.id
  WHERE private.owns_provider(provider.id)
  ORDER BY provider.created_at DESC, provider.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_active_provider_profile_id()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_provider_id uuid;
  v_provider_count bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  SELECT context.provider_id
  INTO v_provider_id
  FROM public.user_provider_context AS context
  WHERE context.user_id = auth.uid();

  IF v_provider_id IS NOT NULL AND private.owns_provider(v_provider_id) THEN
    RETURN v_provider_id;
  END IF;

  SELECT count(*)
  INTO v_provider_count
  FROM public.provider_profiles AS provider
  WHERE private.owns_provider(provider.id);

  IF v_provider_count = 0 THEN
    RETURN NULL;
  END IF;

  IF v_provider_count > 1 THEN
    RAISE EXCEPTION 'Select a provider profile from the provider dashboard'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT provider.id
  INTO v_provider_id
  FROM public.provider_profiles AS provider
  WHERE private.owns_provider(provider.id);

  INSERT INTO public.user_provider_context (user_id, provider_id)
  VALUES (auth.uid(), v_provider_id)
  ON CONFLICT (user_id) DO UPDATE
  SET provider_id = EXCLUDED.provider_id, updated_at = now();

  RETURN v_provider_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_active_provider_profile(p_provider_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.owns_provider(p_provider_id) THEN
    RAISE EXCEPTION 'Provider profile access is required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.user_provider_context (user_id, provider_id)
  VALUES (auth.uid(), p_provider_id)
  ON CONFLICT (user_id) DO UPDATE
  SET provider_id = EXCLUDED.provider_id, updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_provider_profiles() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_active_provider_profile_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_active_provider_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_provider_profiles() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_active_provider_profile_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_active_provider_profile(uuid) TO authenticated;

CREATE TABLE public.provider_storefronts (
  provider_id uuid PRIMARY KEY
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  provider_type text NOT NULL
    CHECK (provider_type IN ('business', 'restaurant', 'service_provider', 'transportation')),
  category_id uuid REFERENCES public.service_categories (id) ON DELETE RESTRICT,
  subcategory_id uuid REFERENCES public.service_categories (id) ON DELETE RESTRICT,
  logo_path text,
  cover_image_path text,
  business_address text CHECK (business_address IS NULL OR length(business_address) <= 1000),
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  publication_status text NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'published', 'suspended', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (subcategory_id IS NULL OR category_id IS NOT NULL),
  CHECK (
    (logo_path IS NULL OR logo_path LIKE provider_id::text || '/storefront/%')
    AND (cover_image_path IS NULL OR cover_image_path LIKE provider_id::text || '/storefront/%')
  )
);

CREATE INDEX provider_storefronts_public_category_idx
  ON public.provider_storefronts (provider_type, category_id, provider_id)
  WHERE publication_status = 'published';

CREATE TABLE public.provider_storefront_contacts (
  provider_id uuid PRIMARY KEY
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  public_phone text CHECK (public_phone IS NULL OR length(btrim(public_phone)) BETWEEN 3 AND 40),
  show_phone boolean NOT NULL DEFAULT false,
  public_whatsapp text
    CHECK (public_whatsapp IS NULL OR length(btrim(public_whatsapp)) BETWEEN 3 AND 40),
  show_whatsapp boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.provider_storefronts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_storefront_contacts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.provider_storefronts TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.provider_storefronts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.provider_storefront_contacts TO authenticated;

CREATE OR REPLACE FUNCTION private.guard_provider_storefront()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text;
  v_category public.service_categories%ROWTYPE;
  v_subcategory public.service_categories%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.publication_status IS DISTINCT FROM OLD.publication_status
     AND (
       NEW.publication_status IN ('suspended', 'removed')
       OR OLD.publication_status IN ('suspended', 'removed')
     )
     AND NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only an administrator can suspend or remove a storefront'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT'
     AND NEW.publication_status IN ('suspended', 'removed')
     AND NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only an administrator can suspend or remove a storefront'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.publication_status = 'published' THEN
    SELECT provider.professional_name
    INTO v_name
    FROM public.provider_profiles AS provider
    WHERE provider.id = NEW.provider_id
      AND provider.verification_status <> 'suspended';

    IF v_name IS NULL OR length(btrim(v_name)) = 0 THEN
      RAISE EXCEPTION 'A storefront needs a provider name and a non-suspended profile before publication'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.category_id IS NULL THEN
      RAISE EXCEPTION 'Choose a storefront category before publication'
        USING ERRCODE = '23514';
    END IF;

    SELECT category.*
    INTO v_category
    FROM public.service_categories AS category
    WHERE category.id = NEW.category_id
      AND category.is_active
      AND category.marketplace_type = NEW.provider_type;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose an active category for this storefront type'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.subcategory_id IS NOT NULL THEN
      SELECT category.*
      INTO v_subcategory
      FROM public.service_categories AS category
      WHERE category.id = NEW.subcategory_id
        AND category.is_active
        AND category.marketplace_type = NEW.provider_type
        AND category.parent_category_id = NEW.category_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'The storefront subcategory must belong to its selected category'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER provider_storefront_guard_write
  BEFORE INSERT OR UPDATE ON public.provider_storefronts
  FOR EACH ROW EXECUTE FUNCTION private.guard_provider_storefront();

CREATE OR REPLACE FUNCTION private.guard_provider_profile_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NOT private.is_admin()
     AND (
       NEW.profile_id IS DISTINCT FROM OLD.profile_id
       OR NEW.application_id IS DISTINCT FROM OLD.application_id
     ) THEN
    RAISE EXCEPTION 'Only an administrator can change provider ownership or application linkage'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_provider_profile_identity()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER provider_profiles_guard_identity
  BEFORE UPDATE OF profile_id, application_id ON public.provider_profiles
  FOR EACH ROW EXECUTE FUNCTION private.guard_provider_profile_identity();

DROP POLICY IF EXISTS provider_portfolio_items_read_public
  ON public.provider_portfolio_items;
CREATE POLICY provider_portfolio_items_read_public
  ON public.provider_portfolio_items FOR SELECT TO anon, authenticated
  USING (
    (is_published AND private.provider_is_publicly_visible(provider_id))
    OR private.owns_provider(provider_id)
    OR private.is_admin()
  );

DROP POLICY IF EXISTS provider_portfolio_items_insert_owner
  ON public.provider_portfolio_items;
CREATE POLICY provider_portfolio_items_insert_owner
  ON public.provider_portfolio_items FOR INSERT TO authenticated
  WITH CHECK (private.owns_provider(provider_id));

DROP POLICY IF EXISTS provider_portfolio_items_delete_owner
  ON public.provider_portfolio_items;
CREATE POLICY provider_portfolio_items_delete_owner
  ON public.provider_portfolio_items FOR DELETE TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin());

DROP POLICY IF EXISTS provider_portfolio_objects_read_owner
  ON storage.objects;
CREATE POLICY provider_portfolio_objects_read_owner
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'provider-portfolio'
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles AS provider
      WHERE provider.id::text = (storage.foldername(name))[1]
        AND private.owns_provider(provider.id)
    )
  );

DROP POLICY IF EXISTS provider_portfolio_objects_insert_owner
  ON storage.objects;
CREATE POLICY provider_portfolio_objects_insert_owner
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'provider-portfolio'
    AND (storage.foldername(name))[1] ~
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (storage.foldername(name))[2] IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles AS provider
      WHERE provider.id::text = (storage.foldername(name))[1]
        AND private.owns_provider(provider.id)
    )
  );

DROP POLICY IF EXISTS provider_portfolio_objects_delete_owner
  ON storage.objects;
CREATE POLICY provider_portfolio_objects_delete_owner
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'provider-portfolio'
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles AS provider
      WHERE provider.id::text = (storage.foldername(name))[1]
        AND private.owns_provider(provider.id)
    )
  );

DROP POLICY IF EXISTS provider_portfolio_objects_read_restrict
  ON storage.objects;
CREATE POLICY provider_portfolio_objects_read_restrict
  ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    bucket_id <> 'provider-portfolio'
    OR EXISTS (
      SELECT 1
      FROM public.provider_portfolio_items AS item
      WHERE item.storage_path = name
        AND item.is_published
        AND private.provider_is_publicly_visible(item.provider_id)
    )
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles AS provider
      WHERE provider.id::text = (storage.foldername(name))[1]
        AND private.owns_provider(provider.id)
    )
  );

DROP POLICY IF EXISTS provider_portfolio_objects_insert_restrict
  ON storage.objects;
CREATE POLICY provider_portfolio_objects_insert_restrict
  ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id <> 'provider-portfolio'
    OR (
      (storage.foldername(name))[2] IS NULL
      AND EXISTS (
        SELECT 1
        FROM public.provider_profiles AS provider
        WHERE provider.id::text = (storage.foldername(name))[1]
          AND private.owns_provider(provider.id)
      )
    )
  );

DROP POLICY IF EXISTS provider_portfolio_objects_delete_restrict
  ON storage.objects;
CREATE POLICY provider_portfolio_objects_delete_restrict
  ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (
    bucket_id <> 'provider-portfolio'
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles AS provider
      WHERE provider.id::text = (storage.foldername(name))[1]
        AND private.owns_provider(provider.id)
    )
  );

CREATE POLICY provider_storefronts_read_public_or_owner
  ON public.provider_storefronts FOR SELECT TO anon, authenticated
  USING (
    private.provider_is_publicly_visible(provider_id)
    OR private.owns_provider(provider_id)
    OR private.is_admin()
  );

CREATE POLICY provider_storefronts_insert_owner
  ON public.provider_storefronts FOR INSERT TO authenticated
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY provider_storefronts_update_owner
  ON public.provider_storefronts FOR UPDATE TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin())
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY provider_storefronts_delete_owner
  ON public.provider_storefronts FOR DELETE TO authenticated
  USING (private.is_admin());

CREATE POLICY provider_storefront_contacts_owner_read
  ON public.provider_storefront_contacts FOR SELECT TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY provider_storefront_contacts_owner_insert
  ON public.provider_storefront_contacts FOR INSERT TO authenticated
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY provider_storefront_contacts_owner_update
  ON public.provider_storefront_contacts FOR UPDATE TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin())
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY provider_storefront_contacts_owner_delete
  ON public.provider_storefront_contacts FOR DELETE TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin());

INSERT INTO public.provider_storefronts (
  provider_id,
  provider_type,
  category_id,
  publication_status
)
SELECT
  provider.id,
  CASE application.provider_type
    WHEN 'business' THEN 'business'
    WHEN 'restaurant' THEN 'restaurant'
    WHEN 'transportation' THEN 'transportation'
    ELSE 'service_provider'
  END,
  CASE
    WHEN application.provider_type = 'business'
      THEN (SELECT id FROM public.service_categories WHERE slug = 'businesses-and-shops')
    WHEN application.provider_type = 'restaurant'
      THEN (SELECT id FROM public.service_categories WHERE slug = 'restaurants-and-food')
    WHEN application.provider_type = 'transportation'
      THEN (SELECT id FROM public.service_categories WHERE slug = 'transportation-and-logistics')
    ELSE coalesce(
      (
        SELECT profession.category_id
        FROM public.provider_professions AS provider_profession
        JOIN public.professions AS profession
          ON profession.id = provider_profession.profession_id
        WHERE provider_profession.provider_id = provider.id
        ORDER BY provider_profession.created_at, profession.id
        LIMIT 1
      ),
      (SELECT id FROM public.service_categories WHERE slug = 'services')
    )
  END,
  CASE
    WHEN provider.verification_status <> 'suspended'
      AND provider.verification_status <> 'rejected'
      THEN 'published'
    ELSE 'draft'
  END
FROM public.provider_profiles AS provider
LEFT JOIN public.provider_applications AS application
  ON application.id = provider.application_id
ON CONFLICT (provider_id) DO NOTHING;

INSERT INTO public.provider_storefront_contacts (provider_id, public_phone)
SELECT provider.id, application.phone
FROM public.provider_profiles AS provider
JOIN public.provider_applications AS application
  ON application.id = provider.application_id
ON CONFLICT (provider_id) DO NOTHING;

CREATE TABLE public.provider_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  category_id uuid REFERENCES public.service_categories (id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text CHECK (description IS NULL OR length(description) <= 5000),
  price numeric(12, 2) CHECK (price IS NULL OR price >= 0),
  currency_id uuid REFERENCES public.currencies (id) ON DELETE RESTRICT,
  pricing_type text NOT NULL DEFAULT 'no_public_price'
    CHECK (pricing_type IN ('fixed', 'negotiable', 'starting_from', 'request_quote', 'no_public_price')),
  stock_status text NOT NULL DEFAULT 'available'
    CHECK (stock_status IN ('available', 'limited', 'out_of_stock', 'preorder')),
  publication_status text NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'published', 'suspended', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((price IS NULL) = (currency_id IS NULL)),
  CHECK (pricing_type <> 'fixed' OR price IS NOT NULL),
  CHECK (pricing_type <> 'no_public_price' OR price IS NULL),
  UNIQUE (id, provider_id)
);

CREATE INDEX provider_products_public_page_idx
  ON public.provider_products (provider_id, created_at DESC, id DESC)
  WHERE publication_status = 'published';

CREATE TABLE public.provider_product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  product_id uuid NOT NULL
    REFERENCES public.provider_products (id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  sort_order smallint NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_path LIKE provider_id::text || '/products/' || product_id::text || '/%'),
  FOREIGN KEY (product_id, provider_id)
    REFERENCES public.provider_products (id, provider_id) ON DELETE CASCADE
);

CREATE TABLE public.restaurant_menu_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  sort_order smallint NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 1000),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, name),
  UNIQUE (id, provider_id)
);

CREATE TABLE public.restaurant_menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  category_id uuid,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text CHECK (description IS NULL OR length(description) <= 5000),
  price numeric(12, 2) CHECK (price IS NULL OR price >= 0),
  currency_id uuid REFERENCES public.currencies (id) ON DELETE RESTRICT,
  pricing_type text NOT NULL DEFAULT 'no_public_price'
    CHECK (pricing_type IN ('fixed', 'negotiable', 'starting_from', 'request_quote', 'no_public_price')),
  availability_status text NOT NULL DEFAULT 'available'
    CHECK (availability_status IN ('available', 'unavailable')),
  publication_status text NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'published', 'suspended', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (category_id)
    REFERENCES public.restaurant_menu_categories (id) ON DELETE SET NULL,
  CHECK ((price IS NULL) = (currency_id IS NULL)),
  CHECK (pricing_type <> 'fixed' OR price IS NOT NULL),
  CHECK (pricing_type <> 'no_public_price' OR price IS NULL),
  UNIQUE (id, provider_id)
);

CREATE INDEX restaurant_menu_items_public_page_idx
  ON public.restaurant_menu_items (provider_id, category_id, created_at DESC, id DESC)
  WHERE publication_status = 'published';

CREATE TABLE public.restaurant_menu_item_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  menu_item_id uuid NOT NULL
    REFERENCES public.restaurant_menu_items (id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  sort_order smallint NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_path LIKE provider_id::text || '/menu/' || menu_item_id::text || '/%'),
  FOREIGN KEY (menu_item_id, provider_id)
    REFERENCES public.restaurant_menu_items (id, provider_id) ON DELETE CASCADE
);

CREATE TABLE public.provider_transport_profiles (
  provider_id uuid PRIMARY KEY
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  vehicle_type text NOT NULL
    CHECK (vehicle_type IN ('motorcycle_taxi', 'taxi', 'private_driver', 'delivery', 'cargo_carrier', 'logistics_company')),
  vehicle_description text CHECK (vehicle_description IS NULL OR length(vehicle_description) <= 2000),
  passenger_capacity smallint CHECK (passenger_capacity IS NULL OR passenger_capacity BETWEEN 1 AND 100),
  cargo_capacity_kg numeric(10, 2)
    CHECK (cargo_capacity_kg IS NULL OR cargo_capacity_kg BETWEEN 0 AND 1000000),
  price numeric(12, 2) CHECK (price IS NULL OR price >= 0),
  currency_id uuid REFERENCES public.currencies (id) ON DELETE RESTRICT,
  pricing_type text NOT NULL DEFAULT 'request_quote'
    CHECK (pricing_type IN ('fixed', 'negotiable', 'starting_from', 'request_quote', 'no_public_price')),
  contact_preferences text[] NOT NULL DEFAULT ARRAY['in_app']::text[],
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((price IS NULL) = (currency_id IS NULL)),
  CHECK (pricing_type <> 'fixed' OR price IS NOT NULL),
  CHECK (pricing_type <> 'no_public_price' OR price IS NULL),
  CHECK (contact_preferences <@ ARRAY['in_app', 'phone', 'whatsapp']::text[])
);

CREATE TABLE public.transport_request_details (
  request_id uuid PRIMARY KEY
    REFERENCES public.service_requests (id) ON DELETE CASCADE,
  request_kind text NOT NULL
    CHECK (request_kind IN ('ride', 'delivery', 'cargo', 'logistics')),
  pickup_address text CHECK (pickup_address IS NULL OR length(pickup_address) <= 1000),
  pickup_latitude double precision CHECK (pickup_latitude BETWEEN -90 AND 90),
  pickup_longitude double precision CHECK (pickup_longitude BETWEEN -180 AND 180),
  destination_address text CHECK (destination_address IS NULL OR length(destination_address) <= 1000),
  destination_latitude double precision CHECK (destination_latitude BETWEEN -90 AND 90),
  destination_longitude double precision CHECK (destination_longitude BETWEEN -180 AND 180),
  passenger_count smallint CHECK (passenger_count IS NULL OR passenger_count BETWEEN 1 AND 100),
  cargo_description text CHECK (cargo_description IS NULL OR length(cargo_description) <= 5000),
  cargo_weight_kg numeric(10, 2) CHECK (cargo_weight_kg IS NULL OR cargo_weight_kg >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((pickup_latitude IS NULL) = (pickup_longitude IS NULL)),
  CHECK ((destination_latitude IS NULL) = (destination_longitude IS NULL))
);

CREATE OR REPLACE FUNCTION private.apply_provider_currency_default()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_currency_id uuid;
BEGIN
  IF NEW.price IS NOT NULL AND NEW.currency_id IS NULL THEN
    SELECT country_currency.id
    INTO v_currency_id
    FROM public.provider_profiles AS provider
    JOIN public.profiles AS profile ON profile.id = provider.profile_id
    LEFT JOIN public.countries AS country ON country.id = profile.country_id
    LEFT JOIN public.currencies AS country_currency
      ON country_currency.id = country.default_currency_id
      AND country_currency.is_active
    WHERE provider.id = NEW.provider_id;

    IF v_currency_id IS NULL THEN
      SELECT currency.id
      INTO v_currency_id
      FROM public.currencies AS currency
      WHERE currency.code = 'XAF'
        AND currency.is_active
      LIMIT 1;
    END IF;

    IF v_currency_id IS NULL THEN
      RAISE EXCEPTION 'No default currency is configured for this provider'
        USING ERRCODE = '23514';
    END IF;

    NEW.currency_id := v_currency_id;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER provider_services_default_currency
  BEFORE INSERT OR UPDATE OF price, currency_id ON public.provider_services
  FOR EACH ROW EXECUTE FUNCTION private.apply_provider_currency_default();
CREATE TRIGGER provider_products_default_currency
  BEFORE INSERT OR UPDATE OF price, currency_id ON public.provider_products
  FOR EACH ROW EXECUTE FUNCTION private.apply_provider_currency_default();
CREATE TRIGGER restaurant_menu_items_default_currency
  BEFORE INSERT OR UPDATE OF price, currency_id ON public.restaurant_menu_items
  FOR EACH ROW EXECUTE FUNCTION private.apply_provider_currency_default();
CREATE TRIGGER provider_transport_profiles_default_currency
  BEFORE INSERT OR UPDATE OF price, currency_id ON public.provider_transport_profiles
  FOR EACH ROW EXECUTE FUNCTION private.apply_provider_currency_default();

CREATE OR REPLACE FUNCTION private.guard_marketplace_listing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_storefront_type text;
  v_category_type text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.publication_status IS DISTINCT FROM OLD.publication_status
     AND (
       NEW.publication_status IN ('suspended', 'removed')
       OR OLD.publication_status IN ('suspended', 'removed')
     )
     AND NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only an administrator can suspend or remove a listing'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT'
     AND NEW.publication_status IN ('suspended', 'removed')
     AND NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only an administrator can suspend or remove a listing'
      USING ERRCODE = '42501';
  END IF;

  SELECT storefront.provider_type
  INTO v_storefront_type
  FROM public.provider_storefronts AS storefront
  WHERE storefront.provider_id = NEW.provider_id;

  IF TG_TABLE_NAME = 'provider_products' THEN
    IF v_storefront_type IS DISTINCT FROM 'business' THEN
      RAISE EXCEPTION 'Products belong to business storefronts'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.category_id IS NOT NULL THEN
      SELECT category.marketplace_type INTO v_category_type
      FROM public.service_categories AS category
      WHERE category.id = NEW.category_id AND category.is_active;
      IF v_category_type IS DISTINCT FROM 'business' THEN
        RAISE EXCEPTION 'Choose an active business product category'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSE
    IF v_storefront_type IS DISTINCT FROM 'restaurant' THEN
      RAISE EXCEPTION 'Menu items belong to restaurant storefronts'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.category_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM public.restaurant_menu_categories AS menu_category
         WHERE menu_category.id = NEW.category_id
           AND menu_category.provider_id = NEW.provider_id
       ) THEN
      RAISE EXCEPTION 'Choose a menu category from this restaurant'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.publication_status = 'published'
     AND NOT private.is_admin()
     AND NOT EXISTS (
       SELECT 1
       FROM public.provider_storefronts AS storefront
       WHERE storefront.provider_id = NEW.provider_id
         AND storefront.publication_status = 'published'
     ) THEN
    RAISE EXCEPTION 'Publish the storefront before publishing its listings'
      USING ERRCODE = '23514';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER provider_products_guard_write
  BEFORE INSERT OR UPDATE ON public.provider_products
  FOR EACH ROW EXECUTE FUNCTION private.guard_marketplace_listing();

CREATE TRIGGER restaurant_menu_items_guard_write
  BEFORE INSERT OR UPDATE ON public.restaurant_menu_items
  FOR EACH ROW EXECUTE FUNCTION private.guard_marketplace_listing();

CREATE OR REPLACE FUNCTION private.guard_transport_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.provider_storefronts AS storefront
    WHERE storefront.provider_id = NEW.provider_id
      AND storefront.provider_type = 'transportation'
  ) THEN
    RAISE EXCEPTION 'Transport details require a transportation storefront'
      USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER provider_transport_profile_guard_write
  BEFORE INSERT OR UPDATE ON public.provider_transport_profiles
  FOR EACH ROW EXECUTE FUNCTION private.guard_transport_profile();

CREATE OR REPLACE FUNCTION private.provider_is_publicly_visible(p_provider_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.provider_profiles AS provider
    JOIN public.provider_storefronts AS storefront
      ON storefront.provider_id = provider.id
      AND storefront.publication_status = 'published'
    WHERE provider.id = p_provider_id
      AND provider.verification_status <> 'suspended'
  );
$$;

CREATE OR REPLACE FUNCTION private.provider_is_authorized(p_provider_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.provider_profiles AS provider
    JOIN public.provider_applications AS application
      ON application.id = provider.application_id
      AND application.verification_status = 'approved'
    WHERE provider.id = p_provider_id
      AND provider.verification_status = 'verified'
      AND private.owns_provider(provider.id)
  );
$$;

CREATE OR REPLACE FUNCTION private.provider_matches_request(
  p_provider_id uuid,
  p_request_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.service_requests AS request
    JOIN public.services AS service
      ON service.id = request.service_id
      AND service.is_active
    JOIN public.professions AS profession
      ON profession.id = service.profession_id
      AND profession.is_active
    JOIN public.service_categories AS category
      ON category.id = profession.category_id
      AND category.is_active
    JOIN public.provider_profiles AS provider
      ON provider.id = p_provider_id
      AND provider.verification_status = 'verified'
    JOIN public.provider_applications AS application
      ON application.id = provider.application_id
      AND application.verification_status = 'approved'
    JOIN public.provider_services AS provider_service
      ON provider_service.provider_id = provider.id
      AND provider_service.service_id = service.id
      AND provider_service.is_active
    JOIN public.provider_professions AS provider_profession
      ON provider_profession.provider_id = provider.id
      AND provider_profession.profession_id = profession.id
      AND provider_profession.verification_status = 'verified'
    JOIN public.provider_service_areas AS area
      ON area.provider_id = provider.id
      AND area.country_id = request.country_id
      AND area.region_id = request.region_id
      AND area.city_id = request.city_id
      AND (
        area.neighborhood_id IS NULL
        OR area.neighborhood_id = request.neighborhood_id
      )
    WHERE request.id = p_request_id
      AND private.owns_provider(provider.id)
      AND (
        request.requested_date IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.provider_availability_exceptions AS exception
          WHERE exception.provider_id = provider.id
            AND exception.exception_date = request.requested_date
            AND exception.is_available
            AND (
              request.requested_time IS NULL
              OR (
                request.requested_time >= exception.start_time
                AND request.requested_time < exception.end_time
              )
            )
        )
        OR (
          NOT EXISTS (
            SELECT 1
            FROM public.provider_availability_exceptions AS exception
            WHERE exception.provider_id = provider.id
              AND exception.exception_date = request.requested_date
          )
          AND (
            NOT EXISTS (
              SELECT 1
              FROM public.provider_availability AS configured_hours
              WHERE configured_hours.provider_id = provider.id
            )
            OR EXISTS (
              SELECT 1
              FROM public.provider_availability AS available_hours
              WHERE available_hours.provider_id = provider.id
                AND available_hours.is_available
                AND available_hours.day_of_week =
                  extract(dow FROM request.requested_date)::smallint
                AND (
                  request.requested_time IS NULL
                  OR (
                    request.requested_time >= available_hours.start_time
                    AND request.requested_time < available_hours.end_time
                  )
                )
            )
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.can_access_request(p_request_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.service_requests AS request
    WHERE request.id = p_request_id
      AND request.customer_id = private.current_profile_id()
  )
  OR EXISTS (
    SELECT 1
    FROM public.service_requests AS request
    JOIN public.provider_profiles AS provider
      ON private.owns_provider(provider.id)
    WHERE request.id = p_request_id
      AND request.status = 'pending'
      AND private.provider_matches_request(provider.id, request.id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.service_request_responses AS accepted_response
        WHERE accepted_response.request_id = request.id
          AND accepted_response.status = 'accepted'
          AND accepted_response.provider_id <> provider.id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.service_request_responses AS own_response
        WHERE own_response.request_id = request.id
          AND own_response.status IN ('declined', 'withdrawn')
          AND own_response.provider_id = provider.id
      )
  )
  OR EXISTS (
    SELECT 1
    FROM public.bookings AS booking
    JOIN public.provider_profiles AS provider
      ON provider.id = booking.provider_id
    WHERE booking.request_id = p_request_id
      AND private.owns_provider(provider.id)
  );
$$;

CREATE OR REPLACE FUNCTION public.start_conversation(
  p_booking_id uuid DEFAULT NULL,
  p_request_id uuid DEFAULT NULL,
  p_provider_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_conversation_id uuid;
  v_customer_user_id uuid;
  v_customer_profile_id uuid;
  v_provider_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  IF (p_booking_id IS NULL) = (p_request_id IS NULL) THEN
    RAISE EXCEPTION 'Specify exactly one booking or service request'
      USING ERRCODE = '22023';
  END IF;

  IF p_booking_id IS NOT NULL THEN
    SELECT customer.user_id, booking.provider_id
    INTO v_customer_user_id, v_provider_id
    FROM public.bookings AS booking
    JOIN public.profiles AS customer ON customer.id = booking.customer_id
    WHERE booking.id = p_booking_id;
  ELSE
    IF p_provider_id IS NULL THEN
      RAISE EXCEPTION 'A provider is required for a service request conversation'
        USING ERRCODE = '22023';
    END IF;

    SELECT customer.user_id, provider.id
    INTO v_customer_user_id, v_provider_id
    FROM public.service_requests AS request
    JOIN public.profiles AS customer ON customer.id = request.customer_id
    JOIN public.provider_profiles AS provider ON provider.id = p_provider_id
    WHERE request.id = p_request_id
      AND request.status = 'pending'
      AND private.provider_matches_request(provider.id, request.id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.service_request_responses AS accepted_response
        WHERE accepted_response.request_id = request.id
          AND accepted_response.status = 'accepted'
          AND accepted_response.provider_id <> provider.id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.service_request_responses AS response
        WHERE response.request_id = request.id
          AND response.provider_id = provider.id
          AND response.status IN ('declined', 'withdrawn')
      );
  END IF;

  IF v_customer_user_id IS NULL
     OR (v_actor <> v_customer_user_id AND NOT private.owns_provider(v_provider_id)) THEN
    RAISE EXCEPTION 'Only the customer or a provider owner can start this conversation'
      USING ERRCODE = '42501';
  END IF;

  SELECT profile.id
  INTO v_customer_profile_id
  FROM public.profiles AS profile
  WHERE profile.user_id = v_actor;

  IF v_customer_profile_id IS NULL THEN
    RAISE EXCEPTION 'The current account profile was not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_booking_id IS NOT NULL THEN
    INSERT INTO public.conversations (booking_id, provider_id, created_by)
    VALUES (p_booking_id, v_provider_id, v_customer_profile_id)
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_conversation_id;

    IF v_conversation_id IS NULL THEN
      SELECT conversation.id INTO v_conversation_id
      FROM public.conversations AS conversation
      WHERE conversation.booking_id = p_booking_id;
    END IF;
  ELSE
    INSERT INTO public.conversations (request_id, provider_id, created_by)
    VALUES (p_request_id, v_provider_id, v_customer_profile_id)
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_conversation_id;

    IF v_conversation_id IS NULL THEN
      SELECT conversation.id INTO v_conversation_id
      FROM public.conversations AS conversation
      WHERE conversation.request_id = p_request_id
        AND conversation.provider_id = v_provider_id;
    END IF;
  END IF;

  IF v_conversation_id IS NULL THEN
    RAISE EXCEPTION 'Could not create or locate the conversation'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.conversation_participants (conversation_id, user_id)
  SELECT v_conversation_id, profile.user_id
  FROM public.provider_memberships AS membership
  JOIN public.profiles AS profile ON profile.id = membership.profile_id
  WHERE membership.provider_id = v_provider_id
    AND membership.role IN ('owner', 'manager')
  UNION
  SELECT v_conversation_id, v_customer_user_id
  ON CONFLICT DO NOTHING;

  RETURN v_conversation_id;
END;
$$;

INSERT INTO public.conversation_participants (conversation_id, user_id)
SELECT conversation.id, profile.user_id
FROM public.conversations AS conversation
LEFT JOIN public.bookings AS booking ON booking.id = conversation.booking_id
JOIN public.provider_memberships AS membership
  ON membership.provider_id = coalesce(conversation.provider_id, booking.provider_id)
 AND membership.role IN ('owner', 'manager')
JOIN public.profiles AS profile ON profile.id = membership.profile_id
ON CONFLICT (conversation_id, user_id) DO NOTHING;

DROP POLICY IF EXISTS provider_profiles_public_visibility_restrict
  ON public.provider_profiles;
CREATE POLICY provider_profiles_public_visibility_restrict
  ON public.provider_profiles AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (
    private.provider_is_publicly_visible(id)
    OR private.owns_provider(id)
    OR private.is_admin()
  );

CREATE POLICY provider_profiles_owner_manager_read
  ON public.provider_profiles FOR SELECT TO authenticated
  USING (private.owns_provider(id));

CREATE POLICY provider_profiles_owner_manager_update
  ON public.provider_profiles FOR UPDATE TO authenticated
  USING (private.owns_provider(id))
  WITH CHECK (private.owns_provider(id));

CREATE OR REPLACE FUNCTION private.current_verified_provider_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_provider_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  v_provider_id := public.get_active_provider_profile_id();

  IF v_provider_id IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM public.provider_profiles AS provider
       JOIN public.provider_applications AS application
         ON application.id = provider.application_id
         AND application.verification_status = 'approved'
       WHERE provider.id = v_provider_id
         AND provider.verification_status = 'verified'
         AND private.owns_provider(provider.id)
     ) THEN
    RAISE EXCEPTION 'An approved and verified provider profile is required'
      USING ERRCODE = '42501';
  END IF;

  RETURN v_provider_id;
END;
$$;

CREATE OR REPLACE FUNCTION private.sync_provider_verification_from_application()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
    UPDATE public.provider_profiles AS provider
    SET verification_status = CASE NEW.verification_status
      WHEN 'approved' THEN 'verified'
      WHEN 'requires_documents' THEN 'under_review'
      WHEN 'rejected' THEN 'rejected'
      ELSE 'pending'
    END
    WHERE provider.application_id = NEW.id
      AND provider.verification_status IS DISTINCT FROM CASE NEW.verification_status
        WHEN 'approved' THEN 'verified'
        WHEN 'requires_documents' THEN 'under_review'
        WHEN 'rejected' THEN 'rejected'
        ELSE 'pending'
      END;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER provider_applications_sync_verification
  AFTER UPDATE OF verification_status ON public.provider_applications
  FOR EACH ROW EXECUTE FUNCTION private.sync_provider_verification_from_application();

CREATE OR REPLACE FUNCTION public.provider_complete_setup(
  p_profession_ids uuid[],
  p_service_ids uuid[],
  p_service_areas jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_application public.provider_applications%ROWTYPE;
  v_profile_id uuid;
  v_provider_id uuid;
  v_category_id uuid;
  v_provider_type text;
  v_count bigint;
  v_valid_count bigint;
  v_unique_area_count bigint;
  v_profession_count integer := coalesce(cardinality(p_profession_ids), 0);
  v_service_count integer := coalesce(cardinality(p_service_ids), 0);
  v_area_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  SELECT application.*
  INTO v_application
  FROM public.provider_applications AS application
  WHERE application.user_id = auth.uid()
    AND application.verification_status IN ('pending', 'approved')
    AND NOT EXISTS (
      SELECT 1
      FROM public.provider_profiles AS existing_provider
      WHERE existing_provider.application_id = application.id
    )
  ORDER BY application.created_at DESC, application.id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'An unconfigured provider application is required'
      USING ERRCODE = '42501';
  END IF;

  SELECT profile.id
  INTO v_profile_id
  FROM public.profiles AS profile
  WHERE profile.user_id = auth.uid();

  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'Provider account profile was not found' USING ERRCODE = 'P0002';
  END IF;

  v_provider_type := CASE v_application.provider_type
    WHEN 'business' THEN 'business'
    WHEN 'restaurant' THEN 'restaurant'
    WHEN 'transportation' THEN 'transportation'
    ELSE 'service_provider'
  END;

  v_area_count := CASE
    WHEN jsonb_typeof(p_service_areas) = 'array'
      THEN jsonb_array_length(p_service_areas)
    ELSE -1
  END;

  IF v_profession_count > 20
     OR v_service_count > 100
     OR v_area_count > 100
     OR v_area_count < 0
     OR (
       v_application.provider_type = 'individual'
       AND (v_profession_count = 0 OR v_service_count = 0 OR v_area_count = 0)
     )
     OR (v_service_count > 0 AND v_profession_count = 0) THEN
    RAISE EXCEPTION 'Select valid professions, services, and service locations'
      USING ERRCODE = '22023';
  END IF;

  IF v_profession_count > 0 THEN
    SELECT count(DISTINCT profession.id)
    INTO v_count
    FROM public.professions AS profession
    JOIN public.service_categories AS category
      ON category.id = profession.category_id
    WHERE profession.id = ANY(p_profession_ids)
      AND profession.is_active
      AND category.is_active;

    IF v_count <> v_profession_count THEN
      RAISE EXCEPTION 'One or more selected professions are invalid or duplicated'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_service_count > 0 THEN
    SELECT count(DISTINCT service.id)
    INTO v_count
    FROM public.services AS service
    JOIN public.professions AS profession
      ON profession.id = service.profession_id
    JOIN public.service_categories AS category
      ON category.id = profession.category_id
    WHERE service.id = ANY(p_service_ids)
      AND service.profession_id = ANY(p_profession_ids)
      AND service.is_active
      AND profession.is_active
      AND category.is_active;

    IF v_count <> v_service_count THEN
      RAISE EXCEPTION 'Each selected service must belong to a selected active profession'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_area_count > 0 THEN
    SELECT count(*),
           count(*) FILTER (
             WHERE city.id IS NOT NULL
               AND region.id IS NOT NULL
               AND country.id IS NOT NULL
               AND country.is_active
               AND region.is_active
               AND city.is_active
               AND (
                 area.neighborhood_id IS NULL
                 OR (neighborhood.id IS NOT NULL AND neighborhood.is_active)
               )
           ),
           count(DISTINCT (
             area.city_id,
             coalesce(area.neighborhood_id, '00000000-0000-0000-0000-000000000000'::uuid)
           ))
    INTO v_count, v_valid_count, v_unique_area_count
    FROM jsonb_to_recordset(p_service_areas)
      AS area(city_id uuid, neighborhood_id uuid)
    LEFT JOIN public.cities AS city ON city.id = area.city_id
    LEFT JOIN public.regions AS region ON region.id = city.region_id
    LEFT JOIN public.countries AS country ON country.id = city.country_id
    LEFT JOIN public.neighborhoods AS neighborhood
      ON neighborhood.id = area.neighborhood_id
     AND neighborhood.city_id = city.id;

    IF v_count <> v_area_count
       OR v_valid_count <> v_count
       OR v_unique_area_count <> v_count THEN
      RAISE EXCEPTION 'One or more selected service locations are invalid or duplicated'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT category.id
  INTO v_category_id
  FROM public.service_categories AS category
  WHERE category.slug = CASE v_provider_type
    WHEN 'business' THEN 'businesses-and-shops'
    WHEN 'restaurant' THEN 'restaurants-and-food'
    WHEN 'transportation' THEN 'transportation-and-logistics'
    ELSE 'services'
  END
    AND category.marketplace_type = v_provider_type
    AND category.is_active;

  IF v_category_id IS NULL THEN
    RAISE EXCEPTION 'A default active storefront category is missing'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.provider_profiles (
    profile_id,
    application_id,
    professional_name,
    verification_status
  )
  VALUES (
    v_profile_id,
    v_application.id,
    coalesce(nullif(btrim(v_application.business_name), ''), v_application.contact_name),
    CASE WHEN v_application.verification_status = 'approved' THEN 'verified' ELSE 'pending' END
  )
  RETURNING id INTO v_provider_id;

  INSERT INTO public.provider_memberships (provider_id, profile_id, role)
  VALUES (v_provider_id, v_profile_id, 'owner');

  INSERT INTO public.provider_storefronts (
    provider_id,
    provider_type,
    category_id,
    business_address,
    publication_status
  )
  VALUES (
    v_provider_id,
    v_provider_type,
    v_category_id,
    v_application.service_location,
    'published'
  );

  INSERT INTO public.provider_storefront_contacts (provider_id, public_phone)
  VALUES (v_provider_id, v_application.phone);

  IF v_profession_count > 0 THEN
    INSERT INTO public.provider_professions (provider_id, profession_id)
    SELECT v_provider_id, profession_id
    FROM unnest(p_profession_ids) AS profession_id;
  END IF;

  IF v_service_count > 0 THEN
    INSERT INTO public.provider_services (provider_id, service_id)
    SELECT v_provider_id, service_id
    FROM unnest(p_service_ids) AS service_id;
  END IF;

  IF v_area_count > 0 THEN
    INSERT INTO public.provider_service_areas (
      provider_id,
      country_id,
      region_id,
      city_id,
      neighborhood_id
    )
    SELECT
      v_provider_id,
      city.country_id,
      city.region_id,
      city.id,
      area.neighborhood_id
    FROM jsonb_to_recordset(p_service_areas)
      AS area(city_id uuid, neighborhood_id uuid)
    JOIN public.cities AS city ON city.id = area.city_id;
  END IF;

  INSERT INTO public.user_provider_context (user_id, provider_id)
  VALUES (auth.uid(), v_provider_id)
  ON CONFLICT (user_id) DO UPDATE
  SET provider_id = EXCLUDED.provider_id, updated_at = now();

  RETURN v_provider_id;
END;
$$;

REVOKE ALL ON FUNCTION public.provider_complete_setup(uuid[], uuid[], jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.provider_complete_setup(uuid[], uuid[], jsonb)
  TO authenticated;

ALTER TABLE public.provider_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_menu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_menu_item_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_transport_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transport_request_details ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.provider_products TO authenticated;
GRANT SELECT ON public.provider_products TO anon;
GRANT SELECT, INSERT, DELETE ON public.provider_product_images TO authenticated;
GRANT SELECT ON public.provider_product_images TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.restaurant_menu_categories TO authenticated;
GRANT SELECT ON public.restaurant_menu_categories TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.restaurant_menu_items TO authenticated;
GRANT SELECT ON public.restaurant_menu_items TO anon;
GRANT SELECT, INSERT, DELETE ON public.restaurant_menu_item_images TO authenticated;
GRANT SELECT ON public.restaurant_menu_item_images TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.provider_transport_profiles TO authenticated;
GRANT SELECT ON public.provider_transport_profiles TO anon;
GRANT SELECT, INSERT, UPDATE ON public.transport_request_details TO authenticated;

CREATE POLICY provider_products_read_published_or_owner
  ON public.provider_products FOR SELECT TO anon, authenticated
  USING (
    (
      publication_status = 'published'
      AND private.provider_is_publicly_visible(provider_id)
    )
    OR private.owns_provider(provider_id)
    OR private.is_admin()
  );

CREATE POLICY provider_products_insert_owner
  ON public.provider_products FOR INSERT TO authenticated
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY provider_products_update_owner
  ON public.provider_products FOR UPDATE TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin())
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY provider_products_delete_owner
  ON public.provider_products FOR DELETE TO authenticated
  USING (
    (private.owns_provider(provider_id) AND publication_status NOT IN ('suspended', 'removed'))
    OR private.is_admin()
  );

CREATE POLICY provider_product_images_read
  ON public.provider_product_images FOR SELECT TO anon, authenticated
  USING (
    private.owns_provider(provider_id)
    OR private.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.provider_products AS product
      WHERE product.id = provider_product_images.product_id
        AND product.provider_id = provider_product_images.provider_id
        AND product.publication_status = 'published'
        AND private.provider_is_publicly_visible(product.provider_id)
    )
  );

CREATE POLICY provider_product_images_insert_owner
  ON public.provider_product_images FOR INSERT TO authenticated
  WITH CHECK (
    private.owns_provider(provider_id)
    AND EXISTS (
      SELECT 1 FROM public.provider_products AS product
      WHERE product.id = provider_product_images.product_id
        AND product.provider_id = provider_product_images.provider_id
    )
  );

CREATE POLICY provider_product_images_delete_owner
  ON public.provider_product_images FOR DELETE TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY restaurant_menu_categories_read
  ON public.restaurant_menu_categories FOR SELECT TO anon, authenticated
  USING (
    private.owns_provider(provider_id)
    OR private.is_admin()
    OR (
      is_active
      AND private.provider_is_publicly_visible(provider_id)
    )
  );

CREATE POLICY restaurant_menu_categories_owner_manage
  ON public.restaurant_menu_categories FOR ALL TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin())
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY restaurant_menu_items_read_published_or_owner
  ON public.restaurant_menu_items FOR SELECT TO anon, authenticated
  USING (
    (
      publication_status = 'published'
      AND private.provider_is_publicly_visible(provider_id)
    )
    OR private.owns_provider(provider_id)
    OR private.is_admin()
  );

CREATE POLICY restaurant_menu_items_owner_insert
  ON public.restaurant_menu_items FOR INSERT TO authenticated
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY restaurant_menu_items_owner_update
  ON public.restaurant_menu_items FOR UPDATE TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin())
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY restaurant_menu_items_owner_delete
  ON public.restaurant_menu_items FOR DELETE TO authenticated
  USING (
    (private.owns_provider(provider_id) AND publication_status NOT IN ('suspended', 'removed'))
    OR private.is_admin()
  );

CREATE POLICY restaurant_menu_item_images_read
  ON public.restaurant_menu_item_images FOR SELECT TO anon, authenticated
  USING (
    private.owns_provider(provider_id)
    OR private.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.restaurant_menu_items AS item
      WHERE item.id = restaurant_menu_item_images.menu_item_id
        AND item.provider_id = restaurant_menu_item_images.provider_id
        AND item.publication_status = 'published'
        AND private.provider_is_publicly_visible(item.provider_id)
    )
  );

CREATE POLICY restaurant_menu_item_images_insert_owner
  ON public.restaurant_menu_item_images FOR INSERT TO authenticated
  WITH CHECK (
    private.owns_provider(provider_id)
    AND EXISTS (
      SELECT 1 FROM public.restaurant_menu_items AS item
      WHERE item.id = restaurant_menu_item_images.menu_item_id
        AND item.provider_id = restaurant_menu_item_images.provider_id
    )
  );

CREATE POLICY restaurant_menu_item_images_delete_owner
  ON public.restaurant_menu_item_images FOR DELETE TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY provider_transport_profiles_read
  ON public.provider_transport_profiles FOR SELECT TO anon, authenticated
  USING (
    private.owns_provider(provider_id)
    OR private.is_admin()
    OR private.provider_is_publicly_visible(provider_id)
  );

CREATE POLICY provider_transport_profiles_owner_manage
  ON public.provider_transport_profiles FOR ALL TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin())
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

CREATE POLICY transport_request_details_read
  ON public.transport_request_details FOR SELECT TO authenticated
  USING (private.can_access_request(request_id) OR private.is_admin());

CREATE POLICY transport_request_details_insert_customer
  ON public.transport_request_details FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.service_requests AS request
      WHERE request.id = request_id
        AND request.customer_id = private.current_profile_id()
    )
  );

CREATE POLICY transport_request_details_update_customer
  ON public.transport_request_details FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.service_requests AS request
      WHERE request.id = request_id
        AND request.customer_id = private.current_profile_id()
        AND request.status = 'pending'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.service_requests AS request
      WHERE request.id = request_id
        AND request.customer_id = private.current_profile_id()
        AND request.status = 'pending'
    )
  );

CREATE OR REPLACE FUNCTION private.marketplace_image_is_public(p_path text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_provider_id uuid;
  v_entity text;
  v_entity_id uuid;
BEGIN
  IF split_part(p_path, '/', 1) !~
       '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  v_provider_id := split_part(p_path, '/', 1)::uuid;
  v_entity := split_part(p_path, '/', 2);

  IF v_entity = 'storefront' THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.provider_storefronts AS storefront
      WHERE storefront.provider_id = v_provider_id
        AND storefront.publication_status = 'published'
        AND private.provider_is_publicly_visible(v_provider_id)
        AND p_path IN (storefront.logo_path, storefront.cover_image_path)
    );
  END IF;

  IF split_part(p_path, '/', 3) !~
       '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  v_entity_id := split_part(p_path, '/', 3)::uuid;

  IF v_entity = 'products' THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.provider_product_images AS image
      JOIN public.provider_products AS product
        ON product.id = image.product_id
        AND product.provider_id = image.provider_id
      WHERE image.provider_id = v_provider_id
        AND image.product_id = v_entity_id
        AND image.storage_path = p_path
        AND product.publication_status = 'published'
        AND private.provider_is_publicly_visible(v_provider_id)
    );
  ELSIF v_entity = 'menu' THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.restaurant_menu_item_images AS image
      JOIN public.restaurant_menu_items AS item
        ON item.id = image.menu_item_id
        AND item.provider_id = image.provider_id
      WHERE image.provider_id = v_provider_id
        AND image.menu_item_id = v_entity_id
        AND image.storage_path = p_path
        AND item.publication_status = 'published'
        AND private.provider_is_publicly_visible(v_provider_id)
    );
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION private.marketplace_image_owner_path(p_path text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_provider_id uuid;
  v_entity text;
  v_entity_id uuid;
BEGIN
  IF split_part(p_path, '/', 1) !~
       '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  v_provider_id := split_part(p_path, '/', 1)::uuid;
  v_entity := split_part(p_path, '/', 2);

  IF NOT private.owns_provider(v_provider_id) THEN
    RETURN false;
  END IF;

  IF v_entity = 'storefront' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.provider_storefronts AS storefront
      WHERE storefront.provider_id = v_provider_id
        AND array_length(string_to_array(p_path, '/'), 1) = 3
    );
  END IF;

  IF split_part(p_path, '/', 3) !~
       '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  v_entity_id := split_part(p_path, '/', 3)::uuid;

  IF v_entity = 'products' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.provider_products AS product
      WHERE product.id = v_entity_id AND product.provider_id = v_provider_id
    );
  ELSIF v_entity = 'menu' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.restaurant_menu_items AS item
      WHERE item.id = v_entity_id AND item.provider_id = v_provider_id
    );
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION private.marketplace_image_is_public(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.marketplace_image_owner_path(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.marketplace_image_is_public(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private.marketplace_image_owner_path(text) TO anon, authenticated;

INSERT INTO storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
VALUES (
  'marketplace-images',
  'marketplace-images',
  false,
  20971520,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    public = false,
    file_size_limit = 20971520,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']::text[];

CREATE POLICY marketplace_images_select
  ON storage.objects FOR SELECT TO anon, authenticated
  USING (
    bucket_id = 'marketplace-images'
    AND (
      private.marketplace_image_is_public(name)
      OR private.marketplace_image_owner_path(name)
      OR private.is_admin()
    )
  );

CREATE POLICY marketplace_images_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'marketplace-images'
    AND private.marketplace_image_owner_path(name)
  );

CREATE POLICY marketplace_images_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'marketplace-images'
    AND (
      private.marketplace_image_owner_path(name)
      OR private.is_admin()
    )
  );

CREATE POLICY provider_profiles_public_published
  ON public.provider_profiles FOR SELECT TO anon, authenticated
  USING (private.provider_is_publicly_visible(id));

CREATE POLICY provider_professions_public_published
  ON public.provider_professions FOR SELECT TO anon, authenticated
  USING (
    private.provider_is_publicly_visible(provider_id)
    AND EXISTS (
      SELECT 1
      FROM public.professions AS profession
      JOIN public.service_categories AS category
        ON category.id = profession.category_id
      WHERE profession.id = profession_id
        AND profession.is_active
        AND category.is_active
    )
  );

CREATE POLICY provider_services_public_published
  ON public.provider_services FOR SELECT TO anon, authenticated
  USING (
    is_active
    AND private.provider_is_publicly_visible(provider_id)
  );

CREATE POLICY provider_service_areas_public_published
  ON public.provider_service_areas FOR SELECT TO anon, authenticated
  USING (private.provider_is_publicly_visible(provider_id));

CREATE POLICY provider_availability_public_published
  ON public.provider_availability FOR SELECT TO anon, authenticated
  USING (
    is_available
    AND private.provider_is_publicly_visible(provider_id)
  );

CREATE OR REPLACE VIEW public.provider_directory
WITH (security_barrier = true)
AS
SELECT
  provider.id AS provider_id,
  provider.professional_name,
  provider.description,
  provider.years_experience,
  provider.verification_status,
  provider.availability_status,
  provider.service_mode,
  NULL::text AS display_name,
  profile.avatar_url,
  NULL::uuid AS country_id,
  NULL::uuid AS region_id,
  NULL::uuid AS city_id,
  NULL::uuid AS neighborhood_id,
  NULL::text AS city_name,
  NULL::text AS region_name,
  NULL::text AS country_name,
  provider.created_at,
  storefront.provider_type,
  storefront.category_id,
  category.name AS category_name,
  storefront.subcategory_id,
  subcategory.name AS subcategory_name,
  storefront.logo_path,
  storefront.cover_image_path,
  storefront.business_address,
  storefront.latitude,
  storefront.longitude,
  CASE WHEN contact.show_phone THEN contact.public_phone END AS public_phone,
  CASE WHEN contact.show_whatsapp THEN contact.public_whatsapp END AS public_whatsapp,
  storefront.publication_status
FROM public.provider_profiles AS provider
JOIN public.profiles AS profile ON profile.id = provider.profile_id
JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
LEFT JOIN public.service_categories AS category ON category.id = storefront.category_id
LEFT JOIN public.service_categories AS subcategory ON subcategory.id = storefront.subcategory_id
LEFT JOIN public.provider_storefront_contacts AS contact ON contact.provider_id = provider.id
WHERE private.provider_is_publicly_visible(provider.id);

CREATE OR REPLACE FUNCTION public.search_marketplace_providers(
  p_search text DEFAULT NULL,
  p_profession_id uuid DEFAULT NULL,
  p_country_id uuid DEFAULT NULL,
  p_region_id uuid DEFAULT NULL,
  p_city_id uuid DEFAULT NULL,
  p_service_id uuid DEFAULT NULL,
  p_available_only boolean DEFAULT false,
  p_before_created_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 20,
  p_provider_type text DEFAULT NULL,
  p_category_id uuid DEFAULT NULL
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
  cover_image_path text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_search text := nullif(btrim(p_search), '');
BEGIN
  IF p_page_size IS NULL OR p_page_size < 1 OR p_page_size > 50 THEN
    RAISE EXCEPTION 'Page size must be between 1 and 50' USING ERRCODE = '22023';
  END IF;
  IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'Both cursor values must be supplied together' USING ERRCODE = '22023';
  END IF;
  IF v_search IS NOT NULL AND length(v_search) > 200 THEN
    RAISE EXCEPTION 'Search text must not exceed 200 characters' USING ERRCODE = '22023';
  END IF;
  IF p_provider_type IS NOT NULL
     AND p_provider_type NOT IN ('business', 'restaurant', 'service_provider', 'transportation') THEN
    RAISE EXCEPTION 'Invalid marketplace provider type' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    provider.id,
    provider.professional_name,
    provider.description,
    provider.years_experience,
    profile.avatar_url,
    provider.availability_status,
    provider.service_mode,
    provider.created_at,
    ARRAY(
      SELECT DISTINCT profession.name
      FROM public.provider_professions AS provider_profession
      JOIN public.professions AS profession
        ON profession.id = provider_profession.profession_id
        AND profession.is_active
      WHERE provider_profession.provider_id = provider.id
      ORDER BY profession.name
    ),
    ARRAY(
      SELECT area_label
      FROM (
        SELECT DISTINCT concat_ws(
          ', ', area.city_name, area.region_name, area.country_name
        ) AS area_label
        FROM public.provider_public_service_areas AS area
        WHERE area.provider_id = provider.id
      ) AS distinct_areas
      ORDER BY area_label
    ),
    provider.verification_status,
    storefront.provider_type,
    storefront.category_id,
    category.name,
    storefront.logo_path,
    storefront.cover_image_path
  FROM public.provider_profiles AS provider
  JOIN public.profiles AS profile ON profile.id = provider.profile_id
  JOIN public.provider_storefronts AS storefront ON storefront.provider_id = provider.id
  LEFT JOIN public.service_categories AS category ON category.id = storefront.category_id
  WHERE private.provider_is_publicly_visible(provider.id)
    AND (p_provider_type IS NULL OR storefront.provider_type = p_provider_type)
    AND (
      p_category_id IS NULL
      OR storefront.category_id = p_category_id
      OR storefront.subcategory_id = p_category_id
      OR EXISTS (
        SELECT 1
        FROM public.provider_professions AS provider_profession
        JOIN public.professions AS profession
          ON profession.id = provider_profession.profession_id
          AND profession.is_active
        WHERE provider_profession.provider_id = provider.id
          AND profession.category_id = p_category_id
      )
    )
    AND (
      NOT coalesce(p_available_only, false)
      OR provider.availability_status = 'available'
    )
    AND (
      p_profession_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.provider_professions AS provider_profession
        JOIN public.professions AS profession
          ON profession.id = provider_profession.profession_id
          AND profession.is_active
        WHERE provider_profession.provider_id = provider.id
          AND provider_profession.profession_id = p_profession_id
      )
    )
    AND (
      p_service_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.provider_services AS provider_service
        JOIN public.services AS service
          ON service.id = provider_service.service_id
          AND service.is_active
        WHERE provider_service.provider_id = provider.id
          AND provider_service.service_id = p_service_id
          AND provider_service.is_active
      )
    )
    AND (
      (p_country_id IS NULL AND p_region_id IS NULL AND p_city_id IS NULL)
      OR EXISTS (
        SELECT 1
        FROM public.provider_service_areas AS area
        JOIN public.regions AS region
          ON region.id = area.region_id
          AND region.country_id = area.country_id
          AND region.is_active
        JOIN public.cities AS city
          ON city.id = area.city_id
          AND city.region_id = area.region_id
          AND city.country_id = area.country_id
          AND city.is_active
        JOIN public.countries AS country
          ON country.id = area.country_id
          AND country.is_active
        WHERE area.provider_id = provider.id
          AND (p_country_id IS NULL OR area.country_id = p_country_id)
          AND (p_region_id IS NULL OR area.region_id = p_region_id)
          AND (p_city_id IS NULL OR area.city_id = p_city_id)
      )
    )
    AND (
      v_search IS NULL
      OR provider.professional_name ILIKE '%' || v_search || '%'
      OR coalesce(provider.description, '') ILIKE '%' || v_search || '%'
      OR coalesce(category.name, '') ILIKE '%' || v_search || '%'
      OR EXISTS (
        SELECT 1
        FROM public.provider_professions AS provider_profession
        JOIN public.professions AS profession
          ON profession.id = provider_profession.profession_id
          AND profession.is_active
        WHERE provider_profession.provider_id = provider.id
          AND profession.name ILIKE '%' || v_search || '%'
      )
      OR EXISTS (
        SELECT 1
        FROM public.provider_services AS provider_service
        JOIN public.services AS service
          ON service.id = provider_service.service_id
          AND service.is_active
        WHERE provider_service.provider_id = provider.id
          AND provider_service.is_active
          AND service.name ILIKE '%' || v_search || '%'
      )
      OR EXISTS (
        SELECT 1
        FROM public.provider_products AS product
        WHERE product.provider_id = provider.id
          AND product.publication_status = 'published'
          AND product.name ILIKE '%' || v_search || '%'
      )
      OR EXISTS (
        SELECT 1
        FROM public.restaurant_menu_items AS menu_item
        WHERE menu_item.provider_id = provider.id
          AND menu_item.publication_status = 'published'
          AND menu_item.name ILIKE '%' || v_search || '%'
      )
    )
    AND (
      p_before_created_at IS NULL
      OR (provider.created_at, provider.id) < (p_before_created_at, p_before_id)
    )
  ORDER BY provider.created_at DESC, provider.id DESC
  LIMIT p_page_size;
END;
$$;

REVOKE ALL ON FUNCTION public.search_marketplace_providers(
  text, uuid, uuid, uuid, uuid, uuid, boolean, timestamptz, uuid, integer, text, uuid
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_marketplace_providers(
  text, uuid, uuid, uuid, uuid, uuid, boolean, timestamptz, uuid, integer, text, uuid
) TO anon, authenticated;

ALTER TABLE public.provider_services
  DROP CONSTRAINT IF EXISTS provider_services_price_type_check;

ALTER TABLE public.provider_services
  ADD CONSTRAINT provider_services_price_type_check
  CHECK (price_type IN ('fixed', 'starting_from', 'hourly', 'negotiable', 'request_quote', 'no_public_price'));

CREATE INDEX IF NOT EXISTS provider_products_category_idx
  ON public.provider_products (category_id, provider_id)
  WHERE publication_status = 'published';
CREATE INDEX IF NOT EXISTS provider_product_images_listing_idx
  ON public.provider_product_images (product_id, sort_order);
CREATE INDEX IF NOT EXISTS restaurant_menu_categories_provider_idx
  ON public.restaurant_menu_categories (provider_id, sort_order)
  WHERE is_active;
CREATE INDEX IF NOT EXISTS restaurant_menu_item_images_listing_idx
  ON public.restaurant_menu_item_images (menu_item_id, sort_order);
CREATE INDEX IF NOT EXISTS provider_transport_profiles_vehicle_idx
  ON public.provider_transport_profiles (vehicle_type, provider_id);
