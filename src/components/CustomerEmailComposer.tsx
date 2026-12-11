import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import EmailRichEditor from './EmailRichEditor';
import { useCrmDraftState } from '../hooks/useCrmDraftState';
import { crmMail, CrmMailError, uploadCrmMailAttachment } from '../services/crmMail';
import { getSupabaseClient } from '../services/supabase';
import { normalizeCrmEmailSignature, renderCrmEmailSignatureHtml } from '../services/crmEmailSignature';
import { plainEmailHtml } from '../services/emailFormatting';
import { matchesApprovedEmailTemplate, type EmailTemplateSelection } from '../services/approvedEmailTemplate';
import { emailTemplates, fillEmailTemplate, templatePlaceholders } from '../data/emailTemplates';

export type InternalNoteMode = { form: React.ReactNode; busy: boolean };

export default function CustomerEmailComposer({ ticketId, to = '', subject = '', replyTo = '', replyTemplates, internalNote, actionsHost, onSent }: { ticketId?: string; to?: string; subject?: string; replyTo?: string; replyTemplates?: readonly { label: string; body: string }[]; internalNote?: InternalNoteMode; actionsHost?: HTMLDivElement | null; onSent?: () => void }) {
  const draftKey = `customerEmail:${ticketId || 'new'}`;
  const [draft, setDraft] = useCrmDraftState(draftKey, { to, cc: '', bcc: '', subject, content: '' });
  const [selectedTemplate, setSelectedTemplate] = useCrmDraftState<EmailTemplateSelection | null>(`${draftKey}:template`, null);
  const [uploads, setUploads] = useCrmDraftState<{ name: string; proof: string }[]>(`${draftKey}:attachments`, []);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [review, setReview] = useState<CrmMailError | null>(null);
  const [writingNote, setWritingNote] = useState(false);
  const [quickReplyId, setQuickReplyId] = useState('');
  const [progress, setProgress] = useState<{ value: number; target: 95 | 100 | null } | null>(null);
  const progressTarget = progress?.target;
  const advancing = progress !== null && progress.target !== null && progress.value < progress.target;
  const approvedTemplate = matchesApprovedEmailTemplate(draft.subject, draft.content, selectedTemplate, ticketId ? subject : undefined);
  const sending = useRef(false);
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const templates = useRef<HTMLDetailsElement>(null);
  const selectedEmailTemplate = emailTemplates.find(item => quickReplyId === `email:${item.id}`) ?? null;
  const placeholders = useMemo(() => selectedEmailTemplate
    ? templatePlaceholders(ticketId ? '' : selectedEmailTemplate.subject, selectedEmailTemplate.body)
    : [], [selectedEmailTemplate, ticketId]);
  const [quickReplyValues, setQuickReplyValues] = useCrmDraftState<Record<string, string>>(`${draftKey}:quickReply:${selectedEmailTemplate?.id ?? 'none'}`, {});
  function useReplyTemplate(body: string, selection: EmailTemplateSelection | null = null, templateSubject?: string) {
    const html = plainEmailHtml(body);
    setDraft(current => ({ ...current, ...(ticketId || !templateSubject ? {} : { subject: templateSubject }), content: current.content ? `${current.content}<br><br>${html}` : html }));
    setSelectedTemplate(selection);
    setQuickReplyId('');
    const picker = templates.current;
    if (picker) {
      picker.open = false;
      picker.querySelector('summary')?.focus();
    }
  }
  useEffect(() => {
    if (!advancing) return;
    const timer = window.setInterval(() => setProgress(current => current && current.target !== null && current.value < current.target
      ? { ...current, value: current.value + 1 } : current), progressTarget === 100 ? 16 : 250);
    return () => window.clearInterval(timer);
  }, [advancing, progressTarget]);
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
    setBusy(true); setError(''); setReview(null);
    setProgress(saveDraft ? null : { value: 0, target: 95 });
    setNotice(saveDraft ? 'Saving draft…' : approvedTemplate ? 'Sending approved template…' : 'Checking Q Intelligence brand voice and sending…');
    try {
      const { accounts } = await crmMail('/accounts');
      const result = await crmMail(`/accounts/${accounts[0].accountId}/send`, { ...draft, to: ticketId ? to : draft.to, attachments: uploads.map(item => item.proof), draft: saveDraft, contentFormat: 'html', ...(replyTo ? { replyTo } : {}), ...(ticketId ? { ticketId } : {}), ...(approvedTemplate && selectedTemplate ? { template: selectedTemplate } : {}) });
      if (!saveDraft) {
        setProgress(current => current && { ...current, target: 100 });
        setDraft({ to, cc: '', bcc: '', subject, content: '' });
        setSelectedTemplate(null); setUploads([]); onSent?.();
      }
      setNotice(result.warning || (saveDraft ? 'Draft saved to Microsoft 365. No email was sent.' : 'Email sent with your formatted signature.'));
    } catch (e) { setProgress(current => current && { ...current, target: null }); setNotice(''); setError((e as Error).message); if (e instanceof CrmMailError) setReview(e); }
    finally { sending.current = false; setBusy(false); }
  }
  const sendActions = <div className="space-y-2">
    {error && <p role="alert" className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
    {!!review?.suggestions.length && <button type="button" onClick={() => reviewDialog.current?.showModal()} className="min-h-11 rounded-lg border border-amber-400/30 px-3 text-sm">View wording suggestions</button>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {progress && <div className="space-y-1">
      <div aria-hidden="true" className="flex justify-between gap-2 text-xs text-slate-300"><span>{progress.target === null ? 'Send stopped' : progress.target === 100 ? 'Send progress' : 'Estimated send progress'}</span><span className="tabular-nums">{progress.value}%</span></div>
      <progress aria-label={progress.target === null ? 'Stopped email send progress' : progress.target === 100 ? 'Email send progress' : 'Estimated email send progress'} className="block w-full accent-violet-500" value={progress.value} max={100} />
    </div>}
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" disabled={busy || !draft.subject || !draft.to || !draft.content} onClick={() => void send(true)} className="min-h-11 rounded-lg border border-slate-600 px-3 text-sm">Save draft</button>
      <button type="button" disabled={busy || !draft.content.replace(/<[^>]*>/g, '').replace(/&nbsp;/g,' ').trim() || !draft.to || !draft.subject} onClick={() => void send()} className="min-h-11 rounded-lg bg-violet-600 px-4 py-2 disabled:opacity-50">Send email</button>
    </div>
  </div>;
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
    <details ref={templates} className="rounded-xl border border-slate-600 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-violet-200">Quick replies</summary>
      <label className="mt-3 block text-sm">Choose a quick reply
        <select value={quickReplyId} disabled={busy} className="mt-1 block w-full rounded-lg bg-slate-950 p-2" onChange={event => {
          const value = event.target.value;
          setQuickReplyId(value);
          if (value.startsWith('reply:')) {
            const reply = replyTemplates?.[Number(value.slice('reply:'.length))];
            if (reply) useReplyTemplate(reply.body);
          }
        }}>
          <option value="">Choose a quick reply</option>
          {!!replyTemplates?.length && <optgroup label="Quick replies">{replyTemplates.map((reply, index) => <option key={`${index}:${reply.label}`} value={`reply:${index}`}>{reply.label}</option>)}</optgroup>}
          {[...new Set(emailTemplates.map(item => item.category))].map(category => <optgroup key={category} label={`${category} email templates`}>
            {emailTemplates.filter(item => item.category === category).map(item => <option key={item.id} value={`email:${item.id}`}>{item.title}</option>)}
          </optgroup>)}
        </select>
      </label>
      {selectedEmailTemplate && <div className="mt-3 space-y-3 rounded-lg bg-slate-950 p-3">
        <p className="text-sm font-semibold">{selectedEmailTemplate.title}</p>
        {!ticketId && <p className="text-xs text-slate-300">Subject: {fillEmailTemplate(selectedEmailTemplate.subject, quickReplyValues)}</p>}
        {placeholders.map(key => <label key={key} className="block text-xs text-slate-300"><span className="mb-1 block capitalize">{key.replaceAll('_', ' ')}</span><input value={quickReplyValues[key] || ''} maxLength={1000} disabled={busy} onChange={event => setQuickReplyValues(current => ({ ...current, [key]: event.target.value }))} className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm" placeholder={`{{${key}}}`} /></label>)}
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-300">{fillEmailTemplate(selectedEmailTemplate.body, quickReplyValues)}</p>
        <button type="button" disabled={busy || placeholders.some(key => !quickReplyValues[key]?.trim())} onClick={() => useReplyTemplate(fillEmailTemplate(selectedEmailTemplate.body, quickReplyValues), { id: selectedEmailTemplate.id, values: quickReplyValues }, fillEmailTemplate(selectedEmailTemplate.subject, quickReplyValues))} className="min-h-10 rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold disabled:opacity-50">Insert template</button>
      </div>}
    </details>
    <EmailRichEditor value={draft.content} onChange={content => setDraft({ ...draft, content })} disabled={busy} />
    <p className="text-xs text-slate-400">Your saved signature is appended automatically. {approvedTemplate ? 'This approved template can be sent directly.' : 'Q’s hosted AI checks the draft for brand voice before sending.'}</p>
    {signature && <div aria-label="Automatic email signature" className="rounded-lg bg-white p-4" dangerouslySetInnerHTML={{ __html: signature }} />}
    {!!review?.suggestions.length && <dialog ref={reviewDialog} aria-label="Brand feedback and suggestions" className="max-h-[80vh] w-[min(42rem,90vw)] space-y-3 overflow-y-auto rounded-xl border border-amber-400/30 bg-slate-900 p-5 text-sm text-slate-100 backdrop:bg-black/70"><h3 className="text-lg font-semibold">This does not comply with Q Intelligence brand guidelines. Please reword.</h3><ul className="list-disc pl-5">{review.feedback.map((item,i) => <li key={i}>{item}</li>)}</ul>{review.suggestions.map((item,i) => <div key={i} className="rounded-lg bg-slate-950 p-3"><p className="text-slate-400">Original: {item.original}</p><p className="mt-1">Suggested: {item.replacement}</p></div>)}<p className="text-xs text-slate-400">Your draft has not been changed. Review the suggestions and edit your email. Check any masked personal details before using a suggestion. Sending again checks the revised email.</p><button type="button" autoFocus onClick={() => reviewDialog.current?.close()} className="min-h-11 rounded-lg bg-violet-600 px-4 py-2">Return to draft</button></dialog>}
    <div className="flex flex-wrap gap-2"><label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-slate-600 px-3 text-sm">Add attachments<input type="file" multiple disabled={busy} className="sr-only" onChange={e => void upload(e.target.files)} /></label>{uploads.map((file,i) => <button type="button" key={file.proof} disabled={busy} onClick={() => setUploads(current => current.filter((_,index) => index !== i))} className="rounded-lg border border-slate-600 px-3 text-xs" aria-label={`Remove attachment ${file.name}`}>{file.name} ×</button>)}</div>
    {actionsHost ? createPortal(sendActions, actionsHost) : sendActions}
    </>}
  </section>;
}
