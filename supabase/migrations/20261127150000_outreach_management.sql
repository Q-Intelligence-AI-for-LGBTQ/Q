-- Additive outreach extension. Existing is_staff/is_admin functions and role defaults are unchanged.
begin;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('user','beta_tester','staff','partner_admin','social_media_manager','outreach'));
create function public.is_outreach() returns boolean language sql stable security definer set search_path = public as $$ select exists(select 1 from public.profiles where id=auth.uid() and role='outreach'); $$;
revoke all on function public.is_outreach() from public,anon;
grant execute on function public.is_outreach() to authenticated,service_role;
create table public.outreach_settings (
 id uuid primary key default gen_random_uuid(), key text not null unique, type text not null,
 value jsonb not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id), updated_by uuid references auth.users(id)
);
create table public.community_directories (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 name text not null check (length(name) <= 500),
 category text check (length(category) <= 500),
 description text check (length(description) <= 500),
 url text check (length(url) <= 500),
 priority text check (length(priority) <= 500),
 status text not null check (length(status) <= 500),
 last_activity_date date
);
create index community_directories_updated_idx on public.community_directories(updated_at desc,id);
create table public.community_activity (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 community_id uuid not null references public.community_directories(id) on delete restrict,
 week_number integer check (week_number >= 0),
 month date not null check (extract(day from month)=1),
 interaction_goal numeric not null check (interaction_goal >= 0),
 week_1_interactions numeric check (week_1_interactions >= 0),
 week_2_interactions numeric check (week_2_interactions >= 0),
 week_3_interactions numeric check (week_3_interactions >= 0),
 week_4_interactions numeric check (week_4_interactions >= 0),
 notes text check (length(notes) <= 5000),
 monthly_total numeric generated always as (coalesce(week_1_interactions,0) + coalesce(week_2_interactions,0) + coalesce(week_3_interactions,0) + coalesce(week_4_interactions,0)) stored,
 achievement_percentage numeric generated always as (case when interaction_goal>0 then (coalesce(week_1_interactions,0) + coalesce(week_2_interactions,0) + coalesce(week_3_interactions,0) + coalesce(week_4_interactions,0))*100/interaction_goal else 0 end) stored,
 unique(community_id,month)
);
create index community_activity_updated_idx on public.community_activity(updated_at desc,id);
create table public.community_weekly_logs (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 week_number integer not null check (week_number >= 0),
 start_date date not null,
 end_date date not null,
 comments_replies numeric check (comments_replies >= 0),
 original_posts numeric check (original_posts >= 0),
 resource_posts numeric check (resource_posts >= 0),
 new_connections numeric check (new_connections >= 0),
 profile_views numeric check (profile_views >= 0),
 hours_invested numeric check (hours_invested >= 0),
 q_mentions numeric check (q_mentions >= 0),
 new_memberships numeric check (new_memberships >= 0),
 direct_enquiries numeric check (direct_enquiries >= 0),
 website_visits numeric check (website_visits >= 0),
 referrals numeric check (referrals >= 0),
 weekly_notes text check (length(weekly_notes) <= 5000),
 check(end_date>=start_date),
 check(week_number between 1 and 53)
);
create index community_weekly_logs_updated_idx on public.community_weekly_logs(updated_at desc,id);
create table public.community_content_logs (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 date date not null,
 platform uuid not null references public.community_directories(id) on delete restrict,
 topic text not null check (length(topic) <= 500),
 content_type text not null check (length(content_type) <= 500),
 engagement_count numeric check (engagement_count >= 0),
 outcome text check (length(outcome) <= 500),
 referral_source text check (length(referral_source) <= 500),
 notes text check (length(notes) <= 5000)
);
create index community_content_logs_updated_idx on public.community_content_logs(updated_at desc,id);
create table public.community_opportunities (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 date_identified date not null,
 community_id uuid not null references public.community_directories(id) on delete restrict,
 name text not null check (length(name) <= 500),
 type text not null check (length(type) <= 500),
 status text not null check (length(status) <= 500),
 owner uuid references auth.users(id) on delete set null,
 value_score numeric check (value_score >= 0),
 expected_impact text check (length(expected_impact) <= 5000),
 follow_up_date date,
 notes text check (length(notes) <= 5000)
);
create index community_opportunities_updated_idx on public.community_opportunities(updated_at desc,id);
create table public.community_reflections (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 month date not null check (extract(day from month)=1),
 engaging_topics text check (length(engaging_topics) <= 5000),
 common_questions text check (length(common_questions) <= 5000),
 best_communities text check (length(best_communities) <= 5000),
 best_content text check (length(best_content) <= 5000),
 lessons_learned text check (length(lessons_learned) <= 5000),
 content_ideas text check (length(content_ideas) <= 5000),
 next_month_priorities text check (length(next_month_priorities) <= 5000),
 unique(month)
);
create index community_reflections_updated_idx on public.community_reflections(updated_at desc,id);
create table public.university_directory (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 name text not null check (length(name) <= 500),
 website text check (length(website) <= 500),
 location text check (length(location) <= 500),
 region text check (length(region) <= 500),
 student_population integer check (student_population >= 0),
 primary_contact text check (length(primary_contact) <= 500),
 contact_email text check (length(contact_email) <= 500),
 contact_telephone text check (length(contact_telephone) <= 500),
 department text check (length(department) <= 500),
 contact_type text check (length(contact_type) <= 500),
 status text not null check (length(status) <= 500),
 notes text check (length(notes) <= 5000)
);
create index university_directory_updated_idx on public.university_directory(updated_at desc,id);
create table public.university_contacts (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 university_id uuid not null references public.university_directory(id) on delete restrict,
 name text not null check (length(name) <= 500),
 email text check (length(email) <= 500),
 telephone text check (length(telephone) <= 500),
 department text check (length(department) <= 500),
 contact_type text not null check (length(contact_type) <= 500),
 notes text check (length(notes) <= 5000)
);
create index university_contacts_updated_idx on public.university_contacts(updated_at desc,id);
create table public.university_outreach_logs (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 date date not null,
 university_id uuid not null references public.university_directory(id) on delete restrict,
 contact_name text check (length(contact_name) <= 500),
 department text check (length(department) <= 500),
 method text not null check (length(method) <= 500),
 outcome text not null check (length(outcome) <= 500),
 follow_up_date date,
 notes text check (length(notes) <= 5000)
);
create index university_outreach_logs_updated_idx on public.university_outreach_logs(updated_at desc,id);
create table public.university_societies (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 university_id uuid not null references public.university_directory(id) on delete restrict,
 name text not null check (length(name) <= 500),
 society_type text not null check (length(society_type) <= 500),
 contact_name text check (length(contact_name) <= 500),
 contact_email text check (length(contact_email) <= 500),
 date_contacted date,
 status text not null check (length(status) <= 500),
 next_action text check (length(next_action) <= 500),
 notes text check (length(notes) <= 5000)
);
create index university_societies_updated_idx on public.university_societies(updated_at desc,id);
create table public.university_opportunities (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 university_id uuid not null references public.university_directory(id) on delete restrict,
 type text not null check (length(type) <= 500),
 value_score numeric check (value_score >= 0),
 status text not null check (length(status) <= 500),
 date_identified date not null,
 owner uuid references auth.users(id) on delete set null,
 expected_outcome text check (length(expected_outcome) <= 5000),
 delivered_date date,
 student_referrals integer check (student_referrals >= 0),
 follow_up_date date,
 notes text check (length(notes) <= 5000)
);
create index university_opportunities_updated_idx on public.university_opportunities(updated_at desc,id);
create table public.outreach_pipeline (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 university_id uuid not null references public.university_directory(id) on delete restrict,
 name text not null check (length(name) <= 500),
 stage text not null check (length(stage) <= 500),
 owner uuid references auth.users(id) on delete set null,
 follow_up_date date,
 notes text check (length(notes) <= 5000)
);
create index outreach_pipeline_updated_idx on public.outreach_pipeline(updated_at desc,id);
create table public.outreach_tasks (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 customer_id uuid references auth.users(id) on delete set null,
 scope text not null check (length(scope) <= 500),
 title text not null check (length(title) <= 500),
 status text not null check (length(status) <= 500),
 due_date date,
 owner uuid references auth.users(id) on delete set null,
 notes text check (length(notes) <= 5000)
);
create index outreach_tasks_updated_idx on public.outreach_tasks(updated_at desc,id);
create table public.outreach_notes (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 customer_id uuid references auth.users(id) on delete set null,
 scope text not null check (length(scope) <= 500),
 date date not null,
 kind text not null check (length(kind) <= 500),
 title text not null check (length(title) <= 500),
 body text not null check (length(body) <= 5000)
);
create index outreach_notes_updated_idx on public.outreach_notes(updated_at desc,id);
create table public.outreach_organisations (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 name text not null check (length(name) <= 500),
 website text check (length(website) <= 500),
 contact_name text check (length(contact_name) <= 500),
 contact_email text check (length(contact_email) <= 500),
 relationship text check (length(relationship) <= 500),
 notes text check (length(notes) <= 5000)
);
create index outreach_organisations_updated_idx on public.outreach_organisations(updated_at desc,id);
create table public.outreach_kpis (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 scope text not null check (length(scope) <= 500),
 month date not null check (extract(day from month)=1),
 metric text not null check (length(metric) <= 500),
 actual numeric not null check (actual >= 0),
 target numeric check (target >= 0),
 unique(scope,month,metric)
);
create index outreach_kpis_updated_idx on public.outreach_kpis(updated_at desc,id);
create table public.outreach_alerts (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 scope text not null check (length(scope) <= 500),
 rule text not null check (length(rule) <= 500),
 record_key text not null check (length(record_key) <= 500),
 message text not null check (length(message) <= 500),
 period date not null check (extract(day from period)=1),
 resolved boolean,
 unique(scope,rule,record_key,period)
);
create index outreach_alerts_updated_idx on public.outreach_alerts(updated_at desc,id);
create table public.outreach_reports (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_by uuid references auth.users(id),
 updated_by uuid references auth.users(id),
 scope text not null check (length(scope) <= 500),
 name text not null check (length(name) <= 500),
 month date not null check (extract(day from month)=1),
 report_type text not null check (length(report_type) <= 500)
);
create index outreach_reports_updated_idx on public.outreach_reports(updated_at desc,id);

