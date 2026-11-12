create table public.it_hub_site_events (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  resource text,
  created_at timestamptz not null default now(),
  attempt_count integer not null default 0,
  next_attempt_at timestamptz default now(),
  delivered_at timestamptz,
  last_error text
);

alter table public.it_hub_site_events enable row level security;
alter table public.it_hub_site_events force row level security;
revoke all on table public.it_hub_site_events from public, anon, authenticated;
grant select, insert, update on table public.it_hub_site_events to service_role;

create index it_hub_site_events_recent_idx on public.it_hub_site_events (created_at desc, id);
create index it_hub_site_events_pending_idx on public.it_hub_site_events (next_attempt_at, created_at, id)
  where delivered_at is null and next_attempt_at is not null;

-- Capture changes in the same transaction as publication. Only the affected
-- collection is stored, so webhooks can never contain row bodies or user data.
-- The trigger also runs for writes already permitted by the source table's RLS.
-- Keep its elevated queue access in a schema outside the Data API.
create schema it_hub_private;
revoke all on schema it_hub_private from public, anon, authenticated;

create function it_hub_private.queue_site_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  before_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
  after_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
  public_fields jsonb := tg_argv[2]::jsonb;
  visible_before boolean := before_row @> public_fields;
  visible_after boolean := after_row @> public_fields;
begin
  if tg_table_name = 'help_articles' then
    visible_before := visible_before and before_row->>'publication' is not null;
    visible_after := visible_after and after_row->>'publication' is not null;
  end if;

  if visible_before <> visible_after or (
    visible_before and visible_after and exists (
      select 1 from unnest(string_to_array(tg_argv[3], ',')) as field(name)
      where before_row->field.name is distinct from after_row->field.name
    )
  ) then
    insert into public.it_hub_site_events(type, resource) values (tg_argv[0], tg_argv[1]);
  end if;
  return null;
end;
$$;

revoke all on function it_hub_private.queue_site_event() from public, anon, authenticated;

create trigger it_hub_site_news after insert or update or delete on public.content_posts
  for each row execute function it_hub_private.queue_site_event(
    'news.changed', '/api/content', '{"status":"published"}',
    'slug,title,summary,body,content_type,parent_news_id,tags,hero_image_url,published_at'
  );
create trigger it_hub_site_help_articles after insert or update or delete on public.help_articles
  for each row execute function it_hub_private.queue_site_event(
    'help_articles.changed', '/api/help-centre/articles', '{"archived":false}', 'publication,published_at'
  );
create trigger it_hub_site_help_videos after insert or update or delete on public.help_videos
  for each row execute function it_hub_private.queue_site_event(
    'help_videos.changed', '/api/help-videos', '{"status":"published"}', 'title,steps,video_url,video_path'
  );
create trigger it_hub_site_roadmap after insert or update or delete on public.feedback_roadmap
  for each row execute function it_hub_private.queue_site_event(
    'roadmap.changed', '/api/feedback/roadmap', '{"published":true,"archived_at":null}',
    'published_title,published_summary,published_status,published_at'
  );
create trigger it_hub_site_life_guides after insert or update or delete on public.life_guides
  for each row execute function it_hub_private.queue_site_event(
    'life_guides.changed', '/api/life-guides', '{"status":"published"}',
    'title,category,summary,steps,key_contacts_or_links,published_at'
  );
create trigger it_hub_site_peer_knowledge after insert or update or delete on public.peer_knowledge_posts
  for each row execute function it_hub_private.queue_site_event(
    'peer_knowledge.changed', '/api/peer-knowledge', '{"status":"approved"}',
    'title,author_alias,tags,category,content,advice_key_takeaways,upvotes,published_at'
  );

-- Claim a small batch and lease it past the delivery timeout. An interrupted
-- worker leaves the events available for the next run when the lease expires.
create function public.claim_it_hub_site_events(p_event_id uuid default null)
returns setof public.it_hub_site_events language sql set search_path = '' as $$
  with candidates as (
    select id from public.it_hub_site_events
    where delivered_at is null
      and (p_event_id is null or id = p_event_id)
      and (next_attempt_at <= now() or (p_event_id is not null and next_attempt_at is null))
    order by next_attempt_at, created_at, id
    limit 10
    for update skip locked
  )
  update public.it_hub_site_events as event
  set attempt_count = event.attempt_count + 1, next_attempt_at = now() + interval '2 minutes'
  from candidates where event.id = candidates.id
  returning event.*;
$$;

revoke all on function public.claim_it_hub_site_events(uuid) from public, anon, authenticated;
grant execute on function public.claim_it_hub_site_events(uuid) to service_role;
