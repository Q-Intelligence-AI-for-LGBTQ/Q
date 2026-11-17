# Production readiness evidence

This is the release gate for Q. An unchecked item is unverified or incomplete,
not an assertion that production is broken. Record the commit, environment,
date and evidence when closing each gate. Do not record secrets or user content.

## Reproducible release

- [x] Install root dependencies using the committed lockfile (`npm ci`).
- [x] Root TypeScript check and production build pass on that installation.
- [x] IT Hub installs from its lockfile and builds separately.
- [x] All isolated feature regression suites pass, including AI safety,
  Premium, Shopify, support, communications, notifications and permissions.
- [ ] CI runs the release gates and passes on the release commit.
- [ ] Identity lookup migration correction is included in the release commit.

## Deployed application

- [ ] Reconcile repository migrations with hosted history and actual schema;
  verify service-only grants, RLS and retention jobs.
- [ ] Confirm production deployment matches the release commit and required
  integrations are configured without exposing server credentials.
- [ ] Verify public routes, health, redirects, response headers and error paths.
- [ ] Exercise registration, email verification, sign-in, password recovery,
  account switching and logout using dedicated test accounts.
- [ ] Exercise journal, mood, guides, chat, backup import/export, offline
  recovery and mobile navigation in a real browser.
- [ ] Verify paid/free/expired access, PayPal renewal/cancellation/webhooks,
  two-device continuity conflicts and export/deletion after expiry.
- [ ] Exercise staff/admin access, MFA, support replies and mailbox integration;
  verify ordinary users cannot access privileged endpoints.
- [ ] Verify Shopify scopes, invoices, checkout, refunds, cancellation,
  webhook delivery and supplier handling in a dedicated test store.
- [ ] Check whether approved Shopify policy edits have been published.

## Privacy, safety and operations

- [ ] Complete the documented browser-storage encryption migration, including
  account separation, migration, key loss, multiple tabs, quota and recovery.
- [ ] Run live-model adversarial and high-risk-response evaluation in a test
  environment; retain results alongside deterministic safety fixtures.
- [ ] Review production security advisories and document exceptions.
- [ ] Verify retention, privacy export/deletion and subscription deletion holds.
- [ ] Perform and record an isolated backup restore, including schema, RLS,
  privacy controls and measured recovery time.
- [ ] Verify monitoring, alert delivery, operator access and incident procedure.
- [ ] Reconcile deployed tracking/consent behaviour with approved policies.

## Current evidence

14 November 2026: root TypeScript, local AI, deterministic AI safety,
Premium and public-trust checks passed; all 22 Shopify checks passed.
HTTP checks required localhost access outside the sandbox. These results
preceded a fresh lockfile installation and must be rerun for the release.
The production build exposed an incomplete local dependency installation
(`@jridgewell/trace-mapping/dist/trace-mapping.mjs` missing). A fresh `npm ci`
restored it; TypeScript and the frontend/server production build now pass.
Memory profiles, saved lived experiences and sync metadata are now scoped to
the signed-in account. Explicit-account backups read and restore that account's
records even if a different account is currently active. Legacy unscoped device
records are preserved and are not automatically attributed to a signed-in user.
This fixes account isolation, not encryption at rest.
Premium, all 22 Shopify checks, local AI, deterministic AI safety, public
trust, support conversations, CRM workspace, communications and CRM drafts
passed after the clean installation. Communications fixtures now exercise
Microsoft Graph rather than the obsolete provider protocol; they exposed and
verified fixes for HTML signature rendering and unread-folder counts. CI now
runs the Premium, AI safety, Shopify, support/workspace and communications/draft
checks as well as its existing checks. The updated workflow has not yet run
on GitHub for this worktree.
No broad production acceptance or
restore claim is established by these local checks.

14 November 2026, final local gate: `npm run check:release` passed all 22
fail-fast gates (including every isolated feature script, types and build).
CI invokes this same gate after the separate IT Hub build. Production-only
`npm audit --omit=dev --audit-level=high` reported zero vulnerabilities.
The staff-permission API now accepts custom `merchandise.write` grants and
rejects invalid account IDs; its isolated API test verifies admin-only access,
duplicate removal and protection of non-staff roles. CRM notification tests
now verify restrictive custom capabilities, staff defaults and partial outages.

