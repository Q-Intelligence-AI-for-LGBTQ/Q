# Customer 360 merchandise order management

CS agents can open **Customer 360 → Activity** to see Shopify merchandise events.
Only partner admins see the wider audit timeline. **Customer 360 → Merchandise**
provides product search, baskets, shipping/tax quotes, unpaid draft orders, secure
checkout links, Shopify invoice emails, order cancellation and monetary refunds.

## Enable the integration

1. Apply `supabase/migrations/20261110213240_shopify_crm_order_management.sql`
   after the existing CRM and Shopify activity migrations. The API deliberately
   refuses mutations if its intent journal is unavailable.
2. Set server-only `SHOPIFY_STORE_DOMAIN` to the store's permanent
   `your-store.myshopify.com` domain (not `merch.q-ai.online`, a URL or a path).
   Set `SHOPIFY_ADMIN_ACCESS_TOKEN` to the installed app's Admin API access token.
   Never use a `VITE_` prefix for these credentials. Requests use API `2026-10`.
3. Grant the app `read_products`, `read_orders`, `write_orders`,
   `read_draft_orders` and `write_draft_orders` access. Reauthorise/reinstall after
   changing scopes. Viewing orders older than Shopify's default window requires
   approved `read_all_orders` access. Protected customer data access must permit
   the customer email and delivery information needed by this workflow.
4. Keep `SHOPIFY_WEBHOOK_SECRET` and the three webhook subscriptions described
   in `shopify-crm-activity.md`. They record subsequent paid/cancelled/refund events.
5. Staff with default permissions now receive `merchandise.write` alongside
   existing CRM permissions. A staff account with a nonempty custom permission
   list must explicitly have `merchandise.write` to create drafts, send invoices,
   cancel orders or refund payments. Existing `billing.write` privileges are
   unchanged. Reading merchandise requires `crm.read`; Customer 360 also uses
   the existing `crm.sensitive` permission.
6. Deploy the API and frontend together, then validate using a dedicated Shopify
   test store and verified Q test customers before enabling live operations.

No live store credentials or production migrations were used during development.
Local tests do not establish that the deployed app has the scopes listed above.

## Agent workflow

- **Create:** search active variants, choose quantities and enter the delivery
  address. Get shipping options, select a rate, calculate the total, then create
  an unpaid draft. Product prices, shipping and tax are calculated again on the
  server; a changed quote requires review. No custom prices or discounts are
  accepted. Drafts do not reserve inventory and cannot be marked paid by the CRM.
- **Payment:** review/copy the secure checkout link or select **Send Shopify
  invoice**. The invoice recipient is fixed to the selected customer's verified
  email. Only drafts tagged for this Q customer can be invoiced by this flow.
  The customer reviews the final checkout total and pays through Shopify.
- **Cancel:** choose the reason, explicitly choose refund and restock behaviour,
  enter an internal note, and confirm. Customer notification is enabled.
  The CRM blocks orders already in fulfilment. For print-on-demand merchandise,
  check supplier production separately: cancelling Shopify does not guarantee
  cancellation of Printify/other supplier production. Unpaid payment authorisations
  may be voided even if refunding captured payments is disabled.
- **Refund:** review the live remaining refundable balance and enter a full or
  partial monetary amount plus reason. The server allocates the amount to
  original supported payment transactions, never exceeding the refundable balance.
  Manual payment gateways require Shopify Admin handling. This is a monetary
  refund: it does not create physical returns or restock merchandise.
- **Status:** refresh orders and operation history. `submitted` means Shopify is
  processing; it does not mean cancellation/refund is complete. Payment failures
  produce `review`, not success. Shopify notifications and the activity timeline
  provide subsequent order updates.

Orders are matched to one verified Q customer email. Unverified, ambiguous or
changed email matches must be resolved before order management is available.
The order list paginates 20 at a time; the draft list shows the 20 most recent
CRM-tagged drafts, and operation history shows the 30 most recent actions.

## Duplicate protection and reconciliation

Every mutation has a UUID request ID and a canonical request fingerprint, stored
before Shopify is called. The same agent can replay an identical completed
request without issuing it again. Reusing the ID with another payload or actor
is rejected. A database partial unique index locks each Shopify order/draft
while an operation is pending, submitted, unknown or under review. Draft creation
also locks the Q customer while the result is unconfirmed. Shopify refunds use
the same UUID in the required `@idempotent` directive.

The server atomically saves each result and a Customer 360 activity with the
acting agent. Checkout URLs are kept out of activity metadata. Browser session
storage retains only an opaque request ID and payload hash for response-loss
recovery; it does not store customer addresses, merchandise or payment links.

`pending` persisting after a server crash, `unknown` after a transport failure,
and `review` after a payment/job problem deliberately retain their resource lock.
They must not be retried under a new ID. An administrator should:

1. Use the displayed operation UUID and server-side `crm_shopify_operations`
   journal to locate the action and resource. Check Shopify order/draft timelines,
   cancellation jobs, refund transactions and gateway status. Use the Q customer
   tag to find a draft if its creation response was lost.
2. Establish the actual outcome before changing anything. Do not issue another
   refund or cancellation merely because the CRM response was lost. For mixed
   refund outcomes, reconcile each transaction before any further refund.
3. Using an authorised server-side database session, atomically update the journal
   to the verified final state/result and insert a reconciliation `crm_activities`
   row with `source: shopify`, the original operation UUID, the administrator ID
   and a brief factual explanation. Set `succeeded` only for verified completion,
   or `failed` only after verifying no side effect remains. This releases the lock.
   Never delete an intent to bypass a lock. The normal completion RPC intentionally
   refuses to overwrite final/unknown states.

Tables and completion RPC are inaccessible to browser `anon` and `authenticated`
roles; all access goes through the authenticated, permission-checked API.

## Verification

- `npm run check:shopify-crm`: existing webhook tests plus request/permission,
  customer ownership, quote, refund, replay and asynchronous-job tests. The new
  migration is executed in isolated PGlite Postgres, including lock constraints,
  service-role access, denied client access and audit rollback.
- `npm run lint`, `npm run typecheck`, `npm run build`.
- Generated operations validated against Shopify's official 2026-10 schema.
- Chromium exercised draft creation, shipping/tax preview, invoice sending,
  partial refund, cancellation, pending-action blocking and mobile layout through
  the actual CRM routes with an isolated test journal and simulated Shopify.
  This validates the local integration, not live store access or payment delivery.
- Before live use, test invoice delivery, shipping rates and tax, checkout and
  payment, partial/full refunds, supplier production/cancellation, and webhook
  delivery in the dedicated test store. Verify custom staff permission lists.

API references: [draft creation](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/draftOrderCreate),
[invoice emails](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/draftOrderInvoiceSend),
[cancellation](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/orderCancel),
[refunds](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/refundCreate).
