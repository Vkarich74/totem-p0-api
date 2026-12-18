DO $exec39$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.auth_users'::regclass AND conname='auth_users_exec39_staff_binding') OR
     (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.auth_users'::regclass AND conname='auth_users_role_check')
        IS DISTINCT FROM 'CHECK ((role = ANY (ARRAY[''salon_admin''::text, ''master''::text, ''admin''::text])))' THEN
    RAISE EXCEPTION 'EXEC39_AUTH_ROLE_PREIMAGE_MISMATCH';
  END IF;
END
$exec39$;
ALTER TABLE public.auth_users DROP CONSTRAINT auth_users_role_check,
  ADD CONSTRAINT auth_users_role_check CHECK (role IN ('salon_admin','master','admin','salon_staff')),
  ADD CONSTRAINT auth_users_exec39_staff_binding CHECK (role <> 'salon_staff' OR
    (salon_slug IS NULL AND master_slug IS NULL AND salon_id IS NULL AND master_id IS NULL));

CREATE TABLE public.us_exec39_staff_access (
  salon_id integer NOT NULL REFERENCES public.salons(id),
  staff_id integer NOT NULL REFERENCES public.auth_users(id),
  active boolean NOT NULL,
  generation integer NOT NULL CHECK (generation > 0),
  PRIMARY KEY(salon_id,staff_id)
);
CREATE UNIQUE INDEX us_exec39_one_active_salon ON public.us_exec39_staff_access (staff_id) WHERE active;
CREATE TABLE public.us_exec39_staff_work (
  salon_id integer NOT NULL,
  resource_key text NOT NULL,
  staff_id integer NOT NULL,
  generation integer NOT NULL CHECK(generation > 0),
  active boolean NOT NULL,
  booking_id integer REFERENCES public.bookings(id),
  starts_at timestamptz,
  ends_at timestamptz,
  PRIMARY KEY (salon_id,resource_key),
  FOREIGN KEY (salon_id,staff_id) REFERENCES public.us_exec39_staff_access(salon_id,staff_id),
  CHECK ((booking_id IS NOT NULL AND starts_at IS NULL AND ends_at IS NULL AND resource_key='b:'||booking_id::text)
    OR (booking_id IS NULL AND starts_at IS NOT NULL AND ends_at IS NOT NULL AND starts_at<ends_at
        AND resource_key ~ '^s:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))
);
CREATE TABLE public.us_exec39_command_receipts (
  salon_id integer NOT NULL REFERENCES public.salons(id),
  command_id uuid NOT NULL,
  owner_id integer NOT NULL REFERENCES public.auth_users(id),
  fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL,
  audit_event_id bigint REFERENCES public.audit_events(id),
  PRIMARY KEY (salon_id,command_id)
);