The read-only public-site audit passed for pages, initial assets, crawl files,
404 handling, redirects and verified TLS. The live Supabase health endpoint
returned 200 with database/auth up. Anonymous CRM notifications and Admin `/me`
returned 401. Those API responses included no-store, CSP, HSTS and nosniff.
These checks do not prove signed-in journeys or that production has this
worktree's fixes. The audit report is in ignored
`artifacts/public-trust-audit.json`.

Hosted history was missing `20261110213240_shopify_crm_order_management`
despite its schema already being present. Inspected table columns, constraints,
all four indexes, RLS, grants, completion-function body and function ACL against
the migration, then recorded only the missing history entry. No schema SQL
was replayed and no customer operations were performed.

Encrypted persistence foundation: `check:secure-storage` passes ten tests using
real WebCrypto and a pinned test IndexedDB implementation. Version 2 records
bind the ciphertext to its key/revision, edits use atomic compare-and-swap,
and writes/deletes acknowledge transaction completion rather than request
success. Abort/quota, wrong-key, tampering, concurrency and legacy migration
tests pass. TypeScript passes. This gate is now part of `check:release`.
Application consumer migration is still incomplete; see
[`encrypted-browser-storage.md`](encrypted-browser-storage.md). This evidence
does not close the encryption or browser acceptance gates.

Vault session/unlock checkpoint: eleven account-vault tests and five isolated
real-Chrome flows pass. The tested boundary covers account-scoped handles,
explicit setup vs unlock, locked reads/writes, stale tabs, queued migration
conflicts, quota failures, preserved sources, mobile form validation/focus,
reload recovery, account changes during preparation and support/sign-out
access. TypeScript and the production build pass. CI installs Chromium and
includes these checks in the shared release gate. The fixture is excluded
from deployment uploads. The boundary is not yet connected to the production
app's plaintext consumers, and copied plaintext is not yet removed; those
remain required migration work rather than completed encryption evidence.
The full dependency audit, including the pinned browser-test dependencies,
reported zero vulnerabilities at this checkpoint.

Typed encrypted application API checkpoint: nine focused tests cover private
app records, overlapping journal/chat/guide edits, immutable save inputs,
wrong-account and locked denial, quota, all-or-nothing backup restore, invalid
record recovery and safe source links. The journal browser fixture now calls
this app API and all five browser flows pass. The normal application still
uses legacy persistence; this is not evidence of completed screen migration.
Awaited UI saves, continuity/workspace/drafts, plaintext cleanup and normal
application acceptance remain open. The additional API check is in the shared
release gate.

Legacy consumer account-switch regression: reflection reads/bookmarks and failed
submission drafts now capture an explicit owner; submission also verifies that
the returned session token belongs to that owner. Cancelled reads cannot merge
the next account's local stories. Profile/guide/journal/mood pending-sync updates,
backup restore and delayed backup sync actions use the same explicit owner as
their data writes. Three targeted regression tests cover delayed fallback,
existing pending counts in another account, bookmarks and restore. The check is
included in the release gate. This closes another isolation gap in the currently
used legacy consumers; it does not complete encrypted-storage migration.

Journal screen cutover checkpoint: the local main app now mounts behind the
account vault, with crisis/disguise controls outside the unlock boundary.
Journal, mood and insights use encrypted records; saves wait for commits and
retain entered fields on failure. Fourteen vault tests pass. The five existing
Chrome boundary stories passed; the two new actual-component stories passed
after correcting a whitespace-sensitive status assertion and giving the
multi-reload story sufficient total time. They cover quota retry, no plaintext
write, reload recovery, persisted deletion and exact mood-tag recovery. The
mobile screenshot was inspected. TypeScript passes and the production build
compiled the cutover. This is isolated browser evidence, not signed-in hosted
acceptance. Backup, continuity, data-clear controls and other consumers still
require migration; this intermediate branch must not be deployed.

