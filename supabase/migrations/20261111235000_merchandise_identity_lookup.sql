-- Restrict customer identity resolution to an indexed email lookup.
-- Only the backend service role may invoke this SECURITY DEFINER function.
create index if not exists crm_auth_users_normalized_email_idx
  on auth.users ((lower(btrim(email)))) where email is not null;

create or replace function public.crm_merchandise_identity_matches(p_email text)
returns table(id uuid)
language sql stable security definer
set search_path = ''
as $$
  select u.id from auth.users as u
  where lower(btrim(u.email)) = lower(btrim(p_email))
    and nullif(btrim(p_email), '') is not null
  limit 2;
$$;
revoke all on function public.crm_merchandise_identity_matches(text) from public, anon, authenticated;
grant execute on function public.crm_merchandise_identity_matches(text) to service_role;
