-- Atomic, idempotent event-to-activity reconciliation.
-- Only callable with the server-side service role; no client access.
create or replace function public.crm_record_shopify_activity(
  p_webhook_id text, p_user_id uuid, p_activity_type text, p_summary text, p_metadata jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_event public.crm_shopify_events%rowtype; v_activity_id uuid;
begin
  select * into v_event from public.crm_shopify_events where webhook_id = p_webhook_id for update;
  if not found then raise exception 'Unknown Shopify event'; end if;
  if v_event.activity_id is not null then return v_event.activity_id; end if;
  if p_activity_type not in ('shopify_order_paid','shopify_order_cancelled','shopify_refund_created') then
    raise exception 'Unsupported Shopify event type';
  end if;
  insert into public.crm_activities(user_id,actor_id,activity_type,summary,metadata)
  values (p_user_id,null,p_activity_type,p_summary,p_metadata || jsonb_build_object('source','shopify','webhook_id',p_webhook_id))
  returning id into v_activity_id;
  update public.crm_shopify_events set activity_id=v_activity_id,matched_user_id=p_user_id
  where webhook_id=p_webhook_id;
  return v_activity_id;
end $$;
revoke all on function public.crm_record_shopify_activity(text,uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.crm_record_shopify_activity(text,uuid,text,text,jsonb) to service_role;
