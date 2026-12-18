DO $exec39$
BEGIN
 IF EXISTS(SELECT 1 FROM public.auth_users WHERE role='salon_staff')
 OR EXISTS(SELECT 1 FROM public.us_exec39_staff_access)
 OR EXISTS(SELECT 1 FROM public.us_exec39_staff_work)
 OR EXISTS(SELECT 1 FROM public.us_exec39_command_receipts) THEN
   RAISE EXCEPTION 'EXEC39_ROLLBACK_REQUIRES_EMPTY_SCOPE_KEEP_HISTORY';
 END IF;
END
$exec39$;
DROP TABLE public.us_exec39_command_receipts;
DROP TABLE public.us_exec39_staff_work;
DROP TABLE public.us_exec39_staff_access;
ALTER TABLE public.auth_users DROP CONSTRAINT auth_users_exec39_staff_binding,
  DROP CONSTRAINT auth_users_role_check,
  ADD CONSTRAINT auth_users_role_check CHECK ((role = ANY (ARRAY['salon_admin'::text, 'master'::text, 'admin'::text])));
