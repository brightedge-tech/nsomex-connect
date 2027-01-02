-- Driver vehicle privacy and transport inquiry lifecycle.
-- Dependencies: provider transport/storefront schemas, marketplace_inquiries,
-- provider application documents, and private ownership/admin helpers.
-- Rollback: disable transport provider actions, export inquiry history and
-- private vehicle details, then drop the transport RPCs, trigger, history and
-- private-details tables before removing added columns/status fields. Restore
-- the original document-type check. Preserve real inquiry data where possible.

DO $preflight$
DECLARE
  v_supported_types text[] := ARRAY[
    'national_id',
    'passport',
    'professional_certificate',
    'business_registration',
    'driver_license',
    'vehicle_registration',
    'vehicle_insurance',
    'other'
  ];
  v_required_existing_types text[] := ARRAY[
    'national_id',
    'passport',
    'professional_certificate',
    'business_registration',
    'other'
  ];
  v_constraint_types text[];
  v_unknown_constraint_types text[];
  v_unknown_row_types text[];
  v_missing_existing_types text[];
BEGIN
  SELECT array_agg(DISTINCT type_match.matches[1] ORDER BY type_match.matches[1])
  INTO v_constraint_types
  FROM pg_catalog.pg_constraint AS constraint_row
  CROSS JOIN LATERAL regexp_matches(
    pg_catalog.pg_get_constraintdef(constraint_row.oid),
    $regex$'([^']*)'$regex$,
    'g'
  ) AS type_match(matches)
  WHERE constraint_row.conrelid = 'public.provider_application_documents'::regclass
    AND constraint_row.conname = 'provider_application_documents_type_check'
    AND constraint_row.contype = 'c';

  IF v_constraint_types IS NULL THEN
    RAISE EXCEPTION
      'Expected provider_application_documents_type_check was not found or did not contain an allowlist';
  END IF;

  SELECT array_agg(required_type ORDER BY required_type)
  INTO v_missing_existing_types
  FROM unnest(v_required_existing_types) AS required_types(required_type)
  WHERE NOT (required_type = ANY(v_constraint_types));
  IF v_missing_existing_types IS NOT NULL THEN
    RAISE EXCEPTION
      'Document type check is missing expected existing types: %',
      v_missing_existing_types;
  END IF;

  SELECT array_agg(existing_type ORDER BY existing_type)
  INTO v_unknown_constraint_types
  FROM unnest(v_constraint_types) AS existing_types(existing_type)
  WHERE NOT (existing_type = ANY(v_supported_types));
  IF v_unknown_constraint_types IS NOT NULL THEN
    RAISE EXCEPTION
      'Document type check contains types this migration would not preserve: %',
      v_unknown_constraint_types;
  END IF;

  SELECT array_agg(DISTINCT document.document_type ORDER BY document.document_type)
  INTO v_unknown_row_types
  FROM public.provider_application_documents AS document
  WHERE NOT (document.document_type = ANY(v_supported_types));
  IF v_unknown_row_types IS NOT NULL THEN
    RAISE EXCEPTION
      'Existing provider documents contain types this migration would not preserve: %',
      v_unknown_row_types;
  END IF;
END;
$preflight$;

ALTER TABLE public.provider_transport_profiles
  ADD COLUMN vehicle_model text
    CHECK (vehicle_model IS NULL OR length(btrim(vehicle_model)) <= 120),
  ADD COLUMN vehicle_color text
    CHECK (vehicle_color IS NULL OR length(btrim(vehicle_color)) <= 80);

ALTER TABLE public.provider_application_documents
  DROP CONSTRAINT provider_application_documents_type_check,
  ADD CONSTRAINT provider_application_documents_type_check
    CHECK (
      document_type IN (
        'national_id',
        'passport',
        'professional_certificate',
        'business_registration',
        'driver_license',
        'vehicle_registration',
        'vehicle_insurance',
        'other'
      )
    );

