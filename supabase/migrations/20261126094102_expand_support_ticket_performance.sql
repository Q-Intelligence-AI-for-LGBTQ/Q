create index if not exists contact_requests_history_email_idx on public.contact_requests (lower(email), created_at desc)
  where user_id is null;
create index if not exists contact_requests_created_at_idx on public.contact_requests (created_at);
create index if not exists support_events_transition_date_idx on public.support_events (created_at, request_id)
  where action in ('status', 'reply', 'assignment');

create or replace function public.support_contact_history(p_request_id uuid, p_offset integer, p_include_crm boolean)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with requester as (
    select t.*, c.id as matched_contact
    from public.contact_requests t
    left join public.crm_email_contacts c on c.email = lower(t.email)
      and (c.user_id is null or c.user_id = t.user_id)
    where t.id = p_request_id
  ), related_tickets as (
    select t.id, t.created_at, t.subject, t.message, t.status
    from requester r
    join public.contact_requests t on t.user_id = r.user_id
      or (t.user_id is null and lower(t.email) = lower(r.email))
    where t.id <> r.id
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

revoke all on function public.support_contact_history(uuid, integer, boolean) from public, anon, authenticated;
grant execute on function public.support_contact_history(uuid, integer, boolean) to service_role;

create or replace function public.support_ticket_performance(p_period text, p_date date)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with bounds as (
    select date_trunc(p_period, p_date::timestamp) as first_day,
      date_trunc(p_period, p_date::timestamp) + case p_period when 'day' then interval '1 day'
        when 'week' then interval '1 week' when 'month' then interval '1 month' end as next_day
  ), period as (
    select *, first_day at time zone 'Europe/London' as starts,
      next_day at time zone 'Europe/London' as ends from bounds
  ), received as (
    select t.* from public.contact_requests t cross join period p
    where t.created_at >= p.starts and t.created_at < p.ends
  ), responses as (
    select extract(epoch from (least(portal.first_at, email.first_at) - t.created_at))/60 as minutes
    from received t cross join period p
    cross join lateral (
      select min(created_at) as first_at from public.support_messages
      where request_id = t.id and author_kind = 'staff' and not internal
        and created_at >= t.created_at and created_at < p.ends
    ) portal
    cross join lateral (
      select min(created_at) as first_at from public.crm_communications
      where contact_request_id = t.id and channel = 'email' and direction = 'outbound'
        and external_source = 'microsoft365_office' and status = 'sent'
        and created_at >= t.created_at and created_at < p.ends
    ) email
    where least(portal.first_at, email.first_at) is not null
  ), period_status as (
    select e.*, t.created_at as received_at,
      coalesce(previous.status, 'new') in ('resolved','closed') as was_complete,
      e.status in ('resolved','closed') as is_complete
    from public.support_events e
    join public.contact_requests t on t.id = e.request_id
    cross join period p
    left join lateral (
      select prior.status from public.support_events prior
      where prior.request_id = e.request_id
        and (prior.created_at, prior.id) < (e.created_at, e.id)
      order by prior.created_at desc, prior.id desc limit 1
    ) previous on true
    where e.action in ('status', 'reply', 'assignment') and e.created_at >= p.starts and e.created_at < p.ends
  ), completed as (
    select *, extract(epoch from (created_at - received_at))/60 as minutes
    from period_status where is_complete and not was_complete
  ), reopened as (
    select * from period_status where was_complete and not is_complete
  ), queue as (
    select * from public.contact_requests
    where archived_at is null and status not in ('resolved','closed')
  ), days as (
    select generate_series(first_day, next_day - interval '1 day', interval '1 day')::date as day
    from period
  ), intake_breakdown as (
    select 'Topic' as dimension, category as label, count(*) as total from received group by category
    union all
    select 'Channel', case when email_message_id is null then 'Support form' else 'Email' end,
      count(*) from received group by 2
    union all
    select 'Open status', status, count(*) from queue group by status
    union all
    select 'Open priority', priority, count(*) from queue group by priority
  )
  select public.support_ticket_analytics(p_period, p_date) || jsonb_build_object(
    'performance', jsonb_build_object(
      'received', (select count(*) from received),
      'responded', (select count(*) from responses),
      'completed', (select count(*) from completed),
      'reopened', (select count(*) from reopened),
      'medianResponseMinutes', (select percentile_cont(0.5) within group (order by minutes) from responses),
      'p90ResponseMinutes', (select percentile_cont(0.9) within group (order by minutes) from responses),
      'medianCompletionMinutes', (select percentile_cont(0.5) within group (order by minutes) from completed),
      'p90CompletionMinutes', (select percentile_cont(0.9) within group (order by minutes) from completed)
    ),
    'queue', (select jsonb_build_object(
      'open', count(*),
      'overdue', count(*) filter (where due_at < now()),
      'withoutDueDate', count(*) filter (where due_at is null),
      'olderThanSevenDays', count(*) filter (where created_at < now() - interval '168 hours')
    ) from queue),
    'daily', (select jsonb_agg(jsonb_build_object(
      'day', day,
      'received', (select count(*) from received where (created_at at time zone 'Europe/London')::date = day),
      'completed', (select count(*) from completed where (created_at at time zone 'Europe/London')::date = day),
      'reopened', (select count(*) from reopened where (created_at at time zone 'Europe/London')::date = day)
    ) order by day) from days),
    'breakdown', coalesce((select jsonb_agg(to_jsonb(b) order by dimension, total desc, label)
      from intake_breakdown b), '[]'::jsonb),
    'completionsByAgent', coalesce((select jsonb_agg(to_jsonb(a)) from (
      select c.actor_id as id, p.role, p.preferred_name, count(*) as completed
      from completed c left join public.profiles p on p.id = c.actor_id
      where p.role in ('staff', 'social_media_manager', 'partner_admin')
      group by c.actor_id, p.role, p.preferred_name
    ) a), '[]'::jsonb)
  );
$$;

revoke all on function public.support_ticket_performance(text, date) from public, anon, authenticated;
grant execute on function public.support_ticket_performance(text, date) to service_role;
