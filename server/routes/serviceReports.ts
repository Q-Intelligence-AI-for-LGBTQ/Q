import express from 'express';
import { asyncHandler, getRequestId } from '../middleware.js';
import { isUuid } from '../security.js';
import { staffIdentityName } from '../staffIdentityName.js';
import { getServiceSupabase, requireAdmin } from './admin.js';

const maximumRangeDays = 400;
const maximumAuditEvents = 5000;
const staffRoles = ['staff', 'cs_manager', 'partner_admin', 'social_media_manager', 'outreach'];
const reportStaffRoles = ['staff', 'cs_manager', 'partner_admin', 'social_media_manager'];
const reportDatePattern = /^[1-9]\d{3}-\d{2}-\d{2}$/;
type SecurityEventRow = { occurred_at: string; actor_id: string | null; subject_id: string | null; action: string; outcome: string };
type CrmActivityRow = { created_at: string; actor_id: string | null; user_id: string | null; activity_type: string };

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !reportDatePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function nextCalendarDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function londonMidnight(value: string) {
  const utc = Date.parse(`${value}T00:00:00.000Z`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(utc));
  const fields = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  const localAsUtc = Date.UTC(
    Number(fields.year), Number(fields.month) - 1, Number(fields.day),
    Number(fields.hour), Number(fields.minute),
  );
  return new Date(utc - (localAsUtc - utc)).toISOString();
}

function auditSource(action: string) {
  if (action.startsWith('auth.')) return 'Authentication activity';
  if (action.startsWith('ui.')) return 'Browser activity';
  if (action.startsWith('crm.')) return 'CRM activity';
  return 'Server event';
}

function compareEvents(left: { timestamp: string; action: string }, right: { timestamp: string; action: string }) {
  return left.timestamp.localeCompare(right.timestamp) || left.action.localeCompare(right.action);
}

export const serviceReportsRouter = express.Router();

serviceReportsRouter.get('/service-report/staff', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const { data, error } = await admin.serviceSupabase.from('profiles')
    .select('id,role,preferred_name').in('role', reportStaffRoles).order('preferred_name');
  if (error) {
    console.error(`[Service Report] Staff list failed requestId=${getRequestId(req)}`, error.message);
    return res.status(503).json({ error: 'Unable to load staff for report filtering.' });
  }
  const staff = await Promise.all((data ?? []).map(async (profile: {
    id: string; role: string; preferred_name: string | null;
  }) => ({
    id: profile.id,
    name: await staffIdentityName(admin.serviceSupabase, profile),
    role: profile.role,
  })));
  return res.json({ staff });
}));

