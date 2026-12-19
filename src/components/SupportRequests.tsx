import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { MessageSquareText, RefreshCw, Send, ArrowLeft, X, ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useCrmDraftState } from '../hooks/useCrmDraftState';
import SupportAttachments from './SupportAttachments';
import TicketEmail from './TicketEmail';
import TicketContactHistory from './TicketContactHistory';
import { defaultTemplates, type ReplyTemplate } from '../data/supportReplyTemplates';
import { supportApi } from '../services/support';
import { useTicketingAvailability } from '../hooks/useTicketingAvailability';
import { supportCategories, supportStatuses, supportStatusLabels, type SupportConversation, type SupportRequest } from '../shared/support';

const emptyRequest = { id: '', name: '', category: 'general', subject: '', message: '' };
type ReplyDraft = { id: string; body: string; internal: boolean };
type TicketSortValue = string | number | null;
type TicketSortDirection = 'ascending' | 'descending';
type TicketColumn = {
  label: string;
  value: (request: SupportRequest) => TicketSortValue;
};

const ticketCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const priorityOrder = { low: 0, normal: 1, high: 2, urgent: 3 };
const ticketStatusLabel = (request: SupportRequest) =>
  request.status === 'waiting_for_user' ? 'Waiting for customer' : supportStatusLabels[request.status];

