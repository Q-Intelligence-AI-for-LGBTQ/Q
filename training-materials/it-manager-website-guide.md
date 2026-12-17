# Q Intelligence IT Manager cheat sheet and operations guide

**Reviewed 25 November 2026 · Internal staff reference**

Use the quick checks during an incident, then find the affected feature in the tables. This guide covers the Q Intelligence website, personal app, staff CRM and their integrations as implemented in this checkout. Availability depends on the deployed release, environment settings, role and subscription. Confirm those in the affected environment before treating a missing feature as a fault.

## First five minutes

1. Record the failing route or tab, operation, expected result, first failure time with time zone, affected users, browser/device and any request or provider event ID. Use synthetic content to reproduce. Keep passwords, recovery links, tokens and private customer content out of incident notes.
2. Check the Better Stack status page and monitors. Open the affected public page and `GET /api/health` on the same host. HTTP 200 with API, database and Auth up confirms the core probe. HTTP 503 calls for `GET /api/health/supabase` and Supabase logs. A healthy probe still leaves feature-specific integrations to check.
3. In Vercel, select the affected project, environment and deployment. Check the production domain, deployment timeline and Runtime Logs for the failing route and time. Compare with the last known-good release and recent configuration or database migrations.
4. Trace the failing operation to the platform below. Check the upstream outcome before retrying a send, checkout, refund, webhook replay or other write. A timeout can occur after the upstream action succeeded.
5. For confirmed multi-user impact, assign an incident lead and a resolver, record the next update time, and coordinate through the existing Better Stack incident or CRM IT Hub. Verify recovery with the original user journey and its downstream result before closing.

| Symptom | Open first | Check next |
| --- | --- | --- |
| Domain fails, certificate error or whole site blank | Vercel → Domains, Deployments and Runtime Logs | DNS provider, browser Network, Better Stack |
| Landing page loads but Q stays on the waitlist | CRM → Site settings | Vercel and Supabase for the launch setting read |
| One person cannot sign in | Supabase → Authentication users and logs | Confirmation, account restriction, correct sign-in method and browser session |
| CRM Microsoft sign-in fails | Microsoft Entra → Sign-in logs | Supabase SAML provider, callback and CRM role |
| Journals or chat missing on one device | Original browser profile and Q account | Vault, recovery file and continuity settings before clearing browser data |
| Customer paid but Premium is locked | PayPal subscription and webhook history | Vercel Billing logs and Q entitlement in Supabase |
| Email arrived but no ticket appeared | Exchange Online → Message trace and shared inbox | Vercel cron, Graph mailbox access and Supabase sync progress |
| Local AI fails on one machine | Browser → WebGPU, Network and Console | Disk, model download, worker and browser policy |
| Hosted AI or email review fails for multiple users | Vercel logs for the affected route | Groq or OpenAI, depending on the configured provider |
| Shop order or refund differs from CRM | Shopify Admin order timeline | Q webhook delivery, customer matching and the CRM operation journal |

A 401 usually points to session or integration authentication. A 403 calls for the intended role, permission, entitlement or resource owner. A 429 calls for the response details and rate-limit source. For a 5xx, start with the Vercel request and follow its upstream error.

## Public website and customer access

| Feature | How it works | First checks and platform |
| --- | --- | --- |
| Homepage, launch/waitlist and staff preview | The launch setting controls access to the public app. Staff/Admin can reauthenticate with the same CRM account for a temporary preview. | CRM → Site settings for intended launch state. Check the public view in a signed-out window. For preview, verify the same eligible staff account and whether refresh ended preview. For a loading/error screen, check Vercel and Supabase. |
| Waitlist signup | The form validates signup, records it in Supabase and sends the operator a notification through Microsoft 365 after a new insert. Repeat addresses return an already-joined result. | CRM waitlist and Vercel `/api/waitlist` first. If the row exists, trace the configured recipient and Graph send in Exchange. A failed email can follow a successful signup. |
| About, Contact, legal, sitemap, robots and IT readiness | Public content is served through Vercel and Q's public routes. The IT docs host has its own homepage rewrite. Contact requests go to Q's CRM backend. | Check the specific host, route, rewrite and deployment in Vercel. For missing submitted contact requests, check CRM, Vercel and Supabase. For stale policies or trust copy, check the deployed source revision. |
| News and Updates | Public listings show eligible published posts and media. CRM publishing handles drafts, scheduled publication and archives. | CRM → Publishing for status, publication time and archive view. Check `/api/content` in Vercel, Supabase and media availability. |
| Help Centre, FAQs and help videos | Public `/help` and in-app Help present searchable published help. Help article drafts are reviewed and published as snapshots. Videos use configured publication and media links. | CRM → Communications → Help for reviewed/published revision. CRM → Publishing for video status. Check the public API and browser Network for broken video/media requests. |
| Roadmap and feedback | Visitors can see public roadmap items. Customer suggestions go through staff review before public roadmap publication. | CRM → Communications → Feedback. Check submission, moderation and publication state, then `/api/feedback` logs and Supabase. |
| Training | `/training` serves Q training content. `/crm-training` provides mock CRM practice. | Verify the route, audience and deployed frontend revision in Vercel. Use synthetic inputs for incident practice. |
| Developer portal and site API | `/developer` documents public resources. `GET /api/v1/site` provides the machine-readable directory. | Compare directory links with resource responses and check Vercel rewrites/runtime logs. For protected publishing, check the publisher configuration and permissions. |
| Merchandise storefront | The website links to the Shopify storefront at `merch.q-ai.online`. Shopify handles browsing, merchandise checkout and orders. | Shopify Admin → Domains, Products, Orders and payments. Check DNS for store-domain failures and the Q deployment for broken links. |
| Language, appearance and public widgets | Q stores presentation preferences on the device. Brevo tracking is consent-gated. The Q status widget depends on Better Stack. | Check current browser profile, selected language, consent and blocked scripts. Inspect Network/Console for CSP, content blockers or provider errors. Check Brevo or Better Stack only for its own widget or events. |
| Signup, sign-in and account recovery | Supabase Auth handles customer identity and sessions. The support workflow lets authorised staff review password requests and trigger provider recovery mail. | Supabase Auth users and logs for identity, verification and redirect. CRM → Account support for request status. For missing mail, check Auth email/SMTP logs and recipient delivery. Check CRM customer restrictions if login worked but access is blocked. |

