# Existing module and dependency review

Source baseline: `SHW-Digital-Services/Q`, main `453a39b83062f2a638dd73d0613be327f2589e31`.

The repository tree was inspected and the root application source, backend routes, scripts and migrations were retrieved at that fixed commit. There was no applicable AGENTS.md in the tree. The repository's Q-platform instructions require lint and typecheck separately; both were run. The nested IT Hub has its own configuration and was not changed.

| Existing capability | Implementation/dependencies inspected | Integration decision |
| --- | --- | --- |
| CRM access and authentication | `src/App.tsx`, `CrmAccessPage`, Supabase auth, `/admin/me`, `requireStaff` | Add new role branch; preserve existing sign-in and SSO provisioning |
| Customer records/contact management | `AdminPanel`, `CrmContacts`, admin CRM routes, profiles/auth users | Separate projected directory and reviewed context; existing customer endpoints remain denied to Outreach |
| Communications/email/tickets | `CommsPortal`, `CustomerEmailComposer`, `routes/comms`, Microsoft365MailClient, support routes, email-ticket migrations | Reuse mail router/composer with separate mailbox; do not modify existing mail or support implementations |
| Permissions and staff | `server/security.ts`, role constraint and profile protections | Leave staff capability defaults and security middleware unchanged; new-role boundary and explicit entrypoint extension |
| Products/billing/payments/subscriptions | `routes/billing`, admin finance endpoints, PayPal config, payment/referral/founder migrations | No code changes; add new-role-only restrictive policies |
| Shopify/customer merchandise | `shopifyCrm`, `shopifyAdmin`, merchandise identity RPC and operation ledger | No changes; Outreach denied legacy routes and financial tables |
| Audits | `audit_logs`, `security_events`, `writeSecurityEvent`, AdminAuditLogPage | Existing systems receive outreach events; new atomic write trigger |
| Tasks | `crm_tasks`, existing customer task scheduling | New outreach task table and UI; no changes to existing scheduling |
| Reporting/analytics | analytics engine, support analytics, administrative exports | New outreach services, views, pages and CSV paths; legacy reporting denied to Outreach |
| Notifications | CRM notifications, staff chat, existing assignment functions | Existing notifications unchanged; new alert list and evaluator |
| Knowledge/help/support | help centre, support requests, guides, feedback | Existing implementations unchanged; reviewed support summaries for Outreach |
| Organisations/opportunities | Existing repository does not expose all the separately named modules assumed in the specification | Add isolated outreach organisation directory/opportunities; do not invent or replace an existing workflow |
| IT Hub, publishing, customer archive, bans, premium and private personal records | Separate backend routes, frontend pages and package boundaries | No changes; Outreach cannot enter their APIs |

The shared CRM shell and role selectors necessarily receive the minimum routing/registration additions needed to reach the new capability. Existing financial, Communications, permission, support and reporting implementation files remain unchanged. This is not a claim that every possible live integration or production journey has been exercised: dedicated environment acceptance remains necessary.
