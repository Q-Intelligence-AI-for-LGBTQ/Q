# Customer email and tickets

Incoming CS email creates a ticket and an email contact even when no verified Q account matches. It never creates an Auth user, profile, subscription or sign-up. A unique confirmed email can link new activity to an existing customer. Ambiguous or unconfirmed addresses remain email contacts. Existing ticket ownership is preserved.

Communications opens Tickets. Agents read the original email, download attachments and send a reply within the ticket. Internal notes stay separate. Email contacts are listed under Communications → Email contacts, with links to their tickets and, where applicable, registered customer records. Each incoming message is a ticket; this change does not combine every message in a Microsoft conversation into one ticket.

Outgoing messages use HTML, preserve bold, italic, underline, alignment and size, and append the authenticated agent's saved signature with its logo and table layout. Font choices from pasted content are removed. Inter is specified; email clients that cannot render it use Arial/sans-serif. Attachments, Cc/Bcc for new messages, templates and draft saving remain available.

For built-in templates and stock ticket replies, the server verifies that the subject and body match the template, including any completed fields, and sends them directly. For custom replies and edited templates, the server reviews the exact subject and sanitised HTML including the signature. A rejected draft returns a 422 error, reasons, and original/replacement suggestions. If the review provider is unavailable or returns invalid output, the draft remains available. Draft saving requires no review. The composer shows estimated progress in 1% steps and reaches 100% only after the send succeeds.

## Brand guidance used

The review rules in `server/emailBrandReview.ts` are a curated extract of the supplied documents:

- `01_q-brand-voice-design_SKILL.md` — v2.0: warm, calm, inclusive UK English, plain language, no pressure, hype or unsupported promises; support emails should be practical, without promotional upselling.
- `04_q-privacy-security_SKILL.md` — v1.1: accurate privacy/security language and no requests for secrets or unnecessary sensitive information.
- `05_q-customer-support_SKILL.md` — operational v2.0: clear next steps, safe diagnostics, stated rather than assumed identities and no blame or speculation.
- `06_q-wellbeing-safety_SKILL.md` — v1.1: no diagnosis, clinical claims, emergency monitoring promises or dependency-building language.

These files are dated 19 October 2026; their review-required status is retained as a source limitation. The classifier checks wording and explicit claims, not live account facts. Bot-only restrictions are not treated as restrictions on an authorised human agent. Update the curated rules when approved guidance changes.

The review uses the existing hosted AI configuration. Only the outgoing subject/body/signature are supplied; recipients, incoming email bodies, CRM profiles and attachments are not added. Common email/phone/payment/IP identifiers are masked using the existing PII redactor. This is not a guarantee that free text is anonymous. Suggestions may contain masked placeholders and must be checked by the agent.

## Enable in production

1. Apply `supabase/migrations/20261117160000_all_email_tickets.sql` before deploying the code. It adds staff-only email contacts and sync progress, and updates the logging function. It preserves existing tickets and communications.
2. Keep the existing `M365_MAIL_*` credentials and service-role Supabase configuration. Brand review uses `GROQ_API_KEY` when configured, otherwise `OPENAI_API_KEY` or `OPEN_AI_KEY`. Optional `EMAIL_BRAND_REVIEW_MODEL` must name a model supported by the selected provider. It defaults to the configured Groq model or `gpt-5-mini` on OpenAI. Keep provider keys server-side.

Brand review is temporarily disabled unless `EMAIL_BRAND_REVIEW_ENABLED=true` is set in the server environment. Custom replies are sent normally while disabled. Approved templates remain eligible for direct sending. Set the flag to `true` and configure a hosted provider to re-enable the check.
3. Set a strong, random `CRON_SECRET` in production. On Vercel Hobby, `vercel.json` invokes `/api/internal/email-ticket-sync` once daily at 08:00 UTC with Vercel's bearer secret. This keeps the scheduled sync within Hobby's daily cron limit; background email-to-ticket imports may therefore be delayed by up to a day. Staff can also sync tickets from Communications when an earlier import is needed.
4. Deploy, then run the scheduled job once and check its HTTP status. A 401 means the secret is missing or incorrect; a 503 means mailbox/database setup or sync needs attention. Sync progress persists and repeated imports do not duplicate a message's ticket/ledger entry. The CRM also refreshes email tickets every minute while open. History is imported in batches; a busy or large mailbox can take several runs to backfill.
5. Verify with an email from an address without a Q account: it should appear in Tickets and Email contacts without an Auth user being created. Reply with formatting and check a received copy and Sent Items. Try a noncompliant draft, confirm the feedback/suggestions, revise it and resend. Verify the logged-in agent's signature.

Microsoft message bodies and attachments remain in Microsoft 365. CRM stores metadata and outbound delivery acceptance. Provider acceptance is not a delivery guarantee. If CRM recording fails after Microsoft accepts the send, the agent sees a sent-but-history-incomplete warning and must not resend.

Vercel references: [cron authentication](https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs), [scheduling limits](https://vercel.com/docs/cron-jobs/usage-and-pricing).