function ticketTimestamp(value?: string | null) {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

export default function SupportRequests({ staff = false, guest = false, canBulkEdit = false, canDeleteTickets = false, canEscalate = false, initialRequestId = '', refreshToken=0 }: { staff?: boolean; guest?: boolean; canBulkEdit?: boolean; canDeleteTickets?: boolean; canEscalate?: boolean; initialRequestId?: string;refreshToken?:number }) {
  const base = staff ? '/staff/requests' : '/requests';
  const [requests, setRequests] = useState<SupportRequest[]>([]);
  const [ticketSort, setTicketSort] = useState<{ label: string; direction: TicketSortDirection } | null>(null);
  const ticketTableCaption = useId();
  const [selected, setSelected] = useState(initialRequestId || (staff?new URLSearchParams(window.location.search).get('request')||'':''));
  const [ticketSearch,setTicketSearch]=useState('');const[dueFilter,setDueFilter]=useState('all');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [bulkAction, setBulkAction] = useState('');
  const [bulkValue, setBulkValue] = useState('');
  const [detail, setDetail] = useState<SupportConversation | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useCrmDraftState('supportNewRequest', emptyRequest);
  const [replies, setReplies] = useCrmDraftState<Record<string, ReplyDraft>>('supportConversationReplies', {});
  const [legacyReplies, setLegacyReplies] = useCrmDraftState<Record<string,string>>('contactReplies', {});
  const [customTemplates, setCustomTemplates] = useCrmDraftState<ReplyTemplate[]>('supportReplyTemplates', []);
  const [templateLabel, setTemplateLabel] = useState('');
  const [templateBody, setTemplateBody] = useState('');
  const [filters, setFilters] = useState({ status: '', category: '', assigned: '', archived: 'false' });
  const [assignees, setAssignees] = useState<{ id: string; label: string }[]>([]);
  const ticketing = useTicketingAvailability();
  const generation = useRef(0);
  const detailGeneration = useRef(0);
  const mutation = useRef(false);
  const ticketDialog = useRef<HTMLDialogElement>(null);
  const [emailActionsHost, setEmailActionsHost] = useState<HTMLDivElement | null>(null);
  const ticketsHeading = useRef<HTMLHeadingElement>(null);
  const ticketOpener = useRef<HTMLButtonElement | null>(null);
  const control = staff ? 'rounded-xl border border-white/20 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50' : 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-50';
  const muted = staff ? 'text-slate-400' : 'text-slate-600';
  const card = staff ? 'rounded-2xl border border-white/10 bg-slate-900 p-4' : 'rounded-2xl border border-violet-200 bg-white p-4';
  const savedReply = replies[selected] || { id: '', body: staff ? legacyReplies[selected] || '' : '', internal: false };
  const emailTicket = staff && !!detail?.request.email_message_id;
  const ConversationHistory = emailTicket ? 'details' : 'div';
  const reply = emailTicket ? { ...savedReply, internal: true } : savedReply;
  const report = (err: unknown) => setError(err instanceof Error ? err.message : 'Unable to complete this support request.');
  const search = ticketSearch.trim().toLowerCase();
  const assigneeLabel = (request: SupportRequest) => assignees.find(person => person.id === request.assigned_to)?.label || 'Unassigned';
  const ticketColumns: TicketColumn[] = [
    { label: 'Ticket / customer', value: request => request.subject },
    { label: 'Status', value: ticketStatusLabel },
    { label: 'Assigned to', value: assigneeLabel },
    { label: 'Priority', value: request => priorityOrder[request.priority || 'normal'] },
    { label: 'Received', value: request => ticketTimestamp(request.created_at) },
    { label: 'Due date', value: request => ticketTimestamp(request.due_at) },
  ];
  const visibleRequests = requests.filter(request => {
    if (search && ![request.subject, request.email, request.name, request.id].join(' ').toLowerCase().includes(search)) return false;
    if (dueFilter === 'none') return !request.due_at;
    if (dueFilter === 'overdue') return !!request.due_at && Date.parse(request.due_at) < Date.now() && !['resolved', 'closed'].includes(request.status);
    if (dueFilter === 'today') return !!request.due_at && new Date(request.due_at).toDateString() === new Date().toDateString();
    return true;
  });
  const sortColumn = ticketSort && ticketColumns.find(column => column.label === ticketSort.label);
  if (ticketSort && sortColumn) {
    const direction = ticketSort.direction === 'ascending' ? 1 : -1;
    const sortValues = new Map(visibleRequests.map(request => [request.id, sortColumn.value(request)]));
    visibleRequests.sort((first, second) => {
      const a = sortValues.get(first.id);
      const b = sortValues.get(second.id);
      if (a == null) return b == null ? 0 : 1;
      if (b == null) return -1;
      const order = typeof a === 'number' && typeof b === 'number' ? a - b : ticketCollator.compare(String(a), String(b));
      return direction * order;
    });
  }
  const bulkIds = visibleRequests.filter(request => checkedIds.has(request.id)).map(request => request.id);
  const allChecked = bulkIds.length > 0 && bulkIds.length === visibleRequests.length;
  const bulkDisabled = busy || loading;
  const bulkNeedsValue = ['status', 'assignment', 'priority'].includes(bulkAction);

  useEffect(() => {
    setCheckedIds(new Set());
    setBulkAction('');
    setBulkValue('');
  }, [filters, ticketSearch, dueFilter]);

  useEffect(() => {
    if (!staff || !selected) return;
    const dialog = ticketDialog.current;
    if (!dialog) return;
    if (!dialog.open) dialog.show();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSelected('');
        window.setTimeout(() => ticketOpener.current?.focus(), 0);
      }
    };
    dialog.addEventListener('keydown', closeOnEscape);
    dialog.querySelector<HTMLButtonElement>('[data-ticket-close]')?.focus();
    return () => {
      dialog.removeEventListener('keydown', closeOnEscape);
      if (dialog.open) dialog.close();
    };
  }, [staff, selected]);

  const closeTicket = () => {
    setSelected('');
    window.setTimeout(() => ticketOpener.current?.focus(), 0);
  };

  const load = useCallback(async (signal?: AbortSignal, reopenLinkedTicket = true) => {
    const version = ++generation.current; setLoading(true);
    try {
      const contact = staff ? new URLSearchParams(window.location.search).get('contact') : null;
      const message = staff ? new URLSearchParams(window.location.search).get('message') : null;
      const rows = await supportApi<SupportRequest[]>(`${base}${staff ? `?${new URLSearchParams({ ...filters, ...(contact ? { contact } : {}), ...(message ? { message } : {}) })}` : ''}`, { guest, signal });
      if (version === generation.current && !signal?.aborted) {
        setRequests(rows);
        setCheckedIds(current => new Set(rows.filter(row => current.has(row.id)).map(row => row.id)));
        if (reopenLinkedTicket && message && rows[0]) setSelected(rows[0].id);
      }
    } catch (err) { if (version === generation.current && !signal?.aborted) report(err); }
    finally { if (version === generation.current && !signal?.aborted) setLoading(false); }
  }, [base, staff, guest, filters]);
  const loadDetail = useCallback(async (id: string, signal?: AbortSignal) => {
    const version = ++detailGeneration.current;
    const result = await supportApi<SupportConversation>(`${base}/${id}`, { guest, signal });
    if (version === detailGeneration.current && !signal?.aborted) setDetail(result);
  }, [base, guest]);
  useEffect(() => {
    if (ticketing.enabled !== true) return;
    const controller = new AbortController(); setError(''); void load(controller.signal);
    return () => { controller.abort(); generation.current++; };
  }, [load, refreshToken, ticketing.enabled]);
  useEffect(() => {
    setDetail(null); setError('');
    if (!selected) return;
    setNotice('');
    const controller = new AbortController();
    void loadDetail(selected, controller.signal).catch(err => { if (!controller.signal.aborted) report(err); });
    return () => { controller.abort(); detailGeneration.current++; };
  }, [selected, loadDetail]);
  useEffect(() => {
    if (!staff) return;
    const controller = new AbortController();
    void supportApi<{ id: string; label: string }[]>('/staff/assignees', { signal: controller.signal }).then(setAssignees).catch(err => { if (!controller.signal.aborted) report(err); });
    return () => controller.abort();
  }, [staff]);
  async function change(body: unknown) {
    if (mutation.current) return; mutation.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await supportApi(`${base}/${selected}`, { guest, method: 'PATCH', body });
      if (staff) window.dispatchEvent(new Event('q-ticket-changed'));
      setNotice('Support request updated.');
      await Promise.all([loadDetail(selected), load()]);
    } catch (err) { report(err); } finally { mutation.current = false; setBusy(false); }
  }

  async function escalate() {
    if (mutation.current || !selected) return;
    mutation.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await supportApi(`${base}/${selected}/escalate`, { method: 'POST' });
      setSelected('');
      window.setTimeout(() => ticketsHeading.current?.focus(), 0);
      setNotice('Ticket escalated to a CS Manager.');
      window.dispatchEvent(new Event('q-ticket-changed'));
      await load(undefined, false);
    } catch (err) {
      report(err);
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }

  async function applyBulk(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canBulkEdit || mutation.current || bulkDisabled || !bulkIds.length || !bulkAction || (bulkNeedsValue && !bulkValue)) return;
    const tickets = bulkIds.length === 1 ? 'ticket' : 'tickets';
    if (bulkAction === 'delete' && (!canDeleteTickets || !window.confirm(`Permanently delete ${bulkIds.length} ${tickets} from the CRM? This also deletes their conversations and attachments. Original office emails stay in the mailbox.`))) return;

    mutation.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const body = {
        ids: bulkIds,
        action: bulkAction,
        ...(bulkAction === 'status' && { status: bulkValue }),
        ...(bulkAction === 'assignment' && { assignedTo: bulkValue === 'unassigned' ? null : bulkValue }),
        ...(bulkAction === 'priority' && { priority: bulkValue }),
      };
      const { count } = await supportApi<{ count: number }>(`${base}/bulk`, { method: 'PATCH', body });
      window.dispatchEvent(new Event('q-ticket-changed'));
      setCheckedIds(new Set());
      setBulkAction('');
      setBulkValue('');
      if (selected && bulkIds.includes(selected)) {
        if (bulkAction === 'delete') closeTicket();
        else await loadDetail(selected).catch(report);
      }
      await load();
      const result = { archive: 'archived', restore: 'restored', delete: 'deleted' }[bulkAction] || 'updated';
      setNotice(`${count} ${count === 1 ? 'ticket' : 'tickets'} ${result}.`);
    } catch (err) {
      report(err);
      await load();
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  async function sendReply(event: React.FormEvent) {
    event.preventDefault(); if (mutation.current) return; mutation.current = true; setBusy(true); setError(''); setNotice('');
    const submission = { ...reply, id: reply.id || crypto.randomUUID() }; setReplies(current => ({ ...current, [selected]: submission }));
    try {
      await supportApi(`${base}/${selected}/messages`, { guest, method: 'POST', body: { id: submission.id, body: submission.body, ...(staff ? { internal: submission.internal } : {}) } });
      if (staff && !submission.internal) window.dispatchEvent(new Event('q-ticket-changed'));
      setReplies(current => { const next = { ...current }; delete next[selected]; return next; });
      if (staff) setLegacyReplies(current => { const next = { ...current }; delete next[selected]; return next; });
      setNotice(submission.internal ? 'Internal note saved. Only support staff can see it.' : 'Reply saved in Q.');
      await Promise.all([loadDetail(selected), load()]);
    } catch (err) { report(err); } finally { mutation.current = false; setBusy(false); }
  }
  async function create(event: React.FormEvent) {
    event.preventDefault(); if (mutation.current) return; mutation.current = true; setBusy(true); setError(''); setNotice('');
    const submission = { ...draft, id: draft.id || crypto.randomUUID() }; setDraft(submission);
    try {
      const result = await supportApi<{ id: string }>(base, { method: 'POST', body: submission });
      setDraft(emptyRequest); setCreating(false); setSelected(result.id); await load();
    } catch (err) { report(err); } finally { mutation.current = false; setBusy(false); }
  }
  const editReply = (patch: Partial<ReplyDraft>) => setReplies(current => ({ ...current, [selected]: { ...(current[selected] || { id: '', body: staff ? legacyReplies[selected] || '' : '', internal: false }), ...patch, id: '' } }));
  const addTemplate = (event: React.FormEvent) => {
    event.preventDefault();
    const label = templateLabel.trim();
    const body = templateBody.trim();
    if (!label || !body || [...defaultTemplates, ...customTemplates].some(template => template.label.toLowerCase() === label.toLowerCase())) return;
    setCustomTemplates(current => [...current, { label, body }]);
    setTemplateLabel('');
    setTemplateBody('');
  };
  const editNew = (patch: Partial<typeof emptyRequest>) => setDraft(current => ({ ...current, ...patch, id: '' }));
  async function retryNotification(messageId: string) {
    if (mutation.current || !window.confirm('Check the office Sent mailbox first. If this notification was already sent, retrying may send another email. Retry now?')) return;
    mutation.current=true;setBusy(true);setError('');
    try {
      await supportApi(`${base}/${selected}/notifications/${messageId}/retry`, { method:'POST',body:{checkedSent:true} });
      await loadDetail(selected);setNotice('Notification attempt recorded. Check its status below.');
    } catch(err) { report(err); } finally {mutation.current=false;setBusy(false);}
  }

  if (ticketing.enabled === false) return <section aria-labelledby="q-support-heading" className={`${staff ? 'text-slate-100' : 'text-slate-900'} space-y-3`}>
    <h2 id="q-support-heading" className="text-xl font-bold">Support ticketing is temporarily unavailable</h2>
    <p className={muted}>Our out-of-office response is active while the support team is unavailable. For assistance, contact <a className="underline" href="mailto:cs@q-ai.online">cs@q-ai.online</a>.</p>
  </section>;
  if (ticketing.enabled === null) return <section aria-live="polite" className={`${staff ? 'text-slate-100' : 'text-slate-900'} space-y-3`}>
    {ticketing.error ? <p role="alert" className="rounded-xl bg-rose-100 p-3 text-sm text-rose-900">{ticketing.error}</p> : <p role="status">Checking support availability…</p>}
  </section>;

  const replyForm = (
    <div className="space-y-3">
      {staff && <fieldset disabled={busy}><details className="rounded-xl border border-white/10 bg-slate-950/60 p-3"><summary className="cursor-pointer text-sm font-semibold text-cyan-200">Reply templates ({defaultTemplates.length + customTemplates.length})</summary><label className="mt-3 block text-xs">Choose a template<select aria-label="Choose a reply template" value="" onChange={event => { const template = [...defaultTemplates, ...customTemplates][event.target.selectedIndex - 1]; if (template) editReply({ body: reply.body ? `${reply.body}\n\n${template.body}` : template.body }); }} className={`mt-1 block w-full ${control}`}><option value="">Select a template…</option>{defaultTemplates.map((template,index) => <option key={`default-${template.label}`} value={index}>{template.label}</option>)}{customTemplates.map((template,index) => <option key={`custom-${template.label}`} value={defaultTemplates.length + index}>{template.label} (custom)</option>)}</select></label><form onSubmit={addTemplate} className="mt-4 space-y-3 border-t border-white/10 pt-3"><h3 className="text-sm font-semibold">Add a template</h3><label className="block text-xs">Template name<input required minLength={2} maxLength={60} value={templateLabel} onChange={event => setTemplateLabel(event.target.value)} className={`mt-1 block w-full ${control}`} /></label><label className="block text-xs">Template reply<textarea required minLength={10} maxLength={2000} rows={3} value={templateBody} onChange={event => setTemplateBody(event.target.value)} className={`mt-1 block w-full ${control}`} /></label><button type="submit" className={control}>Save template</button>{customTemplates.length > 0 && <ul className="text-xs text-slate-400">{customTemplates.map(template => <li key={template.label}>{template.label}</li>)}</ul>}</form></details></fieldset>}
      <form onSubmit={sendReply} className="space-y-3"><fieldset disabled={busy} className="space-y-3">
        {staff && !emailTicket && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={reply.internal} onChange={event => editReply({ internal: event.target.checked })} />Internal note (staff only)</label>}
        <label className="block text-sm">{reply.internal ? 'Internal note' : 'Reply'}<textarea required maxLength={5000} rows={4} value={reply.body} onChange={event => editReply({ body: event.target.value })} className={`mt-1 block w-full ${control}`} /></label>
        <button type="submit" disabled={!reply.body.trim() || busy} className={control}><Send className="mr-2 inline h-4 w-4" />{busy ? 'Saving…' : reply.internal ? 'Save internal note' : 'Send reply'}</button>
        <p className={`text-xs ${muted}`}>{emailTicket ? 'Only support staff can see this note.' : staff ? 'Customer replies are saved in Q; a separate email notification contains only a link.' : 'Your reply is shared with Q support. Replying reopens a resolved or closed request.'}</p>
      </fieldset></form>
    </div>
  );

  const ticketContent = <>
    {selected && !detail && !error && <p role="status">Loading conversation…</p>}
    {!selected && !creating && <p className={`text-sm ${muted}`}>Select a ticket to read the conversation.</p>}
    {detail && <article className={`${card} space-y-4`}>
      <button type="button" disabled={busy} className={control} onClick={() => staff ? closeTicket() : setSelected('')}><ArrowLeft className="mr-1 inline h-4 w-4" />Back to requests</button>
      <div><h3 className="break-words text-lg font-bold">{detail.request.subject}</h3><p className={`mt-1 text-xs ${muted}`}>{supportStatusLabels[detail.request.status]} · Reference {detail.request.id}</p>{staff && <p className={`mt-1 break-words text-xs ${muted}`}>{detail.request.name || 'No name'} · {detail.request.email}</p>}</div>
      {staff && canEscalate && !detail.request.archived_at && (
        <button type="button" disabled={busy} className={`${control} min-h-11`} onClick={() => void escalate()}>
          Escalate to CS Manager
        </button>
      )}
      <fieldset disabled={busy} className="flex flex-wrap gap-2">
        {staff ? <><label className="text-xs">Status<select aria-label="Request status" className={`ml-2 ${control}`} value={detail.request.status} onChange={event => void change({ action: 'status', status: event.target.value })}>{supportStatuses.map(status => <option key={status} value={status}>{status === 'waiting_for_user' ? 'Waiting for user' : supportStatusLabels[status]}</option>)}</select></label>{canBulkEdit && <label className="text-xs">Assigned to<select aria-label="Assign request" className={`ml-2 ${control}`} value={detail.request.assigned_to || ''} onChange={event => void change({ action: 'assignment', assignedTo: event.target.value || null })}><option value="">Unassigned</option>{assignees.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}</select></label>}<label className="text-xs">Priority<select aria-label="Ticket priority" className={`ml-2 ${control}`} value={detail.request.priority||'normal'} onChange={e=>void change({action:'priority',priority:e.target.value})}>{['low','normal','high','urgent'].map(p=><option key={p}>{p}</option>)}</select></label><label className="text-xs">Due date<input aria-label="Ticket due date" key={`${detail.request.id}:${detail.request.due_at||''}`} type="datetime-local" className={`ml-2 ${control}`} defaultValue={detail.request.due_at?new Date(Date.parse(detail.request.due_at)-new Date(detail.request.due_at).getTimezoneOffset()*60000).toISOString().slice(0,16):''} onBlur={e=>{const value=e.target.value?new Date(e.target.value).toISOString():null;if(value!==(detail.request.due_at||null))void change({action:'due',dueAt:value});}}/></label><button type="button" className={control} onClick={() => void change({ action: detail.request.archived_at ? 'restore' : 'archive' })}>{detail.request.archived_at ? 'Restore' : 'Archive'}</button></> : <button type="button" className={control} onClick={() => void change({ status: ['resolved','closed'].includes(detail.request.status) ? 'in_progress' : 'closed' })}>{['resolved','closed'].includes(detail.request.status) ? 'Reopen request' : 'Close request'}</button>}
      </fieldset>
      <ConversationHistory className="space-y-3" aria-label="Conversation history">
        {emailTicket && <summary className="cursor-pointer text-sm font-semibold">Ticket conversation</summary>}
        <div className="space-y-3" data-no-translate>
        <div className={`rounded-xl p-3 ${staff ? 'bg-slate-800' : 'bg-slate-100'}`}><p className={`text-xs ${muted}`}>Original request · {new Date(detail.request.created_at).toLocaleString()}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{detail.request.message}</p></div>
        {detail.messages.map(message => <div key={message.id} className={`rounded-xl p-3 ${message.internal ? 'border border-amber-400/40 bg-amber-500/10' : message.author_kind === 'staff' ? (staff ? 'bg-violet-950' : 'bg-violet-50') : (staff ? 'bg-slate-800' : 'bg-slate-100')}`}>
          <p className={`text-xs ${muted}`}>{message.internal ? `${message.author_name || 'Team member'} · Internal note` : message.author_kind === 'staff' ? message.author_name || 'Team member' : staff ? 'Requester' : 'You'} · {new Date(message.created_at).toLocaleString()}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{message.body}</p>
          {staff && message.author_kind === 'staff' && !message.internal && <p className={`mt-2 text-xs ${muted}`}>{message.notification_status === 'sent' ? 'Notification accepted by the email provider.' : message.notification_status === 'failed' ? 'Email notification failed or delivery is uncertain. The reply is saved in Q. Check the office Sent mailbox before contacting the user again.' : message.notification_status === 'unavailable' ? 'Email notification unavailable. Ask an admin to configure the office mailbox. The reply is saved in Q.' : message.notification_status ? 'Email notification pending or awaiting confirmation.' : 'Historical reply; email delivery was not verified.'}</p>}
          {staff && message.notification_status && message.notification_status !== 'sent' && <button type="button" disabled={busy} className={`mt-2 ${control}`} onClick={() => void retryNotification(message.id)}>Retry email notification</button>}
        </div>)}
        </div>
      </ConversationHistory>
      {staff && <TicketContactHistory key={detail.request.id} ticketId={detail.request.id} busy={busy} onOpenTicket={id => setSelected(id)} />}
      {staff&&detail.request.user_id&&<a href={`/crm?customer=${detail.request.user_id}`} className="inline-block text-sm text-violet-300 underline">Open customer 360 record</a>}
      {emailTicket && <TicketEmail key={`email:${detail.request.id}`} ticket={detail.request} replyTemplates={[...defaultTemplates, ...customTemplates]} internalNote={{ form: replyForm, busy }} actionsHost={emailActionsHost} onSent={() => { void loadDetail(selected); void load(); }} />}
      <SupportAttachments key={`attachments:${detail.request.id}`} requestId={detail.request.id} staff={staff} guest={guest} disabled={busy} onBusy={setBusy} />
      {!emailTicket && replyForm}
      {staff && !!detail.events.length && <details><summary className="cursor-pointer text-sm">Request activity</summary><ol className={`mt-2 space-y-1 text-xs ${muted}`}>{detail.events.map(event => <li key={event.id}>{new Date(event.created_at).toLocaleString()} · {event.action === 'escalation' ? 'Escalated to CS Manager' : event.action} · {event.status.replaceAll('_',' ')} · {event.actor_id ? `Account ${event.actor_id.slice(0,8)}` : 'Email access'}{['assignment', 'escalation'].includes(event.action) ? ` → ${assignees.find(person => person.id === event.assigned_to)?.label || 'Unassigned'}` : ''}</li>)}</ol></details>}
    </article>}
  </>;

  return <section aria-labelledby="q-support-heading" className={`${staff ? 'text-slate-100' : 'text-slate-900'} space-y-4`}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="q-support-heading" ref={ticketsHeading} tabIndex={-1} className="flex items-center gap-2 text-xl font-bold"><MessageSquareText className="h-5 w-5" />{staff ? 'Tickets' : 'My requests'}</h2><p className={`mt-1 text-sm ${muted}`}>{staff ? 'Assign tickets, set priorities and due dates, and follow customer conversations.' : 'Ask about Q and follow your conversations with the support team.'}</p></div>
      <div className="flex gap-2"><button type="button" disabled={busy || loading} className={control} onClick={() => { setError(''); void load(); if (selected) void loadDetail(selected).catch(report); }} aria-label="Refresh support"><RefreshCw className="h-4 w-4" /></button>{!staff && !guest && <button type="button" disabled={busy} className={control} onClick={() => { setCreating(true); setSelected(''); }}>{draft.subject || draft.message ? 'Resume draft' : 'New request'}</button>}</div>
    </div>
    {error && <p role="alert" className="rounded-xl bg-rose-100 p-3 text-sm text-rose-900">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-emerald-100 p-3 text-sm text-emerald-900">{notice}</p>}
    {staff && <fieldset disabled={busy} className="flex flex-wrap gap-2">
      <label className="text-xs">View<select aria-label="Support view" className={`ml-2 ${control}`} value={filters.archived} onChange={event => setFilters(current => ({ ...current, archived: event.target.value }))}><option value="false">Active tickets</option><option value="true">Archived</option></select></label>
      <label className="text-xs">Status<select aria-label="Filter support status" className={`ml-2 ${control}`} value={filters.status} onChange={event => setFilters(current => ({ ...current, status: event.target.value }))}><option value="">All statuses</option>{supportStatuses.map(status => <option key={status} value={status}>{status === 'waiting_for_user' ? 'Waiting for user' : supportStatusLabels[status]}</option>)}</select></label>
      <label className="text-xs">Topic<select aria-label="Filter support topic" className={`ml-2 ${control}`} value={filters.category} onChange={event => setFilters(current => ({ ...current, category: event.target.value }))}><option value="">All topics</option>{supportCategories.map(category => <option key={category} value={category}>{category}</option>)}</select></label>
      {canBulkEdit && <label className="text-xs">Assigned<select aria-label="Filter support assignment" className={`ml-2 ${control}`} value={filters.assigned} onChange={event => setFilters(current => ({ ...current, assigned: event.target.value }))}><option value="">Anyone</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option></select></label>}
    </fieldset>}
    {staff&&<div className="flex flex-wrap gap-3"><label className="min-w-0 flex-1 text-xs">Search tickets<input aria-label="Search tickets" value={ticketSearch} onChange={e=>setTicketSearch(e.target.value)} placeholder="Subject, customer or reference" className={`mt-1 w-full ${control}`}/></label><label className="text-xs">Due date<select aria-label="Filter ticket due date" value={dueFilter} onChange={e=>setDueFilter(e.target.value)} className={`mt-1 block ${control}`}><option value="all">All dates</option><option value="overdue">Overdue</option><option value="today">Due today</option><option value="none">No due date</option></select></label></div>}
    {canBulkEdit && <form onSubmit={applyBulk} className={card}>
      <fieldset disabled={bulkDisabled} className="flex flex-wrap items-end gap-3">
        <legend className="sr-only">Bulk ticket actions</legend>
        <p className="self-center text-sm font-medium" role="status">{bulkIds.length} selected</p>
        <label className="text-xs">Bulk action
          <select className={`mt-1 block ${control}`} value={bulkAction} onChange={event => { setBulkAction(event.target.value); setBulkValue(''); }}>
            <option value="">Choose an action</option>
            <option value="assignment">Assign tickets</option>
            <option value="status">Change status</option>
            <option value="priority">Change priority</option>
            {filters.archived === 'true' ? <option value="restore">Restore tickets</option> : <option value="archive">Archive tickets</option>}
            {canDeleteTickets && <option value="delete">Delete tickets</option>}
          </select>
        </label>
        {bulkAction === 'assignment' && <label className="text-xs">Assign to
          <select className={`mt-1 block ${control}`} value={bulkValue} onChange={event => setBulkValue(event.target.value)}>
            <option value="">Choose an assignee</option>
            <option value="unassigned">Unassigned</option>
            {assignees.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}
          </select>
        </label>}
        {bulkAction === 'status' && <label className="text-xs">New status
          <select className={`mt-1 block ${control}`} value={bulkValue} onChange={event => setBulkValue(event.target.value)}>
            <option value="">Choose a status</option>
            {supportStatuses.map(status => <option key={status} value={status}>{status === 'waiting_for_user' ? 'Waiting for customer' : supportStatusLabels[status]}</option>)}
          </select>
        </label>}
        {bulkAction === 'priority' && <label className="text-xs">New priority
          <select className={`mt-1 block ${control}`} value={bulkValue} onChange={event => setBulkValue(event.target.value)}>
            <option value="">Choose a priority</option>
            {['Low', 'Normal', 'High', 'Urgent'].map(priority => <option key={priority} value={priority.toLowerCase()}>{priority}</option>)}
          </select>
        </label>}
        <button type="submit" disabled={!bulkIds.length || !bulkAction || (bulkNeedsValue && !bulkValue)} className={control}>Apply to selected</button>
        <button type="button" disabled={!bulkIds.length} className={control} onClick={() => setCheckedIds(new Set())}>Clear selection</button>
        {bulkAction === 'status' && <p className={`w-full text-xs ${muted}`}>Changing a ticket’s status also assigns that ticket to you.</p>}
      </fieldset>
    </form>}
    {creating && <form onSubmit={create} className={`${card} space-y-4`}>
      <h3 className="font-bold">New support request</h3>
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-sm">Name (optional)<input className={`mt-1 block w-full ${control}`} autoComplete="name" maxLength={120} value={draft.name} onChange={event => editNew({ name: event.target.value })} /></label>
        <label className="block text-sm">Topic<select className={`mt-1 block w-full ${control}`} value={draft.category} onChange={event => editNew({ category: event.target.value })}>{supportCategories.map(category => <option key={category} value={category}>{category}</option>)}</select></label>
        <label className="block text-sm">Subject<input required minLength={3} maxLength={160} className={`mt-1 block w-full ${control}`} value={draft.subject} onChange={event => editNew({ subject: event.target.value })} /></label>
        <label className="block text-sm">Message<textarea required minLength={10} maxLength={5000} rows={5} className={`mt-1 block w-full ${control}`} value={draft.message} onChange={event => editNew({ message: event.target.value })} /></label>
        <p className={`text-xs ${muted}`}>Share only what is needed for product or account support. Do not include passwords, payment details or private journal content. This is not an emergency service. No response time is guaranteed.</p>
        <div className="flex gap-2"><button type="submit" className={control}>{busy ? 'Saving…' : 'Submit request'}</button><button type="button" className={control} onClick={() => setCreating(false)}>Keep draft and close</button></div>
      </fieldset>
    </form>}
    <div className={staff?"space-y-5":"grid gap-4 lg:grid-cols-[minmax(220px,1fr)_minmax(0,2fr)]"}>
      <div className="min-w-0 space-y-2" aria-label="Support requests">
        {loading && <p role="status" className={`text-sm ${muted}`}>Loading requests…</p>}
        {!loading && !(staff ? visibleRequests : requests).length && <p className={`text-sm ${muted}`}>{staff ? 'No requests match this view.' : 'No requests yet. Questions submitted while signed out require an email access link.'}</p>}
        {staff && <p role="status" className="sr-only">{ticketSort && `Sorted by ${ticketSort.label}, ${ticketSort.direction}.`}</p>}
        {staff && <div role="region" aria-labelledby={ticketTableCaption} tabIndex={0} className="overflow-x-auto rounded-xl border border-slate-700">
          <table className="w-full min-w-[780px] text-left text-sm">
            <caption id={ticketTableCaption} className="sr-only">Support tickets. Use the column heading buttons to sort.</caption>
            <thead className="bg-slate-900 text-xs text-slate-400">
              <tr>
                {canBulkEdit && <th scope="col" className="px-2">
                  <label className="grid min-h-10 min-w-10 place-items-center">
                    <span className="sr-only">Select all visible tickets</span>
                    <input type="checkbox" className="size-4 accent-violet-500" checked={allChecked}
                      ref={input => { if (input) input.indeterminate = bulkIds.length > 0 && !allChecked; }}
                      disabled={bulkDisabled || !visibleRequests.length}
                      onChange={event => setCheckedIds(new Set(event.target.checked ? visibleRequests.map(request => request.id) : []))} />
                  </label>
                </th>}
                {ticketColumns.map(({ label }) => {
                  const direction = ticketSort?.label === label ? ticketSort.direction : undefined;
                  const SortIcon = direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowUpDown;
                  return <th scope="col" key={label} aria-sort={direction} className="font-medium">
                    <button type="button" className="flex w-full cursor-pointer items-center gap-1.5 whitespace-nowrap p-3 text-left hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-400"
                      onClick={() => setTicketSort(current => ({
                        label,
                        direction: current?.label === label && current.direction === 'ascending' ? 'descending' : 'ascending',
                      }))}>
                      {label}<SortIcon aria-hidden="true" className="size-3.5 shrink-0" />
                    </button>
                  </th>;
                })}
                <th scope="col" className="p-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {visibleRequests.map(request => (
                <tr key={request.id} className={selected === request.id || (canBulkEdit && checkedIds.has(request.id)) ? 'bg-violet-500/10' : 'hover:bg-slate-900/70'}>
                  {canBulkEdit && <td className="px-2">
                    <label className="grid min-h-10 min-w-10 place-items-center">
                      <span className="sr-only">Select {request.subject} ({request.email || request.id.slice(0, 8)})</span>
                      <input type="checkbox" className="size-4 accent-violet-500" checked={checkedIds.has(request.id)} disabled={bulkDisabled}
                        onChange={event => {
                          const checked = event.target.checked;
                          setCheckedIds(current => {
                            const next = new Set(current);
                            if (checked) next.add(request.id);
                            else next.delete(request.id);
                            return next;
                          });
                        }} />
                    </label>
                  </td>}
                  <th scope="row" className="max-w-xs p-3 font-normal">
                    <p className="break-words font-semibold text-white">{request.subject}</p>
                    <p className="mt-1 break-all text-xs text-slate-400">{request.email || request.name || request.id.slice(0, 8)}</p>
                  </th>
                  <td className="p-3 text-xs">{ticketStatusLabel(request)}</td>
                  <td className="p-3 text-xs">{assigneeLabel(request)}</td>
                  <td className="p-3 text-xs capitalize">{request.priority || 'normal'}</td>
                  <td className="p-3 text-xs text-slate-400">
                    {ticketTimestamp(request.created_at) === null ? 'Unknown' : <time dateTime={request.created_at}>{new Date(request.created_at).toLocaleString()}</time>}
                  </td>
                  <td className={`p-3 text-xs ${request.due_at && Date.parse(request.due_at) < Date.now() && !['resolved', 'closed'].includes(request.status) ? 'text-rose-300' : 'text-slate-400'}`}>
                    {request.due_at ? new Date(request.due_at).toLocaleString() : 'No due date'}
                  </td>
                  <td className="p-3">
                    <button type="button" disabled={busy} onClick={event => { ticketOpener.current = event.currentTarget; setSelected(request.id); }} className={control}>View Ticket</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
        {!staff&&requests.map(request => <button key={request.id} type="button" disabled={busy} aria-pressed={selected === request.id} onClick={() => { setSelected(request.id); setCreating(false); }} className={`${card} w-full text-left ${selected === request.id ? 'ring-2 ring-violet-500' : ''} disabled:opacity-50`}>
          <span className="block break-words text-sm font-bold">{request.subject}</span><span className={`mt-1 block text-xs ${muted}`}>{supportStatusLabels[request.status]} · {request.category}</span><time className={`mt-2 block text-xs ${muted}`} dateTime={request.updated_at}>Last activity {new Date(request.updated_at).toLocaleString()}</time>
        </button>)}
        {requests.length === 200 && <p className={`text-xs ${muted}`}>Showing the 200 most recently updated requests.{staff ? ' Use filters to narrow the list.' : ''}</p>}
      </div>
      {!staff && <div className="min-w-0">{ticketContent}</div>}
    </div>
    {staff && selected && createPortal(<dialog ref={ticketDialog} aria-labelledby="support-ticket-dialog-title" className="fixed inset-x-3 bottom-3 z-[100] m-0 max-h-[calc(100dvh-1.5rem)] w-auto max-w-2xl flex-col rounded-2xl border border-slate-700 bg-slate-950 p-0 text-slate-100 shadow-2xl open:flex md:inset-x-auto md:right-6 md:bottom-6 md:w-[min(42rem,calc(100vw-3rem))]">
      <div className="flex shrink-0 items-start justify-between gap-3 px-4 pb-3 pt-4"><h2 id="support-ticket-dialog-title" className="break-words text-lg font-bold">{detail?.request.subject || 'Ticket details'}</h2><button type="button" data-ticket-close aria-label="Close ticket" className={`${control} min-h-11 min-w-11`} onClick={closeTicket}><X className="mx-auto h-4 w-4" /></button></div>
      <div key={selected} className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-4">
        {error && <p role="alert" className="mb-3 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
        {ticketContent}
      </div>
      <div ref={setEmailActionsHost} className="shrink-0 border-t border-slate-700 px-4 py-3 empty:hidden" />
    </dialog>, document.body)}
  </section>;
}
