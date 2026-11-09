import { createHmac } from 'node:crypto';
import type { getServiceSupabase } from '../routes/admin.js';

type Database = NonNullable<ReturnType<typeof getServiceSupabase>>;
type SiteEvent = {
  id: string;
  type: string;
  resource: string | null;
  created_at: string;
  attempt_count: number;
};

export const siteEventColumns = 'id,type,resource,created_at,attempt_count,next_attempt_at,delivered_at,last_error';

export function getSiteWebhookConfig() {
  const endpoint = process.env.IT_HUB_SITE_WEBHOOK_URL;
  const secret = process.env.IT_HUB_SITE_WEBHOOK_SECRET;
  if (!endpoint || !secret || Buffer.byteLength(secret) < 32) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.hash) return { url, secret };
  } catch {
    return null;
  }
  return null;
}

export async function deliverSiteEvents(db: Database, config: NonNullable<ReturnType<typeof getSiteWebhookConfig>>, id?: string) {
  const { data, error } = await db.rpc('claim_it_hub_site_events', { p_event_id: id ?? null });
  if (error) throw new Error('Unable to claim site webhook events.');
  return Promise.all((data as SiteEvent[]).map(async event => {
    const body = JSON.stringify({
      version: 1,
      id: event.id,
      type: event.type,
      occurredAt: event.created_at,
      resource: event.resource
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', config.secret).update(`${timestamp}.${body}`).digest('hex');
    let lastError: string | null = null;
    try {
      const response = await fetch(config.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Q-Event-Id': event.id,
          'X-Q-Timestamp': timestamp,
          'X-Q-Signature': `sha256=${signature}`
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) lastError = `Receiver returned HTTP ${response.status}.`;
      void response.body?.cancel().catch(() => undefined);
    } catch {
      lastError = 'Receiver request failed or timed out.';
    }
    const retryDelay = 60_000 * 2 ** Math.min(event.attempt_count - 1, 4);
    const result = await db.from('it_hub_site_events').update({
      delivered_at: lastError ? null : new Date().toISOString(),
      next_attempt_at: lastError && event.attempt_count < 5 ? new Date(Date.now() + retryDelay).toISOString() : null,
      last_error: lastError
    }).eq('id', event.id).eq('attempt_count', event.attempt_count).select('id').maybeSingle();
    if (result.error || !result.data) throw new Error('Unable to record a site webhook delivery result.');
    return { id: event.id, delivered: lastError === null };
  }));
}
