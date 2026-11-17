import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { mailConfig, Microsoft365MailClient } from '../microsoft365Mail.js';
import { getServiceSupabase } from './admin.js';
import { syncOfficeEmailTickets } from '../crmEmailTickets.js';
import { asyncHandler } from '../middleware.js';

export const emailTicketSyncRouter = express.Router();
emailTicketSyncRouter.get('/', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from(`Bearer ${secret || ''}`), actual = Buffer.from(req.headers.authorization || '');
  if (!secret || expected.length !== actual.length || !timingSafeEqual(expected, actual)) return res.status(401).json({ error: 'Not authorised.' });
  const db = getServiceSupabase(), config = mailConfig();
  if (!db || !config) return res.status(503).json({ error: 'Email ticket sync is not configured.' });
  try {
    const state = await db.from('crm_email_sync_state').select('next_start').eq('mailbox', config.mailboxId).maybeSingle();
    if (state.error) throw Error('Unable to load sync progress');
    const client = new Microsoft365MailClient(config, { owner: config.mailboxId, access: '', refresh: config.refreshToken, tokenExpires: 0, expires: Number.MAX_SAFE_INTEGER }, () => {});
    const accounts = await client.json('/accounts');
    const account = accounts.find((a: any) => String(a.primaryEmailAddress).toLowerCase() === config.mailboxId);
    if (!account) throw Error('Mailbox mismatch');
    const result = await syncOfficeEmailTickets(db, client, String(account.accountId), state.data?.next_start || 1, config.mailboxId);
    const saved = await db.from('crm_email_sync_state').upsert({ mailbox: config.mailboxId, next_start: result.nextStart, updated_at: new Date().toISOString() });
    if (saved.error) throw Error('Unable to save sync progress');
    return res.json({ success: true, ...result });
  } catch { return res.status(503).json({ error: 'Email ticket sync failed. Progress will be retried; existing tickets are preserved.' }); }
}));
