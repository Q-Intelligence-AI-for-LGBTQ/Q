alter table public.contact_requests add column assignment_notification_id uuid;

create function public.set_ticket_assignment_notification_id()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to then
    new.assignment_notification_id := case when new.assigned_to is not null then gen_random_uuid() end;
  end if;
  return new;
end $$;

revoke all on function public.set_ticket_assignment_notification_id() from public, anon, authenticated;
grant execute on function public.set_ticket_assignment_notification_id() to service_role;

create trigger ticket_assignment_notification_id
before insert or update of assigned_to on public.contact_requests
for each row execute function public.set_ticket_assignment_notification_id();

create index contact_requests_active_assignee_id
on public.contact_requests (assigned_to, id)
where archived_at is null and assigned_to is not null;

-- Apply manual status and assignment changes under the same ticket row lock.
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
    if p_status not in ('new','in_progress','waiting_for_user','resolved','closed') or p_status is null then raise exception 'SUPPORT_INVALID'; end if;
    if not p_staff and p_status not in ('closed','in_progress') then raise exception 'SUPPORT_FORBIDDEN'; end if;
    next_status := p_status;
    if p_staff and p_status is distinct from ticket.status then
      next_assignee := p_actor_id;
    end if;
  elsif p_action = 'assignment' and p_staff then
    if p_assignee is not null and not exists(select 1 from public.profiles where id = p_assignee and (role = 'partner_admin' or (role in ('staff','social_media_manager') and (coalesce(cardinality(staff_permissions), 0) = 0 or 'support.read' = any(staff_permissions))))) then raise exception 'SUPPORT_INVALID'; end if;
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
  if not exists (select 1 from public.profiles where id = p_actor and role = 'partner_admin') then
    raise exception 'SUPPORT_FORBIDDEN';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 200
    or cardinality(p_ids) <> (select count(distinct id) from unnest(p_ids) as ids(id))
    or p_action is null or p_action not in ('status','assignment','priority','archive','restore','delete') then
    raise exception 'SUPPORT_INVALID';
  end if;

  if p_action = 'assignment' and p_assignee is not null and not exists (
    select 1 from public.profiles where id = p_assignee and
      (role = 'partner_admin' or (role in ('staff','social_media_manager') and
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
