import { merchandiseIdentityMatches } from '../merchandiseIdentity.js';
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getServiceSupabase } from './admin.js';

export const shopifyWebhookRouter = express.Router();

const supportedTopics: Record<string, string> = {
  'orders/paid': 'shopify_order_paid',
  'orders/cancelled': 'shopify_order_cancelled',
  'refunds/create': 'shopify_refund_created'
};

shopifyWebhookRouter.post('/', async (req, res) => {
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET;
  const topic = req.get('x-shopify-topic') || '';
  const webhookId = req.get('x-shopify-webhook-id') || '';
  const signature = req.get('x-shopify-hmac-sha256') || '';
  const raw = (req as express.Request & { rawBody?: string }).rawBody;
  if (!secret || !raw) return res.sendStatus(503);
  const digest = createHmac('sha256', secret).update(raw, 'utf8').digest();
  let supplied: Buffer;
  try { supplied = Buffer.from(signature, 'base64'); } catch { return res.sendStatus(401); }
  if (supplied.length !== digest.length || !timingSafeEqual(supplied, digest)) return res.sendStatus(401);
  if (!supportedTopics[topic]) return res.sendStatus(200);
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(webhookId)) return res.sendStatus(400);

  const db = getServiceSupabase();
  if (!db) return res.sendStatus(503);
  const payload = req.body as Record<string, any>;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return res.sendStatus(400);

  const orderId = String(topic === 'refunds/create' ? payload.order_id ?? '' : payload.id ?? '');
  if (!/^\d{1,24}$/.test(orderId)) return res.sendStatus(400);
  let email = String(payload.email || payload.customer?.email || '').trim().toLowerCase();
  if (!email && topic === 'refunds/create') {
    const { data: paid } = await db.from('crm_shopify_events').select('customer_email').eq('order_id', orderId).eq('topic', 'orders/paid').limit(1).maybeSingle();
    email = String(paid?.customer_email || '').toLowerCase();
  }
  const amount = topic === 'refunds/create' ? payload.transactions?.[0]?.amount : payload.total_price;
  const currency = String(payload.currency || '').slice(0, 3).toUpperCase();

  // Persist delivery before resolving identity: unmatched orders can be reconciled later.
  const { data: event, error: eventError } = await db.from('crm_shopify_events')
    .upsert({
      webhook_id: webhookId, topic, order_id: orderId,
      customer_email: email || null,
      summary: topic === 'orders/paid' ? 'Shopify merchandise purchase completed'
        : topic === 'orders/cancelled' ? 'Shopify merchandise order cancelled' : 'Shopify merchandise refund created',
      metadata: { order_id: orderId, order_name: String(payload.name || '').slice(0, 80),
        amount: amount == null ? null : String(amount).slice(0, 32), currency },
      received_at: new Date().toISOString()
    }, { onConflict: 'webhook_id', ignoreDuplicates: true }).select('webhook_id,activity_id').maybeSingle();
  if (eventError) return res.sendStatus(503);
  if (!event || event.activity_id || !email) return res.sendStatus(200);

  // Only match a unique, verified Q account. Never create a new CRM customer from Shopify alone.
  const { data: matches, error: matchError } = await merchandiseIdentityMatches(db, email);
  if (matchError) return res.sendStatus(200); // queued for reconciliation
  if (!matches || matches.length !== 1) return res.sendStatus(200);
  const userId = matches[0].id;
  const { data: auth, error: authError } = await db.auth.admin.getUserById(userId);
  if (authError || auth.user?.email?.toLowerCase() !== email || !auth.user.email_confirmed_at) return res.sendStatus(200);

  const { error: activityError } = await db.rpc('crm_record_shopify_activity', {
    p_webhook_id: webhookId, p_user_id: userId, p_activity_type: supportedTopics[topic],
    p_summary: topic === 'orders/paid' ? 'Purchased merchandise from Q Merch'
      : topic === 'orders/cancelled' ? 'Cancelled a Q Merch order' : 'Received a Q Merch refund',
    p_metadata: { order_id: orderId, order_name: String(payload.name || '').slice(0, 80),
      amount: amount == null ? null : String(amount).slice(0, 32), currency, store: 'merch.q-ai.online' }
  });
  if (activityError) return res.sendStatus(503);
  return res.sendStatus(200);
});

