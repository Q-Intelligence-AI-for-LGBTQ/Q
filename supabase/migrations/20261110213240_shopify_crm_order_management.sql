-- Server-only intent journal. Partial uniqueness serializes monetary changes per order,
-- even when different agents submit different request IDs concurrently.
create table public.crm_shopify_operations (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('draft_create','invoice_send','cancel','refund')),
  resource_key text not null,
  fingerprint text not null,
  state text not null check (state in ('pending','submitted','succeeded','failed','unknown','review')),
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index crm_shopify_operations_resource_lock
  on public.crm_shopify_operations(resource_key)
  where state in ('pending','submitted','unknown','review');
create index crm_shopify_operations_customer_history
  on public.crm_shopify_operations(user_id, created_at desc);
create index crm_shopify_operations_actor on public.crm_shopify_operations(actor_id);
alter table public.crm_shopify_operations enable row level security;
revoke all on public.crm_shopify_operations from public, anon, authenticated;
grant select, insert, update on public.crm_shopify_operations to service_role;

-- Atomically save the confirmed result and its Customer 360 activity. Invoice URLs
-- stay in the private intent journal, never in the general activity metadata.
create or replace function public.crm_finish_shopify_operation(
  p_id uuid, p_state text, p_result jsonb, p_summary text
) returns void language plpgsql security invoker set search_path = '' as $$
declare v_operation public.crm_shopify_operations%rowtype;
begin
  if p_state not in ('submitted','succeeded','failed','unknown','review') then
    raise exception 'Invalid merchandise operation state';
  end if;
  select * into v_operation from public.crm_shopify_operations where id = p_id for update;
  if not found then raise exception 'Unknown merchandise operation'; end if;
  if v_operation.state = p_state then return; end if;
  if v_operation.state not in ('pending','submitted') then
    raise exception 'Operation requires administrative reconciliation';
  end if;
  update public.crm_shopify_operations set state = p_state, result = p_result, updated_at = now() where id = p_id;
  insert into public.crm_activities(user_id,actor_id,activity_type,summary,metadata)
  values (v_operation.user_id,v_operation.actor_id,'shopify_crm_' || v_operation.action,left(p_summary,240),
    jsonb_build_object('source','shopify','operation_id',p_id,'action',v_operation.action,'state',p_state,
      'order_id',p_result->>'orderId','draft_id',p_result->'draft'->>'id',
      'refund_id',p_result->>'refundId','amount',p_result->>'amount','currency',p_result->>'currency'));
end $$;
revoke all on function public.crm_finish_shopify_operation(uuid,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.crm_finish_shopify_operation(uuid,text,jsonb,text) to service_role;
