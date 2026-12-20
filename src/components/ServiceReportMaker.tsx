import React, { useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import { getSupabaseClient } from '../services/supabase';

type Sections = {
  performance: boolean;
  daily: boolean;
  agents: boolean;
  breakdown: boolean;
  audit: boolean;
  signIns: boolean;
  signOuts: boolean;
};

type TicketReport = {
  performance: {
    assigned?: number;
    received: number;
    responded: number;
    completed: number;
    reopened: number;
    medianResponseMinutes: number | null;
    p90ResponseMinutes: number | null;
    medianCompletionMinutes: number | null;
    p90CompletionMinutes: number | null;
  };
  agents: { name: string; tickets: number; replies: number; completed: number }[];
  daily: { day: string; received: number; completed: number; reopened: number }[];
  breakdown: { dimension: string; label: string; total: number }[];
};

type AuditReport = {
  audience: 'all' | 'customers' | 'staff';
  totalEvents: number;
  events: { timestamp: string; action: string; result: string; source: string; audience: string }[];
};

type Report = {
  fromDate: string;
  throughDate: string;
  staffName?: string | null;
  tickets?: TicketReport;
  audit?: AuditReport;
};

type StaffOption = { id: string; name: string; role: string };

type GeneratedReport = {
  data: Report;
  sections: Sections;
  audience: AuditReport['audience'];
};

const button = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-white/5 disabled:opacity-50';
const sectionLabels: Record<keyof Sections, string> = {
  performance: 'Ticket performance summary',
  daily: 'Daily ticket activity',
  agents: 'Agent activity',
  breakdown: 'Ticket breakdown',
  audit: 'Other audit activity',
  signIns: 'Sign-ins',
  signOuts: 'Sign-outs',
};
const count = (value: number) => value.toLocaleString('en-GB');
const includesAudit = (sections: Sections) => sections.audit || sections.signIns || sections.signOuts;

function londonDate(date: Date) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/London',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function shiftDate(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateRangeDays(from: string, through: string) {
  return (Date.parse(`${through}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000 + 1;
}

function formatDuration(minutes: number | null) {
  if (minutes === null) return 'Not available';
  if (minutes < 1) return 'Under 1 min';
  if (minutes < 60) return `${count(Math.round(minutes))} min`;
  if (minutes < 1440) return `${count(Math.round(minutes / 6) / 10)} hr`;
  return `${count(Math.round(minutes / 144) / 10)} days`;
}

function csvCell(value: string | number | null | undefined) {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = typeof value === 'string' && /^[\s\u0000-\u001f]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function eventTime(value: string) {
  return new Date(value).toLocaleString('en-GB', { timeZone: 'Europe/London' });
}

function csvRows(report: GeneratedReport) {
  const rows: (string | number | null)[][] = [
    ['Report', 'Customer service report'],
    ['From', report.data.fromDate],
    ['Through', report.data.throughDate],
    ['Staff member', report.data.staffName || 'All staff'],
    ['Generated', new Date().toISOString()],
    [],
    ['Section', 'Metric', 'Detail', 'Value', 'Timestamp', 'Audience', 'Action', 'Result', 'Source'],
  ];
  const ticket = report.data.tickets;
  if (ticket && report.sections.performance) {
    const metrics: [string, string | number][] = [
      ...(ticket.performance.assigned === undefined ? [] : [['Tickets assigned to staff member', ticket.performance.assigned] as [string, number]]),
      ['Tickets received', ticket.performance.received],
      ['Received and replied to by period end', ticket.performance.responded],
      ['Completions', ticket.performance.completed],
      ['Reopenings', ticket.performance.reopened],
      ['Median first response', formatDuration(ticket.performance.medianResponseMinutes)],
      ['90th-percentile first response', formatDuration(ticket.performance.p90ResponseMinutes)],
      ['Median time to completion', formatDuration(ticket.performance.medianCompletionMinutes)],
      ['90th-percentile time to completion', formatDuration(ticket.performance.p90CompletionMinutes)],
    ];
    for (const [label, value] of metrics) rows.push(['Ticket performance', label, '', value, '', '', '', '', '']);
  }
  if (ticket && report.sections.daily) {
    for (const day of ticket.daily) {
      rows.push(['Daily activity', 'Received', '', day.received, day.day, '', '', '', '']);
      rows.push(['Daily activity', 'Completions', '', day.completed, day.day, '', '', '', '']);
      rows.push(['Daily activity', 'Reopenings', '', day.reopened, day.day, '', '', '', '']);
    }
  }
  if (ticket && report.sections.agents) {
    for (const agent of ticket.agents) {
      rows.push(['Agent activity', 'Tickets replied to', agent.name, agent.tickets, '', '', '', '', '']);
      rows.push(['Agent activity', 'Replies to customers', agent.name, agent.replies, '', '', '', '', '']);
      rows.push(['Agent activity', 'Completions', agent.name, agent.completed, '', '', '', '', '']);
    }
  }
  if (ticket && report.sections.breakdown) {
    for (const item of ticket.breakdown) {
      rows.push(['Ticket breakdown', item.dimension, item.label, item.total, '', '', '', '', '']);
    }
  }
  if (report.data.audit && includesAudit(report.sections)) {
    for (const event of report.data.audit.events) {
      rows.push(['Audit activity', '', '', '', event.timestamp, event.audience, event.action, event.result, event.source]);
    }
  }
  return rows;
}

function downloadCsv(report: GeneratedReport) {
  const content = `\uFEFF${csvRows(report).map(row => row.map(csvCell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `customer-service-report-${report.data.fromDate}-to-${report.data.throughDate}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function downloadPdf(report: GeneratedReport) {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 14;
  const pageHeight = pdf.internal.pageSize.getHeight();
  const pageWidth = pdf.internal.pageSize.getWidth();
  let y = margin;
  const write = (text: string, bold = false) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    const lines = pdf.splitTextToSize(text, pageWidth - margin * 2) as string[];
    const height = lines.length * 5;
    if (y + height > pageHeight - margin) {
      pdf.addPage();
      y = margin;
    }
    pdf.text(lines, margin, y);
    y += height + 2;
  };
  const heading = (text: string) => {
    y += 3;
    write(text, true);
  };
  const ticket = report.data.tickets;

  write('Customer service report', true);
  write(`Reporting period: ${report.data.fromDate} to ${report.data.throughDate}`);
  write(`Staff member: ${report.data.staffName || 'All staff'}`);
  write(`Generated: ${eventTime(new Date().toISOString())} (UK time)`);
  if (ticket && report.sections.performance) {
    heading('Ticket performance');
    for (const [label, value] of [
      ...(ticket.performance.assigned === undefined ? [] : [['Tickets assigned to staff member', count(ticket.performance.assigned)]]),
      ['Tickets received', count(ticket.performance.received)],
      ['Received and replied to by period end', count(ticket.performance.responded)],
      ['Completions', count(ticket.performance.completed)],
      ['Reopenings', count(ticket.performance.reopened)],
      ['Median first response', formatDuration(ticket.performance.medianResponseMinutes)],
      ['90th-percentile first response', formatDuration(ticket.performance.p90ResponseMinutes)],
      ['Median time to completion', formatDuration(ticket.performance.medianCompletionMinutes)],
      ['90th-percentile time to completion', formatDuration(ticket.performance.p90CompletionMinutes)],
    ]) write(`${label}: ${value}`);
  }
  if (ticket && report.sections.daily) {
    heading('Daily ticket activity');
    for (const day of ticket.daily) {
      write(`${day.day}: ${day.received} received · ${day.completed} completed · ${day.reopened} reopened`);
    }
  }
  if (ticket && report.sections.agents) {
    heading('Agent activity');
    for (const agent of ticket.agents) {
      write(`${agent.name}: ${agent.tickets} tickets replied to · ${agent.replies} customer replies · ${agent.completed} completions`);
    }
  }
  if (ticket && report.sections.breakdown) {
    heading('Ticket breakdown');
    for (const item of ticket.breakdown) write(`${item.dimension} · ${item.label}: ${item.total}`);
  }
  if (report.data.audit && includesAudit(report.sections)) {
    heading(`Audit and authentication activity (${report.data.audit.audience}; ${count(report.data.audit.totalEvents)} events)`);
    for (const event of report.data.audit.events) {
      write(`${eventTime(event.timestamp)} UK · ${event.audience} · ${event.action} · ${event.result} · ${event.source}`);
    }
  }
  write('Privacy: exports do not include customer emails, account IDs, or message contents.');
  pdf.save(`customer-service-report-${report.data.fromDate}-to-${report.data.throughDate}.pdf`);
}

export default function ServiceReportMaker() {
  const today = londonDate(new Date());
  const [from, setFrom] = useState(() => shiftDate(today, -29));
  const [through, setThrough] = useState(today);
  const [staffId, setStaffId] = useState('');
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [staffLoading, setStaffLoading] = useState(true);
  const [staffError, setStaffError] = useState('');
  const [audience, setAudience] = useState<AuditReport['audience']>('all');
  const [sections, setSections] = useState<Sections>({
    performance: true, daily: true, agents: true, breakdown: true, audit: true,
    signIns: true, signOuts: true,
  });
  const [generated, setGenerated] = useState<GeneratedReport>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function loadStaff() {
      try {
        const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
        if (!session) throw new Error('Sign in with an administrator account to load staff.');
        const response = await fetch('/api/v1/admin/service-report/staff', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store',
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Unable to load staff.');
        if (active) setStaffOptions(result.staff as StaffOption[]);
      } catch (reason) {
        if (active) setStaffError(reason instanceof Error ? reason.message : 'Unable to load staff.');
      } finally {
        if (active) setStaffLoading(false);
      }
    }
    void loadStaff();
    return () => { active = false; };
  }, []);

  const updateSection = (section: keyof Sections, checked: boolean) => {
    setSections(current => ({ ...current, [section]: checked }));
    setGenerated(undefined);
  };

  async function generate(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setGenerated(undefined);
    if (!from || !through || from > through) {
      setError('Choose a valid start and end date.');
      return;
    }
    if (dateRangeDays(from, through) > 400) {
      setError('Choose a date range of 400 days or less.');
      return;
    }
    if (!Object.values(sections).some(Boolean)) {
      setError('Choose at least one report section.');
      return;
    }

    setLoading(true);
    try {
      const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
      if (!session) throw new Error('Sign in with an administrator account to generate a report.');
      const query = new URLSearchParams({
        from,
        through,
        tickets: String(sections.performance || sections.daily || sections.agents || sections.breakdown),
        audit: String(sections.audit),
        signIns: String(sections.signIns),
        signOuts: String(sections.signOuts),
        audience,
      });
      if (staffId) query.set('staffId', staffId);
      const response = await fetch(`/api/v1/admin/service-report?${query}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Unable to generate the report.');
      setGenerated({ data: result as Report, sections: { ...sections }, audience });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to generate the report.');
    } finally {
      setLoading(false);
    }
  }

  const ticket = generated?.data.tickets;
  const selectedSections = (Object.keys(sectionLabels) as (keyof Sections)[]).filter(section => generated?.sections[section]);

  return <section aria-labelledby="service-report-title" className="space-y-6">
    <header>
      <h2 id="service-report-title" className="text-2xl font-bold">Customer service report maker</h2>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">Choose a reporting period and the sections to include, then download a CSV or PDF. Successful sign-ins and sign-outs are logged when selected. Exports omit account identifiers, email addresses, and event metadata.</p>
    </header>
    <form onSubmit={generate} className="space-y-5 rounded-xl border border-slate-700 bg-slate-900/50 p-4 sm:p-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Start date
          <input required type="date" value={from} max={through || undefined} onChange={event => { setFrom(event.target.value); setGenerated(undefined); }} className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 [color-scheme:dark]" />
        </label>
        <label className="grid gap-1 text-sm">
          End date
          <input required type="date" value={through} min={from || undefined} onChange={event => { setThrough(event.target.value); setGenerated(undefined); }} className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 [color-scheme:dark]" />
        </label>
      </div>
      <label className="grid max-w-xl gap-1 text-sm">
        Staff member
        <select value={staffId} disabled={staffLoading || Boolean(staffError)} onChange={event => { setStaffId(event.target.value); setGenerated(undefined); }} className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 disabled:opacity-50">
          <option value="">{staffLoading ? 'Loading staff…' : 'All staff'}</option>
          {staffOptions.map(staff => <option key={staff.id} value={staff.id}>{staff.name} · {staff.role.replaceAll('_', ' ')}</option>)}
        </select>
      </label>
      {staffError && <p role="status" className="text-sm text-amber-200">Staff filters are unavailable: {staffError} You can still generate an all-staff report.</p>}
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Include sections</legend>
        {(Object.keys(sectionLabels) as (keyof Sections)[]).map(section => (
          <label key={section} className="flex min-h-11 items-center gap-3 rounded-lg border border-slate-800 px-3 text-sm">
            <input type="checkbox" checked={sections[section]} onChange={event => updateSection(section, event.target.checked)} className="accent-violet-400" />
            {sectionLabels[section]}
          </label>
        ))}
      </fieldset>
      {(sections.audit || sections.signIns || sections.signOuts) && <label className="grid max-w-sm gap-1 text-sm">
        Audit audience
        <select value={audience} onChange={event => { setAudience(event.target.value as AuditReport['audience']); setGenerated(undefined); }} className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3">
          <option value="all">All activity</option>
          <option value="customers">Customers and guests</option>
          <option value="staff">Staff</option>
        </select>
      </label>}
      <p className="text-xs text-slate-400">Date ranges use UK time and are limited to 400 days. A report can contain up to 5,000 audit events; narrow the range if it exceeds that limit.</p>
      <button type="submit" disabled={loading} className="min-h-11 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50">
        {loading ? 'Generating report…' : 'Generate report'}
      </button>
    </form>
    {error && <p role="alert" className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
    {generated && <>
      <section aria-live="polite" className="space-y-4 rounded-xl border border-slate-700 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold">Report preview</h3>
            <p className="mt-1 text-sm text-slate-400">{generated.data.fromDate} to {generated.data.throughDate} · {generated.data.staffName || 'All staff'} · {selectedSections.map(section => sectionLabels[section]).join(', ')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => downloadCsv(generated)}>Download CSV</button>
            <button type="button" className={button} onClick={() => downloadPdf(generated)}>Download PDF</button>
          </div>
        </div>
        {ticket && generated.sections.performance && <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ...(ticket.performance.assigned === undefined ? [] : [['Tickets assigned to staff member', ticket.performance.assigned] as [string, number]]),
            ['Tickets received', ticket.performance.received],
            ['Replied to by period end', ticket.performance.responded],
            ['Completions', ticket.performance.completed],
            ['Reopenings', ticket.performance.reopened],
            ['Median first response', formatDuration(ticket.performance.medianResponseMinutes)],
            ['90th-percentile response', formatDuration(ticket.performance.p90ResponseMinutes)],
            ['Median completion time', formatDuration(ticket.performance.medianCompletionMinutes)],
            ['90th-percentile completion', formatDuration(ticket.performance.p90CompletionMinutes)],
          ].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-800 p-3">
            <dt className="text-sm text-slate-400">{label}</dt>
            <dd className="mt-1 text-xl font-semibold">{typeof value === 'number' ? count(value) : value}</dd>
          </div>)}
        </dl>}
        {ticket && generated.sections.agents && <div>
          <h4 className="mb-2 font-semibold">Agent activity</h4>
          {ticket.agents.length ? <div className="overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-900"><tr>{['Agent', 'Tickets replied to', 'Customer replies', 'Completions'].map(label => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
              <tbody>{ticket.agents.map(agent => <tr key={agent.name} className="border-t border-slate-800">
                <th scope="row" className="px-3 py-2 font-medium">{agent.name}</th>
                {[agent.tickets, agent.replies, agent.completed].map((value, index) => <td key={index} className="px-3 py-2 tabular-nums">{count(value)}</td>)}
              </tr>)}</tbody>
            </table>
          </div> : <p className="text-sm text-slate-400">No agent activity in this period.</p>}
        </div>}
        {ticket && generated.sections.daily && <div>
          <h4 className="mb-2 font-semibold">Daily ticket activity</h4>
          <p className="text-sm text-slate-300">{ticket.daily.length} days included in the CSV and PDF export.</p>
        </div>}
        {ticket && generated.sections.breakdown && <div>
          <h4 className="mb-2 font-semibold">Ticket breakdown</h4>
          <p className="text-sm text-slate-300">{ticket.breakdown.length} topic and channel groups included in the CSV and PDF export.</p>
        </div>}
        {generated.data.audit && includesAudit(generated.sections) && <div>
          <h4 className="mb-2 font-semibold">Audit activity · {count(generated.data.audit.totalEvents)} events</h4>
          {generated.data.audit.events.length ? <div className="overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-900"><tr>{['Time', 'Audience', 'Action', 'Result', 'Source'].map(label => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
              <tbody>{generated.data.audit.events.slice(0, 20).map((event, index) => <tr key={`${event.timestamp}:${event.action}:${index}`} className="border-t border-slate-800">
                <td className="whitespace-nowrap px-3 py-2">{eventTime(event.timestamp)}</td>
                <td className="px-3 py-2 capitalize">{event.audience}</td>
                <td className="px-3 py-2">{event.action}</td>
                <td className="px-3 py-2">{event.result}</td>
                <td className="px-3 py-2">{event.source}</td>
              </tr>)}</tbody>
            </table>
            {generated.data.audit.events.length > 20 && <p className="p-3 text-sm text-slate-400">Showing the first 20 events. Downloads contain all {count(generated.data.audit.totalEvents)} events.</p>}
          </div> : <p className="text-sm text-slate-400">No audit activity found for the selected filters.</p>}
        </div>}
      </section>
    </>}
  </section>;
}
