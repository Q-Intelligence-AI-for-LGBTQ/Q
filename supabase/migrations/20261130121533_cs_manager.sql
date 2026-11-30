alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('user','beta_tester','staff','partner_admin','social_media_manager','outreach','cs_manager'));

alter table public.support_events drop constraint support_events_action_check;
alter table public.support_events add constraint support_events_action_check
  check (action in ('created','reply','note','status','assignment','archive','restore','due','priority','escalation'));

create or replace function public.change_support_request(p_request_id uuid, p_actor_id uuid, p_staff boolean, p_action text,
  p_message_id uuid default null, p_body text default null, p_status text default null, p_assignee uuid default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  ticket public.contact_requests;
  previous public.support_messages;
  next_status text;
  next_assignee uuid;
  internal_note boolean;
begin
  select * into ticket from public.contact_requests where id = p_request_id for update;
  if ticket.id is null then raise exception 'SUPPORT_NOT_FOUND'; end if;
  if not p_staff and ticket.user_id is distinct from p_actor_id then raise exception 'SUPPORT_NOT_FOUND'; end if;
  if p_staff and p_action <> 'escalation' and ticket.assigned_to is distinct from p_actor_id
    and not exists (select 1 from public.profiles where id = p_actor_id and role in ('partner_admin', 'cs_manager'))
  then raise exception 'SUPPORT_NOT_FOUND'; end if;
  next_status := ticket.status;
  next_assignee := ticket.assigned_to;
  if p_action in ('reply','note') then
    internal_note := p_action = 'note';
    if internal_note and not p_staff then raise exception 'SUPPORT_FORBIDDEN'; end if;
    if p_message_id is null or p_body is null or char_length(btrim(p_body)) not between 1 and 5000 then raise exception 'SUPPORT_INVALID'; end if;
    select * into previous from public.support_messages where id = p_message_id;
    if previous.id is not null then
      if previous.request_id <> p_request_id or previous.author_id is distinct from p_actor_id or previous.body <> p_body or previous.internal <> internal_note or previous.author_kind <> (case when p_staff then 'staff' else 'user' end) then raise exception 'SUPPORT_CONFLICT'; end if;
      return to_jsonb(ticket);
    end if;
    if not internal_note then next_status := case when p_staff then 'waiting_for_user' else 'in_progress' end; end if;
    insert into public.support_messages(id,request_id,author_id,author_kind,internal,body)
    values(p_message_id,p_request_id,p_actor_id,case when p_staff then 'staff' else 'user' end,internal_note,p_body);
    if p_staff and not internal_note then insert into public.support_notifications(message_id) values(p_message_id); end if;
  elsif p_action = 'status' then
    if p_status not in ('new','in_progress','waiting_for_user','staff_to_action','resolved','closed') or p_status is null then raise exception 'SUPPORT_INVALID'; end if;
    if not p_staff and p_status not in ('closed','in_progress') then raise exception 'SUPPORT_FORBIDDEN'; end if;
    next_status := p_status;
    if p_staff and p_status is distinct from ticket.status then
      next_assignee := p_actor_id;
    end if;
  elsif p_action = 'escalation' and p_staff then
    -- Lock the ticket before checking ownership so concurrent reassignments cannot be overwritten.
    if not exists (
      select 1 from public.profiles where id = p_actor_id and role = 'staff'
        and (coalesce(cardinality(staff_permissions), 0) = 0 or 'support.write' = any(staff_permissions))
    ) then raise exception 'SUPPORT_FORBIDDEN'; end if;
    if ticket.assigned_to is distinct from p_actor_id or ticket.archived_at is not null then
      raise exception 'SUPPORT_ESCALATION_UNAVAILABLE';
    end if;
    select id into next_assignee
    from public.profiles
    where role = 'cs_manager'
    order by id
    limit 1
    for share;
    if next_assignee is null then raise exception 'SUPPORT_NO_CS_MANAGER'; end if;
  elsif p_action = 'assignment' and p_staff then
    if p_assignee is not null and not exists(select 1 from public.profiles where id = p_assignee and (role in ('partner_admin', 'cs_manager') or (role in ('staff','social_media_manager') and (coalesce(cardinality(staff_permissions), 0) = 0 or 'support.read' = any(staff_permissions))))) then raise exception 'SUPPORT_INVALID'; end if;
    next_assignee := p_assignee;
    if p_assignee = p_actor_id and p_assignee is distinct from ticket.assigned_to then
      next_status := 'in_progress';
    end if;
  elsif not coalesce(p_staff and p_action in ('archive','restore'), false) then
    raise exception 'SUPPORT_FORBIDDEN';
  end if;
  update public.contact_requests set status = next_status, assigned_to = next_assignee, updated_at = now(),
    archived_at = case
      when p_action = 'archive' then now()
      when p_action in ('restore','reply') then null
      else archived_at
    end
    where id = p_request_id returning * into ticket;
  insert into public.support_events(request_id,actor_id,action,status,assigned_to) values(p_request_id,p_actor_id,p_action,next_status,ticket.assigned_to);
  return to_jsonb(ticket);
end $$;

create or replace function public.bulk_change_support_requests(
  p_ids uuid[], p_actor uuid, p_action text, p_status text,
  p_assignee uuid, p_priority text
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  ticket_id uuid;
  email_lock bigint;
begin
  if not exists (
    select 1 from public.profiles where id = p_actor and
      (role = 'partner_admin' or (role = 'cs_manager' and p_action in ('status','assignment','priority','archive','restore')))
  ) then
    raise exception 'SUPPORT_FORBIDDEN';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 200
    or cardinality(p_ids) <> (select count(distinct id) from unnest(p_ids) as ids(id))
    or p_action is null or p_action not in ('status','assignment','priority','archive','restore','delete') then
    raise exception 'SUPPORT_INVALID';
  end if;

  if p_action = 'assignment' and p_assignee is not null and not exists (
    select 1 from public.profiles where id = p_assignee and
      (role in ('partner_admin', 'cs_manager') or (role in ('staff','social_media_manager') and
        (coalesce(cardinality(staff_permissions), 0) = 0 or 'support.read' = any(staff_permissions))))
  ) then
    raise exception 'SUPPORT_ASSIGNEE_INVALID';
  end if;

  if p_action = 'delete' then
    -- Acquire the same transaction locks as the importer before touching ticket rows.
    for email_lock in
      select distinct hashtextextended(email_key, 0) from public.contact_requests
      where id = any(p_ids) and email_key is not null order by 1
    loop
      perform pg_advisory_xact_lock(email_lock);
    end loop;
    for ticket_id in select id from public.contact_requests where id = any(p_ids) order by id for update
    loop
      insert into public.deleted_support_email_keys(email_key)
      select email_key from public.contact_requests where id = ticket_id and email_key is not null
      on conflict do nothing;
      delete from public.contact_requests where id = ticket_id;
    end loop;
    -- A retry after a lost response can safely include already-deleted IDs.
    return cardinality(p_ids);
  end if;

  for ticket_id in select id from unnest(p_ids) as ids(id) order by id
  loop
    if p_action = 'priority' then
      perform public.schedule_support_ticket(ticket_id, p_actor, p_action, p_priority => p_priority);
    else
      perform public.change_support_request(ticket_id, p_actor, true, p_action, p_status => p_status, p_assignee => p_assignee);
    end if;
  end loop;
  return cardinality(p_ids);
end $$;

-- CS Managers use the same presence category as Staff.
alter policy "CRM read online presence" on realtime.messages
to authenticated
using (
  extension = 'presence' and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and (
      (p.role in ('staff', 'cs_manager', 'partner_admin') and (select realtime.topic()) = 'online-users') or
      (p.role = 'partner_admin' and (select realtime.topic()) in ('online-staff', 'online-admins'))
    )
  )
);

alter policy "Accounts publish own online category" on realtime.messages
to authenticated
with check (
  extension = 'presence' and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and (
      (p.role in ('user', 'beta_tester') and (select realtime.topic()) = 'online-users') or
      (p.role in ('staff', 'cs_manager') and (select realtime.topic()) = 'online-staff') or
      (p.role = 'partner_admin' and (select realtime.topic()) = 'online-admins')
    )
  )
);