-- The API is the sole access path, including for Outreach; clients cannot bypass validation/auditing.
create function public.outreach_stamp_and_audit() returns trigger language plpgsql set search_path=public as $$
declare actor uuid; record_id uuid;
begin
 actor := case when TG_OP='DELETE' then nullif(current_setting('outreach.actor',true),'')::uuid else new.updated_by end;
 record_id := case when TG_OP='DELETE' then old.id else new.id end;
 if TG_OP='UPDATE' then new.created_by:=old.created_by; new.created_at:=old.created_at; new.updated_at:=clock_timestamp(); end if;
 if actor is not null then
 insert into public.audit_logs(user_id,action,metadata) values(actor,'outreach.' || lower(TG_OP),jsonb_build_object('module',TG_TABLE_NAME,'record_id',record_id));
 end if;
 if TG_OP='DELETE' then return old; else return new; end if;
end; $$;
alter table public.outreach_settings enable row level security;
revoke all on public.outreach_settings from anon,authenticated;
grant all on public.outreach_settings to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_settings for each row execute function public.outreach_stamp_and_audit();
alter table public.community_directories enable row level security;
revoke all on public.community_directories from anon,authenticated;
grant all on public.community_directories to service_role;
create trigger outreach_audit before insert or update or delete on public.community_directories for each row execute function public.outreach_stamp_and_audit();
alter table public.community_activity enable row level security;
revoke all on public.community_activity from anon,authenticated;
grant all on public.community_activity to service_role;
create trigger outreach_audit before insert or update or delete on public.community_activity for each row execute function public.outreach_stamp_and_audit();
alter table public.community_weekly_logs enable row level security;
revoke all on public.community_weekly_logs from anon,authenticated;
grant all on public.community_weekly_logs to service_role;
create trigger outreach_audit before insert or update or delete on public.community_weekly_logs for each row execute function public.outreach_stamp_and_audit();
alter table public.community_content_logs enable row level security;
revoke all on public.community_content_logs from anon,authenticated;
grant all on public.community_content_logs to service_role;
create trigger outreach_audit before insert or update or delete on public.community_content_logs for each row execute function public.outreach_stamp_and_audit();
alter table public.community_opportunities enable row level security;
revoke all on public.community_opportunities from anon,authenticated;
grant all on public.community_opportunities to service_role;
create trigger outreach_audit before insert or update or delete on public.community_opportunities for each row execute function public.outreach_stamp_and_audit();
alter table public.community_reflections enable row level security;
revoke all on public.community_reflections from anon,authenticated;
grant all on public.community_reflections to service_role;
create trigger outreach_audit before insert or update or delete on public.community_reflections for each row execute function public.outreach_stamp_and_audit();
alter table public.university_directory enable row level security;
revoke all on public.university_directory from anon,authenticated;
grant all on public.university_directory to service_role;
create trigger outreach_audit before insert or update or delete on public.university_directory for each row execute function public.outreach_stamp_and_audit();
alter table public.university_contacts enable row level security;
revoke all on public.university_contacts from anon,authenticated;
grant all on public.university_contacts to service_role;
create trigger outreach_audit before insert or update or delete on public.university_contacts for each row execute function public.outreach_stamp_and_audit();
alter table public.university_outreach_logs enable row level security;
revoke all on public.university_outreach_logs from anon,authenticated;
grant all on public.university_outreach_logs to service_role;
create trigger outreach_audit before insert or update or delete on public.university_outreach_logs for each row execute function public.outreach_stamp_and_audit();
alter table public.university_societies enable row level security;
revoke all on public.university_societies from anon,authenticated;
grant all on public.university_societies to service_role;
create trigger outreach_audit before insert or update or delete on public.university_societies for each row execute function public.outreach_stamp_and_audit();
alter table public.university_opportunities enable row level security;
revoke all on public.university_opportunities from anon,authenticated;
grant all on public.university_opportunities to service_role;
create trigger outreach_audit before insert or update or delete on public.university_opportunities for each row execute function public.outreach_stamp_and_audit();
alter table public.outreach_pipeline enable row level security;
revoke all on public.outreach_pipeline from anon,authenticated;
grant all on public.outreach_pipeline to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_pipeline for each row execute function public.outreach_stamp_and_audit();
alter table public.outreach_tasks enable row level security;
revoke all on public.outreach_tasks from anon,authenticated;
grant all on public.outreach_tasks to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_tasks for each row execute function public.outreach_stamp_and_audit();
alter table public.outreach_notes enable row level security;
revoke all on public.outreach_notes from anon,authenticated;
grant all on public.outreach_notes to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_notes for each row execute function public.outreach_stamp_and_audit();
alter table public.outreach_organisations enable row level security;
revoke all on public.outreach_organisations from anon,authenticated;
grant all on public.outreach_organisations to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_organisations for each row execute function public.outreach_stamp_and_audit();
alter table public.outreach_kpis enable row level security;
revoke all on public.outreach_kpis from anon,authenticated;
grant all on public.outreach_kpis to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_kpis for each row execute function public.outreach_stamp_and_audit();
alter table public.outreach_alerts enable row level security;
revoke all on public.outreach_alerts from anon,authenticated;
grant all on public.outreach_alerts to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_alerts for each row execute function public.outreach_stamp_and_audit();
alter table public.outreach_reports enable row level security;
revoke all on public.outreach_reports from anon,authenticated;
grant all on public.outreach_reports to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_reports for each row execute function public.outreach_stamp_and_audit();

