import React, { useEffect, useState } from 'react';
import { crmMail } from '../services/crmMail';
import { renderMailHtml } from '../services/mailHtml';
import { ticketEmailSubject } from '../services/approvedEmailTemplate';
import type { SupportRequest } from '../shared/support';
import CustomerEmailComposer, { type InternalNoteMode } from './CustomerEmailComposer';
export default function TicketEmail({ ticket, replyTemplates, internalNote, actionsHost, onSent }: { ticket: SupportRequest; replyTemplates: readonly { label: string; body: string }[]; internalNote: InternalNoteMode; actionsHost: HTMLDivElement | null; onSent: () => void }) {
  const [detail, setDetail] = useState<any>(null), [error, setError] = useState('');
  const [history, setHistory] = useState<any[]>([]), [revision, setRevision] = useState(0);
  useEffect(() => { const controller = new AbortController(); crmMail(`/tickets/${ticket.id}/history`, undefined, controller.signal).then(data => setHistory(data.communications)).catch(e => { if (!controller.signal.aborted) setError(e.message); }); return () => controller.abort(); }, [ticket.id, revision]);
  const path = `/accounts/${encodeURIComponent(ticket.email_account_id!)}/folders/${encodeURIComponent(ticket.email_folder_id!)}/messages/${encodeURIComponent(ticket.email_message_id!)}`;
  useEffect(() => { const controller = new AbortController(); setDetail(null); setError(''); crmMail(path, undefined, controller.signal).then(setDetail).catch(e => { if (!controller.signal.aborted) setError(e.message); }); return () => controller.abort(); }, [path]);
  async function download(file: { id: string; name: string }) {
    try {
      const { getSupabaseClient } = await import('../services/supabase');
      const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
      const response = await fetch(`/api/comms${path}/attachments/${encodeURIComponent(file.id)}`, { headers: { Authorization: `Bearer ${session?.access_token}` } });
      if (!response.ok) throw Error('Unable to download attachment.');
      const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = url; link.download = file.name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError((e as Error).message); }
  }
  return <div className="space-y-4">
    <p className="text-sm text-slate-300">From: {ticket.email} · {ticket.user_id ? 'Registered customer' : 'Email contact — no Q account'}</p>
    {error && <p role="alert">{error}</p>}
    <details className="rounded-xl border border-slate-700 p-3">
      <summary className="cursor-pointer text-sm font-semibold">Original email</summary>
      {!detail && !error && <p role="status" className="mt-3">Loading original email…</p>}
      {detail && <div className="mt-3 space-y-2">
        <div className="rounded-xl bg-white p-4 text-slate-900" dangerouslySetInnerHTML={{ __html: renderMailHtml(detail.content, detail.images) }} />
        {detail.attachments.map((file: any) => <button type="button" key={file.id} onClick={() => void download(file)} className="mr-2 rounded-lg border p-2 text-sm">Download {file.name}</button>)}
      </div>}
    </details>
    {!!history.length && <details className="rounded-xl border border-slate-700 p-3">
      <summary className="cursor-pointer text-sm font-semibold">Email history ({history.length})</summary>
      <ol className="mt-3 space-y-2 text-xs">{history.map(item => <li key={item.id} className="break-words rounded-lg border border-slate-700 p-2">{item.direction === 'outbound' ? 'Email reply sent' : 'Email received'} · {new Date(item.created_at).toLocaleString('en-GB')} · {item.subject}</li>)}</ol>
    </details>}
    <CustomerEmailComposer ticketId={ticket.id} to={ticket.email} subject={ticketEmailSubject(ticket.subject)} replyTo={ticket.email_message_id} replyTemplates={replyTemplates} internalNote={internalNote} actionsHost={actionsHost} onSent={() => { setRevision(value => value + 1); onSent(); }} />
  </div>;
}
