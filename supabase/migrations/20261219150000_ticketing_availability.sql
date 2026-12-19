insert into public.site_settings(key, value)
values ('ticketing_enabled', 'true'::jsonb)
on conflict (key) do nothing;
