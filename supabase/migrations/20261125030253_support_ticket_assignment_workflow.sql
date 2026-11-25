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
    if p_assignee is not null and not exists(select 1 from public.profiles where id = p_assignee and role in ('staff','partner_admin')) then raise exception 'SUPPORT_INVALID'; end if;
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