## Personal app

| Feature | How it works | First checks and platform |
| --- | --- | --- |
| Private local AI chat | WebLLM uses WebGPU in a browser worker. The first run needs model assets and working device storage. | Browser Network and Console for download, worker or WebGPU errors. Check supported browser, GPU and quota. Test with a short synthetic prompt. |
| Hosted AI chat and AI guide generation | Q's server checks session, entitlement and usage before calling the configured provider. Groq is selected when configured, otherwise OpenAI. | Vercel `/api/q-ai/health` for configuration signal, then the failing route and reason code. In Q check entitlement and limits. In Groq/OpenAI check selected model, service errors, quota and billing. |
| Vetted knowledge, profile and context memory | Hosted retrieval can use OpenAI embeddings and Supabase vetted knowledge. Optional profile context and memory affect personalisation. | Confirm the customer's current account, AI mode and memory preference. For hosted retrieval, trace embeddings and the Supabase knowledge lookup. For profile saving, check the browser vault and account-scoped errors. |
| Crisis resources | The app can open its bundled country resource directory from the UI or through chat safety handling. | Check manual access and selected country in the affected browser. Route directory/content issues to the content owner and safety-routing issues to the app owner. Use synthetic text for verification. |
| Life Guides | Users open guidance, check off steps and save progress. Shared catalogue content can be managed in CRM. | For missing guides, check CRM → Life Guides status and Vercel `/api/life-guides`. For missing progress, check the original account, browser vault and continuity category. |
| Lived Experiences and Peer Knowledge | The app shows stories and supports personal saves/reflections. Shared Peer Knowledge contributions use a review workflow before public visibility. | For personal saves, check browser/account storage. For a missing shared submission, check CRM → Content review, moderation outcome and the Peer Knowledge API. |
| Journal and mood | Private device entries and check-ins feed the journal history. Selected categories can be included in continuity. | Check the original browser profile, signed-in account, vault and date filters. Investigate device storage or conflicts before any reset. |
| Guided programmes and journal insights | Programmes provide self-paced sessions and device-saved progress. Insights calculate 30-, 90- or 365-day recorded patterns from dates, mood ratings and tags. | Check Premium access, date range and recorded data. Trace report/catalogue errors to `/api/premium` in Vercel. Check the vault if answers or progress are missing. |
| Premium workspace | The planner tracks goals and habits. Rehearsal uses scripted prompts. Weekly reflections are saved on the device. The server gates editing by entitlement. | Check subscription/role and catalogue call first for access. For missing work, check the original browser account and backup. Premium workspace records are device-based. |
| Vault, app lock and disguise | This checkout gates private app data behind an account-bound IndexedDB vault with a separate passphrase. App lock and Notes disguise control on-screen access and presentation. | Confirm the deployed version, same browser profile and same Q account. Check vault unlock, quota or migration conflict. A Q password reset cannot recover the vault passphrase. Preserve recovery copies before clearing site data or changing browser profiles. |
| Backup, restore and cross-device continuity | Users export and import account backups. Eligible devices can opt categories into a cloud snapshot. Conflicting copies require a user choice. | Check selected categories, browser/account, last sync and revision conflict. Export both copies before resolving a conflict. Check Vercel `/api/premium` and Supabase for server failures. Downloaded backups contain plaintext personal data. |
| Free stuff downloads | Profile offers desktop backgrounds served as static files. | Check the requested image URL in browser Network and confirm that the Vercel deployment includes the file under /free-stuff/. |
| Privacy controls and account deletion | Q has device-data controls and account privacy operations. Device storage and server account records have separate lifecycles. | Confirm the exact action and account. Check browser storage for device actions, Vercel `/api/privacy` and Supabase for account actions. Use audit/operation evidence before retrying a partial deletion. |
| Subscription, founder offers and referrals | PayPal handles subscription approval and billing. Q tracks the local subscription/entitlement, offer eligibility and referral credit. | Check the Q account, plan/environment, provider subscription state, webhook delivery and local entitlement. For offers or referrals, trace eligibility, claim or credit in Q and Supabase before making adjustments. |
| Customer support and secure guest access | In-app Help opens support. Guest links can establish scoped access at `/support`. Replies can generate a generic Microsoft 365 email notice. | CRM → Communications → Tickets for ownership, conversation and notification status. Check Vercel `/api/support` for the guest session, then Graph and Exchange for email delivery. |

