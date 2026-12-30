-- Grant EXECUTE on public.is_admin (all overloads) to authenticated users so
-- RLS policies on public.profiles do not fail with 42501: permission denied for function is_admin.
-- Safe and idempotent to run in Supabase SQL Editor.

DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT
      n.nspname AS schema_name,
      p.proname AS func_name,
      pg_get_function_identity_arguments(p.oid) AS arg_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'is_admin'
  LOOP
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION %I.%I(%s) TO authenticated',
      fn.schema_name,
      fn.func_name,
      fn.arg_sig
    );
    RAISE NOTICE 'Granted EXECUTE on %.%(%) to authenticated', fn.schema_name, fn.func_name, fn.arg_sig;
  END LOOP;
END;
$$;