-- Restrictive policies affect only the new role, retaining every prior role's access.
do $$ declare t text; begin
 foreach t in array array['subscriptions','crm_payments','crm_entitlements','crm_products','referral_credits','referrals','referral_codes','paypal_webhook_events','crm_shopify_operations','crm_shopify_events','founder_subscriber_slots'] loop
 if to_regclass('public.'||t) is not null then
 execute format('create policy outreach_financial_deny on public.%I as restrictive for all to authenticated using (not public.is_outreach()) with check (not public.is_outreach())',t);
 end if;
 end loop;
end $$;

create function public.outreach_delete_record(p_table text,p_id uuid,p_actor uuid,p_version timestamptz) returns boolean language plpgsql security definer set search_path=public as $$
declare affected integer; begin
 if not (p_table=any(array['outreach_settings','community_directories','community_activity','community_weekly_logs','community_content_logs','community_opportunities','community_reflections','university_directory','university_contacts','university_outreach_logs','university_societies','university_opportunities','outreach_pipeline','outreach_tasks','outreach_notes','outreach_organisations','outreach_kpis','outreach_alerts','outreach_reports'])) then raise exception 'Invalid resource'; end if;
 perform set_config('outreach.actor',p_actor::text,true);
 execute format('delete from public.%I where id=$1 and updated_at=$2',p_table) using p_id,p_version;
 get diagnostics affected=row_count; return affected=1;