CREATE TABLE public.provider_transport_private_details (
  provider_id uuid PRIMARY KEY
    REFERENCES public.provider_profiles (id) ON DELETE CASCADE,
  vehicle_registration text
    CHECK (vehicle_registration IS NULL OR length(btrim(vehicle_registration)) <= 80),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.provider_transport_private_details ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.provider_transport_private_details TO authenticated;

CREATE POLICY provider_transport_private_details_owner_manage
  ON public.provider_transport_private_details FOR ALL TO authenticated
  USING (private.owns_provider(provider_id) OR private.is_admin())
  WITH CHECK (private.owns_provider(provider_id) OR private.is_admin());

ALTER TABLE public.marketplace_inquiries
  ADD COLUMN status text NOT NULL DEFAULT 'pending',
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN completed_at timestamptz,
  ADD CONSTRAINT marketplace_inquiries_status_check
    CHECK (
      (inquiry_type = 'transport'
        AND status IN ('pending', 'accepted', 'in_progress', 'completed', 'rejected', 'cancelled'))
      OR (inquiry_type <> 'transport' AND status = 'pending')
    ),
  ADD CONSTRAINT marketplace_inquiries_completed_at_check
    CHECK (completed_at IS NULL OR status = 'completed');

CREATE INDEX marketplace_inquiries_transport_provider_status_recent_idx
  ON public.marketplace_inquiries (provider_id, status, created_at DESC, id DESC)
  WHERE inquiry_type = 'transport';

CREATE TABLE public.marketplace_inquiry_status_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inquiry_id uuid NOT NULL REFERENCES public.marketplace_inquiries (id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users (id) ON DELETE RESTRICT,
  previous_status text,
  new_status text NOT NULL
    CHECK (new_status IN ('pending', 'accepted', 'in_progress', 'completed', 'rejected', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX marketplace_inquiry_status_history_recent_idx
  ON public.marketplace_inquiry_status_history (inquiry_id, created_at DESC, id DESC);

ALTER TABLE public.marketplace_inquiry_status_history ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.marketplace_inquiry_status_history TO authenticated;

CREATE POLICY marketplace_inquiry_status_history_read_participants
  ON public.marketplace_inquiry_status_history FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.marketplace_inquiries AS inquiry
      WHERE inquiry.id = marketplace_inquiry_status_history.inquiry_id
        AND (
          inquiry.customer_id = private.current_profile_id()
          OR private.owns_provider(inquiry.provider_id)
          OR private.is_admin()
        )
    )
  );

CREATE OR REPLACE FUNCTION private.record_marketplace_inquiry_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.inquiry_type <> 'transport' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.marketplace_inquiry_status_history (
    inquiry_id,
    actor_user_id,
    previous_status,
    new_status
  )
  VALUES (
    NEW.id,
    auth.uid(),
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
    NEW.status
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.record_marketplace_inquiry_status() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER marketplace_inquiries_record_status
  AFTER INSERT OR UPDATE ON public.marketplace_inquiries
  FOR EACH ROW EXECUTE FUNCTION private.record_marketplace_inquiry_status();

CREATE OR REPLACE FUNCTION public.save_provider_transport_profile(
  p_provider_id uuid,
  p_vehicle_type text,
  p_vehicle_description text,
  p_passenger_capacity smallint,
  p_cargo_capacity_kg numeric,
  p_vehicle_model text,
  p_vehicle_color text,
  p_vehicle_registration text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR p_provider_id IS NULL
     OR NOT coalesce(private.owns_provider(p_provider_id), false)
     OR NOT EXISTS (
       SELECT 1
       FROM public.provider_storefronts AS storefront
       WHERE storefront.provider_id = p_provider_id
         AND storefront.provider_type = 'transportation'
     ) THEN
    RAISE EXCEPTION 'Provider ownership is required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.provider_transport_profiles (
    provider_id,
    vehicle_type,
    vehicle_description,
    passenger_capacity,
    cargo_capacity_kg,
    vehicle_model,
    vehicle_color
  )
  VALUES (
    p_provider_id,
    p_vehicle_type,
    nullif(btrim(p_vehicle_description), ''),
    p_passenger_capacity,
    p_cargo_capacity_kg,
    nullif(btrim(p_vehicle_model), ''),
    nullif(btrim(p_vehicle_color), '')
  )
  ON CONFLICT (provider_id) DO UPDATE
    SET vehicle_type = EXCLUDED.vehicle_type,
        vehicle_description = EXCLUDED.vehicle_description,
        passenger_capacity = EXCLUDED.passenger_capacity,
        cargo_capacity_kg = EXCLUDED.cargo_capacity_kg,
        vehicle_model = EXCLUDED.vehicle_model,
        vehicle_color = EXCLUDED.vehicle_color,
        updated_at = now();

  INSERT INTO public.provider_transport_private_details (
    provider_id,
    vehicle_registration,
    updated_at
  )
  VALUES (
    p_provider_id,
    nullif(btrim(p_vehicle_registration), ''),
    now()
  )
  ON CONFLICT (provider_id) DO UPDATE
    SET vehicle_registration = EXCLUDED.vehicle_registration,
        updated_at = now();
END;
$function$;

REVOKE ALL ON FUNCTION public.save_provider_transport_profile(
  uuid, text, text, smallint, numeric, text, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_provider_transport_profile(
  uuid, text, text, smallint, numeric, text, text, text
) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_transport_inquiry_status(
  p_inquiry_id uuid,
  p_next_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_inquiry public.marketplace_inquiries%ROWTYPE;
  v_customer_user_id uuid;
  v_status_label text;
  v_valid_transition boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;
  IF p_next_status IS NULL
     OR p_next_status NOT IN ('accepted', 'in_progress', 'completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid transportation request status' USING ERRCODE = '22023';
  END IF;

  SELECT inquiry.*
  INTO v_inquiry
  FROM public.marketplace_inquiries AS inquiry
  WHERE inquiry.id = p_inquiry_id
  FOR UPDATE;

  IF NOT FOUND OR v_inquiry.inquiry_type <> 'transport'
     OR NOT coalesce(private.owns_provider(v_inquiry.provider_id), false) THEN
    RAISE EXCEPTION 'Transportation request not found' USING ERRCODE = '42501';
  END IF;

  v_valid_transition :=
    (v_inquiry.status = 'pending' AND p_next_status IN ('accepted', 'rejected', 'cancelled'))
    OR (v_inquiry.status = 'accepted' AND p_next_status IN ('in_progress', 'cancelled'))
    OR (v_inquiry.status = 'in_progress' AND p_next_status IN ('completed', 'cancelled'));
  IF NOT v_valid_transition THEN
    RAISE EXCEPTION 'This transportation request cannot move to that status'
      USING ERRCODE = '22023';
  END IF;
  v_status_label := CASE p_next_status
    WHEN 'accepted' THEN 'accepted / acceptée'
    WHEN 'in_progress' THEN 'in progress / en cours'
    WHEN 'completed' THEN 'completed / terminée'
    WHEN 'rejected' THEN 'rejected / refusée'
    ELSE 'cancelled / annulée'
  END;

  UPDATE public.marketplace_inquiries
  SET status = p_next_status,
      updated_at = now(),
      completed_at = CASE WHEN p_next_status = 'completed' THEN now() ELSE NULL END
  WHERE id = p_inquiry_id;

  SELECT profile.user_id
  INTO v_customer_user_id
  FROM public.profiles AS profile
  WHERE profile.id = v_inquiry.customer_id;

  INSERT INTO public.notifications (
    user_id,
    type,
    title,
    message,
    related_entity_type,
    related_entity_id
  )
  VALUES (
    v_customer_user_id,
    'service_request',
    'Transport request updated / Demande de transport mise à jour',
    'Your transport request status is now ' || v_status_label
      || '. / Le statut de votre demande est maintenant : ' || v_status_label || '.',
    'conversation',
    v_inquiry.conversation_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.update_transport_inquiry_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_transport_inquiry_status(uuid, text) TO authenticated;

