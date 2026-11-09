# Site API and webhooks

Start at `GET /api/v1/site` for the machine-readable directory or visit `/developer`. About, Contact and policy detail responses include the same public HTML fragments used by the site. The directory links to the existing News & Updates, Help Centre, Roadmap, Life Guides and Peer Knowledge APIs. Account data and administrative actions require their existing permissions.

## Generate a Q-hosted webhook URL

Apply the `it_hub_webhook_endpoints` Supabase migration. In **CRM → Admin Only → IT Hub → Webhook endpoints**, name the integration and select **Generate webhook URL**. Copy the URL and save the read and write tokens when they appear. IT Hub stores token hashes. An Admin can disable the endpoint or replace both tokens.

| Method | Credential | Result |
| --- | --- | --- |
| GET | Read token | Returns the latest Q publication events as `{ version, events }`. Use `?limit=100` to increase the default limit of 50. Polling clients can deduplicate events by ID. |
| POST | Write token | Accepts one JSON event up to 32 KB. A new event returns 201 and appears in **Recent IT Hub events**. Retrying the same event ID at the same endpoint returns 200 with `duplicate: true`. |

Send the appropriate token in `Authorization: Bearer <token>`. For POST, also send `Content-Type: application/json` and a body such as `{"id":"order-123","type":"order.created","data":{"orderId":"123"}}`. Use IDs and types made up of letters, digits, periods, underscores, colons or hyphens. IDs support up to 160 characters and types up to 80. Both start with a letter or digit. Optional `data` is visible to IT Hub administrators.

## Configure outbound push delivery

1. Apply the `it_hub_site_webhooks` Supabase migration to the Q project.
2. Set `IT_HUB_SITE_WEBHOOK_URL` to the trusted HTTPS receiver in Q's server environment. Set `IT_HUB_SITE_WEBHOOK_SECRET` to a random signing secret of at least 32 bytes and give it to the receiver.
3. For automatic delivery, set a separate random `IT_HUB_SITE_WEBHOOK_DISPATCH_SECRET` of at least 32 bytes and configure your scheduler to send the following request once per minute.

   ```http
   POST /api/internal/it-hub/site-webhooks/dispatch
   Authorization: Bearer <dispatch-secret>
   ```

4. In **CRM → Admin Only → IT Hub → Outbound site webhook events**, select **Send test webhook**. Check that the receiver acknowledges the test and the panel shows **Delivered**.

The queue captures changes to published news and updates, help articles and videos, roadmap items, Life Guides and approved Peer Knowledge. Existing content starts producing events when its published data changes. A resource link tells the receiver which public API to refresh. Static pages and private account activity are outside the event catalogue.

## Verify and consume a webhook

```json
{
  "version": 1,
  "id": "7def7aa1-0908-4d30-8bf8-e994612a9f84",
  "type": "news.changed",
  "occurredAt": "2026-11-09T13:30:00Z",
  "resource": "/api/content"
}
```

The event types are `news.changed`, `help_articles.changed`, `help_videos.changed`, `roadmap.changed`, `life_guides.changed`, `peer_knowledge.changed` and `site.test`. A test event has a null resource.

For each request, check that `X-Q-Timestamp` is within five minutes of the receiver's clock. Compute HMAC-SHA256 over the timestamp, a literal period and the raw request body. Compare `sha256=<hex digest>` to `X-Q-Signature` in constant time before parsing the body. Deduplicate by the stable event ID, which is also sent as `X-Q-Event-Id`. Return 2xx after accepting the event, including an already accepted event. Delivery order can vary and the receiver can see the same ID more than once.

Each dispatch claims up to ten due events. A failed delivery is retried with backoff, up to five attempts under normal operation. An Admin can use **Deliver due events** to run a batch immediately and **Retry delivery** to reattempt a failed event from the latest 50. The dashboard shows the receiver's HTTP status or a generic network error.
