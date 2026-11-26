import React, { useEffect, useState } from 'react';
import { supportApi } from '../services/support';

type Period = 'day' | 'week' | 'month';
type Report = {
  fromDate: string;
  throughDate: string;
  backlog: { untouched: number; unassigned: number; assignedUnanswered: number };
  agents: { id: string | null; name: string; tickets: number; replies: number; completed: number; assignedUnanswered: number }[];
  performance: {
    received: number; responded: number; completed: number; reopened: number;
    medianResponseMinutes: number | null; p90ResponseMinutes: number | null;
    medianCompletionMinutes: number | null; p90CompletionMinutes: number | null;
  };
  queue: { open: number; overdue: number; withoutDueDate: number; olderThanSevenDays: number };
  daily: { day: string; received: number; completed: number; reopened: number }[];
  breakdown: { dimension: string; label: string; total: number }[];
};

const displayDate = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeZone: 'UTC',
});
const columns = ['Agent', 'Tickets replied to', 'Replies to customers', 'Completions', 'Assigned, awaiting reply'];
const count = (value: number) => value.toLocaleString('en-GB');

function duration(minutes: number | null) {
  if (minutes === null) return '—';
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${count(Math.round(minutes))} min`;
  if (minutes < 1440) return `${count(Math.round(minutes / 6) / 10)} hr`;
  return `${count(Math.round(minutes / 144) / 10)} days`;
}

function Metrics({ items }: { items: [string, string | number][] }) {
  return <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {items.map(([label, value]) => <div key={label} className="rounded-lg border border-slate-700 p-4">
      <dt className="text-sm text-slate-300">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{typeof value === 'number' ? count(value) : value}</dd>
    </div>)}
  </dl>;
}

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
      <section aria-labelledby="ticket-performance-title" className="space-y-3">
        <h3 id="ticket-performance-title" className="font-semibold">Performance for the selected period</h3>
        <Metrics items={[
          ['Tickets received', report.performance.received],
          ['Received and replied to by period end', report.performance.responded],
          ['Completions', report.performance.completed],
          ['Reopenings', report.performance.reopened],
          ['Median first response', duration(report.performance.medianResponseMinutes)],
          ['90th-percentile first response', duration(report.performance.p90ResponseMinutes)],
          ['Median time to completion', duration(report.performance.medianCompletionMinutes)],
          ['90th-percentile time to completion', duration(report.performance.p90CompletionMinutes)],
        ]} />
        <p className="text-sm text-slate-400">First response uses the first recorded staff reply for tickets received and replied to within the period. Completions and reopenings count transitions into and out of resolved or closed, including repeat transitions. Times use elapsed hours, including nights and weekends.</p>
      </section>
      {period !== 'day' && <div className="overflow-x-auto rounded-lg border border-slate-700" role="region" aria-labelledby="ticket-daily-caption" tabIndex={0}>
        <table className="w-full text-left text-sm">
          <caption id="ticket-daily-caption" className="p-3 text-left font-semibold">Daily ticket activity</caption>
          <thead className="bg-slate-900">
            <tr>{['Date', 'Received', 'Completions', 'Reopenings'].map(label => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr>
          </thead>
          <tbody>{report.daily.map(row => <tr key={row.day} className="border-t border-slate-800">
            <th scope="row" className="whitespace-nowrap px-3 py-2 font-medium">{displayDate.format(new Date(row.day))}</th>
            {[row.received, row.completed, row.reopened].map((value, index) => <td key={index} className="px-3 py-2 tabular-nums">{count(value)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
      <section aria-labelledby="ticket-backlog-title" className="space-y-2">
        <h3 id="ticket-backlog-title" className="font-semibold">Current backlog</h3>
        <p className="text-sm text-slate-400">Open, unarchived tickets. A ticket can appear in more than one count.</p>
        <Metrics items={[
          ['Open tickets', report.queue.open],
          ['Past due', report.queue.overdue],
          ['No due date', report.queue.withoutDueDate],
          ['Open tickets over seven days old', report.queue.olderThanSevenDays],
        ]} />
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
      <section aria-labelledby="ticket-breakdown-title" className="space-y-3">
        <h3 id="ticket-breakdown-title" className="font-semibold">Ticket breakdown</h3>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {([['Topic', 'Received by topic'], ['Channel', 'Received by channel'],
            ['Open status', 'Current backlog by status'], ['Open priority', 'Current backlog by priority']] as const).map(([dimension, label]) => {
            const rows = report.breakdown.filter(row => row.dimension === dimension);
            return <section key={dimension} className="rounded-lg border border-slate-700 p-4">
              <h4 className="text-sm font-medium">{label}</h4>
              {rows.length ? <dl className="mt-2 space-y-1 text-sm">{rows.map(row => <div key={row.label} className="flex justify-between gap-2">
                <dt className="capitalize text-slate-400">{row.label === 'waiting_for_user' ? 'Waiting for customer' : row.label.replaceAll('_', ' ')}</dt>
                <dd className="tabular-nums">{count(row.total)}</dd>
              </div>)}</dl> : <p className="mt-2 text-sm text-slate-400">No tickets</p>}
            </section>;
          })}
        </div>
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
              {[agent.tickets, agent.replies, agent.completed, agent.assignedUnanswered].map((count, index) =>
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
