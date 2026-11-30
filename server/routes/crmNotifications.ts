import { canManageSupportTickets } from '../../src/shared/crmRoles.js';
import express from 'express';
import { requireStaff } from './admin.js';
import { asyncHandler } from '../middleware.js';

export function createCrmNotificationsRouter(authorise: typeof requireStaff = requireStaff) {
  const router = express.Router();
  router.get('/assignments', asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const staff = await authorise(req, res);
    if (!staff) return;
    if (staff.role !== 'partner_admin' && staff.permissions.length && !staff.permissions.includes('support.read')) {
      return res.json({ assignments: [] });
    }

    const assignments = [];
    let after: string | undefined;
    const pageSize = 500;
    for (;;) {
      let query = staff.serviceSupabase.from('contact_requests')
        .select('id,subject,status,assignment_notification_id')
        .eq('assigned_to', staff.identity.user.id).is('archived_at', null)
        .order('id').limit(pageSize);
      if (after) query = query.gt('id', after);
      const { data, error } = await query;
      if (error) return res.status(503).json({ error: 'Ticket notifications are temporarily unavailable.' });
      assignments.push(...data);
      if (data.length < pageSize) break;
      after = data[data.length - 1].id;
    }
    return res.json({ assignments });
  }));
  router.get('/', asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const staff = await authorise(req, res); if (!staff) return;
    const can = (capability: string) => staff.role === 'partner_admin' || (staff.permissions.length ? staff.permissions.includes(capability) : ['crm.read','support.read','billing.read'].includes(capability));
    const sources = [
      {key:'ticket', table:'contact_requests', capability:'support.read'},
      {key:'roadmap', table:'feedback_roadmap', capability:'support.read'},
    ].filter(source => can(source.capability));
    const results = await Promise.all(sources.map(async source => {
      let query = staff.serviceSupabase.from(source.table).select('created_at');
      if (source.key === 'ticket' && !canManageSupportTickets(staff.role)) query = query.eq('assigned_to', staff.identity.user.id);
      const {data,error} = await query.order('created_at',{ascending:false}).limit(1);
      return {key:source.key, time:error?undefined:data?.[0]?.created_at || null, unavailable:!!error};
    }));
    // Only activity timestamps leave this endpoint; no customers, bodies or actors.
    res.json({activity:Object.fromEntries(results.filter(item => !item.unavailable).map(item => [item.key,item.time])),unavailable:results.filter(item => item.unavailable).map(item => item.key)});
  }));
  return router;
}
export const crmNotificationsRouter = createCrmNotificationsRouter();
