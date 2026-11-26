import React, { useEffect, useState } from 'react';
import { supportApi } from '../services/support';
import { supportStatusLabels, type SupportStatus } from '../shared/support';

type Entry = {
  id: string;
  kind: string;
  direction: 'inbound' | 'outbound' | null;
  subject: string | null;
  body: string;
  status: string;
  ticket_id: string | null;
  created_at: string;
};
type Page = { entries: Entry[]; hasMore: boolean };

export default function TicketContactHistory({ ticketId, busy, onOpenTicket }: {
  ticketId: string;
  busy: boolean;
  onOpenTicket: (id: string) => void;
}) {
  const [requested, setRequested] = useState<{ offset: number }>();
  const [result, setResult] = useState<{ request: typeof requested; error?: string }>();
  const [history, setHistory] = useState<Page>({ entries: [], hasMore: false });
  const loading = !!requested && result?.request !== requested;
  const error = loading ? undefined : result?.error;

  useEffect(() => {
    if (!requested) return;
    const controller = new AbortController();
    supportApi<Page>(`/staff/requests/${ticketId}/history?offset=${requested.offset}`, { signal: controller.signal })
      .then(page => {
        if (controller.signal.aborted) return;
        setHistory(previous => ({
          entries: requested.offset ? [...previous.entries, ...page.entries] : page.entries,
          hasMore: page.hasMore,
        }));
        setResult({ request: requested });
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setResult({ request: requested, error: err.message });
      });
    return () => controller.abort();
  }, [ticketId, requested]);

  return <details className="rounded-xl border border-slate-700 p-3" onToggle={event => {
    if (event.currentTarget.open && !requested) setRequested({ offset: 0 });
  }}>
    <summary className="cursor-pointer text-sm font-semibold">Customer communication history</summary>
    <div className="mt-3 space-y-3">
      {loading && <p role="status" className="text-sm text-slate-400">Loading communication history…</p>}
      {error && <div className="text-sm">
        <p role="alert" className="text-rose-300">{error}</p>
        <button type="button" className="mt-2 underline" onClick={() => setRequested({ offset: requested?.offset ?? 0 })}>Retry history</button>
      </div>}
      {result && !loading && !error && history.entries.length === 0 && <p className="text-sm text-slate-400">No other tickets or recorded communications found.</p>}
      {!!history.entries.length && <ol className="space-y-2">
        {history.entries.map(entry => {
          const relatedTicket = entry.ticket_id;
          return <li key={`${entry.kind}:${entry.id}`}>
            <details className="rounded-lg bg-slate-800 p-3" data-no-translate>
              <summary className="cursor-pointer break-words text-sm">
                {entry.subject || 'Untitled communication'}
                <span className="mt-1 block text-xs capitalize text-slate-400">
                  {entry.direction && `${entry.direction} `}{entry.kind} · {supportStatusLabels[entry.status as SupportStatus] || entry.status} ·{' '}
                  <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString('en-GB')}</time>
                </span>
              </summary>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">{entry.body}</p>
              {relatedTicket && <button type="button" disabled={busy} className="mt-2 text-sm text-violet-300 underline disabled:opacity-50" onClick={() => onOpenTicket(relatedTicket)}>
                Open related ticket
              </button>}
            </details>
          </li>;
        })}
      </ol>}
      {history.hasMore && !error && <button type="button" disabled={loading} className="rounded-lg border border-slate-700 px-3 py-2 text-sm disabled:opacity-50" onClick={() => setRequested({ offset: history.entries.length })}>
        Load older communication
      </button>}
    </div>
  </details>;
}
