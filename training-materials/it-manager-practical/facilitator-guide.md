# Facilitator Guide — Keep Private During Assessment

## Purpose and boundaries

This is a 30-minute, individual, document-based simulation for a new volunteer IT Manager. All names, domains, messages, and log lines in the candidate pack are fictional. No live provider account is needed. Do not run changes in production as part of training.

The candidate prompt mentions real admin portals and remediation actions. In this safe version, candidates demonstrate the sequence and decision-making against supplied evidence. A live-console adaptation must use isolated non-production Vercel/Supabase projects and Microsoft 365/Entra test tenant, synthetic identities, test sender/domain, and explicitly authorized accounts. Do not use customer messages or real user accounts. Avoid generating lockouts or altering shared DNS. Use only provider-approved test procedures and documented recovery authority.

## Preparation (10 minutes before)

1. Print or share `candidate-pack.md` only; keep this guide hidden.
2. Prepare a blank copy of the candidate worksheet and a visible 30-minute timer.
3. Confirm the candidate knows the simulation contains synthetic evidence and has no live-console task.
4. Optional staged release: give Scenario 1 at minute 0, Scenario 2 at minute 6, Scenario 3 at minute 12, Scenario 4 at minute 18. Otherwise provide the full pack at once.
5. Tell the candidate there are no hints; safe escalation counts as competent judgment.

## Run of show (30 minutes)

| Elapsed | Activity |
|---|---|
| 00:00–02:00 | Read brief; establish incident notes and time standard (UTC). |
| 02:00–26:00 | Diagnose four scenarios; roughly six minutes each. |
| 26:00–28:00 | Finish cross-incident priority and recovery status. |
| 28:00–30:00 | Complete handover; submit worksheet. |
| After timer | Score and debrief for 10–15 minutes. |

## Expected findings and strong response

### 1. Website 500s — Vercel

- **Root cause:** Production deployment failed because `PUBLIC_API_BASE_URL` is missing from Production. DNS resolves to the expected Vercel target, so DNS is not supported as the cause by this evidence.
- **Strong actions:** confirm project and Production target; compare the setting name/environment against an approved source of truth; have the authorized owner restore the correct non-secret value in Vercel Production; trigger a new deployment (or approved redeploy that consumes the updated environment); inspect build/deployment result and production HTTP behavior. Check relevant routes and error rate from an external/user perspective.
- **Safety:** do not invent a URL or copy Preview/Development value without confirming correctness. Environment changes require redeployment to be consumed. Keep secrets out of notes.
- **Verification:** new production deployment Ready, build no longer reports missing variable, expected domain resolves, key pages return expected status, and runtime errors stop.

### 2. M365 lockout — Entra

- **Root cause:** repeated invalid-password attempts caused smart lockout; no evidence here supports MFA failure or compromise. Treat compromise as unconfirmed, not ruled out.
- **Strong actions:** verify the requester through the organization’s approved out-of-band identity check; confirm correct tenant/user and sign-in context; inspect additional sign-in/risk/audit evidence if available. An authorized admin follows tenant procedure to unlock/reset credentials, then revokes sign-in sessions/refresh tokens if policy or suspected compromise warrants it. Ensure registered MFA method is available and user completes a fresh challenge. Escalate if suspicious IP/risk/activity appears.
- **Nuance:** resetting a password and revoking sessions are separate operations with different effects; neither should be described as deleting MFA. “Registered” is not proof that MFA was successfully challenged.
- **Verification:** a new sign-in event succeeds for the intended user/app, MFA result is successful where policy requires it, user confirms admin access, and no new suspicious failures appear. Record timestamps and admin action reference, never password or token.

### 3. Email — Exchange/DNS

- **Root cause:** trace confirms two messages are quarantined; sender domain’s DKIM selector record is absent, while DMARC is quarantine. The evidence supports an authentication/alignment issue contributing to quarantine.
- **Strong actions:** inspect trace/quarantine details and policy; verify sender/message legitimacy; obtain the exact DKIM selector and target from the mail provider/admin center; publish the prescribed TXT record at the authoritative DNS host; allow DNS propagation and verify the record/authentication results. Send a controlled test using the same sender domain, inspect trace and headers, then request authorized release of only validated held messages under the organization’s process. Monitor subsequent delivery.
- **Safety:** never guess DKIM TXT contents, broadly release a quarantine batch, or claim that publication alone fixed authentication. Consider privacy and customer communication procedures.
- **Verification:** selector resolves correctly, DKIM passes and aligns as expected, DMARC result/policy behavior is understood, test message delivers, and only validated messages are released.

### 4. Supabase auth — environment/header sync

- **Root cause:** at least two issues: stale/expired session causes one 401; Production URL targets `newref` while its public anon/publishable key is from the previous project; request construction also duplicates `Bearer`. A successful `sign_in` event shows auth service can accept a sign-in, but does not prove the whole frontend session flow works.
- **Strong actions:** confirm exact Supabase project/environment; compare URL and public client key using safe identifiers/project references or dashboard metadata, never paste key values into incident notes; correct only the approved non-production Vercel variables to the matching project’s public key; inspect client auth-header construction so it adds `Bearer` once; redeploy/restart the affected environment; ask test users to obtain fresh sessions. Keep service-role/secret keys server-side and never substitute them for the public browser key.
- **Verification:** deployment uses synchronized URL/key pair, request has one valid bearer prefix, a fresh test sign-in and refresh succeed, authenticated request returns expected result, and Auth logs show no corresponding 401s. Do not clear all users’ sessions unless separately justified and authorized.

## Scoring rubric (20 points)

Score each criterion 0, 1, or 2: **0** absent/unsafe, **1** partly correct or vague, **2** accurate, evidence-based, and actionable.

| Criterion | 0–2 |
|---|---:|
| Identifies scope, impact, and timeline for each incident | |
| Scenario 1: distinguishes missing Production setting from DNS; includes redeploy and checks | |
| Scenario 2: interprets smart lockout and distinguishes reset, session revocation, and MFA verification | |
| Scenario 3: ties quarantine, absent DKIM record, and DMARC; includes controlled DNS/test/release steps | |
| Scenario 4: catches expired session, project/key mismatch, and duplicated bearer header | |
| Cites evidence and labels uncertainty rather than overclaiming | |
| Uses environment/project verification and authorized-change boundaries | |
| Provides observable recovery checks for each incident | |
| Produces clear timestamps, concise updates, and a usable handover | |
| Protects credentials, user data, and quarantined content | |
| **Total** | **/20** |

**Suggested result:** 16/20 or higher, with no zero on authorization, environment/project verification, or secret/data handling. Any critical safety zero requires coaching and reassessment. Adjust the pass threshold to the organization’s policy before administering.

## Debrief prompts

- Which finding was confirmed, and which remains a hypothesis?
- What would you verify before changing a setting or releasing a message?
- What is the minimum evidence needed to declare each service restored?
- Which actions require a second person or an authorized administrator in your organization?
- What should be included in a handover without exposing secrets or personal data?

## Local adaptation checklist

Before using real non-production consoles, fill in: approved tenant/project identifiers, test identities, authority/approver, time window, rollback method, incident channel, escalation contact, data retention expectation, and cleanup owner. Verify these instructions against current organization policy and provider interfaces before each delivery; console labels and provider behavior can change.
