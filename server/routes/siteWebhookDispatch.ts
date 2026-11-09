import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { asyncHandler } from '../middleware.js';
import { deliverSiteEvents, getSiteWebhookConfig } from '../services/siteWebhooks.js';
import { getServiceSupabase } from './admin.js';

export const siteWebhookDispatchRouter = express.Router();

siteWebhookDispatchRouter.post('/dispatch', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const expected = process.env.IT_HUB_SITE_WEBHOOK_DISPATCH_SECRET;
  const supplied = req.header('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  const hash = (value: string) => createHash('sha256').update(value).digest();
  if (!expected || Buffer.byteLength(expected) < 32 || !supplied || !timingSafeEqual(hash(expected), hash(supplied))) {
    return res.status(401).json({ error: 'Unauthorised.' });
  }
  const config = getSiteWebhookConfig();
  const db = getServiceSupabase();
  if (!config || !db) return res.status(503).json({ error: 'Site webhook delivery is not configured.' });
  const results = await deliverSiteEvents(db, config);
  return res.json({ attempted: results.length, delivered: results.filter(result => result.delivered).length });
}));