serviceReportsRouter.get('/service-report', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const { from, through, tickets, audit, signIns, signOuts, staffId, audience = 'all' } = req.query;
  if (!isValidDate(from) || !isValidDate(through) || through < from) {
    return res.status(400).json({ error: 'Choose a valid start and end date.' });
  }
  const rangeDays = (Date.parse(`${through}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000 + 1;
  if (rangeDays > maximumRangeDays) {
    return res.status(400).json({ error: `Choose a date range of ${maximumRangeDays} days or less.` });
  }
  if ((tickets !== 'true' && tickets !== 'false') || (audit !== 'true' && audit !== 'false') ||
      (signIns !== 'true' && signIns !== 'false') || (signOuts !== 'true' && signOuts !== 'false') ||
      (tickets === 'false' && audit === 'false' && signIns === 'false' && signOuts === 'false') ||
      (staffId !== undefined && (typeof staffId !== 'string' || !isUuid(staffId))) ||
      (audience !== 'all' && audience !== 'customers' && audience !== 'staff')) {
    return res.status(400).json({ error: 'Choose at least one report section and a valid audit audience.' });
  }

  const includeAudit = audit === 'true';
  const includeSignIns = signIns === 'true';
  const includeSignOuts = signOuts === 'true';
  const selectedAuthActions = [
    ...(includeSignIns ? ['auth.sign_in'] : []),
    ...(includeSignOuts ? ['auth.sign_out'] : []),
  ];
  const includeSecurityEvents = includeAudit || selectedAuthActions.length > 0;
  const includeAnyAudit = includeSecurityEvents;
  const db = admin.serviceSupabase;
  const report: Record<string, unknown> = { fromDate: from, throughDate: through };
  let selectedStaffProfile: { id: string; role: string; preferred_name: string | null } | null = null;
  if (typeof staffId === 'string') {
    const { data, error } = await db.from('profiles').select('id,role,preferred_name')
      .eq('id', staffId).maybeSingle();
    if (error) {
      console.error(`[Service Report] Staff validation failed requestId=${getRequestId(req)}`, error.message);
      return res.status(503).json({ error: 'Unable to validate the selected staff member.' });
    }
    if (!data || !reportStaffRoles.includes(data.role)) {
      return res.status(400).json({ error: 'Choose an active staff member for the report.' });
    }
    selectedStaffProfile = data;
    report.staffName = await staffIdentityName(db, data);
  } else {
    report.staffName = null;
  }
  if (tickets === 'true') {
    const { data, error } = selectedStaffProfile
      ? await db.rpc('support_ticket_assigned_performance_range', {
        p_from_date: from,
        p_through_date: through,
        p_staff_id: selectedStaffProfile.id,
      })
      : await db.rpc('support_ticket_performance_range', {
        p_from_date: from,
        p_through_date: through,
      });
    if (error || !data) {
      console.error(`[Service Report] Ticket query failed requestId=${getRequestId(req)}`, error?.message ?? 'No report returned');
      if (error?.code === 'PGRST202' || error?.code === '42883' ||
          /support_ticket_(?:assigned_)?performance_range.*(not found|does not exist)/i.test(error?.message ?? '')) {
        return res.status(503).json({
          error: 'Service report database migration is not applied. Ask a repository administrator to configure the Supabase production migration secrets and rerun the migration workflow.',
          code: 'SERVICE_REPORT_MIGRATION_REQUIRED',
        });
      }
      return res.status(503).json({ error: 'Ticket performance data is temporarily unavailable.' });
    }

    const agents = await Promise.all((data.agents ?? []).map(async (agent: {
      id: string | null; role: string | null; preferred_name: string | null;
      tickets: number; replies: number; completed: number;
    }) => ({
      name: agent.id ? await staffIdentityName(db, {
        id: agent.id,
        role: agent.role || '',
        preferred_name: agent.preferred_name,
      }) : 'Unknown agent',
      tickets: agent.tickets,
      replies: agent.replies,
      completed: agent.completed,
    })));
    report.tickets = { ...data, agents };
  }

  if (includeAnyAudit) {
    const start = londonMidnight(from);
    const end = londonMidnight(nextCalendarDate(through));
    const countQuery = (table: string, timestamp: string, userFields: string[]) => {
      let query = db.from(table).select('id', { count: 'exact', head: true })
        .gte(timestamp, start).lt(timestamp, end);
      if (typeof staffId === 'string') {
        query = query.or(userFields.map(field => `${field}.eq.${staffId}`).join(','));
      }
      return query;
    };
    const securityCountQuery = includeSecurityEvents
      ? (() => {
        const query = countQuery('security_events', 'occurred_at', ['actor_id', 'subject_id']);
        return includeAudit ? query : query.in('action', selectedAuthActions);
      })()
      : Promise.resolve({ count: 0, error: null });
    const crmCountQuery = includeAudit
      ? countQuery('crm_activities', 'created_at', ['actor_id', 'user_id'])
      : Promise.resolve({ count: 0, error: null });
    const [securityCount, crmCount] = await Promise.all([
      securityCountQuery,
      crmCountQuery,
    ]);
    if (securityCount.error || crmCount.error) {
      console.error(`[Service Report] Audit count failed requestId=${getRequestId(req)}`, securityCount.error?.message ?? crmCount.error?.message);
      return res.status(503).json({ error: 'Audit activity is temporarily unavailable.' });
    }
    const total = (securityCount.count ?? 0) + (crmCount.count ?? 0);
    if (total > maximumAuditEvents) {
      return res.status(413).json({ error: `This range contains more than ${maximumAuditEvents.toLocaleString('en-GB')} audit events. Narrow the date range and try again.` });
    }

    const rangeQuery = (table: string, fields: string, timestamp: string, userFields: string[]) => {
      let query = db.from(table).select(fields).gte(timestamp, start).lt(timestamp, end)
        .order(timestamp, { ascending: true }).order('id', { ascending: true })
        .limit(maximumAuditEvents);
      if (typeof staffId === 'string') {
        query = query.or(userFields.map(field => `${field}.eq.${staffId}`).join(','));
      }
      return query;
    };
    const securityQuery = includeSecurityEvents
      ? (() => {
        const query = rangeQuery('security_events', 'id,occurred_at,actor_id,subject_id,action,outcome', 'occurred_at', ['actor_id', 'subject_id']);
        return includeAudit ? query : query.in('action', selectedAuthActions);
      })()
      : Promise.resolve({ data: [], error: null });
    const crmQuery = includeAudit
      ? rangeQuery('crm_activities', 'id,created_at,actor_id,user_id,activity_type', 'created_at', ['actor_id', 'user_id'])
      : Promise.resolve({ data: [], error: null });
    const [securityResult, crmResult] = await Promise.all([
      securityQuery,
      crmQuery,
    ]);
    if (securityResult.error || crmResult.error) {
      console.error(`[Service Report] Audit query failed requestId=${getRequestId(req)}`, securityResult.error?.message ?? crmResult.error?.message);
      return res.status(503).json({ error: 'Audit activity is temporarily unavailable.' });
    }

    const securityEvents = (securityResult.data ?? []) as unknown as SecurityEventRow[];
    const crmActivities = (crmResult.data ?? []) as unknown as CrmActivityRow[];
    const relatedUserIds = [...new Set([
      ...securityEvents.flatMap(event => [event.actor_id, event.subject_id]),
      ...crmActivities.flatMap(event => [event.actor_id, event.user_id]),
    ].filter((id): id is string => Boolean(id)))];
    const { data: staffProfiles, error: profileError } = relatedUserIds.length
      ? await db.from('profiles').select('id').in('id', relatedUserIds).in('role', staffRoles)
      : { data: [], error: null };
    if (profileError) {
      console.error(`[Service Report] Audit audience lookup failed requestId=${getRequestId(req)}`, profileError.message);
      return res.status(503).json({ error: 'Audit activity is temporarily unavailable.' });
    }
    const staffIds = new Set((staffProfiles ?? []).map((profile: { id: string }) => profile.id));
    const events = [
      ...securityEvents.filter(event => {
        if (typeof staffId === 'string' && event.actor_id !== staffId && event.subject_id !== staffId) return false;
        if (event.action === 'auth.sign_in') return includeSignIns;
        if (event.action === 'auth.sign_out') return includeSignOuts;
        return includeAudit;
      }).map(event => ({
        timestamp: event.occurred_at,
        action: event.action === 'auth.sign_in' ? 'Signed in'
          : event.action === 'auth.sign_out' ? 'Signed out' : event.action,
        result: event.action === 'auth.sign_in' ? 'Successful sign-in'
          : event.action === 'auth.sign_out' ? 'Successful sign-out'
            : event.action.startsWith('ui.') ? 'Observed' : event.outcome,
        source: auditSource(event.action),
        audience: staffIds.has(event.actor_id ?? '') || staffIds.has(event.subject_id ?? '') ? 'staff' : 'customers',
      })),
      ...(includeAudit ? crmActivities.filter(event => typeof staffId !== 'string' ||
        event.actor_id === staffId || event.user_id === staffId) : []).map(event => ({
        timestamp: event.created_at,
        action: `crm.${event.activity_type}`,
        result: 'Recorded',
        source: 'CRM activity',
        audience: staffIds.has(event.actor_id ?? '') || staffIds.has(event.user_id ?? '') || !event.actor_id ? 'staff' : 'customers',
      })),
    ].filter(event => audience === 'all' || event.audience === audience).sort(compareEvents);
    report.audit = { audience, totalEvents: events.length, events };
  }

  return res.json(report);
}));