## Staff CRM

| Feature | How it works | First checks and platform |
| --- | --- | --- |
| CRM login, permissions and email signature | CRM uses Microsoft Entra SAML through Supabase, with Q role/permission checks. The workspace can require staff to save a signature before entry. | Entra sign-in logs → Supabase Auth callback → CRM role/custom permissions → signature status. Check each stage in order. |
| Customers and Contacts | The native CRM separates registered customer records from email contacts. Customer 360 groups identity, notes/tasks, activity, communications, entitlements and merchandise by customer. | CRM filters and customer ID first, then Supabase Auth and native CRM records. For an email-only contact, check whether the address uniquely matches a confirmed Q account before expecting a linked customer. |
| Account support and access restrictions | Staff act on password requests. Authorised admins manage eligibility, restrictions, roles and sign-in email changes. Email/password accounts need confirmation at both addresses for CRM-initiated email changes. Microsoft identities are managed in Entra. | CRM → Account support, Customers, Team access or Audit log. In Supabase check role, account and action status. In Entra check the Microsoft identity. In Exchange trace the CRM email change notices. |
| Communications tickets, assignment and Q replies | Tickets can originate from Q support or shared-mailbox imports. Staff assign tickets, set priority/due dates, reply and add internal notes. | Confirm filters, ticket origin, access and assignment. Check `/api/support` or `/api/comms`, then Supabase. For missing email intake or replies, use the mail checklist below. |
| Attachments and cleanup | Q support attachments use private Supabase Storage and ticket-scoped permissions. Microsoft email attachments are read from the mailbox. | Confirm source, owner, visibility, supported file type and size (Q support up to 2 MB each and ten per request). Check `q-support-private` for Q files and Graph for email files. After a purge, check the support cleanup queue if files remain. |
| Email contacts, templates, composer and history | Shared-mailbox messages create ticket/contact metadata. Microsoft 365 serves message bodies and attachments. Staff can send template or custom replies with their signature. Custom/edited messages can require AI brand review. | Check Exchange/Graph for mail content, Vercel for sync/send and Supabase for the ticket/history record. For review rejection, check the composer reasons. For review service failure, check Vercel and Groq/OpenAI. Preserve the draft. |
| Team chat and notifications | Authorised staff chat and CRM notifications use Q backend and Supabase records. Private conversations are scoped by membership. | Confirm correct staff account, conversation membership and recipient. Check `/api/staff-chat`, `/api/crm/notifications` and Supabase. |
| Online users and activity | Presence and activity come from app signals. CRM displays the resulting operational views. | Check that the user is in the expected app/session and inspect signal timestamps. Check `/api/presence`, `/api/activity`, Supabase and the admin access gate. |
| Content review, Life Guides and Help | Staff review Peer Knowledge and manage guidance. Publishing rights control public state transitions. Help has a separate draft, review and publish workflow. | Check the exact item and revision, role, moderation outcome and public endpoint. Check Vercel and Supabase for conflicts or failed writes. |
| Publishing and authorised publishers | Publishing handles News/Updates, Help Videos, archives and authorised publishing integrations. The social media manager role has limited CRM access. | Check publisher identity, scope, item state, scheduled time, revision and media. Trace publish failures in Vercel/Supabase and verify the public result after publication. |
| Community competition and newsletter | The admin competition workspace previews monthly finalists, records awards and manages newsletter delivery. | Check the month, finalist/winner state, destination and delivery status in CRM. Check Supabase, Vercel newsletter logs and the configured Slack channel before retrying. |
| Products and manual access | CRM manages products and Q entitlements and can start a PayPal subscription for customer approval. | Check active product, Q/PayPal product and plan mapping, entitlement source/expiry and whether the customer approved. Compare PayPal with Supabase and Vercel logs. |
| Merchandise orders and refunds | Customer 360 shows matched Shopify activity. Authorised staff can quote, create draft orders, invoice, cancel and refund. | Check confirmed customer email match, staff permission, Shopify app scopes and order state. For pending or failed operations, reconcile Shopify's timeline and the CRM operation journal before retrying. Check Printify or other fulfilment provider independently where applicable. |
| Customer archive, deletion, bans and audit | Admin views support archive download, removal, access restrictions and activity review. | Confirm intended customer ID, admin permission and action result. Check CRM Audit log, Vercel and Supabase for partial completion. Preserve the approved archive and incident evidence as required. |
| Integrations and Brevo | CRM integration views expose Brevo webhook events/metrics and related connection diagnostics. Brevo also runs website tracking where consent allows. | Compare Brevo event time/delivery with Q's event inbox and Vercel `/api/webhooks/brevo` logs. For missing browser events, check consent and script/network blocking. |
| Site settings, Vercel logs and IT Hub | Admins control launch, inspect recent logs, view service diagnostics and incidents, and manage integration events. | For wider deployment evidence open Vercel directly. For incident and status data open Better Stack. For IT Hub event failures check Q's logs and Supabase event records. |

## Integration checklists

### Microsoft 365 and Exchange

1. For inbound customer email, check Exchange Message trace and the shared mailbox folder and quarantine. Capture the message ID and received time.
2. If Exchange received it, check the configured Vercel daily `/api/internal/email-ticket-sync` invocation (08:00 UTC on Hobby). A 401 points to scheduler authentication. A 503 calls for mailbox/Graph and Supabase sync checks. Review the sync cursor and backlog before judging older mail missing; staff can sync tickets manually from Communications between scheduled runs.
3. For Graph access errors, check Entra app registration, consent, credential expiry, token refresh, mailbox permission and which identity is connecting. Check CRM sign-in and mailbox access separately.
4. For an outbound message, check whether Q reports send failure, brand-review failure, or success with incomplete history. Check Sent Items and Message trace before resending. For repeated across-domain delivery failures, check Exchange service health and the domain's DNS mail records, including MX, SPF, DKIM and DMARC as relevant.

[Microsoft 365 Communications](../docs/microsoft365-mail-comms.md) · [Customer email workflow](../docs/customer-email-workflow.md) · [CRM Microsoft SSO](../docs/crm-microsoft-sso.md)

### PayPal and Shopify

1. Match the provider ID, environment and timestamp with the Q account and request. PayPal owns Q subscription billing and Shopify owns merchandise orders.
2. Look up the provider-side status and event delivery before checking the corresponding Vercel route. Compare the event and local entitlement or order activity in Q/Supabase.
3. For mismatches, inspect configuration, record matching and processing errors. Confirm current payment, cancellation, refund or fulfilment state in the provider before retrying.

[PayPal setup](../PAYPAL_ENVIRONMENT_SETUP.md) · [Shopify CRM orders](../docs/shopify-crm-orders.md) · [Shopify event activity](../docs/shopify-crm-activity.md)

### IT Hub and webhooks

1. Use Better Stack for monitors, incidents and public status. Use CRM → IT Hub for Q service diagnostics and recent events. For missing deployment events, compare Vercel's delivery status with the configured IT Hub receiver and its event records.
2. For a Q-hosted webhook endpoint, check whether it is enabled, whether the sender used its matching read/write credential and whether the same event ID already exists. Inspect only the affected event metadata.
3. For outbound site publication events, compare publication state with the IT Hub queue, the dispatch scheduler, delivery attempts and receiver response. Check the receiver's verification settings and clock if a signed request is rejected.

[IT Hub service](../it-hub/README.md) · [Site webhooks](../docs/operations/site-webhooks.md) · [API endpoint monitoring](../docs/operations/api-endpoints-monitoring.md)

## Recovery and handover

- Record the incident start, affected features and users, deployment, request/provider IDs, confirmed cause or working hypothesis, changes made and their owner.
- For a deployment rollback, check schema compatibility with the target release. For missing columns, tables or permissions, compare migrations and RLS against the affected project before making database changes.
- Verify the user-visible action and its resulting state. For example, confirm both ticket intake and queue visibility, or both provider subscription status and Premium access. Use approved test identities and sandbox providers for synthetic writes.
- Record the recovery time, outstanding reconciliation and next owner. Update the Better Stack incident if one was opened.

[IT staff training](it-staff-one-day-program.md) · [IT manager incident practical](it-manager-practical/README.md) · [Browser vault details](../docs/encrypted-browser-storage.md) · [Premium features](../docs/premium-features.md) · [Help and support](../docs/q-help-support.md)