-- Restrictive guards keep unrelated broad policies from widening these topics.
alter policy "Protect CRM presence reads" on realtime.messages
to public
using (
  (select realtime.topic()) not in ('online-users', 'online-staff', 'online-admins') or (
    extension = 'presence' and exists (
      select 1 from public.profiles p where p.id = (select auth.uid()) and (
        (p.role in ('staff', 'cs_manager', 'partner_admin') and (select realtime.topic()) = 'online-users') or
        (p.role = 'partner_admin' and (select realtime.topic()) in ('online-staff', 'online-admins'))
      )
    )
  )
);

alter policy "Protect CRM presence publishing" on realtime.messages
to public
with check (
  (select realtime.topic()) not in ('online-users', 'online-staff', 'online-admins') or (
    extension = 'presence' and exists (
      select 1 from public.profiles p where p.id = (select auth.uid()) and (
        (p.role in ('user', 'beta_tester') and (select realtime.topic()) = 'online-users') or
        (p.role in ('staff', 'cs_manager') and (select realtime.topic()) = 'online-staff') or
        (p.role = 'partner_admin' and (select realtime.topic()) = 'online-admins')
      )
    )
  )
);

-- Include CS Managers in ticket analytics and completion reporting.
create or replace function public.support_ticket_analytics(p_period text, p_date date)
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
    where role in ('partner_admin', 'cs_manager')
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
      where p.role in ('staff', 'social_media_manager', 'partner_admin', 'cs_manager')
      group by c.actor_id, p.role, p.preferred_name
    ) a), '[]'::jsonb)
  );
$$;


