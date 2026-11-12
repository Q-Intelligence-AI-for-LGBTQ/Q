create table public.it_hub_webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 3 and 100),
  read_hash text not null check (read_hash ~ '^[a-f0-9]{64}$'),
  write_hash text not null check (write_hash ~ '^[a-f0-9]{64}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

alter table public.it_hub_webhook_endpoints enable row level security;
alter table public.it_hub_webhook_endpoints force row level security;
revoke all on public.it_hub_webhook_endpoints from public, anon, authenticated;
grant select, insert, update on public.it_hub_webhook_endpoints to service_role;

alter table public.it_hub_events
  add column webhook_endpoint_id uuid references public.it_hub_webhook_endpoints(id),
  add column webhook_event_id text;

create unique index it_hub_events_webhook_delivery_idx
  on public.it_hub_events (webhook_endpoint_id, webhook_event_id)
  where webhook_endpoint_id is not null;

-- Authorise and record the delivery together. The shared lock serialises the
-- write with token rotation or disabling the endpoint.
create function public.receive_it_hub_webhook(
  p_endpoint_id uuid, p_token_hash text, p_event_id text, p_event_type text, p_data jsonb
) returns boolean language plpgsql set search_path = '' as $$
declare
  endpoint_name text;
begin
  select name into endpoint_name from public.it_hub_webhook_endpoints
    where id = p_endpoint_id and active and write_hash = p_token_hash
    for share;
  if not found then return null; end if;

  insert into public.it_hub_events(type, payload, webhook_endpoint_id, webhook_event_id)
    values (
      'webhook: ' || p_event_type,
      jsonb_build_object('integration', endpoint_name, 'id', p_event_id, 'type', p_event_type, 'data', p_data),
      p_endpoint_id, p_event_id
    )
    on conflict (webhook_endpoint_id, webhook_event_id) where webhook_endpoint_id is not null do nothing;
  return found;
end;
$$;

revoke all on function public.receive_it_hub_webhook(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.receive_it_hub_webhook(uuid, text, text, text, jsonb) to service_role;
