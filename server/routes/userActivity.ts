import express from 'express';
import { getAuthenticatedUser, asyncHandler, getRequestId } from '../middleware.js';
import { getServiceSupabase, requireAdmin } from './admin.js';
import { requireExactObject } from '../security.js';

export const userActivityRouter = express.Router();

const allowedActions = new Set(['ui.click', 'ui.page_view', 'ui.submit', 'ui.change']);
const safeText = (value: unknown, maximum: number) => typeof value === 'string' && value.length <= maximum && !/[\r\n<>]/.test(value);
const crmDetailKeys = [
  'previousRole', 'role', 'permissions', 'verificationRequired', 'creditId', 'amountMinor',
  'fields', 'taskId', 'priority', 'productId', 'subscriptionId', 'discountPercent', 'discountCycles',
  'paypalPlanId', 'transactionId', 'postId', 'status', 'source', 'operation_id', 'state',
  'order_id', 'draft_id', 'refund_id', 'amount', 'currency'
];

function compareAuditEvents(left: { occurred_at: string; id: string }, right: { occurred_at: string; id: string }) {
  // PostgREST timestamps can carry microseconds beyond Date.parse's precision.
  const fraction = (time: string) => Number((time.match(/\.(\d+)/)?.[1] ?? '').padEnd(6, '0'));
  return Date.parse(right.occurred_at) - Date.parse(left.occurred_at)
    || fraction(right.occurred_at) - fraction(left.occurred_at)
    || right.id.localeCompare(left.id);
}

userActivityRouter.post('/events', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!requireExactObject(req.body, ['events', 'visitorId']) || !Array.isArray(req.body.events) || req.body.events.length < 1 || req.body.events.length > 25) {
    return res.status(400).json({ error: 'Invalid activity batch.' });
  }
  const visitorId = req.body.visitorId;
  if (typeof visitorId !== 'string' || !/^[0-9a-f-]{36}$/i.test(visitorId)) return res.status(400).json({ error: 'Invalid visitor identifier.' });
  const events = req.body.events as unknown[];
  const rows = [];
  for (const item of events) {
    if (!requireExactObject(item, ['action', 'page', 'target', 'element'])) return res.status(400).json({ error: 'Invalid activity event.' });
    const event = item as Record<string, unknown>;
    if (typeof event.action !== 'string' || !allowedActions.has(event.action) || !safeText(event.page, 200) || !safeText(event.target, 100) || !safeText(event.element, 40)) {
      return res.status(400).json({ error: 'Invalid activity event.' });
    }
    rows.push({ action: event.action, page: event.page, target: event.target, element: event.element });
  }

  const identity = await getAuthenticatedUser(req);
  const db = getServiceSupabase();
  if (!db) return res.status(503).json({ error: 'Activity logging is temporarily unavailable.' });
  const requestId = getRequestId(req);
  const { error } = await db.from('security_events').insert(rows.map((event) => ({
    actor_id: identity?.user.id ?? null,
    action: event.action,
    outcome: 'allowed',
    request_id: requestId,
    metadata: { source: 'ui', visitorId, page: event.page, target: event.target, element: event.element }
  })));
  if (error) {
    console.error(`[Activity Audit] requestId=${requestId}`, error.message);
    return res.status(503).json({ error: 'Activity logging is temporarily unavailable.' });
  }
  return res.status(202).json({ accepted: rows.length });
}));

userActivityRouter.get('/audit-log', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const limitValue = Number(req.query.limit ?? 100);
  const limit = Number.isInteger(limitValue) ? Math.min(100, Math.max(1, limitValue)) : 100;
  const beforeTime = typeof req.query.beforeTime === 'string' && !Number.isNaN(Date.parse(req.query.beforeTime)) ? req.query.beforeTime : null;
  const beforeId = typeof req.query.beforeId === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.beforeId) ? req.query.beforeId : null;
  let query = admin.serviceSupabase.from('security_events')
    .select('id,occurred_at,actor_id,subject_id,action,outcome,request_id,metadata')
    .order('occurred_at', { ascending: false }).order('id', { ascending: false }).limit(limit);
  if (beforeTime && beforeId) query = query.or(`occurred_at.lt.${beforeTime},and(occurred_at.eq.${beforeTime},id.lt.${beforeId})`);
  let crmQuery = admin.serviceSupabase.from('crm_activities')
    .select('id,created_at,actor_id,user_id,activity_type,metadata')
    .gte('created_at', new Date(Date.now() - 400 * 86400_000).toISOString())
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit);
  if (beforeTime && beforeId) crmQuery = crmQuery.or(`created_at.lt.${beforeTime},and(created_at.eq.${beforeTime},id.lt.${beforeId})`);
  const [{ data, error: securityError }, { data: crmActivities, error: crmError }] = await Promise.all([query, crmQuery]);
  const error = securityError ?? crmError;
  if (error) {
    console.error(`[Admin Audit Log] requestId=${getRequestId(req)}`, error.message);
    return res.status(503).json({ error: 'Could not load the audit log.' });
  }

  const crmEvents = (crmActivities ?? []).map((activity) => ({
    id: activity.id,
    occurred_at: activity.created_at,
    actor_id: activity.actor_id,
    subject_id: activity.user_id,
    action: `crm.${activity.activity_type}`,
    outcome: ['succeeded', 'failed', 'submitted', 'unknown', 'review'].includes(activity.metadata?.state)
      ? activity.metadata.state : 'recorded',
    request_id: null,
    metadata: Object.fromEntries(crmDetailKeys
      .filter((key) => Object.hasOwn(activity.metadata ?? {}, key))
      .map((key) => [key, activity.metadata[key]]))
  }));
  const events = [...(data ?? []), ...crmEvents].sort(compareAuditEvents).slice(0, limit);
  const actorIds = [...new Set(events.map((event: any) => event.actor_id).filter((id: unknown): id is string => typeof id === 'string'))];
  const authUsers = await Promise.all(actorIds.map(async (id) => {
    const { data: result, error: userError } = await admin.serviceSupabase.auth.admin.getUserById(id);
    if (userError) console.error(`[Admin Audit Log] Account email lookup failed requestId=${getRequestId(req)} actorId=${id}`, userError.message);
    const email = result?.user?.email;
    return [id, typeof email === 'string' && email.trim() ? email.trim() : null] as const;
  }));
  const emails = new Map(authUsers);

  return res.json({ events: events.map((event: any) => ({ ...event, actor_email: event.actor_id ? emails.get(event.actor_id) ?? null : null })) });
}));
