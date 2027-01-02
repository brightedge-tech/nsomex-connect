-- Restaurant ordering schema and provider/customer workflows.
-- Dependencies: marketplace storefront/menu foundations, profiles, currencies,
-- notifications, and private.current_profile_id/owns_provider/is_admin helpers.
-- Rollback: disable restaurant checkout first and export order data. Then drop
-- the RPCs, participant policies, status-history/items/orders tables (in that
-- order), and restore the pre-migration notification allowlists. This removes
-- order history; prefer a forward fix once real orders exist.

DO $preflight$
DECLARE
  v_supported_types text[] := ARRAY[
    'booking_request',
    'booking_accepted',
    'booking_declined',
    'provider_on_way',
    'provider_arrived',
    'booking_completed',
    'booking_status_update',
    'provider_response',
    'new_message',
    'verification_update',
    'review_reminder',
    'service_request',
    'restaurant_order_update'
  ];
  v_required_existing_types text[] := ARRAY[
    'booking_request',
    'booking_accepted',
    'booking_declined',
    'provider_on_way',
    'provider_arrived',
    'booking_completed',
    'booking_status_update',
    'provider_response',
    'new_message',
    'verification_update',
    'review_reminder',
    'service_request'
  ];
  v_supported_entities text[] := ARRAY[
    'service_request',
    'booking',
    'conversation',
    'message',
    'provider_document',
    'provider_application',
    'review',
    'restaurant_order'
  ];
  v_existing_entities text[] := ARRAY[
    'service_request',
    'booking',
    'conversation',
    'message',
    'provider_document',
    'provider_application',
    'review'
  ];
  v_constraint_values text[];
  v_unknown_values text[];
  v_missing_values text[];
BEGIN
  SELECT array_agg(DISTINCT type_match.matches[1] ORDER BY type_match.matches[1])
  INTO v_constraint_values
  FROM pg_catalog.pg_constraint AS constraint_row
  CROSS JOIN LATERAL regexp_matches(
    pg_catalog.pg_get_constraintdef(constraint_row.oid),
    $regex$'([^']*)'$regex$,
    'g'
  ) AS type_match(matches)
  WHERE constraint_row.conrelid = 'public.notifications'::regclass
    AND constraint_row.conname = 'notifications_type_check'
    AND constraint_row.contype = 'c';

  IF v_constraint_values IS NULL THEN
    RAISE EXCEPTION
      'Expected notifications_type_check was not found or did not contain an allowlist';
  END IF;

  SELECT array_agg(required_value ORDER BY required_value)
  INTO v_missing_values
  FROM unnest(v_required_existing_types) AS required_values(required_value)
  WHERE NOT (required_value = ANY(v_constraint_values));
  IF v_missing_values IS NOT NULL THEN
    RAISE EXCEPTION
      'notifications_type_check is missing expected existing types: %',
      v_missing_values;
  END IF;

  SELECT array_agg(existing_value ORDER BY existing_value)
  INTO v_unknown_values
  FROM unnest(v_constraint_values) AS constraint_values(existing_value)
  WHERE NOT (existing_value = ANY(v_supported_types));
  IF v_unknown_values IS NOT NULL THEN
    RAISE EXCEPTION
      'notifications_type_check contains types this migration would not preserve: %',
      v_unknown_values;
  END IF;

  SELECT array_agg(DISTINCT notification.type ORDER BY notification.type)
  INTO v_unknown_values
  FROM public.notifications AS notification
  WHERE NOT (notification.type = ANY(v_supported_types));
  IF v_unknown_values IS NOT NULL THEN
    RAISE EXCEPTION
      'Existing notifications contain types this migration would not preserve: %',
      v_unknown_values;
  END IF;

  SELECT array_agg(DISTINCT type_match.matches[1] ORDER BY type_match.matches[1])
  INTO v_constraint_values
  FROM pg_catalog.pg_constraint AS constraint_row
  CROSS JOIN LATERAL regexp_matches(
    pg_catalog.pg_get_constraintdef(constraint_row.oid),
    $regex$'([^']*)'$regex$,
    'g'
  ) AS type_match(matches)
  WHERE constraint_row.conrelid = 'public.notifications'::regclass
    AND constraint_row.conname = 'notifications_related_entity_type_check'
    AND constraint_row.contype = 'c';

  IF v_constraint_values IS NULL THEN
    RAISE EXCEPTION
      'Expected notifications_related_entity_type_check was not found or did not contain an allowlist';
  END IF;

  SELECT array_agg(required_value ORDER BY required_value)
  INTO v_missing_values
  FROM unnest(v_existing_entities) AS required_values(required_value)
  WHERE NOT (required_value = ANY(v_constraint_values));
  IF v_missing_values IS NOT NULL THEN
    RAISE EXCEPTION
      'notifications_related_entity_type_check is missing expected existing types: %',
      v_missing_values;
  END IF;

  SELECT array_agg(existing_value ORDER BY existing_value)
  INTO v_unknown_values
  FROM unnest(v_constraint_values) AS constraint_values(existing_value)
  WHERE NOT (existing_value = ANY(v_supported_entities));
  IF v_unknown_values IS NOT NULL THEN
    RAISE EXCEPTION
      'notifications_related_entity_type_check contains types this migration would not preserve: %',
      v_unknown_values;
  END IF;

  SELECT array_agg(DISTINCT notification.related_entity_type ORDER BY notification.related_entity_type)
  INTO v_unknown_values
  FROM public.notifications AS notification
  WHERE notification.related_entity_type IS NOT NULL
    AND NOT (notification.related_entity_type = ANY(v_supported_entities));
  IF v_unknown_values IS NOT NULL THEN
    RAISE EXCEPTION
      'Existing notifications contain related entity types this migration would not preserve: %',
      v_unknown_values;
  END IF;
