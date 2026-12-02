CREATE OR REPLACE FUNCTION private.guard_profile_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_avatar_path text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Profile identity fields are immutable'
      USING ERRCODE = '42501';
  END IF;

  IF auth.uid() IS NOT NULL AND NOT private.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only an administrator can change an account role'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Change account email through the authentication flow'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.avatar_url IS DISTINCT FROM OLD.avatar_url THEN
      v_avatar_path := substring(
        NEW.avatar_url
        FROM '/storage/v1/object/public/provider-avatars/([^?#]+)'
      );
      IF v_avatar_path IS NOT NULL
         AND split_part(v_avatar_path, '/', 1) IS DISTINCT FROM auth.uid()::text THEN
        RAISE EXCEPTION 'Profile photos must belong to the authenticated user'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_guard_role ON public.profiles;
CREATE TRIGGER profiles_guard_role
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.guard_profile_role();

DROP FUNCTION public.list_my_conversations(timestamptz, uuid, integer);

CREATE FUNCTION public.list_my_conversations(
  p_before_updated_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 25
)
RETURNS TABLE (
  conversation_id uuid,
  booking_id uuid,
  request_id uuid,
  provider_id uuid,
  updated_at timestamptz,
  other_party_name text,
  other_party_avatar_url text,
  service_name text,
  latest_message_id uuid,
  latest_message_text text,
  latest_message_sender_id uuid,
  latest_message_created_at timestamptz,
  unread_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required'
      USING ERRCODE = '42501';
  END IF;

  IF (p_before_updated_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'Both conversation cursor values must be supplied together'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    conversation.id,
    conversation.booking_id,
    conversation.request_id,
    coalesce(conversation.provider_id, booking.provider_id),
    conversation.updated_at,
    CASE
      WHEN provider_user.user_id = v_user_id THEN
        coalesce(
          nullif(btrim(request.contact_name), ''),
          nullif(btrim(concat_ws(' ', customer.first_name, customer.last_name)), ''),
          nullif(btrim(customer.display_name), ''),
          'Customer'
        )
      ELSE
        coalesce(
          nullif(btrim(directory.professional_name), ''),
          nullif(btrim(directory.display_name), ''),
          'Service provider'
        )
    END,
    CASE
      WHEN provider_user.user_id = v_user_id THEN customer.avatar_url
      ELSE provider_user.avatar_url
    END,
    service.name,
    latest_message.id,
    latest_message.message_text,
    latest_message.sender_id,
    latest_message.created_at,
    (
      SELECT count(*)
      FROM public.messages AS unread
      WHERE unread.conversation_id = conversation.id
        AND unread.sender_id <> v_user_id
        AND unread.read_at IS NULL
    )
  FROM public.conversations AS conversation
  JOIN public.conversation_participants AS participant
    ON participant.conversation_id = conversation.id
   AND participant.user_id = v_user_id
  LEFT JOIN public.bookings AS booking
    ON booking.id = conversation.booking_id
  LEFT JOIN public.service_requests AS request
    ON request.id = coalesce(conversation.request_id, booking.request_id)
  LEFT JOIN public.profiles AS customer
    ON customer.id = coalesce(request.customer_id, booking.customer_id)
  LEFT JOIN public.provider_profiles AS provider
    ON provider.id = coalesce(conversation.provider_id, booking.provider_id)
  LEFT JOIN public.profiles AS provider_user
    ON provider_user.id = provider.profile_id
  LEFT JOIN public.provider_directory AS directory
    ON directory.provider_id = provider.id
  LEFT JOIN public.services AS service
    ON service.id = coalesce(request.service_id, booking.service_id)
  LEFT JOIN LATERAL (
    SELECT message.id, message.message_text, message.sender_id, message.created_at
    FROM public.messages AS message
    WHERE message.conversation_id = conversation.id
    ORDER BY message.created_at DESC, message.id DESC
    LIMIT 1
  ) AS latest_message ON true
  WHERE (p_before_updated_at IS NULL
      OR (conversation.updated_at, conversation.id) < (p_before_updated_at, p_before_id))
  ORDER BY conversation.updated_at DESC, conversation.id DESC
  LIMIT least(greatest(coalesce(p_page_size, 25), 1), 50);
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_conversations(timestamptz, uuid, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_conversations(timestamptz, uuid, integer)
  TO authenticated;

CREATE FUNCTION public.get_my_conversation_identity(p_conversation_id uuid)
RETURNS TABLE (other_party_name text, other_party_avatar_url text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT private.is_conversation_participant(p_conversation_id) THEN
    RAISE EXCEPTION 'Conversation not found or not available to this user'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    CASE
      WHEN provider_user.user_id = v_user_id THEN
        coalesce(
          nullif(btrim(request.contact_name), ''),
          nullif(btrim(concat_ws(' ', customer.first_name, customer.last_name)), ''),
          nullif(btrim(customer.display_name), ''),
          'Customer'
        )
      ELSE
        coalesce(
          nullif(btrim(directory.professional_name), ''),
          nullif(btrim(directory.display_name), ''),
          'Service provider'
        )
    END,
    CASE
      WHEN provider_user.user_id = v_user_id THEN customer.avatar_url
      ELSE provider_user.avatar_url
    END
  FROM public.conversations AS conversation
  JOIN public.conversation_participants AS participant
    ON participant.conversation_id = conversation.id
   AND participant.user_id = v_user_id
  LEFT JOIN public.bookings AS booking
    ON booking.id = conversation.booking_id
  LEFT JOIN public.service_requests AS request
    ON request.id = coalesce(conversation.request_id, booking.request_id)
  LEFT JOIN public.profiles AS customer
    ON customer.id = coalesce(request.customer_id, booking.customer_id)
  LEFT JOIN public.provider_profiles AS provider
    ON provider.id = coalesce(conversation.provider_id, booking.provider_id)
  LEFT JOIN public.profiles AS provider_user
    ON provider_user.id = provider.profile_id
  LEFT JOIN public.provider_directory AS directory
    ON directory.provider_id = provider.id
  WHERE conversation.id = p_conversation_id
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_conversation_identity(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_conversation_identity(uuid) TO authenticated;
