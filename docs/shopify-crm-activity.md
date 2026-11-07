# Shopify merchandise activity in CRM

This feature records verified Shopify order events in the existing Customer 360 `crm_activities` table, without replacing the platform audit log.

## Setup

1. Apply `supabase/migrations/20261107230000_shopify_crm_events.sql`.
2. Set `SHOPIFY_WEBHOOK_SECRET` in the Q API runtime (never expose it in a VITE_ variable). This is the Shopify app client secret used to validate webhook HMAC signatures.
3. Configure Shopify HTTPS webhooks to POST to `https://<your-Q-api-host>/api/webhooks/shopify` for `orders/paid`, `orders/cancelled`, and `refunds/create`. Confirm the endpoint's production host and configure appropriate Shopify customer-data permissions.
4. Send signed test webhooks and verify a single matching, email-confirmed Q account produces a `crm_activities` row.

Events for unmatched customers remain in `crm_shopify_events` for later reconciliation. This first version does not attempt anonymous store-visit or product-view tracking: those require a consent-aware Shopify Web Pixel, a defensible first-party identity link, and storefront installation. Do not infer identity from an IP address or an unverified email.

## Operational notes

- Validate HMAC over the original request body.
- Shopify event deliveries are keyed by `X-Shopify-Webhook-Id` to avoid replaying already completed deliveries.
- Never place the Shopify secret in source control.
- Webhook payloads are reduced to essential order metadata; full addresses, cart contents, and personal details are not copied to the CRM.
- Shopify refunds may omit currency; missing values remain unset rather than guessed.
- Review retention and privacy notices before enabling production customer tracking.
- Reconciliation of unmatched events and crash-safe exactly-once activity creation are follow-up hardening tasks; do not treat this initial webhook receiver as production-ready until they are implemented and tested.

## Storefront visit and product-view tracking (Shopify setup)

Shopify Customer Events / Web Pixels must be configured separately on the **merch.q-ai.online** store. Subscribe to `page_viewed` and `product_viewed` only when Shopify's applicable analytics consent permits collection. A web pixel runs in a sandbox and must not access Q authentication tokens or service-role credentials.

A Shopify browser event alone is **not proof of a Q account identity**. Before writing these events to a named Customer 360 record, implement an explicit Q-to-Shopify identity binding (for example, an authenticated Q session initiating a short-lived, signed, single-use store-link flow). The receiving API must validate the signature, expiry, audience, and consent, then link the resulting Shopify customer identifier to exactly one Q account. Unlinked page views should remain anonymous and should not be inserted into a person's CRM history.

**Status:** Pixel deployment and Q-to-Shopify identity binding require Shopify store administration and consent configuration and are not enabled by this pull request.

## Verification checklist

- Run `npm run check:shopify-crm` and `npm run typecheck` in CI.
- Send a signed `orders/paid` webhook twice (same delivery ID) and confirm exactly one CRM activity.
- Send concurrent duplicate deliveries and verify the RPC row lock produces exactly one activity.
- Send invalid HMAC and malformed order IDs and confirm no CRM data is written.
- Confirm Customer 360 → Activity displays `Q Merch · Shopify` and order metadata.
- Verify a Shopify email with no uniquely verified Q account stays unmatched.
- Configure the webhook subscriptions in Shopify admin and test against the actual production endpoint before enabling.