END;
$preflight$;

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check,
  ADD CONSTRAINT notifications_type_check
    CHECK (type IN (
      'booking_request',
      'booking_accepted',
      'booking_declined',
      'provider_on_way',
      'provider_arrived',
      'booking_completed',
      'booking_status_update',
      'provider_response',
      'new_message',
      'verification_update',
      'review_reminder',
      'service_request',
      'restaurant_order_update'
    ));

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_related_entity_type_check;

ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_related_entity_type_check
  CHECK (
    related_entity_type IS NULL
    OR related_entity_type IN (
      'service_request',
      'booking',
      'conversation',
      'message',
      'provider_document',
      'provider_application',
      'review',
      'restaurant_order'
    )
  );

CREATE TABLE public.restaurant_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL
    REFERENCES public.provider_profiles (id) ON DELETE RESTRICT,
  restaurant_name text NOT NULL CHECK (length(btrim(restaurant_name)) BETWEEN 1 AND 200),
  customer_id uuid NOT NULL
    REFERENCES public.profiles (id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'accepted', 'rejected', 'preparing', 'ready', 'completed')),
  customer_name text NOT NULL CHECK (length(btrim(customer_name)) BETWEEN 1 AND 200),
  customer_phone text CHECK (customer_phone IS NULL OR length(customer_phone) <= 40),
  customer_note text CHECK (customer_note IS NULL OR length(customer_note) <= 2000),
  currency_id uuid NOT NULL REFERENCES public.currencies (id) ON DELETE RESTRICT,
  currency_code text NOT NULL CHECK (length(currency_code) BETWEEN 3 AND 8),
  total_amount numeric(14, 2) NOT NULL CHECK (total_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, provider_id)
);

CREATE INDEX restaurant_orders_customer_recent_idx
  ON public.restaurant_orders (customer_id, created_at DESC, id DESC);
CREATE INDEX restaurant_orders_provider_recent_idx
  ON public.restaurant_orders (provider_id, created_at DESC, id DESC);
