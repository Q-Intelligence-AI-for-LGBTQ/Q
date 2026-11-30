import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, RefreshCw, Search } from 'lucide-react';
import { getSupabaseClient } from '../services/supabase';

type AuditEvent = { id: string; occurred_at: string; actor_id: string | null; actor_email?: string | null; subject_id: string | null; action: string; outcome: string; request_id: string | null; metadata: Record<string, unknown> | null };
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-50';
const actionLabels: Record<string, string> = {
  'ui.page_view': 'Viewed page',
  'ui.click': 'Clicked control',
  'ui.submit': 'Submitted form',
  'ui.change': 'Changed selection',
  'crm.profile_updated': 'Updated customer details',
};

function readableLabel(value: string) {
  const words = value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_.]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function actionLabel(event: AuditEvent) {
  return actionLabels[event.action] ?? readableLabel(event.action.replace(/^crm\.(?=[^.]+$)/, ''));
}

function sourceLabel(event: AuditEvent) {
  if (event.action.startsWith('ui.')) return 'Browser activity';
  if (event.action.startsWith('crm.') && !event.request_id) return 'CRM activity';
  return 'Server event';
}

function resultLabel(event: AuditEvent) {
  return event.action.startsWith('ui.') ? 'Observed' : readableLabel(event.outcome);
}

function eventDetails(event: AuditEvent): [string, unknown][] {
  const details: [string, unknown][] = [
    ['Event ID', event.id],
    ['Request ID', event.request_id],
    ['Actor account ID', event.actor_id],
    ['Affected account ID', event.subject_id],
    ...Object.entries(event.metadata ?? {}).map(([key, value]): [string, unknown] => [
      key === 'visitorId' ? 'Visitor session ID' : readableLabel(key), value
    ]),
  ];
  return details.filter(([, value]) => value !== null && value !== undefined && value !== '');
}

function detailValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.map(detailValue).join(', ') : 'None';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

const auditLogs = [
  ['customers', 'Customers & guests'],
  ['staff', 'Staff'],
] as const;
type AuditAudience = typeof auditLogs[number][0];
type AuditCursor = Pick<AuditEvent, 'id' | 'occurred_at'>;

export default function AdminAuditLogPage() {
  const [audience, setAudience] = useState<AuditAudience>('customers');

  return <section className="w-full min-w-0 text-slate-100">
    <fieldset data-audit-ignore className="mb-6 flex flex-wrap gap-x-6 gap-y-1">
      <legend className="text-sm font-semibold text-slate-300">Audit log</legend>
      {auditLogs.map(([value, label]) => (
        <label key={value} className="inline-flex min-h-12 cursor-pointer items-center gap-2">
          <input type="radio" name="audit-audience" value={value} checked={audience === value}
            onChange={() => setAudience(value)} className="accent-violet-400" />
          {label}
        </label>
      ))}
    </fieldset>
    <AuditLog key={audience} audience={audience} />
  </section>;
}

