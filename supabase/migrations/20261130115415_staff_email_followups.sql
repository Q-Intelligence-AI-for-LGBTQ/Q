alter table public.contact_requests drop constraint contact_requests_status_check;
alter table public.contact_requests add constraint contact_requests_status_check
  check (status in ('new','in_progress','waiting_for_user','staff_to_action','resolved','closed'));

create index crm_communications_email_reply_recipient
on public.crm_communications (lower(recipient_email), (metadata->>'accountId'), created_at desc, id desc)
where direction = 'outbound' and channel = 'email' and status = 'sent'
  and external_source = 'microsoft365_office' and actor_id is not null;

create index contact_requests_email_conversation
on public.contact_requests (email_account_id, lower(email))
where email_message_id is not null;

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
    and (agent.role = 'partner_admin' or (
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
revoke all on function public.log_office_customer_email(uuid,text,boolean,text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.log_office_customer_email(uuid,text,boolean,text,text,text,text,timestamptz) to service_role;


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
    if p_status not in ('new','in_progress','waiting_for_user','staff_to_action','resolved','closed') or p_status is null then raise exception 'SUPPORT_INVALID'; end if;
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

-- Scope related tickets to the same mailbox and address, with the existing assignee rule.
create function public.ticket_email_conversation(p_ticket uuid, p_assignee uuid, p_offset integer)
returns table (id uuid, direction text, subject text, created_at timestamptz, metadata jsonb)
language sql stable security invoker set search_path = '' as $$
  select message.id, message.direction, message.subject, message.created_at,
    jsonb_build_object('accountId', message.metadata->>'accountId',
      'folderId', message.metadata->>'folderId', 'messageId', message.metadata->>'messageId')
  from public.contact_requests current_ticket
  join public.contact_requests related
    on related.email_account_id = current_ticket.email_account_id
    and lower(related.email) = lower(current_ticket.email)
    and related.user_id is not distinct from current_ticket.user_id
  join public.crm_communications message on message.contact_request_id = related.id
  where current_ticket.id = p_ticket
    and current_ticket.email_message_id is not null and related.email_message_id is not null
    and (p_assignee is null or (current_ticket.assigned_to = p_assignee
      and (related.assigned_to = p_assignee
        or (message.direction = 'outbound' and message.actor_id = p_assignee))))
    and message.channel = 'email' and message.external_source = 'microsoft365_office'
    and message.status in ('logged','sent')
    and (related.id = current_ticket.id or related.created_at <= current_ticket.created_at)
  order by message.created_at desc, message.id desc
  limit 21 offset greatest(p_offset, 0);
$$;

revoke all on function public.ticket_email_conversation(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.ticket_email_conversation(uuid, uuid, integer) to service_role;
