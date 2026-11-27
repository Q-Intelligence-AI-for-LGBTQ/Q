# Outreach verification

Validation used local test fixtures only. No production records, credentials or provider settings were changed.

| Check | Result |
| --- | --- |
| Root `npm run lint` | Passed |
| Root `npm run typecheck` | Passed separately |
| Root `npm run build` | Passed |
| New unit, dashboard rendering, reporting, CSV and permission tests | Passed |
| New migration/RLS/audit/concurrency tests on PostgreSQL (PGlite) | Passed |
| New HTTP API integration tests against the actual SQL repositories | Passed |
| Existing `check-staff-permissions.ts` | Passed |
| Existing `check-comms.ts` | Passed |
| Existing email-brand-review, admin audit, Shopify CRM/order and merchandise identity suites | 26 tests passed |
| Existing `check-premium.ts` | Passed |
| Existing `check-crm-workspace.ts` | Fails with `Support request not found`, expected 201 / received 404 at line 150; identical failure reproduced on an isolated unchanged snapshot of main `453a39b` |
| New browser UI test | Added, but execution blocked: installed Chromium launcher points to a missing binary and Playwright browser download returns HTTP 403 in this workspace |
| Live Microsoft 365 send/receive, deployed scheduler, production migrations | Not run; require dedicated environment configuration and acceptance testing |

The ten new executable tests cover substantially more assertions: direct finance route/alias denials, stale staff permissions on Outreach accounts, authentication, role separation, admin-only configuration, projected customer fields, protected-field rejection, mutable settings used by validation, generated totals, exact timestamp concurrency, delete actor attribution, audit rollback, financial RLS including the user's own subscription, safe seed reruns, target thresholds, year boundaries, referrals over completed months, overdue follow-ups, CSV escaping, report denominators and HTTP exports. Partnership first-activation timestamps are also tested.

Reproduce with:

```sh
npm ci
npm run lint
npm run typecheck
node --import tsx --test scripts/check-outreach.test.tsx scripts/check-outreach-api.test.ts
node --import tsx scripts/check-staff-permissions.ts
node --import tsx scripts/check-comms.ts
node --import tsx --test scripts/check-email-brand-review.test.ts scripts/check-admin-audit-log.test.ts scripts/check-shopify-crm.test.ts scripts/check-shopify-orders.test.ts scripts/check-merchandise-identity.test.ts
node --import tsx scripts/check-premium.ts
npm run build
```

For UI execution in an environment that permits browser installation:

```sh
npx playwright install --with-deps chromium
node --import tsx --test scripts/check-outreach-browser.test.tsx
```

Alternatively set `OUTREACH_CHROMIUM_PATH` to a working Chromium executable. The browser test uses deterministic API fixtures; the separate API tests exercise the actual database. The new Outreach checks workflow runs both. The existing workspace failure is documented rather than repaired because its support-ticket behaviour lies outside this requested additive change.
