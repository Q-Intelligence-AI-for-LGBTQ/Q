-- Email contacts are CRM records, never Auth users or profiles.
create table public.crm_email_sync_state (
 mailbox text primary key,
 next_start integer not null default 1 check (next_start between 1 and 100000),
 updated_at timestamptz not null default now()
);
alter table public.crm_email_sync_state enable row level security;
alter table public.crm_email_sync_state force row level security;
revoke all on public.crm_email_sync_state from public,anon,authenticated;
grant all on public.crm_email_sync_state to service_role;
create table public.crm_email_contacts (
 id uuid primary key default gen_random_uuid(),
 email text not null unique check (email = lower(email) and char_length(email) between 5 and 320),
 user_id uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 last_email_at timestamptz not null default now()
);
alter table public.crm_email_contacts enable row level security;
alter table public.crm_email_contacts force row level security;
revoke all on public.crm_email_contacts from public,anon,authenticated;
grant all on public.crm_email_contacts to service_role;
alter table public.contact_requests add column email_contact_id uuid references public.crm_email_contacts(id) on delete set null;
alter table public.crm_communications add column email_contact_id uuid references public.crm_email_contacts(id) on delete set null;
create index crm_email_contact_history on public.crm_communications(email_contact_id,created_at desc);
insert into public.crm_email_contacts(email)
 select distinct lower(email) from public.contact_requests where email_key is not null on conflict(email) do nothing;
update public.contact_requests t set email_contact_id=c.id from public.crm_email_contacts c where lower(t.email)=c.email and t.email_key is not null;
update public.crm_communications m set email_contact_id=c.id from public.crm_email_contacts c
 where c.email=lower(case when m.direction='inbound' then m.sender_email else m.recipient_email end) and m.external_source='microsoft365_office';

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
 if p_inbound then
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
