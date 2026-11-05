-- This zero-argument helper is invoked by the ensure_rls DDL event trigger.
-- It is an internal schema-maintenance utility, not an application RPC.
-- Keep existing trusted grants (for example, service_role) unchanged.
do $$
begin
  -- Some installations have not created this legacy event-trigger helper.
  -- Keep a clean database migration run valid while restricting it wherever it exists.
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from authenticated, anon, public';
  end if;
end;
$$;
