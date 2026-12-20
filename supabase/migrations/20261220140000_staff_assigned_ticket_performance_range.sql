create or replace function public.support_ticket_assigned_performance_range(
  p_from_date date,
  p_through_date date,
  p_staff_id uuid
)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if p_from_date is null or p_through_date is null or p_staff_id is null
    or p_through_date < p_from_date
    or p_through_date - p_from_date > 399 then
    raise exception 'Choose a valid date range and staff member.';
  end if;

  return (
    with bounds as (
      select p_from_date as first_day, p_through_date as last_day,
        p_from_date::timestamp at time zone 'Europe/London' as starts,
        (p_through_date + 1)::timestamp at time zone 'Europe/London' as ends
    ), assigned_tickets as (
      select distinct request_id
      from public.support_events
      cross join bounds b
      where action = 'assignment' and assigned_to = p_staff_id
        and created_at >= b.starts and created_at < b.ends
    ), ticket_rows as (
      select t.* from public.contact_requests t
      join assigned_tickets a on a.request_id = t.id
    ), received as (
      select t.* from ticket_rows t cross join bounds b
      where t.created_at >= b.starts and t.created_at < b.ends
    ), responses as (
      select extract(epoch from (least(portal.first_at, email.first_at) - t.created_at))/60 as minutes
      from received t cross join bounds b
      cross join lateral (
        select min(created_at) as first_at from public.support_messages
        where request_id = t.id and author_kind = 'staff' and not internal
          and created_at >= t.created_at and created_at < b.ends
      ) portal
      cross join lateral (
        select min(created_at) as first_at from public.crm_communications
        where contact_request_id = t.id and channel = 'email' and direction = 'outbound'
          and external_source = 'microsoft365_office' and status = 'sent'
          and created_at >= t.created_at and created_at < b.ends
      ) email
      where least(portal.first_at, email.first_at) is not null
    ), period_status as (
      select e.*, t.created_at as received_at,
        coalesce(previous.status, 'new') in ('resolved','closed') as was_complete,
        e.status in ('resolved','closed') as is_complete
      from public.support_events e
      join ticket_rows t on t.id = e.request_id
      cross join bounds b
      left join lateral (
        select prior.status from public.support_events prior
        where prior.request_id = e.request_id
          and (prior.created_at, prior.id) < (e.created_at, e.id)
        order by prior.created_at desc, prior.id desc limit 1
      ) previous on true
      where e.action in ('status', 'reply', 'assignment')
        and e.created_at >= b.starts and e.created_at < b.ends
    ), completed as (
      select *, extract(epoch from (created_at - received_at))/60 as minutes
      from period_status where is_complete and not was_complete
    ), reopened as (
      select * from period_status where was_complete and not is_complete
    ), replies as (
      select m.request_id, m.author_id as agent_id, m.created_at
      from public.support_messages m
      join assigned_tickets a on a.request_id = m.request_id
      where m.author_kind = 'staff' and not m.internal and m.author_id = p_staff_id
      union all
      select c.contact_request_id, c.actor_id, c.created_at
      from public.crm_communications c
      join assigned_tickets a on a.request_id = c.contact_request_id
      where c.contact_request_id is not null and c.actor_id = p_staff_id
        and c.external_source = 'microsoft365_office'
        and c.channel = 'email' and c.direction = 'outbound' and c.status = 'sent'
    ), agent_activity as (
      select r.agent_id, count(distinct r.request_id) as tickets, count(*) as replies
      from replies r cross join bounds b
      where r.created_at >= b.starts and r.created_at < b.ends
      group by r.agent_id
    ), agent_completions as (
      select actor_id as agent_id, count(*) as completed
      from completed where actor_id = p_staff_id
      group by actor_id
    ), days as (
      select generate_series(first_day, last_day, interval '1 day')::date as day
      from bounds
    ), intake_breakdown as (
      select 'Topic' as dimension, category as label, count(*) as total from received group by category
      union all
      select 'Channel', case when email_message_id is null then 'Support form' else 'Email' end,
        count(*) from received group by 2
    )
    select jsonb_build_object(
      'fromDate', (select first_day from bounds),
      'throughDate', (select last_day from bounds),
      'performance', jsonb_build_object(
        'assigned', (select count(*) from assigned_tickets),
        'received', (select count(*) from received),
        'responded', (select count(*) from responses),
        'completed', (select count(*) from completed),
        'reopened', (select count(*) from reopened),
        'medianResponseMinutes', (select percentile_cont(0.5) within group (order by minutes) from responses),
        'p90ResponseMinutes', (select percentile_cont(0.9) within group (order by minutes) from responses),
        'medianCompletionMinutes', (select percentile_cont(0.5) within group (order by minutes) from completed),
        'p90CompletionMinutes', (select percentile_cont(0.9) within group (order by minutes) from completed)
      ),
      'agents', jsonb_build_array(jsonb_build_object(
        'id', p_staff_id,
        'role', (select role from public.profiles where id = p_staff_id),
        'preferred_name', (select preferred_name from public.profiles where id = p_staff_id),
        'tickets', coalesce((select tickets from agent_activity where agent_id = p_staff_id), 0),
        'replies', coalesce((select replies from agent_activity where agent_id = p_staff_id), 0),
        'completed', coalesce((select completed from agent_completions where agent_id = p_staff_id), 0)
      )),
      'daily', coalesce((select jsonb_agg(jsonb_build_object(
        'day', day,
        'received', (select count(*) from received where (created_at at time zone 'Europe/London')::date = day),
        'completed', (select count(*) from completed where (created_at at time zone 'Europe/London')::date = day),
        'reopened', (select count(*) from reopened where (created_at at time zone 'Europe/London')::date = day)
      ) order by day) from days), '[]'::jsonb),
      'breakdown', coalesce((select jsonb_agg(to_jsonb(b) order by dimension, total desc, label)
        from intake_breakdown b), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.support_ticket_assigned_performance_range(date, date, uuid) from public, anon, authenticated;
grant execute on function public.support_ticket_assigned_performance_range(date, date, uuid) to service_role;
