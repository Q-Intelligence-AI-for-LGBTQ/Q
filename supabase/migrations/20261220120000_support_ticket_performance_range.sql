create or replace function public.support_ticket_performance_range(p_from_date date, p_through_date date)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if p_from_date is null or p_through_date is null
    or p_through_date < p_from_date
    or p_through_date - p_from_date > 399 then
    raise exception 'Choose a valid date range of up to 400 days.';
  end if;

  return (
    with bounds as (
      select p_from_date as first_day, p_through_date as last_day,
        p_from_date::timestamp at time zone 'Europe/London' as starts,
        (p_through_date + 1)::timestamp at time zone 'Europe/London' as ends
    ), received as (
      select t.* from public.contact_requests t cross join bounds b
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
      join public.contact_requests t on t.id = e.request_id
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
      select request_id, author_id as agent_id, created_at
      from public.support_messages
      where author_kind = 'staff' and not internal
      union all
      select contact_request_id, actor_id, created_at
      from public.crm_communications
      where contact_request_id is not null and external_source = 'microsoft365_office'
        and channel = 'email' and direction = 'outbound' and status = 'sent'
    ), agent_activity as (
      select r.agent_id, count(distinct r.request_id) as tickets, count(*) as replies
      from replies r cross join bounds b
      where r.created_at >= b.starts and r.created_at < b.ends
      group by r.agent_id
    ), agent_completions as (
      select actor_id as agent_id, count(*) as completed
      from completed group by actor_id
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
        'received', (select count(*) from received),
        'responded', (select count(*) from responses),
        'completed', (select count(*) from completed),
        'reopened', (select count(*) from reopened),
        'medianResponseMinutes', (select percentile_cont(0.5) within group (order by minutes) from responses),
        'p90ResponseMinutes', (select percentile_cont(0.9) within group (order by minutes) from responses),
        'medianCompletionMinutes', (select percentile_cont(0.5) within group (order by minutes) from completed),
        'p90CompletionMinutes', (select percentile_cont(0.9) within group (order by minutes) from completed)
      ),
      'agents', coalesce((select jsonb_agg(jsonb_build_object(
        'id', agents.agent_id, 'role', p.role, 'preferred_name', p.preferred_name,
        'tickets', coalesce(a.tickets, 0), 'replies', coalesce(a.replies, 0),
        'completed', coalesce(c.completed, 0)
      ) order by a.tickets desc nulls last, a.replies desc nulls last, agents.agent_id)
      from (
        select agent_id from agent_activity
        union select agent_id from agent_completions
      ) agents
      left join public.profiles p on p.id = agents.agent_id
      left join agent_activity a on a.agent_id is not distinct from agents.agent_id
      left join agent_completions c on c.agent_id is not distinct from agents.agent_id
      where p.role in ('staff', 'social_media_manager', 'partner_admin')), '[]'::jsonb),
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

revoke all on function public.support_ticket_performance_range(date, date) from public, anon, authenticated;
grant execute on function public.support_ticket_performance_range(date, date) to service_role;
