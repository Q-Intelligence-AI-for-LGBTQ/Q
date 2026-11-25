-- Keep only the source key needed to prevent a deleted email ticket from being imported again.
create table public.deleted_support_email_keys (email_key text primary key);
alter table public.deleted_support_email_keys enable row level security;
revoke all on public.deleted_support_email_keys from public, anon, authenticated;
grant select, insert on public.deleted_support_email_keys to service_role;

create function public.bulk_change_support_requests(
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
      (role = 'partner_admin' or (role = 'staff' and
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
revoke all on function public.bulk_change_support_requests(uuid[],uuid,text,text,uuid,text) from public, anon, authenticated;
grant execute on function public.bulk_change_support_requests(uuid[],uuid,text,text,uuid,text) to service_role;

create or replace function public.log_office_customer_email(
 p_user uuid,p_email text,p_inbound boolean,p_account text,p_folder text,p_message text,p_subject text,p_received timestamptz
) returns uuid language plpgsql security invoker set search_path='' as $$
declare ticket_id uuid; mail_id uuid; contact_id uuid; mail_key text := p_account||':'||p_message;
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
  insert into public.contact_requests(user_id,email,name,category,subject,message,guest_access,email_key,email_account_id,email_folder_id,email_message_id,email_contact_id,created_at,updated_at)
  values(p_user,lower(p_email),null,'general',left('Email: '||coalesce(nullif(p_subject,''),'Customer email'),160),
   'Email received by cs@q-ai.online. Read the original email and send a formatted email reply in this ticket.',false,mail_key,p_account,p_folder,p_message,contact_id,coalesce(p_received,now()),coalesce(p_received,now()))
  on conflict(email_key) do nothing returning id into ticket_id;
  if ticket_id is not null then insert into public.support_events(request_id,action,status) values(ticket_id,'created','new');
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
  update public.crm_communications set email_contact_id=contact_id,metadata=jsonb_build_object('accountId',p_account,'folderId',p_folder,'messageId',p_message) where id=mail_id;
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