CREATE INDEX restaurant_orders_provider_status_recent_idx
  ON public.restaurant_orders (provider_id, status, created_at DESC, id DESC);

CREATE TABLE public.restaurant_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.restaurant_orders (id) ON DELETE CASCADE,
  menu_item_id uuid REFERENCES public.restaurant_menu_items (id) ON DELETE SET NULL,
  item_name text NOT NULL CHECK (length(btrim(item_name)) BETWEEN 1 AND 200),
  item_description text CHECK (item_description IS NULL OR length(item_description) <= 5000),
  unit_price numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
  quantity smallint NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  line_total numeric(14, 2) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX restaurant_order_items_order_idx
  ON public.restaurant_order_items (order_id, created_at, id);

CREATE TABLE public.restaurant_order_status_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.restaurant_orders (id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE RESTRICT,
  previous_status text,
  next_status text NOT NULL
    CHECK (next_status IN ('received', 'accepted', 'rejected', 'preparing', 'ready', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX restaurant_order_status_history_order_idx
  ON public.restaurant_order_status_history (order_id, created_at, id);

ALTER TABLE public.restaurant_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_order_status_history ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.restaurant_orders,
  public.restaurant_order_items,
  public.restaurant_order_status_history TO authenticated;

CREATE POLICY restaurant_orders_read_participant
  ON public.restaurant_orders FOR SELECT TO authenticated
  USING (
    customer_id = private.current_profile_id()
    OR private.owns_provider(provider_id)
    OR private.is_admin()
  );

CREATE POLICY restaurant_order_items_read_participant
  ON public.restaurant_order_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.restaurant_orders AS restaurant_order
      WHERE restaurant_order.id = restaurant_order_items.order_id
        AND (
          restaurant_order.customer_id = private.current_profile_id()
          OR private.owns_provider(restaurant_order.provider_id)
          OR private.is_admin()
        )
    )
  );

CREATE POLICY restaurant_order_status_history_read_participant
  ON public.restaurant_order_status_history FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.restaurant_orders AS restaurant_order
      WHERE restaurant_order.id = restaurant_order_status_history.order_id
        AND (
          restaurant_order.customer_id = private.current_profile_id()
          OR private.owns_provider(restaurant_order.provider_id)
          OR private.is_admin()
        )
    )
  );

