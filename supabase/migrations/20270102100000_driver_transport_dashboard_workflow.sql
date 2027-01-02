-- Secure driver request inbox, activity summary, and acceptance gating.
-- Dependencies: 20270101110000_transport_provider_workflows.sql and existing
-- provider identity, verification, storefront, and availability schemas.
-- Rollback: disable driver request actions and restore the prior
-- update_transport_inquiry_status(uuid, text) body from the preceding migration.
-- Keep the transport schema while any transport request history is retained.

CREATE OR REPLACE FUNCTION public.list_my_transport_requests(
  p_provider_id uuid,
  p_limit integer,
  p_offset integer
)
RETURNS TABLE (
  id uuid,
  conversation_id uuid,
  customer_name text,
  transport_kind text,
  pickup_location text,
  destination_location text,
  passenger_count smallint,
  cargo_description text,
  contact_preference text,
  contact_phone text,
  instructions text,
  status text,
  created_at timestamptz,
  total_count bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL
     OR p_provider_id IS NULL
     OR NOT coalesce(private.owns_provider(p_provider_id), false)
     OR NOT EXISTS (
       SELECT 1
       FROM public.provider_storefronts AS storefront
       WHERE storefront.provider_id = p_provider_id
         AND storefront.provider_type = 'transportation'
     ) THEN
    RAISE EXCEPTION 'Provider ownership is required'
      USING ERRCODE = '42501';
  END IF;

  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50
     OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Invalid transport request page'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    inquiry.id,
    inquiry.conversation_id,
    coalesce(
      nullif(btrim(customer.display_name), ''),
      nullif(btrim(concat_ws(' ', customer.first_name, customer.last_name)), ''),
      'Customer'
    ),
    inquiry.transport_kind,
    inquiry.pickup_location,
    inquiry.destination_location,
    inquiry.passenger_count,
    inquiry.cargo_description,
    inquiry.contact_preference,
    inquiry.contact_phone,
    inquiry.instructions,
    inquiry.status,
    inquiry.created_at,
    count(*) OVER ()
  FROM public.marketplace_inquiries AS inquiry
  JOIN public.profiles AS customer ON customer.id = inquiry.customer_id
  WHERE inquiry.provider_id = p_provider_id
    AND inquiry.inquiry_type = 'transport'
  ORDER BY inquiry.created_at DESC, inquiry.id DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$function$;

REVOKE ALL ON FUNCTION public.list_my_transport_requests(uuid, integer, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_transport_requests(uuid, integer, integer)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_transport_activity_summary(p_provider_id uuid)
RETURNS TABLE (
  total_requests bigint,
  pending_requests bigint,
  accepted_requests bigint,
  in_progress_requests bigint,
  completed_requests bigint,
  rejected_requests bigint,
  cancelled_requests bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL
     OR p_provider_id IS NULL
     OR NOT coalesce(private.owns_provider(p_provider_id), false)
     OR NOT EXISTS (
       SELECT 1
       FROM public.provider_storefronts AS storefront
       WHERE storefront.provider_id = p_provider_id
         AND storefront.provider_type = 'transportation'
     ) THEN
    RAISE EXCEPTION 'Provider ownership is required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE inquiry.status = 'pending'),
    count(*) FILTER (WHERE inquiry.status = 'accepted'),
    count(*) FILTER (WHERE inquiry.status = 'in_progress'),
    count(*) FILTER (WHERE inquiry.status = 'completed'),
    count(*) FILTER (WHERE inquiry.status = 'rejected'),
    count(*) FILTER (WHERE inquiry.status = 'cancelled')
  FROM public.marketplace_inquiries AS inquiry
  WHERE inquiry.provider_id = p_provider_id
    AND inquiry.inquiry_type = 'transport';
END;
$function$;

REVOKE ALL ON FUNCTION public.get_my_transport_activity_summary(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_transport_activity_summary(uuid)
  TO authenticated;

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
  v_verification_status text;
  v_availability_status text;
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

  IF v_inquiry.status = 'pending' AND p_next_status = 'accepted' THEN
    SELECT provider.verification_status, provider.availability_status
    INTO v_verification_status, v_availability_status
    FROM public.provider_profiles AS provider
    JOIN public.provider_storefronts AS storefront
      ON storefront.provider_id = provider.id
      AND storefront.provider_type = 'transportation'
    WHERE provider.id = v_inquiry.provider_id
    FOR SHARE OF provider;

    IF v_verification_status IS DISTINCT FROM 'verified'
       OR v_availability_status IS DISTINCT FROM 'available' THEN
      RAISE EXCEPTION 'Only verified drivers who are online can accept transport requests'
        USING ERRCODE = '42501';
    END IF;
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

REVOKE ALL ON FUNCTION public.update_transport_inquiry_status(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_transport_inquiry_status(uuid, text)
  TO authenticated;
