import express from 'express';
import { getAuthenticatedUser, asyncHandler, getRequestId } from '../middleware.js';
import { getServiceSupabase, requireAdmin } from './admin.js';
import { requireExactObject } from '../security.js';

export const userActivityRouter = express.Router();

const allowedActions = new Set(['ui.click', 'ui.page_view', 'ui.submit', 'ui.change']);
const allowedAuthenticationActions = new Set(['auth.sign_in', 'auth.sign_out']);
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

userActivityRouter.post('/auth-events', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!requireExactObject(req.body, ['action']) ||
      typeof req.body.action !== 'string' || !allowedAuthenticationActions.has(req.body.action)) {
    return res.status(400).json({ error: 'Invalid authentication activity event.' });
  }
  const identity = await getAuthenticatedUser(req);
  if (!identity) return res.status(401).json({ error: 'Authentication required.' });
  const db = getServiceSupabase();
  if (!db) return res.status(503).json({ error: 'Authentication activity logging is temporarily unavailable.' });
  const requestId = getRequestId(req);
  const { error } = await db.from('security_events').insert({
    actor_id: identity.user.id,
    action: req.body.action,
    outcome: 'allowed',
    request_id: requestId,
    metadata: { source: 'q_auth_state' },
  });
  if (error) {
    console.error(`[Authentication Audit] requestId=${requestId}`, error.message);
    return res.status(503).json({ error: 'Authentication activity could not be recorded.' });
  }
  return res.status(202).json({ accepted: true });
}));

userActivityRouter.get('/audit-log', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const limitValue = Number(req.query.limit ?? 100);
  const limit = Number.isInteger(limitValue) ? Math.min(100, Math.max(1, limitValue)) : 100;
  const beforeTime = typeof req.query.beforeTime === 'string' && !Number.isNaN(Date.parse(req.query.beforeTime)) ? req.query.beforeTime : null;
  const beforeId = typeof req.query.beforeId === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.beforeId) ? req.query.beforeId : null;
  const audience = req.query.audience;
  if (audience !== undefined && audience !== 'customers' && audience !== 'staff') {
    return res.status(400).json({ error: 'Invalid audit log.' });
  }
  let cursor = beforeTime && beforeId ? { occurred_at: beforeTime, id: beforeId } : null;
  const batchSize = audience ? 100 : limit;
  const readBatch = async () => {
    let query = admin.serviceSupabase.from('security_events')
      .select('id,occurred_at,actor_id,subject_id,action,outcome,request_id,metadata')
      .order('occurred_at', { ascending: false }).order('id', { ascending: false }).limit(batchSize);
    if (cursor) query = query.or(`occurred_at.lt.${cursor.occurred_at},and(occurred_at.eq.${cursor.occurred_at},id.lt.${cursor.id})`);
    let crmQuery = admin.serviceSupabase.from('crm_activities')
      .select('id,created_at,actor_id,user_id,activity_type,metadata')
      .gte('created_at', new Date(Date.now() - 400 * 86400_000).toISOString())
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(batchSize);
    if (cursor) crmQuery = crmQuery.or(`created_at.lt.${cursor.occurred_at},and(created_at.eq.${cursor.occurred_at},id.lt.${cursor.id})`);
    const [{ data, error: securityError }, { data: crmActivities, error: crmError }] = await Promise.all([query, crmQuery]);
    const error = securityError ?? crmError;
    if (error) throw error;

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
    return [...(data ?? []), ...crmEvents].sort(compareAuditEvents).slice(0, batchSize);
  };

  const events: Awaited<ReturnType<typeof readBatch>> = [];
  let nextCursor: typeof cursor = null;
  try {
    // Bound work per request even if the selected log has few matching events.
    for (let batchNumber = 0; batchNumber < (audience ? 5 : 1); batchNumber++) {
      const batch = await readBatch();
      const staffIds = new Set<string>();
      if (audience) {
        const ids = [...new Set(batch.map((event) => event.actor_id).filter(Boolean))];
        if (ids.length) {
          const { data, error } = await admin.serviceSupabase.from('profiles').select('id')
            .in('id', ids).in('role', ['staff', 'cs_manager', 'partner_admin', 'social_media_manager', 'outreach']);
          if (error) throw error;
          for (const profile of data ?? []) staffIds.add(profile.id);
        }
      }

      let scanned = 0;
      for (const event of batch) {
        cursor = { occurred_at: event.occurred_at, id: event.id };
        scanned++;
        const isStaff = staffIds.has(event.actor_id)
          || (!event.actor_id && event.action.startsWith('crm.'));
        if (!audience || isStaff === (audience === 'staff')) events.push(event);
        if (events.length === limit) break;
      }
      nextCursor = scanned < batch.length || batch.length === batchSize ? cursor : null;
      if (!nextCursor || events.length === limit) break;
    }
  } catch (error) {
    console.error(`[Admin Audit Log] requestId=${getRequestId(req)}`, error);
    return res.status(503).json({ error: 'Could not load the audit log.' });
  }
  const actorIds = [...new Set(events.map((event: any) => event.actor_id).filter((id: unknown): id is string => typeof id === 'string'))];
  const authUsers = await Promise.all(actorIds.map(async (id) => {
    const { data: result, error: userError } = await admin.serviceSupabase.auth.admin.getUserById(id);
    if (userError) console.error(`[Admin Audit Log] Account email lookup failed requestId=${getRequestId(req)} actorId=${id}`, userError.message);
    const email = result?.user?.email;
    return [id, typeof email === 'string' && email.trim() ? email.trim() : null] as const;
  }));
  const emails = new Map(authUsers);

  return res.json({ nextCursor, events: events.map((event: any) => ({ ...event, actor_email: event.actor_id ? emails.get(event.actor_id) ?? null : null })) });
}));
