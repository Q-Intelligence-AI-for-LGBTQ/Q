# Supabase migration history recovery

## 14 November 2026 Shopify operation history repair

Q already had the `crm_shopify_operations` table and
`crm_finish_shopify_operation(uuid,text,jsonb,text)` function, but migration
`20261110213240_shopify_crm_order_management` was absent from history.
Inspected all ten columns, five constraints, four indexes, RLS, role grants,
the function body and its service-only ACL against the repository migration.
Recorded the missing version/name in `supabase_migrations.schema_migrations`
without replaying DDL or changing customer records. Verified the history entry
afterward. The table retains existing service-role default privileges; browser
roles have no direct grants. This repair alone is not evidence of live Shopify
payment or fulfilment acceptance.

## 12 November 2026 merchandise identity lookup

The CRM returned "Customer identity lookup is unavailable" because the
`crm_merchandise_identity_matches(text)` function had not been deployed.
The migration initially failed on its optional index: the hosted `postgres`
role does not own Supabase's managed `auth.users` table. Removed that index
creation from `20261111235000_merchandise_identity_lookup.sql` and applied
the service-role-only function to Q (`brnhalxydcakutxiregp`). Email
normalization and the two-match ambiguity limit remain unchanged.

Aligned the plugin-generated migration version `20261112010018` with the
repository version `20261111235000` without rerunning SQL, then requested a
PostgREST schema-cache reload. Live queries verified an existing account
match, empty and unknown email results, and execution restricted to
`service_role` (denied to `anon` and `authenticated`). On 14 November,
installed the project dependencies, including `tsx`, and ran
`npm run check:shopify-crm`: all 22 tests passed. The HTTP tests required
execution outside the sandbox to connect to their localhost test server.

On 1 October 2026, `supabase db push` failed because `premium_continuity`
already existed. The linked project was `brnhalxydcakutxiregp` (Q).
Its migration history stopped at `20260904000003`, although later schema
changes had already been made.

The live columns, constraints, indexes, functions, triggers, RLS and grants
were inspected before repairing these missing history entries:

```text
20260916160930 premium_continuity
20260916170403 crm_communications
20260916181444 crm_task_scheduling
20260921000000 password_reset_temp_password_status
20260921083000 content_publishing
20260923000000 life_guides_peer_knowledge_crm
20260929204319 news_item_updates
20260929204822 help_videos
20260929214155 incoming_webhooks
```

The CLI's `migration repair --status applied --linked` recorded those versions
without rerunning their SQL or deleting application data. Do not reuse this list
on another database without inspecting its schema first.

The genuinely pending migrations were then applied with `db push`:
the 50 MB help-video limit, Online Users Presence policies, profile access-field
protection, and Brevo event metrics. A final `db push --dry-run --linked`
reported that the remote database was up to date. Live checks confirmed the
upload limit, four Presence policies, profile trigger and metrics function.
The metrics function returned 125 notifications for the 30-day window and
was executable by `service_role` only.

For future duplicate-object errors, inspect the complete migration's effects
before marking it applied. A table's existence alone does not establish that
its constraints, policies, grants and supporting functions were applied.
Do not drop tables or reset the remote database to resolve history mismatches.

This database rollout does not deploy frontend/server code or change Realtime's
project-wide public-access setting. See [Online Users setup](online-users.md).

Reference: [Supabase migration repair](https://supabase.com/docs/reference/cli/supabase-migration-repair).


## 8 October 2026 release migrations

Applied the missing support-conversation migration (`20261008001518`) to Q, followed by community-newsletter storage (`20261005000000`) and feedback/roadmap storage (`20261008120641`) through the Supabase plugin. The plugin-generated versions for the new applications were aligned to the existing repository migration versions after success; SQL was not rerun. All local Q migration versions are now recorded remotely. The shared database also retains three Social Media Manager migration entries from its companion repository.

Hosted PostgREST reads returned 200 for support and all five new newsletter/feedback tables. RLS and service-only access were verified. Publication snapshot and stale revision checks passed in a rolled-back hosted transaction. No purge was run, test data committed, newsletters sent or prizes awarded. The security advisor reported informational no-policy notices for intentionally service-only tables, plus unrelated existing auth/function warnings; those require a separate review rather than broadening this migration rollout.
