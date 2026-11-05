create table if not exists public.customer_access_bans (
  id uuid primary key default gen_random_uuid(),
  email_hash text not null,
  ip_hash text,
  user_id uuid,
  reason text not null default '',
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists customer_access_bans_email_active_idx on public.customer_access_bans(email_hash) where revoked_at is null;
create index if not exists customer_access_bans_ip_active_idx on public.customer_access_bans(ip_hash) where revoked_at is null and ip_hash is not null;
alter table public.customer_access_bans enable row level security;
revoke all on public.customer_access_bans from anon, authenticated;

create table if not exists public.customer_access_signals (
  user_id uuid primary key,
  email_hash text not null,
  ip_hash text,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists customer_access_signals_email_idx on public.customer_access_signals(email_hash);
create index if not exists customer_access_signals_ip_idx on public.customer_access_signals(ip_hash) where ip_hash is not null;
alter table public.customer_access_signals enable row level security;
revoke all on public.customer_access_signals from anon, authenticated;
