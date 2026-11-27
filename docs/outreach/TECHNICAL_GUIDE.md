# Outreach architecture and deployment

## Isolation and integration

The analysed source is Q main at `453a39b83062f2a638dd73d0613be327f2589e31`, a React 19/Vite application with an Express API and Supabase/PostgreSQL persistence. The nested IT Hub remains a separate package. Repository inventory, root scripts, CRM entrypoints, Communications, role authorisation, financial APIs, audit schema and migration history were inspected before changes.

New implementation lives in `server/outreach`, `src/components/outreach`, `src/shared/outreach`, two new migrations, new tests and these docs. The five existing files with integration changes are:

| File | Additive extension |
| --- | --- |
| `server/app.ts` | Mount role boundary, new APIs, internal evaluator and Outreach mailbox adapter |
| `server/routes/admin.ts` | Recognise Outreach only at explicitly permitted legacy entrypoints; add role to provisioning and team listing |
| `src/App.tsx` | New role-specific workspace branch and two outreach views |
| `src/components/CrmWorkspace.tsx` | Add two navigation entries |
| `src/components/AdminPanel.tsx` | Add Outreach to existing role selectors |

Communications implementation, billing, payments, subscriptions, reports, contact workflows, security capability defaults, authentication helpers, `is_staff()` and `is_admin()` are unchanged. The role constraint retains every existing value and adds `outreach`. Financial restrictive RLS policies return the same result as before for every existing role and deny the new role. No existing migration is edited. No data is migrated out of existing modules.

## Layers and storage

`entities.ts` is the allowlisted field/model contract; business configuration values are seeded into `outreach_settings` and edited by administrators. `models.ts` provides shared model types. `repository.ts` implements bounded pagination, projected queries, optimistic updates and audit reads/exports. `validation.ts` rejects protected fields, malformed dates, invalid references/options/numbers and formula-bearing CSV cells. `services.ts` aggregates KPIs, reports and alert conditions. `router.ts` authenticates from the verified Supabase user and reloads the profile role on every request.

The requested fourteen tables are created along with `outreach_settings`, `outreach_pipeline`, `outreach_tasks`, `outreach_notes`, `outreach_organisations` and `outreach_customer_context`. Every new table has id/created_at/updated_at/created_by/updated_by. Four weeks and monthly achievement are database-generated fields. Reference foreign keys prevent deleting directory rows that are in use. Client roles have no direct privileges on outreach tables or views: all operations go through the audited API. This deliberately centralises permissions, validation and configuration rather than duplicating application checks in permissive RLS policies.

`outreach_customer_directory` joins only explicitly selected profile fields to auth email for the service API. `outreach_community_monthly_summary` and `outreach_university_monthly_summary` are additional service-only reporting views. Customer responses never query subscriptions, payments, entitlements, financial metadata, auth metadata or legacy unclassified notes. Identity tags are not reused as outreach tags.

Writes run existing `audit_logs` inserts in the same database transaction through a trigger. Audit failure rolls back the write. Updates preserve original creator/time; deletes use a service-only transaction function to record the current deleting actor. Read/search/export/module access writes fail closed if auditing is unavailable. Legacy/API boundary decisions are recorded in the existing `security_events` system. Metadata contains module, record ID or request method/path, never record bodies or financial values.

## Permissions

| Area | Outreach |
| --- | --- |
| Outreach logs, opportunities, notes, societies, pipeline, tasks, KPI actuals, saved reports | Read/write |
| Community/university directories and organisations | Read; administrator manages |
| Customer records | Projected read and search |
| Reviewed legacy customer context | Read; administrator publishes |
| Communications | Read/write through isolated Outreach mailbox and existing mail engine |
| Customer Service tickets/shared mailbox | Denied |
| Existing administration, financial APIs and exports | Denied |
| Financial Supabase tables including own subscription/referral wallet | Restrictive policy denies |
| Configuration and alert evaluation | Administrator |

The role's explicit permissions ignore any stale staff_permissions values. Existing staff defaults are not reused for Outreach. Microsoft SSO cannot promote an Outreach account because the existing auto-promotion applies only to user/beta_tester. Global boundary checks all authenticated API calls; only Outreach receives its allowlist restriction. The allowlist permits `/api/outreach/*`, GET `/api/(v1/)admin/me`, and `/api/comms/*`; the Communications adapter additionally excludes shared ticket/contact-history endpoints and ticket-linked sends. Existing roles pass through unchanged after their role lookup.

The security requirement that no financial text can ever be seen conflicts with unrestricted access to a mixed-purpose shared mailbox and legacy free-text notes. This implementation resolves the structured-data exposure by isolating the mailbox and using reviewed context. Content classification, provider access policy and administrator review remain operational controls. It does not claim automated semantic detection of all financial language.

## Deploy to a dedicated test environment first