Personal consumer/data-control checkpoint: profile, saved reflections, guides
and chat now call encrypted app storage, alongside the journal/mood consumers.
Backup export/restore and current-account erasure operate on the vault. Failed
saves preserve input or in-memory generated messages/guides; retrying chat saves
does not call the AI provider. Restore atomically pauses continuity. Thirteen
app-storage tests passed; the strengthened atomic restore case passed, and five
erasure cases passed after adding detection of newly appearing plaintext keys.
Three new actual-component browser stories passed for restore/download,
erasure/reload and crisis-chat persistence retry. The chat assertion was corrected
to wait for committed-save completion rather than a busy button's label change.
TypeScript and the production build pass. These are isolated fixtures, not
production signed-in/provider acceptance. Programme/Premium workspace writers,
continuity/recovery, CRM drafts, source cleanup/recovery UX, remaining screen
acceptance and root sync metadata still require work. Do not deploy this branch.

Programme/workspace/continuity checkpoint: the remaining personal editors now
commit encrypted drafts explicitly. Continuity settings, baselines and recovery
snapshots use the vault; selected pull data, recovery and baseline commit
atomically. Intervening local edits, config changes, invalid cloud records and
wrong-owner callbacks are rejected. Main sync metadata reads encrypted storage.
Nine new private-workspace tests and the 14 existing app-storage tests pass.
Four new browser stories pass for workspace/programme quota retry/reload,
continuity conflict/recovery download, and programme read/export after expiry.
Category selection was changed to a local draft applied on Enable after the
first browser check exposed asynchronous checkbox lag. The mobile workspace
render was inspected. TypeScript and the production build pass; test-only
Premium transport routes are absent from production JavaScript. These are
isolated fixtures, not live billing, hosted authentication or two-device
acceptance. CRM drafts, general source cleanup, recovery/conflict UI, remaining
screen/provider acceptance, restore drills and release deployment remain open.

15 November 2026 stabilization checkpoint: branch `codex/production-readiness`
is published in draft PR 57. GitHub Application CI run 43770821310 passed all
28 isolated release gates, including all 14 browser stories, the IT Hub build
and the frontend/server build, on `f4a37318f36df02d35bdfd4073f15228746de84b`.
The security workflow's production dependency audit passed and its secret scan
reported no leaks, but artifact uploads failed because account storage quota
was exhausted. Dependency review is unsupported by the current private-repo
configuration. Those workflow failures have not been suppressed.

The existing `shw-digital/q` preview lacked Supabase URL/public-key environment
variables. Added only the Q project's public URL/publishable key for this branch
and rebuilt the preview; server credentials remained managed by Vercel. A live
390px Chrome check reproduced the Disguise button blocking Reject analytics.
Commit `0a1527a4783210d6164634c064e5673a8253a770` moves that unauthenticated
control to the existing upper-left placement. TypeScript and Vercel build pass.

Hosted diagnostics now pass at
`https://q-git-codex-production-readiness-shw-digital.vercel.app`: `/app` and
`/crm` return 200 with usable email/password forms, a synthetic invalid-login
probe reaches real Supabase authentication and returns `invalid_credentials`,
database/auth health reports up, and anonymous `/api/v1/admin/me` returns 401.
The deployed browser bundle contains the correct public project configuration.
No real account credentials, mail, orders or payments were used. This proves
entry-point operation, not successful real-user/staff sessions or business
provider acceptance. The 30-minute stabilization target was exceeded while
diagnosing configuration and mobile overlap. Production remains unchanged.

`vercel curl` created a managed automation bypass secret during the first
protected health request. Follow-up browser diagnostics use the short-lived
project OIDC header. The single CLI-created automation secret was subsequently
removed using its exact identifier, without changing SSO protection.

Application CI also passed on deployed commit `0a1527a` (run 43772956421).
Its secret scan flagged the intentionally public Supabase publishable key in
the hosted configuration diagnostic. `.gitleaksignore` records only that exact
historical fingerprint; it does not exclude the file or disable any rules.
CodeQL analysis cannot upload because code scanning is not enabled for this
private repository. Artifact storage quota and dependency-review availability
also remain platform blockers; no security failures have been suppressed.

