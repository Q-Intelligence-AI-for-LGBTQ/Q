import React, { useEffect, useState } from 'react';
import { crmMail } from '../services/crmMail';
import { renderMailHtml } from '../services/mailHtml';
import type { SupportRequest } from '../shared/support';
import CustomerEmailComposer from './CustomerEmailComposer';
export default function TicketEmail({ ticket, onSent }: { ticket: SupportRequest; onSent: () => void }) {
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
    {!detail && !error && <p role="status">Loading original email…</p>}
    {detail && <><div className="rounded-xl bg-white p-4 text-slate-900" dangerouslySetInnerHTML={{ __html: renderMailHtml(detail.content, detail.images) }} />{detail.attachments.map((file: any) => <button type="button" key={file.id} onClick={() => void download(file)} className="mr-2 rounded-lg border p-2 text-sm">Download {file.name}</button>)}</>}
    {!!history.length && <div aria-label="Ticket email history" className="space-y-2 text-xs">{history.map(item => <p key={item.id} className="rounded-lg border border-slate-700 p-2">{item.direction === 'outbound' ? 'Email reply sent' : 'Email received'} · {new Date(item.created_at).toLocaleString('en-GB')} · {item.subject}</p>)}</div>}
    <CustomerEmailComposer ticketId={ticket.id} to={ticket.email} subject={/^re:/i.test(ticket.subject.replace(/^Email: /,'')) ? ticket.subject.replace(/^Email: /,'') : `Re: ${ticket.subject.replace(/^Email: /,'')}`} replyTo={ticket.email_message_id} onSent={() => { setRevision(value => value + 1); onSent(); }} />
  </div>;
}
