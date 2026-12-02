ALTER TABLE public.conversations
  DROP CONSTRAINT IF EXISTS conversations_check;

ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_has_participant_context
  CHECK (booking_id IS NOT NULL OR request_id IS NOT NULL OR provider_id IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS conversations_one_direct_thread_per_customer_provider
  ON public.conversations (provider_id, created_by)
  WHERE booking_id IS NULL AND request_id IS NULL;

CREATE TABLE public.marketplace_inquiries (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  provider_id uuid NOT NULL REFERENCES public.provider_profiles (id) ON DELETE RESTRICT,
  conversation_id uuid NOT NULL REFERENCES public.conversations (id) ON DELETE RESTRICT,
  inquiry_type text NOT NULL CHECK (inquiry_type IN ('product', 'restaurant', 'transport')),
  transport_kind text CHECK (transport_kind IN ('ride', 'delivery', 'cargo', 'logistics')),
  product_id uuid REFERENCES public.provider_products (id) ON DELETE RESTRICT,
  menu_item_id uuid REFERENCES public.restaurant_menu_items (id) ON DELETE RESTRICT,
  pickup_location text CHECK (pickup_location IS NULL OR length(btrim(pickup_location)) BETWEEN 1 AND 1000),
  pickup_latitude double precision CHECK (pickup_latitude BETWEEN -90 AND 90),
  pickup_longitude double precision CHECK (pickup_longitude BETWEEN -180 AND 180),
  destination_location text CHECK (destination_location IS NULL OR length(btrim(destination_location)) BETWEEN 1 AND 1000),
  destination_latitude double precision CHECK (destination_latitude BETWEEN -90 AND 90),
  destination_longitude double precision CHECK (destination_longitude BETWEEN -180 AND 180),
  passenger_count smallint CHECK (passenger_count IS NULL OR passenger_count BETWEEN 1 AND 100),
  cargo_description text CHECK (cargo_description IS NULL OR length(btrim(cargo_description)) BETWEEN 1 AND 2000),
  contact_preference text NOT NULL DEFAULT 'in_app'
    CHECK (contact_preference IN ('in_app', 'phone', 'whatsapp')),
  contact_phone text CHECK (contact_phone IS NULL OR length(btrim(contact_phone)) BETWEEN 6 AND 40),
  instructions text CHECK (instructions IS NULL OR length(instructions) <= 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (inquiry_type = 'product'
      AND product_id IS NOT NULL
      AND menu_item_id IS NULL
      AND transport_kind IS NULL
      AND pickup_location IS NULL
      AND pickup_latitude IS NULL
      AND pickup_longitude IS NULL
      AND destination_location IS NULL
      AND destination_latitude IS NULL
      AND destination_longitude IS NULL
      AND passenger_count IS NULL
      AND cargo_description IS NULL
      AND contact_preference = 'in_app'
      AND contact_phone IS NULL)
    OR
    (inquiry_type = 'restaurant'
      AND product_id IS NULL
      AND menu_item_id IS NOT NULL
      AND transport_kind IS NULL
      AND pickup_location IS NULL
      AND pickup_latitude IS NULL
      AND pickup_longitude IS NULL
      AND destination_location IS NULL
      AND destination_latitude IS NULL
      AND destination_longitude IS NULL
      AND passenger_count IS NULL
      AND cargo_description IS NULL
      AND contact_preference = 'in_app'
      AND contact_phone IS NULL)
    OR
    (inquiry_type = 'transport'
      AND product_id IS NULL
      AND menu_item_id IS NULL
      AND transport_kind IS NOT NULL
      AND pickup_location IS NOT NULL
      AND destination_location IS NOT NULL
      AND (pickup_latitude IS NULL) = (pickup_longitude IS NULL)
      AND (destination_latitude IS NULL) = (destination_longitude IS NULL)
      AND (
        (transport_kind = 'ride'
          AND passenger_count IS NOT NULL
          AND cargo_description IS NULL)
        OR
        (transport_kind <> 'ride'
          AND passenger_count IS NULL
          AND cargo_description IS NOT NULL)
      )
      AND (contact_preference = 'in_app' OR contact_phone IS NOT NULL))
  )
);

CREATE INDEX marketplace_inquiries_customer_recent_idx
  ON public.marketplace_inquiries (customer_id, created_at DESC, id DESC);
CREATE INDEX marketplace_inquiries_provider_recent_idx
  ON public.marketplace_inquiries (provider_id, created_at DESC, id DESC);

ALTER TABLE public.marketplace_inquiries ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.marketplace_inquiries TO authenticated;

CREATE POLICY marketplace_inquiries_read_participants
  ON public.marketplace_inquiries FOR SELECT TO authenticated
  USING (
    customer_id = private.current_profile_id()
    OR private.owns_provider(provider_id)
    OR private.is_admin()
  );

CREATE OR REPLACE FUNCTION public.start_marketplace_inquiry(
  p_inquiry_id uuid,
  p_provider_id uuid,
  p_inquiry_type text,
  p_transport_kind text,
  p_product_id uuid,
  p_menu_item_id uuid,
  p_pickup_location text,
  p_pickup_latitude double precision,
  p_pickup_longitude double precision,
  p_destination_location text,
  p_destination_latitude double precision,
  p_destination_longitude double precision,
  p_passenger_count smallint,
  p_cargo_description text,
  p_contact_preference text,
  p_contact_phone text,
  p_instructions text,
  p_initial_message text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_customer_id uuid;
  v_conversation_id uuid;
  v_title text;
  v_existing public.marketplace_inquiries%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;
  IF p_inquiry_id IS NULL OR p_provider_id IS NULL
     OR p_inquiry_type IS NULL
     OR p_inquiry_type NOT IN ('product', 'restaurant', 'transport')
     OR length(btrim(coalesce(p_initial_message, ''))) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Invalid marketplace inquiry' USING ERRCODE = '22023';
  END IF;
  IF NOT private.provider_is_publicly_visible(p_provider_id) THEN
    RAISE EXCEPTION 'This provider is not currently available' USING ERRCODE = '42501';
  END IF;

  SELECT profile.id
  INTO v_customer_id
  FROM public.profiles AS profile
  WHERE profile.user_id = v_user_id;
  IF v_customer_id IS NULL OR private.owns_provider(p_provider_id) THEN
    RAISE EXCEPTION 'A customer account is required to contact this provider'
      USING ERRCODE = '42501';
  END IF;

  IF p_inquiry_type = 'product' THEN
    SELECT product.name
    INTO v_title
    FROM public.provider_products AS product
    JOIN public.provider_storefronts AS storefront
      ON storefront.provider_id = product.provider_id
      AND storefront.provider_type = 'business'
    WHERE product.id = p_product_id
      AND product.provider_id = p_provider_id
      AND product.publication_status = 'published'
      AND product.stock_status <> 'out_of_stock';
  ELSIF p_inquiry_type = 'restaurant' THEN
    SELECT menu_item.name
    INTO v_title
    FROM public.restaurant_menu_items AS menu_item
    JOIN public.provider_storefronts AS storefront
      ON storefront.provider_id = menu_item.provider_id
      AND storefront.provider_type = 'restaurant'
    WHERE menu_item.id = p_menu_item_id
      AND menu_item.provider_id = p_provider_id
      AND menu_item.publication_status = 'published'
      AND menu_item.availability_status = 'available';
  ELSE
    IF p_transport_kind IS NULL
       OR p_transport_kind NOT IN ('ride', 'delivery', 'cargo', 'logistics')
       OR p_product_id IS NOT NULL OR p_menu_item_id IS NOT NULL
       OR length(btrim(coalesce(p_pickup_location, ''))) NOT BETWEEN 1 AND 1000
       OR length(btrim(coalesce(p_destination_location, ''))) NOT BETWEEN 1 AND 1000
       OR ((p_pickup_latitude IS NULL) <> (p_pickup_longitude IS NULL))
       OR (p_pickup_latitude IS NOT NULL AND p_pickup_latitude NOT BETWEEN -90 AND 90)
       OR (p_pickup_longitude IS NOT NULL AND p_pickup_longitude NOT BETWEEN -180 AND 180)
       OR ((p_destination_latitude IS NULL) <> (p_destination_longitude IS NULL))
       OR (p_destination_latitude IS NOT NULL AND p_destination_latitude NOT BETWEEN -90 AND 90)
       OR (p_destination_longitude IS NOT NULL AND p_destination_longitude NOT BETWEEN -180 AND 180)
       OR (p_contact_preference IS NULL
         OR p_contact_preference NOT IN ('in_app', 'phone', 'whatsapp'))
       OR (p_contact_preference <> 'in_app'
         AND length(btrim(coalesce(p_contact_phone, ''))) NOT BETWEEN 6 AND 40)
       OR (p_contact_preference = 'in_app' AND p_contact_phone IS NOT NULL)
       OR (p_transport_kind = 'ride'
         AND (p_passenger_count IS NULL OR p_passenger_count NOT BETWEEN 1 AND 100
           OR p_cargo_description IS NOT NULL))
       OR (p_transport_kind <> 'ride'
         AND (p_passenger_count IS NOT NULL
           OR length(btrim(coalesce(p_cargo_description, ''))) NOT BETWEEN 1 AND 2000))
       OR length(coalesce(p_instructions, '')) > 5000
       OR NOT EXISTS (
         SELECT 1
         FROM public.provider_storefronts AS storefront
         JOIN public.provider_transport_profiles AS transport
           ON transport.provider_id = storefront.provider_id
         WHERE storefront.provider_id = p_provider_id
           AND storefront.provider_type = 'transportation'
       ) THEN
      RAISE EXCEPTION 'Invalid transportation request' USING ERRCODE = '22023';
    END IF;
    v_title := 'Transport request';
  END IF;

  IF v_title IS NULL THEN
    RAISE EXCEPTION 'The selected listing is no longer available' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.conversations (provider_id, created_by)
  VALUES (p_provider_id, v_customer_id)
  ON CONFLICT (provider_id, created_by)
    WHERE booking_id IS NULL AND request_id IS NULL
  DO NOTHING
  RETURNING id INTO v_conversation_id;

  IF v_conversation_id IS NULL THEN
    SELECT conversation.id
    INTO v_conversation_id
    FROM public.conversations AS conversation
    WHERE conversation.provider_id = p_provider_id
      AND conversation.created_by = v_customer_id
      AND conversation.booking_id IS NULL
      AND conversation.request_id IS NULL;
  END IF;

  INSERT INTO public.conversation_participants (conversation_id, user_id)
  SELECT v_conversation_id, profile.user_id
  FROM public.provider_memberships AS membership
  JOIN public.profiles AS profile ON profile.id = membership.profile_id
  WHERE membership.provider_id = p_provider_id
    AND membership.role IN ('owner', 'manager')
  UNION
  SELECT v_conversation_id, v_user_id
  ON CONFLICT DO NOTHING;

  INSERT INTO public.marketplace_inquiries (
    id, customer_id, provider_id, conversation_id, inquiry_type, transport_kind,
    product_id, menu_item_id, pickup_location, pickup_latitude, pickup_longitude,
    destination_location, destination_latitude, destination_longitude,
    passenger_count, cargo_description, contact_preference, contact_phone, instructions
  )
  VALUES (
    p_inquiry_id, v_customer_id, p_provider_id, v_conversation_id, p_inquiry_type,
    CASE WHEN p_inquiry_type = 'transport' THEN p_transport_kind ELSE NULL END,
    p_product_id, p_menu_item_id, nullif(btrim(p_pickup_location), ''),
    p_pickup_latitude, p_pickup_longitude,
    nullif(btrim(p_destination_location), ''), p_destination_latitude, p_destination_longitude,
    p_passenger_count, nullif(btrim(p_cargo_description), ''),
    coalesce(p_contact_preference, 'in_app'), nullif(btrim(p_contact_phone), ''),
    nullif(btrim(p_instructions), '')
  )
  ON CONFLICT (id) DO NOTHING;

  SELECT inquiry.*
  INTO v_existing
  FROM public.marketplace_inquiries AS inquiry
  WHERE inquiry.id = p_inquiry_id;

  IF v_existing.customer_id IS DISTINCT FROM v_customer_id
     OR v_existing.provider_id IS DISTINCT FROM p_provider_id
     OR v_existing.conversation_id IS DISTINCT FROM v_conversation_id
     OR v_existing.inquiry_type IS DISTINCT FROM p_inquiry_type
     OR v_existing.transport_kind IS DISTINCT FROM
        CASE WHEN p_inquiry_type = 'transport' THEN p_transport_kind ELSE NULL END
     OR v_existing.product_id IS DISTINCT FROM p_product_id
     OR v_existing.menu_item_id IS DISTINCT FROM p_menu_item_id
     OR v_existing.pickup_location IS DISTINCT FROM nullif(btrim(p_pickup_location), '')
     OR v_existing.pickup_latitude IS DISTINCT FROM p_pickup_latitude
     OR v_existing.pickup_longitude IS DISTINCT FROM p_pickup_longitude
     OR v_existing.destination_location IS DISTINCT FROM nullif(btrim(p_destination_location), '')
     OR v_existing.destination_latitude IS DISTINCT FROM p_destination_latitude
     OR v_existing.destination_longitude IS DISTINCT FROM p_destination_longitude
     OR v_existing.passenger_count IS DISTINCT FROM p_passenger_count
     OR v_existing.cargo_description IS DISTINCT FROM nullif(btrim(p_cargo_description), '')
     OR v_existing.contact_preference IS DISTINCT FROM coalesce(p_contact_preference, 'in_app')
     OR v_existing.contact_phone IS DISTINCT FROM nullif(btrim(p_contact_phone), '')
     OR v_existing.instructions IS DISTINCT FROM nullif(btrim(p_instructions), '') THEN
    RAISE EXCEPTION 'Inquiry id was already used for a different request'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.messages (id, conversation_id, sender_id, message_text)
  VALUES (p_inquiry_id, v_conversation_id, v_user_id, btrim(p_initial_message))
  ON CONFLICT (id) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1
    FROM public.messages AS message
    WHERE message.id = p_inquiry_id
      AND message.conversation_id = v_conversation_id
      AND message.sender_id = v_user_id
      AND message.message_text = btrim(p_initial_message)
      AND message.attachment_url IS NULL
  ) THEN
    RAISE EXCEPTION 'Inquiry message id was already used for a different message'
      USING ERRCODE = '23505';
  END IF;

  RETURN v_conversation_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.start_marketplace_inquiry(
  uuid, uuid, text, text, uuid, uuid, text, double precision, double precision,
  text, double precision, double precision, smallint, text, text, text, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_marketplace_inquiry(
  uuid, uuid, text, text, uuid, uuid, text, double precision, double precision,
  text, double precision, double precision, smallint, text, text, text, text, text
) TO authenticated;

DROP POLICY IF EXISTS favorites_insert_self ON public.favorites;
CREATE POLICY favorites_insert_self
  ON public.favorites FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND (
      (
        provider_id IS NOT NULL
        AND private.provider_is_publicly_visible(provider_id)
      )
      OR (
        service_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.services AS service
          WHERE service.id = service_id
            AND service.is_active
        )
      )
    )
  );

-- Message notifications are keyed by message and recipient so retries cannot
-- create duplicate inbox notifications. This column also supports the existing
-- service-request cancellation notification function in the core schema.
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS dedupe_key text;

CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_key_uidx
  ON public.notifications (dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE OR REPLACE FUNCTION private.notify_new_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  INSERT INTO public.notifications (
    user_id,
    type,
    title,
    message,
    related_entity_type,
    related_entity_id,
    dedupe_key
  )
  SELECT
    participant.user_id,
    'new_message',
    'New message / Nouveau message',
    left(
      coalesce(nullif(btrim(NEW.message_text), ''), 'You received a message / Vous avez reçu un message'),
      5000
    ),
    'message',
    NEW.id,
    'new-message:' || NEW.id::text || ':' || participant.user_id::text
  FROM public.conversation_participants AS participant
  WHERE participant.conversation_id = NEW.conversation_id
    AND participant.user_id <> NEW.sender_id
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_new_message() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS messages_notify_other_participants ON public.messages;
CREATE TRIGGER messages_notify_other_participants
  AFTER INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_new_message();