end; $$;
revoke all on function public.outreach_delete_record(text,uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.outreach_delete_record(text,uuid,uuid,timestamptz) to service_role;
create function public.outreach_refresh_alerts(p_actor uuid,p_month date,p_alerts jsonb) returns integer language plpgsql security definer set search_path=public as $$
declare item jsonb; affected integer:=0; begin
 perform pg_advisory_xact_lock(hashtext('outreach_alerts'));
 update public.outreach_alerts set resolved=true,updated_by=p_actor where period=p_month and not resolved;
 for item in select * from jsonb_array_elements(p_alerts) loop
 insert into public.outreach_alerts(scope,rule,record_key,message,period,resolved,created_by,updated_by)
 values(item->>'scope',item->>'rule',item->>'record_key',item->>'message',p_month,false,p_actor,p_actor)
 on conflict(scope,rule,record_key,period) do update set message=excluded.message,resolved=false,updated_by=p_actor;
 affected:=affected+1;
 end loop; return affected;
end; $$;
revoke all on function public.outreach_refresh_alerts(uuid,date,jsonb) from public,anon,authenticated;
grant execute on function public.outreach_refresh_alerts(uuid,date,jsonb) to service_role;


create table public.outreach_customer_context (
 id uuid primary key default gen_random_uuid(),customer_id uuid not null unique references auth.users(id) on delete cascade,
 contact_preferences text,tags text,customer_notes text,support_history text,communication_history text,activity_history text,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),created_by uuid references auth.users(id),updated_by uuid references auth.users(id)
);
alter table public.outreach_customer_context enable row level security;
revoke all on public.outreach_customer_context from anon,authenticated;
grant all on public.outreach_customer_context to service_role;
create trigger outreach_audit before insert or update or delete on public.outreach_customer_context for each row execute function public.outreach_stamp_and_audit();
create view public.outreach_customer_directory as select p.id,p.preferred_name,u.email,p.phone,p.company,p.crm_status,p.crm_owner_id from public.profiles p join auth.users u on u.id=p.id;
revoke all on public.outreach_customer_directory from public,anon,authenticated;
grant select on public.outreach_customer_directory to service_role;
alter table public.university_directory add column researched_date date;
alter table public.university_outreach_logs add column contact_type text,add column is_follow_up boolean;
create view public.outreach_community_monthly_summary as select month,sum(monthly_total) as interactions,sum(interaction_goal) as target from public.community_activity group by month;
create view public.outreach_university_monthly_summary as select date_trunc('month',date)::date as month,count(*) as contacts,count(distinct university_id) as institutions from public.university_outreach_logs group by 1;
revoke all on public.outreach_community_monthly_summary,public.outreach_university_monthly_summary from public,anon,authenticated;
grant select on public.outreach_community_monthly_summary,public.outreach_university_monthly_summary to service_role;
alter table public.outreach_pipeline add column partnership_started_at timestamptz;
create function public.outreach_pipeline_activation() returns trigger language plpgsql set search_path=public as $$
declare active_stage text; begin
 select value->>'partnership_stage' into active_stage from public.outreach_settings where key='report_semantics';
 if TG_OP='UPDATE' then new.partnership_started_at:=old.partnership_started_at; end if;
 if new.stage=active_stage and new.partnership_started_at is null then new.partnership_started_at:=clock_timestamp(); end if;
 return new;
end; $$;
create trigger outreach_partnership_activation before insert or update on public.outreach_pipeline for each row execute function public.outreach_pipeline_activation();
revoke all on function public.outreach_pipeline_activation(),public.outreach_stamp_and_audit() from public,anon,authenticated;
commit;
