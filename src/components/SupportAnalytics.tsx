import React, { useEffect, useState } from 'react';
import { supportApi } from '../services/support';

type Period = 'day' | 'week' | 'month';
type Report = {
  fromDate: string;
  throughDate: string;
  backlog: { untouched: number; unassigned: number; assignedUnanswered: number };
  agents: { id: string | null; name: string; tickets: number; replies: number; assignedUnanswered: number }[];
};

const displayDate = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeZone: 'UTC',
});
const columns = ['Agent', 'Tickets handled', 'Replies to customers', 'Assigned, awaiting reply'];

export default function SupportAnalytics() {
  const [period, setPeriod] = useState<Period>('day');
  const [date, setDate] = useState(() => new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date()));
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; report?: Report; error?: string }>();
  const key = `${period}:${date}:${revision}`;
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    if (!date) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ period, date });
    supportApi<Report>(`/staff/analytics?${query}`, { signal: controller.signal })
      .then(report => {
        if (!controller.signal.aborted) setResult({ key, report });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setResult({ key, error: error.message });
      });
    return () => controller.abort();
  }, [period, date, key]);

  const report = current?.report;

  return <section aria-labelledby="ticket-analytics-title" className="space-y-5">
    <header>
      <h2 id="ticket-analytics-title" className="text-2xl font-bold">Ticket analytics</h2>
      <p className="mt-1 text-sm text-slate-400">Each ticket counts once per replying agent in the selected period. Weeks start on Monday and dates use UK time.</p>
    </header>
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-sm">
        Period
        <select className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-3" value={period} onChange={event => setPeriod(event.target.value as Period)}>
          <option value="day">Daily</option>
          <option value="week">Weekly</option>
          <option value="month">Monthly</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Date in period
        <input type="date" className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-3 [color-scheme:dark]" value={date} onChange={event => setDate(event.target.value)} />
      </label>
      <button type="button" disabled={!date} onClick={() => setRevision(value => value + 1)} className="min-h-11 rounded-lg border border-slate-700 px-4 disabled:opacity-50">Refresh</button>
    </div>
    {!date && <p role="status">Choose a date to load the report.</p>}
    {date && !current && <p role="status">Loading ticket analytics…</p>}
    {current?.error && <p role="alert" className="text-rose-300">{current.error}</p>}
    {report && <>
      <section aria-labelledby="ticket-backlog-title" className="space-y-2">
        <h3 id="ticket-backlog-title" className="font-semibold">Current backlog</h3>
        <p className="text-sm text-slate-400">Open, unarchived tickets. A ticket can appear in more than one count.</p>
        <dl className="grid gap-3 sm:grid-cols-3">
          {[
            { label: 'Untouched', count: report.backlog.untouched, description: 'No recorded staff work beyond assignment.' },
            { label: 'Unassigned', count: report.backlog.unassigned, description: 'No current assignee.' },
            { label: 'Assigned, awaiting reply', count: report.backlog.assignedUnanswered, description: 'The current assignee has never replied to the customer on this ticket.' },
          ].map(({ label, count, description }) => <div key={label} className="rounded-lg border border-slate-700 p-4">
            <dt className="font-medium">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{count.toLocaleString('en-GB')}</dd>
            <dd className="mt-1 text-sm text-slate-400">{description}</dd>
          </div>)}
        </dl>
      </section>
      <div role="region" aria-labelledby="agent-activity-caption" tabIndex={0} className="max-h-[65vh] overflow-auto rounded-lg border border-slate-700">
        <table className="w-full border-separate border-spacing-0 text-left text-sm">
          <caption id="agent-activity-caption" className="bg-slate-950 p-3 text-left font-semibold">
            Agent activity · {displayDate.format(new Date(report.fromDate))}
            {report.fromDate !== report.throughDate && ` to ${displayDate.format(new Date(report.throughDate))}`}
          </caption>
          <thead className="sticky top-0 z-10 bg-slate-900">
            <tr>{columns.map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-2">{label}</th>)}</tr>
          </thead>
          <tbody>
            {report.agents.map(agent => <tr key={agent.id || 'unknown'}>
              <th scope="row" className="sticky left-0 border-t border-slate-800 bg-slate-950 px-3 py-2 font-medium">{agent.name}</th>
              {[agent.tickets, agent.replies, agent.assignedUnanswered].map((count, index) =>
                <td key={columns[index + 1]} className="border-t border-slate-800 px-3 py-2 tabular-nums">{count.toLocaleString('en-GB')}</td>)}
            </tr>)}
            {!report.agents.length && <tr><td colSpan={columns.length} className="p-3">No agents or replies found.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-slate-400">The assigned backlog column reflects the current queue across all dates.</p>
    </>}
  </section>;
}
