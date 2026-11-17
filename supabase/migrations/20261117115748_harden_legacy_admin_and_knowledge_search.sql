-- Legacy compatibility helper: privileges come from the canonical server-owned
-- profile role, never from user-editable auth metadata. No current RLS policies
-- or application callers use this helper; retain it only for trusted services.
create or replace function public.is_admin_user(user_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles as profile
    where profile.id = user_id and profile.role = 'partner_admin'
  );
$$;

revoke all on function public.is_admin_user(uuid) from public, anon, authenticated;
grant execute on function public.is_admin_user(uuid) to service_role;
comment on function public.is_admin_user(uuid) is
  'Service-only legacy helper. Checks the canonical profiles.role; auth metadata cannot grant administrator access.';

-- The table and vector operator are already explicitly schema-qualified in the
-- existing function. Fix name resolution without changing its body or grants.
alter function public.match_vetted_knowledge(extensions.vector, double precision, integer)
  set search_path = '';

-- Auth signup invokes this through its existing trigger. It is not a client RPC.
revoke all on function public.handle_new_user_profile() from public, anon, authenticated;