1. Install the root lockfile with `npm ci` and configure test Supabase values; never use production accounts for tests.
2. Apply `20261127150000_outreach_management.sql`, then `20261127150001_outreach_seed.sql`, using the normal migration process. The schema migration is ordered and one-time; the seed migration is safe to rerun and preserves edited settings. No production migration was applied during implementation.
3. Deploy the code through the existing deployment process. Root build is unchanged.
4. Assign a dedicated test user the Outreach role in existing Team access. Verify direct finance URLs and Supabase subscriptions return no financial records. Verify an existing staff/admin account retains its workflows.
5. Configure a dedicated Microsoft 365 Outreach mailbox and delegated identity. Set `M365_OUTREACH_MAIL_MAILBOX_ID`, `M365_OUTREACH_MAIL_REFRESH_TOKEN`, and preferably separate `M365_OUTREACH_MAIL_CLIENT_ID`, `M365_OUTREACH_MAIL_TENANT_ID`, `M365_OUTREACH_MAIL_COOKIE_KEY`. The existing mail configuration helper supports shared app/tenant/key fallback, but the Outreach refresh token is required and the configured mailbox must differ from Customer Service. Restrict this identity to the Outreach mailbox in Microsoft 365. Test reads and replies against test recipients. No provider credentials were changed by this implementation.
6. Configure `OUTREACH_AUTOMATION_TOKEN` as a random server secret and `OUTREACH_AUTOMATION_ACTOR_ID` as a dedicated administrator actor. Set repository Actions secrets `OUTREACH_AUTOMATION_URL` to `https://YOUR-TEST-HOST/api/internal/outreach-automation` and `OUTREACH_AUTOMATION_TOKEN` to the same token. Enable the new workflow for daily 08:00 UTC evaluation only after test verification. Its request is authenticated, uses no user cookies and records the actor in the existing audit system. Do not reuse a Supabase service key as this token.
7. Review directory URLs, contact data, report semantics, rule thresholds and targets. Starter names are provided; unknown URLs, populations and contacts are left empty rather than invented.

To roll back the UI/API, deploy the previous source. Keep the new database tables and constraint extension while Outreach accounts exist; do not drop audited records. Reassign Outreach users through the administrator role controls if disabling the capability. Existing modules do not depend on the new tables.

## API contract

All interactive endpoints use a verified `Authorization: Bearer <Supabase access token>` and return no-store responses. Invalid input returns 400; access denied 403; missing records 404; stale edits/references 409; storage/audit failures 503. Record updates/deletes require `If-Unmodified-Since` containing the exact `updated_at` string returned by the API (including fractional seconds), rather than an HTTP date rounded to seconds.

| Endpoint | Methods / purpose |
| --- | --- |
| `/api/outreach/me` | GET effective outreach access |
| `/api/outreach/schema` | GET allowlisted entities/fields |
| `/api/outreach/settings` | GET configuration |
| `/api/outreach/settings/:key` | PUT create/update; DELETE optional groups (admin) |
| `/api/outreach/records/:table` | GET list/export, POST create |
| `/api/outreach/records/:table/:id` | GET, PATCH, DELETE |
| `/api/outreach/customers` | GET projected search with offset |
| `/api/outreach/customers/:id` | GET projected customer, reviewed context, outreach notes/tasks |
| `/api/outreach/customers/:id/context` | PUT reviewed text context (admin) |
| `/api/outreach/dashboard` | GET `scope`, `month=YYYY-MM-01`, optional `format=csv` |
| `/api/outreach/reports` | GET same scope/month/export contract |
| `/api/outreach/automations/run` | POST evaluate selected month (admin) |
| `/api/internal/outreach-automation` | POST current month, dedicated token |

Record lists accept offset, limit (1–1000), sort, direction, search (plain words/email) and `filter_FIELD=VALUE`. CSV exports include filtered subsequent pages with a 100,000 row ceiling; reporting refuses oversized datasets instead of silently truncating. The university board is bounded at 1,000 cards and directs larger datasets to the paginated list. The current aggregation implementation loads complete allowlisted datasets and should be moved to a dedicated reporting worker as volume approaches that ceiling. Customer profile note/task lists are bounded at 1,000 records per customer.

## Metric definitions and known limits

Community monthly metrics derive from weekly logs; interaction progress derives from activity tracker totals. University contacts count distinct institutions within each month; response rates count contact attempts. Monthly overrides are authoritative for their specific metric. Success cards sum monthly values through the selected month. University year-to-date contacted counts distinct institutions across the year unless monthly actual overrides were entered, in which case the supplied monthly figures are summed. Partnership creation is attributed to the first time a pipeline card enters the configured active stage, recorded by a database trigger. Moving it away or editing notes does not change that first activation timestamp. These are activity reports rather than immutable snapshots. Content and directory changes can affect historical reports. Saved reports are selections, not frozen snapshots.

All statuses, types, names, targets and methods come from settings or directories. Metric keys are stable identifiers with explicit source formulas. Changing a label is safe; changing the reporting meaning of a configured outcome/type requires updating `report_semantics`. Follow-up counts use an explicit boolean rather than assuming every email was a follow-up. Adding new custom metric keys requires monthly actual entry; it does not generate a new source formula.

No live Microsoft 365, Vercel, PayPal, Shopify or Supabase production write was performed. Mail delivery and the deployed daily scheduler still require environment-specific acceptance testing.
