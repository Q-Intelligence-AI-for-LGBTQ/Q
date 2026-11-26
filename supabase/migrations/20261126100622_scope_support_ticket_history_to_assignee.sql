create or replace function public.support_assigned_contact_history(p_request_id uuid, p_offset integer, p_include_crm boolean, p_assignee uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with requester as (
    select t.*, c.id as matched_contact
    from public.contact_requests t
    left join public.crm_email_contacts c on c.email = lower(t.email)
      and (c.user_id is null or c.user_id = t.user_id)
    where t.id = p_request_id and (p_assignee is null or t.assigned_to = p_assignee)
  ), related_tickets as (
    select t.id, t.created_at, t.subject, t.message, t.status
    from requester r
    join public.contact_requests t on t.user_id = r.user_id
      or (t.user_id is null and lower(t.email) = lower(r.email))
    where t.id <> r.id and (p_assignee is null or t.assigned_to = p_assignee)
  ), related as (
    select t.id, t.created_at, t.subject, t.message as body, t.status, t.id as ticket_id,
      'ticket'::text as kind, null::text as direction
    from related_tickets t
    union all
    select m.id, m.created_at, m.subject, m.body, m.status, m.contact_request_id,
      m.channel, m.direction
    from requester r
    join public.crm_communications m on m.user_id = r.user_id
      or (m.user_id is null and m.email_contact_id = coalesce(r.email_contact_id, r.matched_contact))
      or (m.user_id is null and m.contact_request_id in (select id from related_tickets))
    where m.contact_request_id is distinct from r.id
      and (p_include_crm or m.contact_request_id is not null)
      and m.status <> 'draft'
      and (p_assignee is null or m.contact_request_id is null
        or m.contact_request_id in (select id from related_tickets))
      and not exists (
        select 1 from public.contact_requests linked
        where linked.id = m.contact_request_id and linked.user_id is not null
          and linked.user_id is distinct from r.user_id
      )
      and not exists (
        select 1 from public.contact_requests linked
        where linked.id = m.contact_request_id and linked.email_key = m.external_id
          and m.direction = 'inbound' and m.external_source = 'microsoft365_office'
      )
  ), page as (
    select * from related order by created_at desc, kind, id limit 21 offset greatest(p_offset, 0)
  )
  select jsonb_build_object(
    'entries', coalesce((select jsonb_agg(to_jsonb(entry) order by created_at desc, kind, id)
      from (select * from page order by created_at desc, kind, id limit 20) entry), '[]'::jsonb),
    'hasMore', (select count(*) > 20 from page)
  );
$$;

revoke all on function public.support_assigned_contact_history(uuid, integer, boolean, uuid) from public, anon, authenticated;
grant execute on function public.support_assigned_contact_history(uuid, integer, boolean, uuid) to service_role;