CREATE OR REPLACE FUNCTION public.create_restaurant_order(
  p_provider_id uuid,
  p_items jsonb,
  p_customer_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_customer_id uuid := private.current_profile_id();
  v_customer_name text;
  v_customer_phone text;
  v_provider_user_id uuid;
  v_restaurant_name text;
  v_order_id uuid := gen_random_uuid();
  v_input_count integer;
  v_valid_count integer;
  v_currency_count integer;
  v_currency_id uuid;
  v_currency_code text;
  v_total numeric(14, 2);
BEGIN
  IF v_user_id IS NULL OR v_customer_id IS NULL THEN
    RAISE EXCEPTION 'Sign in with a customer account to place an order'
      USING ERRCODE = '42501';
  END IF;
  IF p_provider_id IS NULL
     OR p_items IS NULL
     OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR length(coalesce(p_customer_note, '')) > 2000 THEN
    RAISE EXCEPTION 'Invalid restaurant order'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'An order must contain between 1 and 50 items'
      USING ERRCODE = '22023';
  END IF;
  IF private.owns_provider(p_provider_id) THEN
    RAISE EXCEPTION 'You cannot order from your own restaurant'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.provider_storefronts AS storefront
    WHERE storefront.provider_id = p_provider_id
      AND storefront.provider_type = 'restaurant'
      AND private.provider_is_publicly_visible(storefront.provider_id)
      AND EXISTS (
        SELECT 1
        FROM public.provider_profiles AS provider
        WHERE provider.id = p_provider_id
          AND provider.availability_status = 'available'
      )
  ) THEN
    RAISE EXCEPTION 'This restaurant is not currently available'
      USING ERRCODE = '42501';
  END IF;

  SELECT count(*), count(DISTINCT requested.menu_item_id)
  INTO v_input_count, v_valid_count
  FROM jsonb_to_recordset(p_items) AS requested(menu_item_id uuid, quantity integer);
  IF v_input_count <> v_valid_count OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS requested(menu_item_id uuid, quantity integer)
    WHERE requested.menu_item_id IS NULL
       OR requested.quantity IS NULL
       OR requested.quantity NOT BETWEEN 1 AND 99
  ) THEN
    RAISE EXCEPTION 'Order items must be unique and quantities must be between 1 and 99'
      USING ERRCODE = '22023';
  END IF;

  -- Keep menu price and availability stable through validation and snapshot insertion.
  PERFORM menu_item.id
  FROM jsonb_to_recordset(p_items) AS requested(menu_item_id uuid, quantity integer)
  JOIN public.restaurant_menu_items AS menu_item
    ON menu_item.id = requested.menu_item_id
   AND menu_item.provider_id = p_provider_id
  ORDER BY menu_item.id
  FOR UPDATE OF menu_item;

  SELECT
    count(*),
    count(DISTINCT menu_item.currency_id),
    (array_agg(menu_item.currency_id))[1],
    min(currency.code),
    sum(menu_item.price * requested.quantity)
  INTO v_valid_count, v_currency_count, v_currency_id, v_currency_code, v_total
  FROM jsonb_to_recordset(p_items) AS requested(menu_item_id uuid, quantity integer)
  JOIN public.restaurant_menu_items AS menu_item
    ON menu_item.id = requested.menu_item_id
   AND menu_item.provider_id = p_provider_id
  JOIN public.currencies AS currency
    ON currency.id = menu_item.currency_id
  WHERE menu_item.publication_status = 'published'
    AND menu_item.availability_status = 'available'
    AND menu_item.pricing_type = 'fixed'
    AND menu_item.price IS NOT NULL;

  IF v_valid_count <> v_input_count OR v_currency_count <> 1 THEN
    RAISE EXCEPTION 'Every item must be available, fixed-price, and use the same currency'
      USING ERRCODE = '22023';
  END IF;

  SELECT
    coalesce(
      nullif(btrim(profile.display_name), ''),
      nullif(btrim(concat_ws(' ', profile.first_name, profile.last_name)), ''),
      'Customer'
    ),
    profile.phone
  INTO v_customer_name, v_customer_phone
  FROM public.profiles AS profile
  WHERE profile.id = v_customer_id;

  SELECT profile.user_id, provider.professional_name
  INTO v_provider_user_id, v_restaurant_name
  FROM public.provider_profiles AS provider
  JOIN public.profiles AS profile ON profile.id = provider.profile_id
  WHERE provider.id = p_provider_id;

  IF v_provider_user_id IS NULL OR v_provider_user_id = v_user_id THEN
    RAISE EXCEPTION 'This restaurant is not available for ordering'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.restaurant_orders (
    id,
    provider_id,
    restaurant_name,
    customer_id,
    status,
    customer_name,
    customer_phone,
    customer_note,
    currency_id,
    currency_code,
    total_amount
  )
  VALUES (
    v_order_id,
    p_provider_id,
    v_restaurant_name,
    v_customer_id,
    'received',
    v_customer_name,
    v_customer_phone,
    nullif(btrim(p_customer_note), ''),
    v_currency_id,
    v_currency_code,
    v_total
  );

  INSERT INTO public.restaurant_order_items (
    order_id,
    menu_item_id,
    item_name,
    item_description,
    unit_price,
    quantity,
    line_total
  )
  SELECT
    v_order_id,
    menu_item.id,
    menu_item.name,
    menu_item.description,
    menu_item.price,
    requested.quantity,
    menu_item.price * requested.quantity
  FROM jsonb_to_recordset(p_items) AS requested(menu_item_id uuid, quantity integer)
  JOIN public.restaurant_menu_items AS menu_item
    ON menu_item.id = requested.menu_item_id
   AND menu_item.provider_id = p_provider_id;

  INSERT INTO public.restaurant_order_status_history (
    order_id,
    actor_user_id,
    previous_status,
    next_status
  )
  VALUES (v_order_id, v_user_id, NULL, 'received');

  INSERT INTO public.notifications (
    user_id,
    type,
    title,
    message,
    related_entity_type,
    related_entity_id,
    dedupe_key
  )
  VALUES (
    v_provider_user_id,
    'restaurant_order_update',
    'New restaurant order / Nouvelle commande',
    'A customer placed an order. / Un client a passé une commande.',
    'restaurant_order',
    v_order_id,
    'restaurant-order:received:' || v_order_id::text
  );

  RETURN v_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_restaurant_order_status(
  p_order_id uuid,
  p_next_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor_profile_id uuid := private.current_profile_id();
  v_order public.restaurant_orders%ROWTYPE;
  v_customer_user_id uuid;
  v_transition_allowed boolean := false;
BEGIN
  IF v_user_id IS NULL OR v_actor_profile_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to update an order'
      USING ERRCODE = '42501';
  END IF;
  IF p_next_status NOT IN ('accepted', 'rejected', 'preparing', 'ready', 'completed') THEN
    RAISE EXCEPTION 'Invalid restaurant order status'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_order
  FROM public.restaurant_orders
  WHERE id = p_order_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Restaurant order not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT private.owns_provider(v_order.provider_id) THEN
    RAISE EXCEPTION 'Only this restaurant can update the order'
      USING ERRCODE = '42501';
  END IF;

  v_transition_allowed :=
    (v_order.status = 'received' AND p_next_status IN ('accepted', 'rejected'))
    OR (v_order.status = 'accepted' AND p_next_status = 'preparing')
    OR (v_order.status = 'preparing' AND p_next_status = 'ready')
    OR (v_order.status = 'ready' AND p_next_status = 'completed');
  IF NOT v_transition_allowed THEN
    RAISE EXCEPTION 'Invalid restaurant order status transition'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.restaurant_orders
  SET status = p_next_status, updated_at = now()
  WHERE id = v_order.id;

  INSERT INTO public.restaurant_order_status_history (
    order_id,
    actor_user_id,
    previous_status,
    next_status
  )
  VALUES (v_order.id, v_user_id, v_order.status, p_next_status);

  SELECT profile.user_id
  INTO v_customer_user_id
  FROM public.profiles AS profile
  WHERE profile.id = v_order.customer_id;

  INSERT INTO public.notifications (
    user_id,
    type,
    title,
    message,
    related_entity_type,
    related_entity_id,
    dedupe_key
  )
  VALUES (
    v_customer_user_id,
    'restaurant_order_update',
    'Restaurant order update / Mise à jour de la commande',
    'Your restaurant order status has changed. / Le statut de votre commande restaurant a changé.',
    'restaurant_order',
    v_order.id,
    'restaurant-order:' || p_next_status || ':' || v_order.id::text
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_restaurant_order(uuid, jsonb, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_restaurant_order(uuid, jsonb, text)
  TO authenticated;

REVOKE ALL ON FUNCTION public.update_restaurant_order_status(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_restaurant_order_status(uuid, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_restaurant_sales_summary(p_provider_id uuid)
RETURNS TABLE(currency_code text, completed_orders bigint, gross_sales numeric)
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
         AND storefront.provider_type = 'restaurant'
     ) THEN
    RAISE EXCEPTION 'Provider ownership is required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT order_row.currency_code, count(*)::bigint, sum(order_row.total_amount)::numeric
  FROM public.restaurant_orders AS order_row
  WHERE order_row.provider_id = p_provider_id
    AND order_row.status = 'completed'
  GROUP BY order_row.currency_code
  ORDER BY order_row.currency_code;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_my_restaurant_sales_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_restaurant_sales_summary(uuid) TO authenticated;
