create function public.support_ticket_analytics(p_period text, p_date date)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with period as (
    select date_trunc(p_period, p_date::timestamp) as starts_at,
      case p_period when 'day' then interval '1 day'
        when 'week' then interval '1 week' when 'month' then interval '1 month' end as duration
  ), replies as not materialized (
    -- Portal replies are published in the conversation even when the separate email alert fails.
    select request_id, author_id as agent_id, created_at
    from public.support_messages
    where author_kind = 'staff' and not internal
    union all
    select contact_request_id, actor_id, created_at
    from public.crm_communications
    where contact_request_id is not null and external_source = 'microsoft365_office'
      and channel = 'email' and direction = 'outbound' and status = 'sent'
  ), activity as (
    select agent_id, count(distinct request_id) as tickets, count(*) as replies
    from replies cross join period
    where created_at >= (starts_at at time zone 'Europe/London')
      and created_at < ((starts_at + duration) at time zone 'Europe/London')
    group by agent_id
  ), backlog as (
    select t.assigned_to,
      not exists (select 1 from replies r where r.request_id = t.id)
      and not exists (
        select 1 from public.support_events e
        where e.request_id = t.id and (
          e.action in ('note', 'archive', 'restore', 'due', 'priority')
          or (e.action = 'status' and e.actor_id is not null and e.actor_id is distinct from t.user_id)
        )
      ) as untouched,
      t.assigned_to is not null and not exists (
        select 1 from replies r where r.request_id = t.id and r.agent_id = t.assigned_to
      ) as assigned_unanswered
    from public.contact_requests t
    where t.archived_at is null and t.status not in ('resolved', 'closed')
  ), pending as (
    select assigned_to, count(*) as tickets
    from backlog where assigned_unanswered group by assigned_to
  ), agents as (
    select id from public.profiles
    where role = 'partner_admin'
      or (role in ('staff', 'social_media_manager') and
        (coalesce(cardinality(staff_permissions), 0) = 0 or 'support.read' = any(staff_permissions)))
    union select agent_id from activity
    union select assigned_to from pending
  )
  select jsonb_build_object(
    'fromDate', starts_at::date,
    'throughDate', (starts_at + duration)::date - 1,
    'backlog', (select jsonb_build_object(
      'untouched', count(*) filter (where untouched),
      'unassigned', count(*) filter (where assigned_to is null),
      'assignedUnanswered', count(*) filter (where assigned_unanswered)
    ) from backlog),
    'agents', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', agents.id, 'role', p.role, 'preferred_name', p.preferred_name,
      'tickets', coalesce(a.tickets, 0), 'replies', coalesce(a.replies, 0),
      'assignedUnanswered', coalesce(b.tickets, 0)
    ) order by a.tickets desc nulls last, a.replies desc nulls last, agents.id), '[]'::jsonb)
    from agents
    left join public.profiles p on p.id = agents.id
    left join activity a on a.agent_id is not distinct from agents.id
    left join pending b on b.assigned_to = agents.id)
  )
  from period;
$$;

revoke all on function public.support_ticket_analytics(text, date) from public, anon, authenticated;
grant execute on function public.support_ticket_analytics(text, date) to service_role;

create index support_messages_staff_reply_date_idx on public.support_messages(created_at)
  where author_kind = 'staff' and not internal;

create index crm_communications_ticket_reply_date_idx on public.crm_communications(created_at)
  where contact_request_id is not null and external_source = 'microsoft365_office'
    and channel = 'email' and direction = 'outbound' and status = 'sent';
