-- Persist signup GPS coordinates and derive the PostGIS point for proximity queries.
CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_metadata jsonb := coalesce(NEW.raw_user_meta_data, '{}'::jsonb);
  v_first_name text := nullif(btrim(v_metadata ->> 'first_name'), '');
  v_last_name text := nullif(btrim(v_metadata ->> 'last_name'), '');
  v_full_name text := nullif(btrim(v_metadata ->> 'full_name'), '');
  v_phone text := nullif(btrim(v_metadata ->> 'phone'), '');
  v_date_of_birth date;
  v_country_id uuid;
  v_region_id uuid;
  v_city_id uuid;
  v_neighborhood_id uuid;
  v_latitude double precision;
  v_longitude double precision;
BEGIN
  IF v_first_name IS NULL AND v_full_name IS NOT NULL THEN
    v_first_name := nullif(split_part(v_full_name, ' ', 1), '');
  END IF;

  IF v_last_name IS NULL AND v_full_name IS NOT NULL THEN
    v_last_name := nullif(btrim(substr(v_full_name, length(coalesce(v_first_name, '')) + 1)), '');
  END IF;

  IF coalesce(v_metadata ->> 'date_of_birth', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN
    BEGIN
      v_date_of_birth := (v_metadata ->> 'date_of_birth')::date;
    EXCEPTION WHEN others THEN
      v_date_of_birth := NULL;
    END;
  END IF;

  IF coalesce(v_metadata ->> 'country_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_country_id := (v_metadata ->> 'country_id')::uuid;
  END IF;
  IF coalesce(v_metadata ->> 'region_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_region_id := (v_metadata ->> 'region_id')::uuid;
  END IF;
  IF coalesce(v_metadata ->> 'city_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_city_id := (v_metadata ->> 'city_id')::uuid;
  END IF;
  IF coalesce(v_metadata ->> 'neighborhood_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_neighborhood_id := (v_metadata ->> 'neighborhood_id')::uuid;
  END IF;

  IF coalesce(v_metadata ->> 'latitude', '') ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' THEN
    BEGIN
      v_latitude := (v_metadata ->> 'latitude')::double precision;
      IF v_latitude < -90 OR v_latitude > 90 THEN v_latitude := NULL; END IF;
    EXCEPTION WHEN others THEN
      v_latitude := NULL;
    END;
  END IF;
  IF coalesce(v_metadata ->> 'longitude', '') ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' THEN
    BEGIN
      v_longitude := (v_metadata ->> 'longitude')::double precision;
      IF v_longitude < -180 OR v_longitude > 180 THEN v_longitude := NULL; END IF;
    EXCEPTION WHEN others THEN
      v_longitude := NULL;
    END;
  END IF;

  INSERT INTO public.profiles (
    user_id, first_name, last_name, display_name, phone, email,
    date_of_birth, country_id, region_id, city_id, neighborhood_id,
    neighborhood_name, latitude, longitude, geo_point, role
  )
  VALUES (
    NEW.id,
    v_first_name,
    v_last_name,
    coalesce(v_full_name, nullif(concat_ws(' ', v_first_name, v_last_name), '')),
    coalesce(v_phone, nullif(NEW.phone, '')),
    lower(coalesce(nullif(btrim(v_metadata ->> 'email'), ''), nullif(NEW.email, ''))),
    v_date_of_birth,
    v_country_id,
    v_region_id,
    v_city_id,
    v_neighborhood_id,
    nullif(btrim(v_metadata ->> 'neighborhood_name'), ''),
    v_latitude,
    v_longitude,
    CASE
      WHEN v_latitude IS NOT NULL AND v_longitude IS NOT NULL
      THEN extensions.ST_SetSRID(extensions.ST_MakePoint(v_longitude, v_latitude), 4326)::extensions.geography
      ELSE NULL
    END,
    'customer'
  )
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$function$;