Private migration conflict recovery: preparation now retains an unlocked,
account-bound recovery handle while keeping private consumers unmounted. Users
can download the vault values and conflicting legacy versions in a labelled
plaintext file, then explicitly keep encrypted versions without deleting sources.
Changed sources require a new export/confirmation, stale vault revisions reject
the operation, and quota failures remain retryable. Other uncontested categories
still migrate normally. Switching accounts revokes the recovery handle.

All 17 vault tests and 14 app-storage tests passed. Four targeted real-Chrome
stories passed (wrong passphrase, failed preparation, recovery download/quota/
reload, and changed-source/account-switch recovery). The mobile recovery render
was inspected. TypeScript and the production build passed. These are isolated
browser/storage checks, not hosted signed-in acceptance; CRM drafts, general
source cleanup, key-loss/eviction recovery and the live provider gates remain open.

16 November 2026, profile/account request isolation: profile upserts and Auth
metadata/password updates now use the verified owner's captured access token.
They reject mismatched sessions, insecure/lookalike project origins and redirects.
Vault lock, account changes and unmount cancel pending profile/privacy/referral
requests; late responses cannot invoke another account's UI callbacks. Failed
profile commits/password requests retain inputs, and late profile reads cannot
replace new edits. Both supported server privacy levels now load correctly.

Account startup refreshes display identity with the session's explicit JWT,
without rewriting the SDK cache. Superseded initial sessions, old identity
responses and responses predating a successful profile save are ignored.
Twelve focused account request/identity tests and two actual-component Chrome
stories passed. The extended profile story also verified high-privacy reload
and was rerun successfully; its mobile render was inspected. TypeScript and
the production build passed (the initial sandboxed build hit worker realpath
EPERM; the normal build with local filesystem access passed). The shared
release runner now includes this account check, bringing its total to 29 gates.
No real account password, deletion, referral invitation or provider operation
was used. Hosted signed-in acceptance and the remaining release gates stay open.

16 November 2026, startup availability: the hosted database launch setting was
confirmed enabled with an unchanged 10 November timestamp after the preview
briefly showed maintenance. The public API previously mapped missing service
configuration and query errors to `enabled:false`; the frontend also rendered
maintenance before the first request completed and on failed polls.

The endpoint now returns opaque, non-cacheable 503 errors for unavailable or
malformed reads, while deliberate false/missing settings retain maintenance.
The app shows an accessible checking/retry view until its first valid setting,
without mounting the landing page/video prematurely. Failed subsequent polls
retain the last known setting and mounted work. New reads and confirmed manual
changes supersede older replies. Polls do not cancel an in-flight request before
its 20-second deadline; timeout exposes retry directly even if fetch cancellation
has not settled. CRM and the existing public support routes remain independent.

The availability HTTP regression covers enabled, disabled, absent, malformed,
query-error, thrown-error and missing-configuration responses. All 13 combined
account/availability checks pass. Three real-Chrome stories pass for loading,
keyboard retry, retained work, stale/manual-setting ordering and an actual
20-second timeout. An initial virtual-clock timeout check was replaced after
it exposed reliance on abort-promise settlement; the deadline now updates UI
directly. Mobile retry layout was inspected. TypeScript and production build
pass; browser fixtures are absent from production JavaScript. No hosted launch
setting was changed. Full release CI and hosted verification must cover the
resulting commit before this closes its release checkpoint.

17 November 2026: commit `ed13f3a` passed all 29 Application CI release gates,
including 21 browser stories. After refreshing the expired local Vercel OIDC
token through an ignored development-environment file, the hosted personal/CRM
entrypoint check passed, including synthetic invalid-credentials handling,
database/auth health and anonymous admin denial. The diagnostic now rejects
protection-page redirects before interacting with login fields and supports a
fresh environment file without changing deployment protection.

The hosted database advisory review found two mutable function search paths
and an unused legacy admin helper that trusts editable user metadata. A CLI-
generated migration now uses canonical protected roles, restricts the legacy
helper to service callers, fixes search paths and removes client RPC grants
from the signup trigger. Fourteen account/availability/database tests and
TypeScript pass, including signup-trigger and self-service role-escalation
regressions. No hosted DDL has yet been applied. See
`database-security-review.md` for reviewed intentional predicates and remaining
advisories. Real signed-in acceptance is being arranged with the user's test
accounts; production deployment and the other listed gates remain open.
