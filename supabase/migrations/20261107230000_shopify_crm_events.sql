-- Shopify deliveries, retained even if no verified Q customer matches.
create table if not exists public.crm_shopify_events (
  webhook_id text primary key,
  topic text not null,
  order_id text not null,
  customer_email text,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  matched_user_id uuid references auth.users(id) on delete set null,
  activity_id uuid unique references public.crm_activities(id) on delete set null,
  received_at timestamptz not null default now()
);
create index if not exists crm_shopify_events_order_idx on public.crm_shopify_events(order_id);
create index if not exists crm_shopify_events_unmatched_idx on public.crm_shopify_events(received_at) where activity_id is null;
alter table public.crm_shopify_events enable row level security;
revoke all on public.crm_shopify_events from anon, authenticated;
-- Service-role access only; webhook contents can contain customer identifiers.