-- A reply sent by a CS Manager can also own a later customer follow-up.
create or replace function public.log_office_customer_email(
 p_user uuid,p_email text,p_inbound boolean,p_account text,p_folder text,p_message text,p_subject text,p_received timestamptz
) returns uuid language plpgsql security invoker set search_path='' as $$
declare ticket_id uuid; mail_id uuid; contact_id uuid; mail_key text := p_account||':'||p_message;
  reply_agent uuid;
 inbound_at timestamptz := coalesce(p_received, now());
begin
 if p_email is null or char_length(p_email) not between 5 and 320 or p_inbound is null
 or p_account is null or p_account !~ '^[0-9]{1,30}$'
 or p_folder is null or length(p_folder) not between 1 and 500 or p_folder !~ '^[A-Za-z0-9_+=./-]+$'
 or p_message is null or length(p_message) not between 1 and 500 or p_message !~ '^[A-Za-z0-9_+=./-]+$'
 then raise exception 'CRM_EMAIL_INVALID'; end if;
 -- Serialise retries across staff sessions, including contacts with NULL user_id.
 perform pg_advisory_xact_lock(hashtextextended(mail_key,0));
 insert into public.crm_email_contacts(email,user_id,last_email_at) values(lower(p_email),p_user,coalesce(p_received,now()))
 on conflict(email) do update set last_email_at=greatest(public.crm_email_contacts.last_email_at,excluded.last_email_at),
 user_id=excluded.user_id returning id into contact_id;
 if p_inbound and not exists (select 1 from public.deleted_support_email_keys where email_key = mail_key) then
  -- Route only from a recorded reply sent before this email arrived.
  select communication.actor_id into reply_agent
  from public.crm_communications communication
  join public.profiles agent on agent.id = communication.actor_id
  where lower(communication.recipient_email) = lower(p_email)
    and communication.metadata->>'accountId' = p_account
    and communication.direction = 'outbound' and communication.channel = 'email'
    and communication.status = 'sent' and communication.external_source = 'microsoft365_office'
    and communication.actor_id is not null
    and communication.created_at < inbound_at
    and (agent.role in ('partner_admin', 'cs_manager') or (
      agent.role in ('staff', 'social_media_manager')
      and (coalesce(cardinality(agent.staff_permissions), 0) = 0 or 'support.read' = any(agent.staff_permissions))
    ))
  order by communication.created_at desc, communication.id desc
  limit 1;

  insert into public.contact_requests(user_id,email,name,category,subject,message,guest_access,email_key,email_account_id,email_folder_id,email_message_id,email_contact_id,created_at,updated_at,status,assigned_to)
  values(p_user,lower(p_email),null,'general',left('Email: '||coalesce(nullif(p_subject,''),'Customer email'),160),
   'Email received by cs@q-ai.online. Read the original email and send a formatted email reply in this ticket.',false,mail_key,p_account,p_folder,p_message,contact_id,inbound_at,inbound_at,
   case when reply_agent is null then 'new' else 'staff_to_action' end,reply_agent)
  on conflict(email_key) do nothing returning id into ticket_id;
  if ticket_id is not null then insert into public.support_events(request_id,action,status,assigned_to)
   values(ticket_id,'created',case when reply_agent is null then 'new' else 'staff_to_action' end,reply_agent);
  else
   select id into ticket_id from public.contact_requests where email_key=mail_key and lower(email)=lower(p_email);
   if ticket_id is null then raise exception 'CRM_EMAIL_IDENTITY_CONFLICT'; end if;
   -- Linking a contact to an account is not authentication. Keep the existing ticket owner.
   update public.contact_requests set email_folder_id=p_folder,email_contact_id=contact_id where id=ticket_id;
  end if;
 end if;
 select id into mail_id from public.crm_communications where external_source='microsoft365_office' and external_id=mail_key
  and lower(case when direction='inbound' then sender_email else recipient_email end)=lower(p_email) limit 1;
 if mail_id is not null then
  update public.crm_communications set email_contact_id=contact_id,metadata=coalesce(metadata, '{}'::jsonb)||jsonb_build_object('accountId',p_account,'folderId',p_folder,'messageId',p_message) where id=mail_id;
 else
  insert into public.crm_communications(user_id,email_contact_id,contact_request_id,direction,channel,status,sender_email,recipient_email,subject,body,external_source,external_id,metadata,created_at)
  values(p_user,contact_id,ticket_id,case when p_inbound then 'inbound' else 'outbound' end,'email',case when p_inbound then 'logged' else 'sent' end,
   case when p_inbound then lower(p_email) else 'cs@q-ai.online' end,case when p_inbound then 'cs@q-ai.online' else lower(p_email) end,
   left(coalesce(p_subject,'Customer email'),160),'Email held privately in Microsoft 365. Read the original email in the ticket.',
   'microsoft365_office',mail_key,jsonb_build_object('accountId',p_account,'folderId',p_folder,'messageId',p_message),coalesce(p_received,now())) returning id into mail_id;
 end if;
 return mail_id;
end $$;
