import React, { useCallback, useEffect, useState } from 'react';
import { siteApiPath } from '../shared/siteApi';

type SiteEvent = {
  id: string;
  type: string;
  resource: string | null;
  created_at: string;
  attempt_count: number;
  next_attempt_at: string | null;
  delivered_at: string | null;
  last_error: string | null;
};

type SiteEvents = { configured: boolean; events: SiteEvent[] };

const endpoint = '/api/v1/admin/it-hub/site-events';
const buttonClass = 'min-h-11 rounded-xl border border-white/15 px-3 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-50';
const formatDate = (value: string) => new Date(value).toLocaleString('en-GB');

function deliveryStatus(event: SiteEvent) {
  if (event.delivered_at) return 'Delivered';
  if (!event.next_attempt_at) return 'Failed';
  if (event.last_error) return 'Retry scheduled';
  return event.attempt_count ? 'Attempt pending' : 'Queued';
}

export default function SiteWebhookEvents({ request }: { request: (path: string, options?: RequestInit) => Promise<any> }) {
  const [data, setData] = useState<SiteEvents | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const run = useCallback(async (action?: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action) {
        const result = await request(`${endpoint}/${action}`, { method: 'POST' });
        if (action === 'dispatch') {
          setNotice(result.attempted ? `Delivered ${result.delivered} of ${result.attempted} attempted events.` : 'No events are due for delivery.');
        } else {
          setNotice(result.delivered ? 'Webhook delivered.' : 'Delivery was not confirmed. Check the event status below.');
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to deliver the site webhook.');
    }
    try {
      setData(await request(endpoint));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load site webhook events.');
    } finally {
      setBusy(false);
    }
  }, [request]);

  useEffect(() => { void run(); }, [run]);

  return (
    <article className="rounded-2xl border border-white/10 bg-white/5 p-5" aria-labelledby="site-webhook-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="site-webhook-heading" className="font-semibold text-white">Outbound site webhook events</h2>
          <p className="mt-1 text-xs leading-5 text-slate-400">Publication changes and delivery status for the latest 50 events.</p>
          <a href={siteApiPath} className="mt-2 inline-block text-xs text-cyan-200 underline">Public site API directory</a>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={busy} onClick={() => void run()}>Refresh events</button>
          <button type="button" className={buttonClass} disabled={busy || !data?.configured} onClick={() => void run('dispatch')}>Deliver due events</button>
          <button type="button" className={buttonClass} disabled={busy || !data?.configured} onClick={() => void run('test')}>Send test webhook</button>
        </div>
      </div>
      {data && !data.configured && <p className="mt-3 text-sm text-amber-200">To push Q events to another service, set its HTTPS receiver URL and the signing secret on the server. Generate Q-hosted URLs under Webhook endpoints.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
      <p role="status" className="mt-3 text-sm text-slate-300">{busy ? 'Updating site webhook events…' : notice}</p>
      {data?.events.length === 0 && <p className="mt-3 text-sm text-slate-400">No site webhook events recorded.</p>}
      {data && data.events.length > 0 && (
        <div className="mt-4 max-h-[32rem] overflow-auto rounded-xl bg-slate-950/60 px-3">
          <ul className="divide-y divide-white/10">
            {data.events.map(event => (
              <li key={event.id} className="py-3">
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <strong className="break-all text-slate-100">{event.type}</strong>
                  <span className={event.delivered_at ? 'text-emerald-300' : event.next_attempt_at ? 'text-amber-200' : 'text-rose-300'}>{deliveryStatus(event)}</span>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  <time dateTime={event.created_at}>{formatDate(event.created_at)}</time> · {event.attempt_count} {event.attempt_count === 1 ? 'attempt' : 'attempts'}
                  {event.resource && <> · <code>{event.resource}</code></>}
                </p>
                {event.last_error && <p className="mt-1 text-xs text-rose-200">{event.last_error}</p>}
                <details className="mt-2 text-xs text-slate-400">
                  <summary className="cursor-pointer">Delivery details</summary>
                  <p className="mt-1 break-all">Event ID {event.id}</p>
                  {event.delivered_at && <p>Delivered {formatDate(event.delivered_at)}</p>}
                  {event.next_attempt_at && <p>Next eligible {formatDate(event.next_attempt_at)}</p>}
                </details>
                {!event.delivered_at && !event.next_attempt_at && (
                  <button type="button" className={`mt-2 ${buttonClass}`} disabled={busy || !data.configured} onClick={() => void run(`${event.id}/retry`)}>Retry delivery</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
