# Database security review

Reviewed 17 November 2026 against Q project `brnhalxydcakutxiregp`. This is a
partial release review, not a claim that all database security gates are closed.
The raw advisory response is retained in the ignored local artifact
`artifacts/supabase-security-advisors-20261116.json`.

## Prepared hardening

Migration `20261117115748_harden_legacy_admin_and_knowledge_search.sql` addresses
two mutable search paths and removes unnecessary client execution grants:

- `is_admin_user(uuid)` previously accepted `raw_user_meta_data.isAdmin`, which
  users can edit. No current application call, RLS policy or database-object
  dependency was found. The compatibility function now checks canonical
  `profiles.role = 'partner_admin'`, remains SECURITY INVOKER, fixes its search
  path and permits only trusted service callers.
- The hosted `protect_profile_access_fields` trigger is enabled. Its inspected
  body rejects authenticated/anonymous inserts or changes that elevate role,
  staff permissions or organisation. Thus table-level profile write grants do
  not allow self-service privilege escalation.
- `match_vetted_knowledge` already uses qualified table/operator names. Only its
  search path changes; its query body and existing execution grants are retained.
- `handle_new_user_profile` is an Auth signup trigger, not a client RPC. Client
  execution grants are removed; the trigger continues creating default profiles.

Fourteen combined account/availability/database tests pass, including editable
metadata, canonical role revocation, denied client RPC calls, protected profile
inserts/updates, legitimate self-service edits and signup-trigger execution by
the Auth database role. TypeScript passes. The PGlite fixture uses a placeholder
vector type only to test ALTER targeting/config and unchanged grants; it does
not prove real pgvector query semantics. Supabase migration CI must apply/lint
the real vector schema before rollout.

The migration is prepared in the review branch and has not yet been applied to
the hosted project. Refresh and record advisors after applying it.

Remediation references:
[fixed function search paths](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable),
[anonymous definer RPC access](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable),
[authenticated definer RPC access](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable).

## Reviewed intentional execution

`is_admin()` and `is_staff()` are SECURITY DEFINER predicates used by RLS.
Their inspected bodies check only `auth.uid()` against canonical profile roles;
they accept no arbitrary account ID. Their fixed search paths and narrow bodies
remain intact. Revoking their authenticated execution would break policies.

`consume_hosted_ai_allowance()` intentionally accepts authenticated calls. Its
inspected body rejects a missing `auth.uid()`, checks that caller's entitlement
and atomically increments only that caller's minute/day usage windows. It exposes
no target-user parameter. Restricting it to service-role calls would break its
existing user-token flow. These reviewed uses explain advisory findings; they
do not exempt future changes from review or replace live provider acceptance.

## Remaining review

- The 36 informational RLS-without-policy findings require per-table review of
  grants and service-only usage. Do not add permissive policies to silence them.
  [RLS advisory guidance](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).
- Leaked-password protection is disabled. Confirm the supported project setting
  and any plan requirement before changing configuration or accepting a cost.
  [Password protection guidance](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
- Complete real-account authorization, retention/export/deletion, recovery and
  restore checks in `production-readiness.md`. Passing these isolated tests does
  not close those operational gates.