function AuditLog({ audience }: { audience: AuditAudience }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [nextCursor, setNextCursor] = useState<AuditCursor | null>(null);

  async function load(reset = false) {
    reset ? setLoading(true) : setLoadingMore(true);
    setError('');
    try {
      const client = getSupabaseClient();
      const { data } = await client?.auth.getSession() ?? { data: { session: null } };
      if (!data.session) throw new Error('Sign in with an administrator account to view the audit log.');
      const current = reset ? [] : events;
      const last = reset ? null : nextCursor;
      const params = new URLSearchParams({ limit: '100', audience });
      if (last) { params.set('beforeTime', last.occurred_at); params.set('beforeId', last.id); }
      const response = await fetch(`/api/v1/admin/audit-log?${params.toString()}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load the audit log.');
      const page = (result.events || []) as AuditEvent[];
      setEvents(reset ? page : [...current, ...page]);
      setNextCursor(result.nextCursor ?? null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load the audit log.'); }
    finally { setLoading(false); setLoadingMore(false); }
  }

  useEffect(() => { void load(true); }, []);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? events.filter((event) => [
      actionLabel(event), event.action, resultLabel(event), event.outcome, sourceLabel(event),
      event.actor_email ?? (event.actor_id ? '' : event.action.startsWith('ui.') ? 'Guest anonymous' : 'Unknown actor'),
      ...eventDetails(event).flatMap(([label, value]) => [label, detailValue(value)]),
    ].some((value) => value.toLowerCase().includes(term))) : events;
  }, [events, search]);

  const eventRow = (event: AuditEvent) => {
    const { page, target, method, path } = event.metadata ?? {};
    const context = [
      page ?? path,
      event.action === 'ui.page_view' ? null : target,
    ].filter(Boolean).map(detailValue).join(' · ');

    return <tr key={event.id} className="align-top">
      <td className="whitespace-nowrap px-4 py-3 text-slate-300"><time dateTime={event.occurred_at} title={event.occurred_at}>{new Date(event.occurred_at).toLocaleString()}</time></td>
      <td className="max-w-52 break-words px-4 py-3 text-slate-300">{event.actor_email ?? (event.actor_id ? 'Account email unavailable' : event.action.startsWith('ui.') ? 'Guest' : 'Unknown actor')}</td>
      <td className="px-4 py-3">
        <div className="font-medium text-slate-100" title={event.action}>{actionLabel(event)}</div>
        <div className="mt-1 text-xs text-slate-400">{sourceLabel(event)}</div>
      </td>
      <td className="max-w-96 break-words px-4 py-3 text-slate-300">
        {context && <div>{method ? `${detailValue(method)} ` : ''}{context}</div>}
        {event.subject_id && <div className="text-xs text-slate-400">Affected account {event.subject_id}</div>}
        <details data-audit-ignore className="mt-1">
          <summary className="cursor-pointer text-sm text-violet-300 hover:text-violet-200" aria-label={`Details for ${actionLabel(event)}`}>Details</summary>
          <dl className="mt-2 space-y-2">
            {eventDetails(event).map(([label, value]) => <div key={label}>
              <dt className="text-xs font-medium text-slate-400">{label}</dt>
              <dd className="break-words text-slate-200">{detailValue(value)}</dd>
            </div>)}
          </dl>
        </details>
      </td>
      <td className="px-4 py-3 text-slate-300">{resultLabel(event)}</td>
    </tr>;
  };

  return <section className="w-full min-w-0 text-slate-100">
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div><h2 className="flex items-center gap-3 text-xl font-bold"><ClipboardList className="h-6 w-6 text-violet-300"/>{audience === 'staff' ? 'Staff activity' : 'Customer and guest activity'}</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">Review browser activity, server security events, and recorded CRM changes. Browser events show what someone interacted with. CRM events show actions recorded by the server. The log shows up to 400 days of history.</p></div>
      <button type="button" className={button} onClick={() => void load(true)} disabled={loading || loadingMore}><RefreshCw className="h-4 w-4"/>Refresh</button>
    </div>
    {error && <p role="alert" className="mb-4 rounded-lg bg-rose-500/10 p-3 text-rose-200">{error}</p>}
    <label className="mb-4 flex min-h-11 max-w-xl items-center gap-2 rounded-xl border border-white/10 bg-slate-900 px-3"><Search className="h-4 w-4 shrink-0 text-slate-400"/><span className="sr-only">Filter audit events</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter loaded events by action, account, or details" className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none"/></label>
    {loading ? <p role="status" className="py-8 text-sm text-slate-400">Loading audit events…</p> : filtered.length === 0 ? <p className="rounded-xl border border-white/10 bg-slate-900/50 p-6 text-sm text-slate-400">{search.trim() ? 'No matching events in the loaded results.' : nextCursor ? 'No events for this log in the results scanned so far.' : 'No audit events found.'}</p> : (
      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-slate-900 text-xs uppercase tracking-wide text-slate-400">
            <tr>{['Time', 'Account', 'Action', 'Context', 'Result'].map((column) => <th key={column} scope="col" className="px-4 py-3">{column}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-white/5">{filtered.map(eventRow)}</tbody>
        </table>
      </div>
    )}
    {!loading && nextCursor && <button type="button" className={`${button} mt-4`} disabled={loadingMore} onClick={() => void load(false)}>{loadingMore ? 'Loading…' : 'Load more'}</button>}
  </section>;
}
