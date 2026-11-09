import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { asyncHandler, getCanonicalAppUrl } from '../middleware.js';
import { boundedString, isUuid, requireExactObject } from '../security.js';
import { getServiceSupabase } from './admin.js';

export const itHubWebhookPath = '/api/webhooks/it-hub';
const endpointColumns = 'id,name,active,created_at';
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const endpointUrl = (id: string) => `${getCanonicalAppUrl()}${itHubWebhookPath}/${id}`;
const readTokenPattern = /^Bearer (q_it_read_[A-Za-z0-9_-]{43})$/i;
const writeTokenPattern = /^Bearer (q_it_write_[A-Za-z0-9_-]{43})$/i;
const eventTypePattern = /^[a-z0-9][a-z0-9_.:-]{0,79}$/i;
const eventIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;

function issueCredentials() {
  const readToken = `q_it_read_${randomBytes(32).toString('base64url')}`;
  const writeToken = `q_it_write_${randomBytes(32).toString('base64url')}`;
  return { tokens: { readToken, writeToken }, hashes: { read_hash: hashToken(readToken), write_hash: hashToken(writeToken) } };
}

export function createItHubWebhookRouter(getDb = getServiceSupabase) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/:id', asyncHandler(async (req, res) => {
    const token = req.header('authorization')?.match(readTokenPattern)?.[1];
    if (!isUuid(req.params.id) || !token) return res.status(401).json({ error: 'A valid webhook read token is required.' });
    const limit = Number(req.query.limit ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return res.status(400).json({ error: 'Choose a limit from 1 to 100.' });
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Webhook events are temporarily unavailable.' });
    const endpoint = await db.from('it_hub_webhook_endpoints').select('id').eq('id', req.params.id)
      .eq('read_hash', hashToken(token)).eq('active', true).maybeSingle();
    if (endpoint.error) return res.status(503).json({ error: 'Webhook events are temporarily unavailable.' });
    if (!endpoint.data) return res.status(401).json({ error: 'A valid webhook read token is required.' });
    const { data, error } = await db.from('it_hub_site_events').select('id,type,resource,created_at')
      .neq('type', 'site.test').order('created_at', { ascending: false }).order('id').limit(limit);
    if (error) return res.status(503).json({ error: 'Unable to load Q publication events.' });
    return res.json({ version: 1, events: (data ?? []).map(({ id, type, resource, created_at }) => ({ id, type, resource, occurredAt: created_at })) });
  }));

  router.post('/:id', asyncHandler(async (req, res) => {
    const token = req.header('authorization')?.match(writeTokenPattern)?.[1];
    if (!isUuid(req.params.id) || !token) return res.status(401).json({ error: 'A valid webhook write token is required.' });
    if (!req.is('application/json')) return res.status(415).json({ error: 'Send the event as application/json.' });
    const body = req.body;
    if (!requireExactObject(body, ['id', 'type', 'data']) || typeof body.id !== 'string' || !eventIdPattern.test(body.id)
      || typeof body.type !== 'string' || !eventTypePattern.test(body.type)) {
      return res.status(400).json({ error: 'Send an event ID, an event type and optional JSON data.' });
    }
    if (Buffer.byteLength(JSON.stringify(body)) > 32 * 1024) return res.status(413).json({ error: 'Webhook events must be 32 KB or smaller.' });
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Webhook receiving is temporarily unavailable.' });
    const { data, error } = await db.rpc('receive_it_hub_webhook', {
      p_endpoint_id: req.params.id, p_token_hash: hashToken(token), p_event_id: body.id, p_event_type: body.type, p_data: body.data ?? null
    });
    if (error) return res.status(503).json({ error: 'Unable to record the webhook event.' });
    if (data === null) return res.status(401).json({ error: 'A valid webhook write token is required.' });
    return res.status(data ? 201 : 200).json({ received: true, duplicate: !data });
  }));
  return router;
}

export const itHubWebhookRouter = createItHubWebhookRouter();
export const itHubWebhookAdminRouter = express.Router();

itHubWebhookAdminRouter.get('/', asyncHandler(async (_req, res) => {
  const { serviceSupabase: db } = res.locals.itHubAdmin;
  const { data, error } = await db.from('it_hub_webhook_endpoints').select(endpointColumns).order('created_at', { ascending: false });
  if (error) return res.status(503).json({ error: 'Unable to load webhook endpoints. Check that the webhook endpoints migration has been applied.' });
  return res.json({ endpoints: (data ?? []).map(endpoint => ({ ...endpoint, url: endpointUrl(endpoint.id) })) });
}));

itHubWebhookAdminRouter.post('/', asyncHandler(async (req, res) => {
  const name = boundedString(req.body?.name, 100, true);
  if (!requireExactObject(req.body, ['name']) || !name || name.length < 3) {
    return res.status(400).json({ error: 'Enter an integration name from 3 to 100 characters.' });
  }
  const origin = getCanonicalAppUrl();
  const { serviceSupabase: db, identity } = res.locals.itHubAdmin;
  const { tokens, hashes } = issueCredentials();
  const { data, error } = await db.from('it_hub_webhook_endpoints')
    .insert({ name, ...hashes, created_by: identity.user.id }).select(endpointColumns).single();
  if (error) return res.status(503).json({ error: 'Unable to create the webhook endpoint.' });
  return res.status(201).json({ endpoint: { ...data, url: `${origin}${itHubWebhookPath}/${data.id}` }, ...tokens });
}));

itHubWebhookAdminRouter.patch('/:id', asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id) || !requireExactObject(req.body, ['active']) || typeof req.body.active !== 'boolean') {
    return res.status(400).json({ error: 'Supply a valid endpoint and active state.' });
  }
  const { serviceSupabase: db } = res.locals.itHubAdmin;
  const { data, error } = await db.from('it_hub_webhook_endpoints').update({ active: req.body.active })
    .eq('id', req.params.id).select(endpointColumns).maybeSingle();
  if (error) return res.status(503).json({ error: 'Unable to update the webhook endpoint.' });
  if (!data) return res.status(404).json({ error: 'Webhook endpoint not found.' });
  return res.json({ endpoint: { ...data, url: endpointUrl(data.id) } });
}));

itHubWebhookAdminRouter.post('/:id/rotate', asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id) || !requireExactObject(req.body ?? {}, [])) {
    return res.status(400).json({ error: 'Supply a valid endpoint without extra fields.' });
  }
  const url = endpointUrl(req.params.id);
  const { serviceSupabase: db } = res.locals.itHubAdmin;
  const { tokens, hashes } = issueCredentials();
  const { data, error } = await db.from('it_hub_webhook_endpoints').update(hashes)
    .eq('id', req.params.id).select(endpointColumns).maybeSingle();
  if (error) return res.status(503).json({ error: 'Unable to rotate webhook tokens.' });
  if (!data) return res.status(404).json({ error: 'Webhook endpoint not found.' });
  return res.json({ endpoint: { ...data, url }, ...tokens });
}));
