import { merchandiseIdentityMatches } from '../merchandiseIdentity.js';
import type { Request, Response, Router } from 'express';
import { createHash } from 'node:crypto';
import { asyncHandler } from '../middleware.js';
import { isUuid, requireExactObject } from '../security.js';
import { MerchandiseError, moneyUnits, mutationResult, operations, ownsMerchandise, refundOutcome, refundTransactions, shopifyAdmin, type ShopifyCall } from '../shopifyAdmin.js';

type StaffContext = { identity: { user: { id: string } }; serviceSupabase: any; role: string; permissions: string[] };
type StaffGuard = (req: Request, res: Response) => Promise<StaffContext | null>;
const prefix = '/crm/users/:id/merchandise';
const resourceId = (value: unknown, type: string) => typeof value === 'string' && new RegExp(`^gid://shopify/${type}/[0-9]+$`).test(value);
const normalizeEmail = (value: string) => value.trim().toLowerCase();
const searchValue = (value: string) => JSON.stringify(value); // Escape Shopify search syntax independently of GraphQL variables.

export function draftInput(body: any, email: string, userId: string) {
  if (!Array.isArray(body?.lineItems) || body.lineItems.length < 1 || body.lineItems.length > 20) throw new MerchandiseError('Choose between 1 and 20 merchandise variants.');
  const seen = new Set<string>();
  const lineItems = body.lineItems.map((item: any) => {
    if (!requireExactObject(item, ['variantId', 'quantity']) || !resourceId(item.variantId, 'ProductVariant') || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 50 || seen.has(item.variantId)) throw new MerchandiseError('Choose unique product variants and quantities from 1 to 50.');
    seen.add(item.variantId);
    return { variantId: item.variantId, quantity: item.quantity };
  });
  const address = body.shippingAddress;
  const keys = ['firstName', 'lastName', 'address1', 'address2', 'city', 'province', 'zip', 'countryCode'];
  if (!requireExactObject(address, keys)) throw new MerchandiseError('Enter a delivery address.');
  for (const key of keys) {
    if (typeof (address[key] ?? '') !== 'string' || (address[key] ?? '').length > 160) throw new MerchandiseError('Invalid delivery address.');
  }
  for (const key of ['lastName', 'address1', 'city', 'countryCode']) if (!address[key]?.trim()) throw new MerchandiseError('Complete the name, street, city and country in the delivery address.');
  if (!/^[A-Z]{2}$/.test(address.countryCode)) throw new MerchandiseError('Use a two-letter country code, for example GB.');
  if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 255)) throw new MerchandiseError('Keep the internal note under 256 characters.');
  return {
    email, lineItems, shippingAddress: Object.fromEntries(keys.map(key => [key, (address[key] ?? '').trim()])),
    tags: ['q-crm', `q-crm-user-${userId}`], note: body.note || 'Created by Q Customer Service',
    customAttributes: [{ key: 'q_crm_user_id', value: userId }]
  };
}

export function requestFingerprint(value: unknown): string {
  const canonical = (v: any): any => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().filter(k => k !== 'requestId').map(k => [k, canonical(v[k])])) : v;
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

