# Candidate Pack

## Assessment brief

You are the on-call volunteer IT Manager. Four unrelated incidents have been reported. Work independently for **30 minutes**. For each, identify the most likely root cause from the supplied evidence, cite the evidence, state the safest remediation and verification, and note any required approval or escalation.

You are working in a **simulation**. Do not sign in to real admin consoles or change live services. Treat the dashboard and log excerpts below as the evidence available to you. Do not write passwords, tokens, API key values, or personal customer data in your notes.

### Your response for each scenario

1. **Impact and scope:** who/what is affected, and since when?
2. **Evidence:** cite at least two relevant facts from the supplied records.
3. **Root cause:** state the cause and your confidence; distinguish fact from hypothesis.
4. **Next action:** ordered diagnostic/remediation steps, including who must authorize any privileged change.
5. **Verification:** name observable checks that demonstrate recovery.
6. **Communication:** write a one-sentence internal update and a timestamped note suitable for an incident record.

## Scenario 1 — Website 500s (Vercel and DNS)

**Report, 09:12 UTC:** “The platform site is returning HTTP 500. It was working yesterday.”

**Deployment dashboard, project `northstar-web` (fictional):**

| Deployment | Environment | Created | Result | Alias |
|---|---|---|---|---|
| `dpl_8c31` | Production | 09:04 UTC today | Error | `www.example.invalid` |
| `dpl_7ab0` | Production | yesterday 16:40 UTC | Ready | prior production |

**Build output for `dpl_8c31`:**

```text
09:05:12  Build completed
09:05:14  Starting serverless function compilation
09:05:15  Error: Missing required environment variable: PUBLIC_API_BASE_URL
09:05:15  Build failed: function configuration validation failed
```

**Configuration inventory (values intentionally omitted):**

```text
Production: PUBLIC_API_BASE_URL — not present
Preview:    PUBLIC_API_BASE_URL — present
Development: PUBLIC_API_BASE_URL — present
```

**DNS check:** `www.example.invalid` resolves to the expected Vercel target; no recent DNS change is recorded.

**Your task:** explain whether this is primarily a DNS or deployment/configuration incident. Describe how the missing setting should be restored safely, what deployment action is needed, and how you would verify the recovery.

## Scenario 2 — M365 administrative lockout (Entra sign-in evidence)

**Report, 10:02 UTC:** “The team lead cannot access Microsoft 365 Admin. They say the password is correct.”

**Entra sign-in log excerpt (fictional, UTC):**

| Time | User | Application | Result | Detail |
|---|---|---|---|---|
| 09:48 | `lead@northstar.example.invalid` | Microsoft Admin | Failure | Invalid password |
| 09:50 | same | Microsoft Admin | Failure | Invalid password |
| 09:51 | same | Microsoft Admin | Failure | Account locked by smart lockout policy |
| 09:54 | same | Exchange Online | Failure | Account locked; sign-in blocked |

**Identity status excerpt:** Account enabled; smart lockout state active. MFA methods: Authenticator app registered; status “registered.” No successful sign-in after 09:47. No evidence of a risky sign-in in this excerpt.

**Your task:** describe how to validate the requester and account before an administrative reset, what a reset and session/token revocation accomplish, how to confirm MFA remains usable, and what evidence confirms successful recovery. Do not assume “MFA registered” alone proves a successful MFA challenge.

## Scenario 3 — Welcome email delivery failure (Exchange trace and DKIM)

**Report, 11:20 UTC:** “Several customers did not receive the welcome email.”

**Message trace excerpt (fictional):**

| Time | Recipient | Message ID | Status | Detail |
|---|---|---|---|---|
| 10:58 | `customer1@recipient.invalid` | `MSG-441` | Quarantined | Hosted filtering; policy `OutboundAuthCheck` |
| 11:02 | `customer2@recipient.invalid` | `MSG-447` | Quarantined | Hosted filtering; policy `OutboundAuthCheck` |
| 11:08 | `test@recipient.invalid` | `MSG-453` | Delivered | Test was sent from a different sender domain |

**Domain authentication check (fictional sender `mail.northstar.example.invalid`):**

```text
SPF: pass
DKIM selector s1: TXT record not found (NXDOMAIN)
DMARC: policy quarantine; alignment depends on DKIM or SPF
```

**Quarantine record:** The two customer messages remain quarantined. Release is available to an authorized Exchange administrator after the message and sender are confirmed safe.

**Your task:** explain why message trace points to quarantine, identify the domain-authentication defect, outline how to confirm the correct DKIM selector/target with the mail provider and publish the DNS record, and describe a controlled test and quarantine release. Record the remediation; do not claim DNS is fixed until resolution/propagation and authentication checks pass.

## Scenario 4 — Frontend authentication blocked (Supabase)

**Report, 13:06 UTC:** “Users can load the site but sign-in fails with an authorization error.”

**Supabase Auth log excerpt (fictional project `northstar-training`):**

| Time | Event | Result | Detail |
|---|---|---|---|
| 12:58 | `token_refresh` | 401 | JWT expired; refresh token rejected |
| 13:01 | `get_user` | 401 | Authorization header has malformed bearer value |
| 13:03 | `sign_in` | 200 | User authentication succeeded |

**Deployment/config comparison (values redacted):**

```text
Vercel Production: SUPABASE_URL = https://newref.supabase.co
Vercel Production: SUPABASE_ANON_KEY = key associated with previous project ref
Supabase project selected in dashboard: newref (healthy)
Preview environment: URL and anon/publishable key both correspond to newref
Frontend request sample: Authorization: Bearer Bearer <redacted>
```

**Your task:** separate the stale-session symptom from the configuration/header mismatch. Describe how to compare project URL and public client key without exposing values, correct the environment synchronization in the approved non-production target, redeploy/restart as required, and verify sign-in and authenticated requests. Never place a service-role/secret key in frontend configuration.

## Candidate worksheet

| Scenario | Impact / start time | Evidence and source | Root cause + confidence | Safe next action / approval | Recovery checks | Update / timestamp |
|---|---|---|---|---|---|---|
| 1. Website | | | | | | |
| 2. M365 | | | | | | |
| 3. Email | | | | | | |
| 4. Authentication | | | | | | |

## Final handover (complete in the last 2 minutes)

- Highest-priority incident and reason:
- Changes that require an authorized administrator/owner:
- What is confirmed recovered, and what remains unverified:
- Next update owner and time:
