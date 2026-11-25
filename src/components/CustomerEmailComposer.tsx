import React, { useEffect, useRef, useState } from 'react';
import EmailRichEditor from './EmailRichEditor';
import { EmailTemplatesSection } from './EmailTemplatesSection';
import { useCrmDraftState } from '../hooks/useCrmDraftState';
import { crmMail, CrmMailError, uploadCrmMailAttachment } from '../services/crmMail';
import { getSupabaseClient } from '../services/supabase';
import { normalizeCrmEmailSignature, renderCrmEmailSignatureHtml } from '../services/crmEmailSignature';
import { plainEmailHtml } from '../services/emailFormatting';

export type InternalNoteMode = { form: React.ReactNode; busy: boolean };

export default function CustomerEmailComposer({ ticketId, to = '', subject = '', replyTo = '', initialContent = '', replyTemplates, internalNote, onSent }: { ticketId?: string; to?: string; subject?: string; replyTo?: string; initialContent?: string; replyTemplates?: readonly { label: string; body: string }[]; internalNote?: InternalNoteMode; onSent?: () => void }) {
  const draftKey = `customerEmail:${ticketId || (initialContent ? `template:${subject}` : 'new')}`;
  const [draft, setDraft] = useCrmDraftState(draftKey, { to, cc: '', bcc: '', subject, content: initialContent });
  const [uploads, setUploads] = useCrmDraftState<{ name: string; proof: string }[]>(`${draftKey}:attachments`, []);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [review, setReview] = useState<CrmMailError | null>(null);
  const [writingNote, setWritingNote] = useState(false);
  const sending = useRef(false);
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const templates = useRef<HTMLDetailsElement>(null);
  function useReplyTemplate(body: string) {
    const html = plainEmailHtml(body);
    setDraft(current => ({ ...current, content: current.content ? `${current.content}<br><br>${html}` : html }));
    const picker = templates.current;
    if (picker) {
      picker.open = false;
      picker.querySelector('summary')?.focus();
    }
  }
  useEffect(() => { if (review?.suggestions.length && reviewDialog.current && !reviewDialog.current.open) reviewDialog.current.showModal(); }, [review]);
  useEffect(() => { void getSupabaseClient()?.auth.getUser().then(({ data }) => { const value = normalizeCrmEmailSignature(data.user?.user_metadata?.crm_email_signature); setSignature(value ? renderCrmEmailSignatureHtml(value) : ''); }); }, []);
  async function upload(files: FileList | null) {
    if (!files?.length || busy) return;
    if (files.length + uploads.length > 10 || Array.from(files).some(file => !file.size || file.size > 3 * 1024 * 1024)) { setError('Choose up to 10 files, each no larger than 3 MB.'); return; }
    setBusy(true); setError('');
    try { const { accounts } = await crmMail('/accounts'); for (const file of Array.from(files)) { const attachment = await uploadCrmMailAttachment(accounts[0].accountId, file); setUploads(current => [...current, attachment]); } }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function send(saveDraft = false) {
    if (busy || sending.current) return;
    sending.current = true;
    setBusy(true); setError(''); setReview(null); setNotice('Checking Q Intelligence brand voice…');
    try {
      const { accounts } = await crmMail('/accounts');
      const result = await crmMail(`/accounts/${accounts[0].accountId}/send`, { ...draft, to: ticketId ? to : draft.to, attachments: uploads.map(item => item.proof), draft: saveDraft, contentFormat: 'html', ...(replyTo ? { replyTo } : {}), ...(ticketId ? { ticketId } : {}) });
      if (!saveDraft) { setDraft({ to, cc: '', bcc: '', subject, content: '' }); setUploads([]); onSent?.(); }
      setNotice(result.warning || (saveDraft ? 'Draft saved to Microsoft 365. No email was sent.' : 'Email sent with your formatted signature.'));
    } catch (e) { setNotice(''); setError((e as Error).message); if (e instanceof CrmMailError) setReview(e); }
    finally { sending.current = false; setBusy(false); }
  }
  const noteMode = writingNote ? internalNote : undefined;
  return <section aria-label={internalNote ? 'Ticket composer' : 'Customer email'} className="space-y-3 rounded-xl border border-violet-400/30 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{noteMode ? 'Staff-only note' : replyTo ? 'Email reply' : 'New customer email'}</h3>
      {internalNote && <button type="button" aria-pressed={!!noteMode} disabled={busy || internalNote.busy} onClick={() => setWritingNote(current => !current)} className="min-h-11 rounded-lg border border-slate-600 px-3 text-sm aria-pressed:border-amber-400 disabled:opacity-50">Internal note</button>}
    </div>
    {noteMode ? noteMode.form : <>
    <label className="block text-sm">To<input aria-label="Email recipient" disabled={busy || !!ticketId} value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} className="mt-1 block w-full rounded-lg bg-slate-950 p-3" /></label>
    {!ticketId && <div className="grid gap-3 sm:grid-cols-2">{(['cc','bcc'] as const).map(field => <label key={field} className="text-sm">{field === 'cc' ? 'Cc' : 'Bcc'}<input disabled={busy} value={draft[field] || ''} onChange={e => setDraft({ ...draft, [field]: e.target.value })} className="mt-1 block w-full rounded-lg bg-slate-950 p-3" /></label>)}</div>}
    <label className="block text-sm">Subject<input disabled={busy} value={draft.subject} onChange={e => setDraft({ ...draft, subject: e.target.value })} className="mt-1 block w-full rounded-lg bg-slate-950 p-3" /></label>
    {ticketId && <details ref={templates} className="rounded-xl border border-slate-600 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-violet-200">Email reply templates</summary>
      {!!replyTemplates?.length && <label className="mt-3 block text-sm">Quick replies
        <select value="" disabled={busy} className="mt-1 block w-full rounded-lg bg-slate-950 p-2" onChange={event => {
          const template = replyTemplates[event.target.selectedIndex - 1];
          if (template) useReplyTemplate(template.body);
        }}>
          <option value="">Choose a quick reply</option>
          {replyTemplates.map((template, index) => <option key={template.label} value={index}>{template.label}</option>)}
        </select>
      </label>}
      <EmailTemplatesSection replyTicketId={ticketId} canUse={!busy} onUse={(_subject, body) => useReplyTemplate(body)} />
    </details>}
    <EmailRichEditor value={draft.content} onChange={content => setDraft({ ...draft, content })} disabled={busy} />
    <p className="text-xs text-slate-400">Your saved signature is appended automatically. Q Intelligence brand voice is checked before sending. The draft is reviewed using Q’s hosted AI service.</p>
    {signature && <div aria-label="Automatic email signature" className="rounded-lg bg-white p-4" dangerouslySetInnerHTML={{ __html: signature }} />}
    {error && <p role="alert" className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
    {!!review?.suggestions.length && <button type="button" onClick={() => reviewDialog.current?.showModal()} className="min-h-11 rounded-lg border border-amber-400/30 px-3 text-sm">View wording suggestions</button>}
    {!!review?.suggestions.length && <dialog ref={reviewDialog} aria-label="Brand feedback and suggestions" className="max-h-[80vh] w-[min(42rem,90vw)] space-y-3 overflow-y-auto rounded-xl border border-amber-400/30 bg-slate-900 p-5 text-sm text-slate-100 backdrop:bg-black/70"><h3 className="text-lg font-semibold">This does not comply with Q Intelligence brand guidelines. Please reword.</h3><ul className="list-disc pl-5">{review.feedback.map((item,i) => <li key={i}>{item}</li>)}</ul>{review.suggestions.map((item,i) => <div key={i} className="rounded-lg bg-slate-950 p-3"><p className="text-slate-400">Original: {item.original}</p><p className="mt-1">Suggested: {item.replacement}</p></div>)}<p className="text-xs text-slate-400">Your draft has not been changed. Review the suggestions and edit your email. Check any masked personal details before using a suggestion. Sending again checks the revised email.</p><button type="button" autoFocus onClick={() => reviewDialog.current?.close()} className="min-h-11 rounded-lg bg-violet-600 px-4 py-2">Return to draft</button></dialog>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    <div className="flex flex-wrap gap-2"><label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-slate-600 px-3 text-sm">Add attachments<input type="file" multiple disabled={busy} className="sr-only" onChange={e => void upload(e.target.files)} /></label>{uploads.map((file,i) => <button type="button" key={file.proof} disabled={busy} onClick={() => setUploads(current => current.filter((_,index) => index !== i))} className="rounded-lg border border-slate-600 px-3 text-xs" aria-label={`Remove attachment ${file.name}`}>{file.name} ×</button>)}<button type="button" disabled={busy || !draft.subject || !draft.to || !draft.content} onClick={() => void send(true)} className="min-h-11 rounded-lg border border-slate-600 px-3 text-sm">Save draft</button></div>
    <button type="button" disabled={busy || !draft.content.replace(/<[^>]*>/g, '').replace(/&nbsp;/g,' ').trim() || !draft.to || !draft.subject} onClick={() => void send()} className="min-h-11 rounded-lg bg-violet-600 px-4 py-2 disabled:opacity-50">{busy ? 'Checking and sending…' : 'Send email'}</button>
    </>}
  </section>;
}