export function registerShopifyCrmRoutes(router: Router, requireStaff: StaffGuard, call: ShopifyCall = shopifyAdmin) {
  const route = (handler: (req: Request, res: Response, context: StaffContext, email: string) => Promise<unknown>) => asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const context = await requireStaff(req, res); if (!context) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid customer account.' });
    const customer = await context.serviceSupabase.auth.admin.getUserById(req.params.id);
    if (customer.error || !customer.data?.user) return res.status(404).json({ error: 'Customer not found.' });
    const user = customer.data.user;
    if (!user.email || !user.email_confirmed_at) return res.status(409).json({ error: 'The customer must have a verified email before using merchandise order management.' });
    // Match the same unique account identity as incoming merchandise webhooks.
    const matches = await merchandiseIdentityMatches(context.serviceSupabase, normalizeEmail(user.email));
    if (matches.error) return res.status(503).json({ error: 'Customer identity lookup is unavailable.' });
    if (matches.data?.length !== 1 || matches.data[0].id !== user.id) return res.status(409).json({ error: 'Resolve the customer email match before managing merchandise.' });
    try { return await handler(req, res, context, normalizeEmail(user.email)); }
    catch (error) {
      if (error instanceof MerchandiseError) return res.status(error.status).json({ error: error.message, uncertain: error.uncertain });
      console.error('[Shopify CRM] Unexpected operation failure');
      return res.status(500).json({ error: 'Merchandise request failed. Refresh the operation history before trying again.' });
    }
  });

  async function checkedOrder(id: unknown, email: string) {
    if (!resourceId(id, 'Order')) throw new MerchandiseError('Invalid Shopify order.');
    const { order } = await call(operations.order, { id });
    if (!ownsMerchandise(order, email)) throw new MerchandiseError('Order not found for this customer.', 404);
    return order;
  }

  async function quote(body: any, email: string, userId: string) {
    const input: any = draftInput(body, email, userId);
    const { nodes } = await call(operations.variants, { ids: input.lineItems.map((i: any) => i.variantId) });
    if (!nodes || nodes.length !== input.lineItems.length || nodes.some((v: any) => !v?.availableForSale || v.product?.status !== 'ACTIVE')) throw new MerchandiseError('An item is unavailable. Refresh the catalogue and choose another variant.', 409);
    const initial = mutationResult(await call(operations.calculate, { input }), 'draftOrderCalculate').calculatedDraftOrder;
    if (!initial) throw new MerchandiseError('Shopify could not calculate this order.', 422);
    const rates = initial.availableShippingRates;
    if (!rates?.length) throw new MerchandiseError('No shipping rates are available for this basket and address. Review shipping in Shopify Admin.', 422);
    if (!body.shippingRateHandle) return { input, rates, total: null };
    const selected = rates.find((r: any) => r.handle === body.shippingRateHandle);
    if (!selected) throw new MerchandiseError('Shipping options changed. Request a new quote.', 409);
    input.shippingLine = { shippingRateHandle: selected.handle };
    const calculated = mutationResult(await call(operations.calculate, { input }), 'draftOrderCalculate').calculatedDraftOrder;
    if (!calculated?.totalPriceSet?.presentmentMoney) throw new MerchandiseError('Shopify did not return an order total.', 422);
    return { input, rates, total: calculated.totalPriceSet.presentmentMoney };
  }

  // Persist a unique intent before calling Shopify. Unknown outcomes remain locked for reconciliation.
  async function perform(req: Request, res: Response, context: StaffContext, action: string, resource: string, execute: () => Promise<any>) {
    const requestId = req.body.requestId;
    if (!isUuid(requestId)) throw new MerchandiseError('A unique request ID is required. Refresh and try again.');
    const db = context.serviceSupabase;
    const fingerprint = requestFingerprint({ action, userId: req.params.id, body: req.body });
    const existing = await db.from('crm_shopify_operations').select('*').eq('id', requestId).maybeSingle();
    if (existing.error) throw new MerchandiseError('Merchandise operation storage is unavailable. Apply the order-management migration.', 503);
    const replay = (row: any) => {
      if (row.actor_id !== context.identity.user.id || row.user_id !== req.params.id || row.fingerprint !== fingerprint) throw new MerchandiseError('This request ID was already used for a different operation.', 409);
      return res.status(['succeeded', 'submitted'].includes(row.state) ? 200 : 409).json({ ...row.result, operationId: row.id, state: row.state, replayed: true, ...(row.state === 'pending' ? { error: 'Operation is in progress or awaiting reconciliation. Refresh the history before retrying.' } : {}) });
    };
    if (existing.data) return replay(existing.data);
    const inserted = await db.from('crm_shopify_operations').insert({ id: requestId, user_id: req.params.id, actor_id: context.identity.user.id, action, resource_key: resource, fingerprint, state: 'pending' });
    if (inserted.error) {
      if (inserted.error.code === '23505') {
        const duplicate = await db.from('crm_shopify_operations').select('*').eq('id', requestId).maybeSingle();
        if (duplicate.data) return replay(duplicate.data);
        throw new MerchandiseError('Another operation on this order is pending. Refresh its history before continuing.', 409);
      }
      throw new MerchandiseError('Unable to record this operation. No Shopify action was attempted.', 503);
    }
    let result: any;
    let state = 'succeeded';
    let status = 200;
    try { result = await execute(); state = result.state ?? 'succeeded'; }
    catch (error) {
      state = error instanceof MerchandiseError && !error.uncertain ? 'failed' : 'unknown';
      status = error instanceof MerchandiseError ? error.status : 502;
      result = { error: error instanceof MerchandiseError ? error.message : 'Result is unknown. Ask an administrator to reconcile this operation before retrying.' };
    }
    const saved = await db.rpc('crm_finish_shopify_operation', {
      p_id: requestId, p_state: state, p_result: result,
      p_summary: `Q Merch ${action.replace(/_/g, ' ')} · ${state}`
    });
    if (saved.error) return res.status(503).json({ error: 'Shopify may have processed the action, but the result could not be saved. Do not repeat it. Ask an administrator to reconcile this operation.', operationId: requestId, state: 'unknown' });
    return res.status(status).json({ ...result, operationId: requestId, state });
  }

  router.get(`${prefix}/products`, route(async (req, res) => {
    const search = String(req.query.q ?? '').trim();
    if (search.length > 100 || String(req.query.after ?? '').length > 500) throw new MerchandiseError('Search is too long.');
    const query = `product_status:ACTIVE${search ? ` AND (${searchValue(search)} OR sku:${searchValue(search + '*')})` : ''}`;
    const data = await call(operations.products, { query, after: req.query.after || null });
    return res.json({ products: data.productVariants.nodes.filter((v: any) => v.product?.status === 'ACTIVE'), currency: data.shop.currencyCode, pageInfo: data.productVariants.pageInfo });
  }));

  router.get(prefix, route(async (req, res, context, email) => {
    const after = String(req.query.after ?? '');
    if (after.length > 500) throw new MerchandiseError('Invalid page cursor.');
    const data = await call(operations.list, { query: `email:${searchValue(email)}`, draftQuery: `tag:q-crm-user-${req.params.id}`, after: after || null });
    const history = await context.serviceSupabase.from('crm_shopify_operations').select('id,action,state,result,created_at,resource_key').eq('user_id', req.params.id).order('created_at', { ascending: false }).limit(30);
    if (history.error) throw new MerchandiseError('Operation history is unavailable. Apply the order-management migration.', 503);
    // Settle asynchronous jobs on refresh; never claim accepted work has completed.
    await Promise.all((history.data ?? []).filter((op: any) => op.state === 'submitted').map(async (op: any) => {
      let state = 'submitted';
      try {
        if (op.action === 'cancel' && op.result.jobId) {
          const { job } = await call(operations.job, { id: op.result.jobId });
          if (job?.done) {
            const order = await checkedOrder(op.resource_key, email);
            state = order.cancelledAt ? 'succeeded' : 'review';
            if (order.cancelledAt && op.result.refundExpected && order.displayFinancialStatus !== 'REFUNDED') {
              state = order.transactions?.some((t: any) => t.kind === 'REFUND' && ['FAILURE', 'ERROR'].includes(t.status)) ? 'review' : 'submitted';
            }
          }
        } else if (op.action === 'refund' && op.result.refundId) {
          const { refund } = await call(operations.refundStatus, { id: op.result.refundId });
          state = refundOutcome(refund);
        }
        if (state !== 'submitted') {
          const saved = await context.serviceSupabase.rpc('crm_finish_shopify_operation', { p_id: op.id, p_state: state, p_result: { ...op.result, state }, p_summary: `Q Merch ${op.action} · ${state}` });
          if (!saved.error) { op.state = state; op.result.state = state; }
        }
      } catch { /* Preserve the lock and show the last confirmed state when upstream status is unavailable. */ }
    }));
    return res.json({ orders: data.orders.nodes.filter((o: any) => ownsMerchandise(o, email)), drafts: data.draftOrders.nodes.filter((d: any) => ownsMerchandise(d, email)), pageInfo: data.orders.pageInfo, history: history.data ?? [] });
  }));

  router.post(`${prefix}/quote`, route(async (req, res, _context, email) => {
    if (!requireExactObject(req.body, ['lineItems', 'shippingAddress', 'note', 'shippingRateHandle'])) throw new MerchandiseError('Invalid quote fields.');
    const { rates, total } = await quote(req.body, email, req.params.id);
    return res.json({ rates, total });
  }));

  router.post(`${prefix}/drafts`, route(async (req, res, context, email) => {
    if (!requireExactObject(req.body, ['requestId', 'lineItems', 'shippingAddress', 'note', 'shippingRateHandle', 'expectedTotal', 'currency'])) throw new MerchandiseError('Invalid order fields.');
    return perform(req, res, context, 'draft_create', `customer:${req.params.id}:draft`, async () => {
      const { input, total } = await quote(req.body, email, req.params.id);
      if (!total || total.currencyCode !== req.body.currency || moneyUnits(total.amount, total.currencyCode) !== moneyUnits(req.body.expectedTotal, total.currencyCode)) throw new MerchandiseError('The price or shipping changed. Review a new quote before creating the order.', 409);
      const result = mutationResult(await call(operations.create, { input }), 'draftOrderCreate');
      if (!result.draftOrder?.id) throw new MerchandiseError('Shopify did not confirm the draft. Reconcile this operation before retrying.', 502, true);
      return { draft: result.draftOrder };
    });
  }));

  router.post(`${prefix}/invoice`, route(async (req, res, context, email) => {
    if (!requireExactObject(req.body, ['requestId', 'draftId']) || !resourceId(req.body.draftId, 'DraftOrder')) throw new MerchandiseError('Choose a valid draft order.');
    return perform(req, res, context, 'invoice_send', req.body.draftId, async () => {
      const { draftOrder } = await call(operations.draft, { id: req.body.draftId });
      if (!ownsMerchandise(draftOrder, email) || !draftOrder.tags?.includes(`q-crm-user-${req.params.id}`)) throw new MerchandiseError('Draft order not found for this customer.', 404);
      if (draftOrder.status === 'COMPLETED') throw new MerchandiseError('This draft has already been completed.', 409);
      const result = mutationResult(await call(operations.invoice, { id: draftOrder.id, email: { to: email } }), 'draftOrderInvoiceSend');
      if (!result.draftOrder?.invoiceSentAt) throw new MerchandiseError('Shopify did not confirm invoice delivery. Check Shopify before resending.', 502, true);
      return { draft: result.draftOrder };
    });
  }));

  router.get(`${prefix}/order`, route(async (req, res, _context, email) => {
    const order = await checkedOrder(req.query.orderId, email);
    return res.json({ order: { id: order.id, name: order.name, cancelledAt: order.cancelledAt, financialStatus: order.displayFinancialStatus, fulfillmentStatus: order.displayFulfillmentStatus, total: order.totalPriceSet.presentmentMoney, maximumRefund: order.suggestedRefund?.maximumRefundableSet?.presentmentMoney ?? null } });
  }));

  router.post(`${prefix}/cancel`, route(async (req, res, context, email) => {
    if (!requireExactObject(req.body, ['requestId', 'orderId', 'reason', 'restock', 'refund', 'note', 'confirmed']) || !resourceId(req.body.orderId, 'Order') || req.body.confirmed !== true || !['CUSTOMER', 'DECLINED', 'FRAUD', 'INVENTORY', 'OTHER', 'STAFF'].includes(req.body.reason) || typeof req.body.restock !== 'boolean' || typeof req.body.refund !== 'boolean' || typeof req.body.note !== 'string' || !req.body.note.trim() || req.body.note.length > 255) throw new MerchandiseError('Confirm cancellation and provide a reason, note, refund and restock choices.');
    return perform(req, res, context, 'cancel', req.body.orderId, async () => {
      const order = await checkedOrder(req.body.orderId, email);
      if (order.cancelledAt) throw new MerchandiseError('This order is already cancelled.', 409);
      if (!['UNFULFILLED', 'ON_HOLD', 'SCHEDULED'].includes(order.displayFulfillmentStatus)) throw new MerchandiseError('This order has entered fulfilment. Review supplier production and cancellation in Shopify Admin.', 409);
      const maximum = order.suggestedRefund?.maximumRefundableSet?.presentmentMoney;
      const refundExpected = req.body.refund && maximum && moneyUnits(maximum.amount, maximum.currencyCode) > 0n;
      if (refundExpected) refundTransactions(order, maximum.amount, maximum.currencyCode);
      const result = mutationResult(await call(operations.cancel, { id: order.id, reason: req.body.reason, restock: req.body.restock, refund: { originalPaymentMethodsRefund: req.body.refund }, note: req.body.note }), 'orderCancel');
      if (!result.job?.id) throw new MerchandiseError('Shopify did not confirm the cancellation job. Reconcile before retrying.', 502, true);
      return { jobId: result.job.id, orderId: order.id, refundExpected: Boolean(refundExpected), state: 'submitted', message: 'Cancellation submitted to Shopify. Refresh to check cancellation and any requested refund have completed.' };
    });
  }));

  router.post(`${prefix}/refund`, route(async (req, res, context, email) => {
    if (!requireExactObject(req.body, ['requestId', 'orderId', 'amount', 'currency', 'note', 'confirmed']) || !resourceId(req.body.orderId, 'Order') || req.body.confirmed !== true || typeof req.body.note !== 'string' || !req.body.note.trim() || req.body.note.length > 255) throw new MerchandiseError('Confirm the refund and provide an amount and internal reason.');
    return perform(req, res, context, 'refund', req.body.orderId, async () => {
      const order = await checkedOrder(req.body.orderId, email);
      const transactions = refundTransactions(order, req.body.amount, req.body.currency);
      const result = mutationResult(await call(operations.refund, { key: req.body.requestId, input: { orderId: order.id, currency: req.body.currency, note: req.body.note, notify: true, allowOverRefunding: false, transactions } }), 'refundCreate');
      if (!result.refund?.id) throw new MerchandiseError('Shopify did not confirm the refund. Reconcile before retrying.', 502, true);
      return { refundId: result.refund.id, orderId: order.id, amount: req.body.amount, currency: req.body.currency, state: refundOutcome(result.refund), message: 'Refund request recorded. Check its status below; inventory has not been restocked.' };
    });
  }));
}


