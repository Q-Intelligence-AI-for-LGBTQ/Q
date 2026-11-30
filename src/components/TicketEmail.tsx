import React, { useEffect, useState } from 'react';
import { crmMail } from '../services/crmMail';
import { renderMailHtml } from '../services/mailHtml';
import { ticketEmailSubject } from '../services/approvedEmailTemplate';
import type { SupportRequest } from '../shared/support';
import CustomerEmailComposer, { type InternalNoteMode } from './CustomerEmailComposer';
type EmailLocation = { accountId?: string; folderId?: string; messageId?: string };
type HistoryEntry = {
  id: string;
  direction: 'inbound' | 'outbound';
  subject: string | null;
  created_at: string;
  metadata: EmailLocation;
};
type EmailDetail = {
  content: string;
  images: Record<string, string>;
  attachments: { id: string; name: string }[];
};

function TicketEmailMessage({ location, label }: { location: EmailLocation; label: React.ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<EmailDetail | null>(null);
  const [error, setError] = useState('');
  const { accountId, folderId, messageId } = location;
  const path = accountId && folderId && messageId
    ? `/accounts/${encodeURIComponent(accountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}`
    : '';

  useEffect(() => {
    if (!attempt || !path) return;
    const controller = new AbortController();
    crmMail(path, undefined, controller.signal).then(message => {
      if (!controller.signal.aborted) setDetail(message);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [attempt, path]);
  async function download(file: { id: string; name: string }) {
    try {
      const { getSupabaseClient } = await import('../services/supabase');
      const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
      const response = await fetch(`/api/comms${path}/attachments/${encodeURIComponent(file.id)}`, { headers: { Authorization: `Bearer ${session?.access_token}` } });
      if (!response.ok) throw Error('Unable to download attachment.');
      const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = url; link.download = file.name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError((e as Error).message); }
  }
  return <details className="rounded-xl border border-slate-700 p-3" onToggle={event => {
    if (event.currentTarget.open && !attempt) setAttempt(1);
  }}>
      <summary className="cursor-pointer break-words text-sm font-semibold">{label}</summary>
      {!path && <a className="mt-3 inline-block text-sm underline" href="https://outlook.office.com/mail/" target="_blank" rel="noreferrer">View in Microsoft 365</a>}
      {path && !!attempt && !detail && !error && <p role="status" className="mt-3">Loading email…</p>}
      {error && <div className="mt-3 text-sm">
        <p role="alert">{error}</p>
        <button type="button" className="mt-2 underline" onClick={() => { setError(''); setAttempt(value => value + 1); }}>Retry</button>
      </div>}
      {detail && <div className="mt-3 space-y-2">
        <div className="rounded-xl bg-white p-4 text-slate-900" dangerouslySetInnerHTML={{ __html: renderMailHtml(detail.content, detail.images) }} />
        {detail.attachments.map(file => <button type="button" key={file.id} onClick={() => void download(file)} className="mr-2 rounded-lg border p-2 text-sm">Download {file.name}</button>)}
      </div>}
  </details>;
}

export default function TicketEmail({ ticket, replyTemplates, internalNote, actionsHost, onSent }: { ticket: SupportRequest; replyTemplates: readonly { label: string; body: string }[]; internalNote: InternalNoteMode; actionsHost: HTMLDivElement | null; onSent: () => void }) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [request, setRequest] = useState<{ offset: number }>();
  const [result, setResult] = useState<{ request: typeof request; error?: string; hasMore?: boolean }>();
  const loading = !!request && result?.request !== request;
  const error = loading ? undefined : result?.error;

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    crmMail(`/tickets/${ticket.id}/history?offset=${request.offset}`, undefined, controller.signal)
      .then((page: { communications: HistoryEntry[]; hasMore: boolean }) => {
        if (controller.signal.aborted) return;
        setHistory(previous => request.offset ? [...previous, ...page.communications] : page.communications);
        setResult({ request, hasMore: page.hasMore });
      })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ request, error: error.message });
      });
    return () => controller.abort();
  }, [ticket.id, request]);

  const original = {
    accountId: ticket.email_account_id!,
    folderId: ticket.email_folder_id!,
    messageId: ticket.email_message_id!,
  };
  const conversation = history.filter(item => item.direction !== 'inbound' || item.metadata.messageId !== original.messageId);

  return <div className="space-y-4">
    <p className="text-sm text-slate-300">From: {ticket.email} · {ticket.user_id ? 'Registered customer' : 'Email contact — no Q account'}</p>
    <TicketEmailMessage key={original.folderId} location={original} label="Original email" />
    <details className="rounded-xl border border-slate-700 p-3" onToggle={event => {
      if (event.target === event.currentTarget && event.currentTarget.open && !request) setRequest({ offset: 0 });
    }}>
      <summary className="cursor-pointer text-sm font-semibold">Email conversation</summary>
      <div className="mt-3 space-y-2">
        {loading && <p role="status" className="text-sm text-slate-400">Loading email conversation…</p>}
        {error && <div className="text-sm">
          <p role="alert">{error}</p>
          <button type="button" className="mt-2 underline" onClick={() => setRequest({ offset: request?.offset ?? 0 })}>Retry history</button>
        </div>}
        {result && !loading && !error && !conversation.length && <p className="text-sm text-slate-400">No other emails found.</p>}
        {!!conversation.length && <ol className="space-y-2">
          {conversation.map(item => <li key={item.id}>
            <TicketEmailMessage location={item.metadata} label={<>
              {item.subject || 'Untitled email'}
              <span className="mt-1 block text-xs font-normal text-slate-400">
                {item.direction === 'outbound' ? 'Staff reply' : 'Customer email'} ·{' '}
                <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('en-GB')}</time>
              </span>
            </>} />
          </li>)}
        </ol>}
        {result?.hasMore && !error && <button type="button" disabled={loading} className="rounded-lg border border-slate-700 px-3 py-2 text-sm disabled:opacity-50" onClick={() => setRequest({ offset: history.length })}>
          Load older emails
        </button>}
      </div>
    </details>
    <CustomerEmailComposer ticketId={ticket.id} to={ticket.email} subject={ticketEmailSubject(ticket.subject)} replyTo={ticket.email_message_id} replyTemplates={replyTemplates} internalNote={internalNote} actionsHost={actionsHost} onSent={() => { if (request) setRequest({ offset: 0 }); onSent(); }} />
  </div>;
}
