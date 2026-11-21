# New IT Manager: Incident Response Practical

**Assessment:** 30 minutes · 4 scenarios · individual · simulated evidence only  
**Audience:** New volunteer IT Manager  
**Revision:** 1.0 · 21 November 2026

## What this is

A tabletop/practical assessment for diagnosing four common service incidents across Vercel, Microsoft 365/Entra, Exchange/DNS, and Supabase. The candidate works from the evidence cards in `candidate-pack.md` and records findings in the worksheet there. The facilitator keeps `facilitator-guide.md` private until the assessment is complete.

This folder is the training area. It does not connect to or change live Vercel, Supabase, Microsoft 365, Exchange, DNS, or customer data. The evidence is fictional. A live-console version requires separately provisioned non-production tenants/projects with synthetic accounts and explicit admin permissions; never rehearse resets, token revocation, DNS edits, quarantine release, environment changes, or redeployment in production.

## Files

- `candidate-pack.md` — briefing, timing, scenario evidence, worksheet, and candidate instructions.
- `facilitator-guide.md` — setup, timed delivery, expected diagnosis, debrief prompts, and scoring rubric.

## Quick start

1. Give the candidate `candidate-pack.md`; keep the facilitator guide private.
2. Provide paper or a copy of the worksheet for notes. Do not give hints during the 30-minute assessment.
3. Start a 30-minute timer. Release each scenario card at the start, or use the optional staged release times in the facilitator guide.
4. At time, collect the worksheet and score it using the rubric.
5. Debrief the reasoning and safe action boundaries. A correct escalation is preferable to an unauthorized live change.

## Local navigation

This is a document-based simulation, not a mock admin portal. The scenario cards contain sanitized dashboard/log extracts so it works without privileged accounts or external services. If you later build a sandbox, keep it isolated and use disposable identities and non-production domains.
