# Q Intelligence IT Readiness

**Document type:** IT and service operations overview  
**Service:** Q Intelligence (`https://www.q-ai.online`)  
**Operator:** Scott Harvey-Whittle trading as SHW Digital Services  
**Reviewed:** 19 November 2026  
**Audience:** Customer IT, security, procurement, and service stakeholders

This document summarizes the service as represented by the application repository and its operational documentation. It is not an independent security certification, penetration test, contractual SLA, or confirmation of settings in provider consoles. Provider configuration and production status must be confirmed by the service owner.

## Service at a glance

Q Intelligence is a browser-based wellbeing, life-guidance, and personal-reflection service. The web application is built with React and TypeScript. Its API uses Node.js and Express. The documented production hosting target is Vercel, with Supabase providing authentication, PostgreSQL data services, and selected object storage.

The product includes user accounts, journaling and reflection features, optional cloud synchronization, local and optional hosted AI, support and help-centre functions, and role-restricted staff administration. Billing and selected operational workflows use external providers.

## Architecture and service dependencies

| Area | Implementation described in the repository |
|---|---|
| Web frontend | React 19, TypeScript, Vite; delivered as static assets |
| API | Node.js and Express; Vercel function entry point at `api/index.ts` |
| Hosting and edge delivery | Vercel project; custom domain `www.q-ai.online` is configured in the application settings |
| Identity and database | Supabase Auth and PostgreSQL; row-level security policies are maintained through versioned migrations |
| File storage | Supabase Storage for selected uploads and content |
| Payments | PayPal; payment credentials are handled by the payment provider |
| AI | On-device WebLLM is the private local mode; optional hosted AI uses configured server-side providers |
| Staff communications | Microsoft 365 / Microsoft Graph delegated access for configured mailboxes |
| Marketing and event integrations | Brevo and optional webhook integrations |
| Monitoring and operations | Better Stack integration and an in-product IT Hub; Vercel and Supabase diagnostics are optional integrations |
| Source and release controls | GitHub Actions workflows cover CI, CodeQL, dependency security, legal-file checks, trust checks, and Supabase migrations |

Provider availability, region, retention, contractual terms, service tier, and support entitlement depend on the accounts and configuration selected by the operator. Refer to the published Processor Register and DPA for processing disclosures.

## Data protection and security controls

- Authenticated customer records are protected with Supabase Row Level Security and application authorization checks. Privileged actions require server-side role verification; selected sensitive mutations require recent, higher-assurance sessions.
- The Supabase browser key is an anonymous/public key intended for use with database policies. Service-role keys and provider credentials are server-side secrets and must never be exposed in browser variables or bundles.
- Browser transport and security response headers are configured in `vercel.json`, including HTTPS strict transport security, content security policy, frame restrictions, and MIME/referrer protections.
- API requests are rate limited. Health checks cover the API and basic Supabase Auth/PostgREST availability; they do not exercise every user journey or external provider.
- Private AI mode performs inference on the user's device after model assets are downloaded. Hosted AI is optional and sends user-selected input through server-controlled provider APIs; client-side PII masking is described in product documentation. AI features are not a substitute for crisis or clinical services.
- Browser-stored journal data and user-created exports are not encrypted by Q. Device security and safe handling of downloaded exports remain important.
- Security, privacy, cookie, acceptable-use, AI disclaimer, and processor documentation are published with the service. See the related references below.

## Availability, monitoring, and support

Q publishes a service status page at [q-intelligence.betteruptime.com](https://q-intelligence.betteruptime.com/en). Monitoring integrations and suggested checks are documented in the repository, but this document does not verify that every monitor, alert destination, or escalation policy is currently enabled.

The service does not publish a guaranteed uptime target or contractual restoration time. The public SLA sets support hours as Monday to Friday, 09:00–17:00 UK time, with response objectives by incident priority. These are support response objectives, not resolution guarantees.

Recommended operational checks include the public website, `/api/health`, `/api/health/supabase`, AI provider configuration health, and public content/help read endpoints. Stateful actions, customer data, payment flows, email sending, and webhook processing should be validated only through controlled staging or real operational telemetry.

## Resilience and recovery

The repository documents continuity and operational processes but does not state production Recovery Time Objectives (RTOs) or Recovery Point Objectives (RPOs). Database backup schedules, point-in-time recovery entitlement, retention, restore testing, and file-storage recovery should be confirmed in the Supabase project and recorded by the service owner before an organization relies on a specific recovery commitment.

For a recovery or major incident, the service owner should first check the Vercel deployment and function logs, Supabase health and database logs, provider status pages, and the Q status page. Preserve relevant timestamps, deployment identifiers, request IDs, and sanitized error details. Do not place customer prompts, journal content, access tokens, or raw sensitive payloads in incident notes.

## Change and release management

The repository is the source of truth for application code and database migrations. GitHub Actions provides automated checks. Vercel deployment behavior depends on project and Git integration settings. Database schema changes are represented by ordered files under `supabase/migrations/`; deployment workflows use configured GitHub secrets and project linkage.

Before a production release, the operator should confirm the intended commit and Vercel environment, review successful CI/security checks, apply required database migrations in order, and verify public and authenticated critical journeys. Rollback of application code does not automatically reverse database migrations or external provider changes; migration-specific recovery must be planned separately.

## Operational ownership and access

The repository identifies the operator as Scott Harvey-Whittle trading as SHW Digital Services. Administrative functions are role restricted. Keep individual accounts, grant least privilege, review staff access when responsibilities change, and revoke provider sessions or credentials when access is no longer needed. Do not share production credentials through this page or other public documentation.

Production secrets are configured outside source control. `.env.example` lists variable names for supported integrations, but the live values and whether each integration is enabled must be checked in the relevant hosting/provider consoles. Never copy secret values into this document.

## Readiness items to confirm with the service owner

The following are account-level facts that cannot be established from source files alone:

1. Confirm that `it-docs.q-ai.online` is attached to the intended Vercel project and its DNS record is active.
2. Confirm production and preview environment separation, deployment protection, branch controls, and who can promote or roll back releases.
3. Confirm Better Stack monitors, alert recipients, on-call/escalation arrangements, and incident ownership.
4. Record Supabase backup/PITR settings, retention, restore procedure, and latest restore exercise; set and approve RTO/RPO if required.
5. Confirm the production Supabase project has all required migrations and review its Auth, database, storage, and RLS settings.
6. Confirm provider account ownership, billing, API quotas, webhook destinations/secrets, and recovery contacts for PayPal, AI providers, Microsoft 365, and Brevo as applicable.
7. Confirm current data-processing agreements, subprocessors, transfer safeguards, and retention settings for enabled providers.
8. Agree the customer-specific support and security incident contacts and any contractual availability requirements.

## Related documentation

- [Security Policy](https://www.q-ai.online/legal/security)
- [Privacy Policy](https://www.q-ai.online/legal/privacy)
- [Processor Register](https://www.q-ai.online/legal/PROCESSORS)
- [Data Processing Agreement](https://www.q-ai.online/legal/dpa)
- [Service Level Agreement](https://www.q-ai.online/legal/sla)
- [API monitoring and endpoint inventory](operations/api-endpoints-monitoring.md)
- [Threat model](threat-model.md)
- [Supabase migration history](supabase-migration-history.md)
- [User, staff, and admin guide](q-user-staff-admin-guide.md)

---

This overview should be reviewed when architecture, providers, operational ownership, or recovery arrangements materially change.
