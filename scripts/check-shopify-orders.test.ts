import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import express from 'express';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { createAdminSecurityMiddleware } from '../server/security.js';
import { registerShopifyCrmRoutes, draftInput, requestFingerprint } from '../server/routes/shopifyCrm.js';
import { MerchandiseError, moneyUnits, mutationResult, operations, refundTransactions, shopifyAdmin } from '../server/shopifyAdmin.js';

const customerId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const limitedId = '33333333-3333-4333-8333-333333333333';
const email = 'customer@example.test';
const orderId = 'gid://shopify/Order/123';
const variantId = 'gid://shopify/ProductVariant/10';
const draftId = 'gid://shopify/DraftOrder/100';
const body = { lineItems: [{ variantId, quantity: 2 }], shippingAddress: { firstName: 'Test', lastName: 'Customer', address1: '1 Test Street', city: 'London', countryCode: 'GB', zip: 'SW1A 1AA' } };
const money = (amount: string) => ({ amount, currencyCode: 'GBP' });
const suggestion = { maximumRefundableSet: { presentmentMoney: money('30.00') }, suggestedTransactions: [
  { kind: 'REFUND', gateway: 'test_gateway', parentTransaction: { id: 'gid://shopify/OrderTransaction/1', manualPaymentGateway: false }, maximumRefundableSet: { presentmentMoney: money('10.00') } },
  { kind: 'REFUND', gateway: 'test_gateway', parentTransaction: { id: 'gid://shopify/OrderTransaction/2', manualPaymentGateway: false }, maximumRefundableSet: { presentmentMoney: money('20.00') } }
] };
const order = () => ({ id: orderId, name: '#1001', email, cancelledAt: null, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED', totalPriceSet: { presentmentMoney: money('30.00') }, suggestedRefund: suggestion });

test('refunds allocate exact decimal amounts across original payment transactions', () => {
  const transactions = refundTransactions(order(), '15.01', 'GBP');
  assert.deepEqual(transactions.map(t => t.amount), ['10.00', '5.01']);
  assert.ok(transactions.every(t => t.kind === 'REFUND' && t.orderId === orderId && t.parentId));
  assert.equal(moneyUnits('0.10', 'GBP') + moneyUnits('0.20', 'GBP'), 30n);
  assert.equal(moneyUnits('100', 'JPY'), 100n);
  assert.throws(() => moneyUnits('1.001', 'GBP'), /decimal places/);
  for (const amount of ['0', '-1', '31.00', 'NaN', '1e2']) assert.throws(() => refundTransactions(order(), amount, 'GBP'));
  assert.throws(() => refundTransactions(order(), '1.00', 'USD'), /currency changed/);
  const manual = structuredClone(order()); manual.suggestedRefund.suggestedTransactions.forEach(t => { t.parentTransaction.manualPaymentGateway = true; });
  assert.throws(() => refundTransactions(manual, '1.00', 'GBP'), /cannot be refunded automatically/);
});

test('draft validation rejects price injection, duplicate variants, excessive quantities and malformed addresses', () => {
  const valid = draftInput(body, email, customerId);
  assert.equal(valid.email, email);
  assert.equal('price' in valid.lineItems[0], false);
  assert.throws(() => draftInput({ ...body, lineItems: [{ variantId, quantity: 1, price: '0.01' }] }, email, customerId));
  assert.throws(() => draftInput({ ...body, lineItems: [...body.lineItems, ...body.lineItems] }, email, customerId));
  assert.throws(() => draftInput({ ...body, lineItems: [{ variantId, quantity: 51 }] }, email, customerId));
  assert.throws(() => draftInput({ ...body, shippingAddress: { ...body.shippingAddress, countryCode: 'GB/evil' } }, email, customerId));
  assert.equal(requestFingerprint({ b: 2, a: 1, requestId: randomUUID() }), requestFingerprint({ a: 1, b: 2, requestId: randomUUID() }));
});

test('migration serializes order changes and atomically records result and activity', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      insert into auth.users values ('${customerId}'),('${actorId}');
      create table public.crm_activities(id uuid default gen_random_uuid(),user_id uuid,actor_id uuid,activity_type text,summary text,metadata jsonb);
      grant usage on schema public to service_role;
      grant insert,select on public.crm_activities to service_role;`);
    await pg.exec(readFileSync(new URL('../supabase/migrations/20261110213240_shopify_crm_order_management.sql', import.meta.url), 'utf8'));
    const first = randomUUID(), second = randomUUID();
    await pg.query(`insert into crm_shopify_operations(id,user_id,actor_id,action,resource_key,fingerprint,state) values ($1,$2,$3,'refund',$4,'test','pending')`, [first, customerId, actorId, orderId]);
    await assert.rejects(pg.query(`insert into crm_shopify_operations(id,user_id,action,resource_key,fingerprint,state) values ($1,$2,'cancel',$3,'test','pending')`, [second, customerId, orderId]), /duplicate key/);
    await pg.query(`select crm_finish_shopify_operation($1,'submitted',$2::jsonb,'Refund submitted')`, [first, JSON.stringify({ orderId, refundId: 'refund/1', invoiceUrl: 'secret-checkout-url' })]);
    await pg.query(`select crm_finish_shopify_operation($1,'submitted','{}','Duplicate')`, [first]);
    assert.equal((await pg.query<{ count: number }>('select count(*)::int as count from crm_activities')).rows[0].count, 1);
    assert.ok(!JSON.stringify((await pg.query('select metadata from crm_activities')).rows).includes('secret-checkout-url'));
    await pg.query(`select crm_finish_shopify_operation($1,'succeeded','{}','Refund completed')`, [first]);
    await pg.query(`insert into crm_shopify_operations(id,user_id,action,resource_key,fingerprint,state) values ($1,$2,'cancel',$3,'test','pending')`, [second, customerId, orderId]);
    const permissions = await pg.query<any>(`select has_table_privilege('authenticated','crm_shopify_operations','select') as can_read, has_function_privilege('authenticated','crm_finish_shopify_operation(uuid,text,jsonb,text)','execute') as can_execute`);
    assert.deepEqual(permissions.rows[0], { can_read: false, can_execute: false });
    await pg.exec('set role service_role');
    await pg.query(`select crm_finish_shopify_operation($1,'failed','{}','Cancelled request failed')`, [second]);
    await pg.exec('reset role');
    // A failed audit insert rolls the operation-state update back too.
    await pg.exec(`create function reject_activity() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$; create trigger reject_activity before insert on crm_activities for each row execute function reject_activity();`);
    const third = randomUUID();
    await pg.query(`insert into crm_shopify_operations(id,user_id,action,resource_key,fingerprint,state) values ($1,$2,'cancel','other','test','pending')`, [third, customerId]);
    await assert.rejects(pg.query(`select crm_finish_shopify_operation($1,'succeeded','{}','Done')`, [third]), /audit unavailable/);
    assert.equal((await pg.query<any>('select state from crm_shopify_operations where id=$1', [third])).rows[0].state, 'pending');
  } finally { await pg.close(); }
});

const journal = new Map<string, any>();
const activities: any[] = [];
const profiles = [ { id: customerId, email, role: 'user', staff_permissions: [] }, { id: actorId, role: 'staff', staff_permissions: [] }, { id: limitedId, role: 'staff', staff_permissions: ['crm.read', 'crm.sensitive'] } ];
class Query {
  filters: ((row: any) => boolean)[] = []; mode = 'select'; value: any; single = false; max = Infinity;
  constructor(public table: string) {}
  select(_fields?: string) { return this; }
  eq(key: string, value: any) { this.filters.push(row => row[key] === value); return this; }
  ilike(key: string, value: string) { this.filters.push(row => String(row[key]).toLowerCase() === value.toLowerCase()); return this; }
  limit(value: number) { this.max = value; return this; }
  order(_key: string, _options?: any) { return this; }
  insert(value: any) { this.mode = 'insert'; this.value = value; return this; }
  maybeSingle() { this.single = true; return this; }
  async execute() {
    if (this.mode === 'insert') {
      if (this.table === 'crm_shopify_operations') {
        if (journal.has(this.value.id) || [...journal.values()].some(op => op.resource_key === this.value.resource_key && ['pending', 'submitted', 'unknown', 'review'].includes(op.state))) return { error: { code: '23505' } };
        journal.set(this.value.id, { ...this.value, result: {}, created_at: new Date().toISOString() });
      }
      return { data: null, error: null };
    }
    const rows = (this.table === 'profiles' ? profiles : this.table === 'crm_shopify_operations' ? [...journal.values()] : []).filter(row => this.filters.every(filter => filter(row))).slice(0, this.max);
    return { data: this.single ? rows[0] ?? null : rows.map(row => structuredClone(row)), error: null };
  }
  then(resolve: any, reject: any) { return this.execute().then(resolve, reject); }
}
const db = {
  from: (table: string) => new Query(table),
  auth: { admin: { listUsers: async () => ({ data: { users: [{ id: customerId, email }] }, error: null }), getUserById: async (id: string) => ({ data: { user: { id, email, email_confirmed_at: new Date().toISOString() } }, error: null }) } },
  rpc: async (name: string, args: any) => {
    if (name === 'crm_merchandise_identity_matches') return { data: args.p_email === email ? [{ id: customerId }] : [], error: null };
    assert.equal(name, 'crm_finish_shopify_operation');
    const row = journal.get(args.p_id);
    row.state = args.p_state; row.result = args.p_result; activities.push({ ...args });
    return { error: null };
  }
};
let server: Server, authServer: Server, base: string;
let calls: { query: string; variables: any }[] = [];
let overrides: ((query: string, variables: any) => any) | null = null;
const originalEnvironment = { url: process.env.VITE_SUPABASE_URL, key: process.env.VITE_SUPABASE_ANON_KEY };
const listen = (app: express.Express) => new Promise<Server>(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
const close = (instance: Server) => new Promise<void>((resolve, reject) => instance.close(error => error ? reject(error) : resolve()));
const url = (instance: Server) => `http://127.0.0.1:${(instance.address() as any).port}`;

before(async () => {
  const auth = express();
  auth.get('/auth/v1/user', (req, res) => res.json({ id: req.get('authorization')?.includes('limited') ? limitedId : req.get('authorization')?.includes('customer') ? customerId : actorId, email: 'staff@example.test', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }));
  authServer = await listen(auth);
  process.env.VITE_SUPABASE_URL = url(authServer); process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key';
  const app = express(); app.use(express.json());
  const router = express.Router(); router.use(createAdminSecurityMiddleware(() => db));
  registerShopifyCrmRoutes(router, async (req, res) => {
    if (!req.headers.authorization) { res.status(401).json({ error: 'Authentication required.' }); return null; }
    return { identity: { user: { id: actorId } }, serviceSupabase: db, role: 'staff', permissions: [] };
  }, async (query, variables) => {
    calls.push({ query, variables });
    const overridden = overrides?.(query, variables); if (overridden !== undefined) return overridden;
    if (query === operations.variants) return { nodes: body.lineItems.map(item => ({ id: item.variantId, availableForSale: true, product: { status: 'ACTIVE' } })) };
    if (query === operations.calculate) return { draftOrderCalculate: { calculatedDraftOrder: { totalPriceSet: { presentmentMoney: money('30.00') }, availableShippingRates: [{ handle: 'standard', title: 'Standard', price: money('4.00') }] }, userErrors: [] } };
    if (query === operations.create) return { draftOrderCreate: { draftOrder: { id: draftId, name: '#D1', invoiceUrl: 'https://shop.example.test/checkout/1', status: 'OPEN' }, userErrors: [] } };
    if (query === operations.draft) return { draftOrder: { id: draftId, email, tags: [`q-crm-user-${customerId}`], status: 'OPEN' } };
    if (query === operations.invoice) return { draftOrderInvoiceSend: { draftOrder: { id: draftId, invoiceSentAt: new Date().toISOString() }, userErrors: [] } };
    if (query === operations.order) return { order: order() };
    if (query === operations.cancel) return { orderCancel: { job: { id: 'gid://shopify/Job/1', done: false }, orderCancelUserErrors: [] } };
    if (query === operations.refund) return { refundCreate: { refund: { id: 'gid://shopify/Refund/1', transactions: { nodes: [{ status: 'SUCCESS', kind: 'REFUND' }] } }, userErrors: [] } };
    if (query === operations.list) return { orders: { nodes: [order(), { ...order(), email: 'other@example.test' }], pageInfo: { hasNextPage: false } }, draftOrders: { nodes: [] } };
    if (query === operations.job) return { job: { done: false } };
    throw new Error('Unexpected test query');
  });
  app.use('/api/v1/admin', router); server = await listen(app); base = url(server);
});
after(async () => {
  await Promise.all([close(server), close(authServer)]);
  if (originalEnvironment.url === undefined) delete process.env.VITE_SUPABASE_URL; else process.env.VITE_SUPABASE_URL = originalEnvironment.url;
  if (originalEnvironment.key === undefined) delete process.env.VITE_SUPABASE_ANON_KEY; else process.env.VITE_SUPABASE_ANON_KEY = originalEnvironment.key;
});
const reset = () => { journal.clear(); activities.length = 0; calls = []; overrides = null; };
async function request(path: string, body?: any, token = 'staff-token') {
  const response = await fetch(`${base}/api/v1/admin/crm/users/${customerId}/merchandise${path}`, { method: body ? 'POST' : 'GET', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, data: await response.json() };
}

test('staff can read orders; unauthenticated/customer users and staff without merchandise permission cannot mutate', async () => {
  reset();
  assert.equal((await request('', undefined, '')).status, 401);
  assert.equal((await request('', undefined, 'customer-token')).status, 403);
  const read = await request(''); assert.equal(read.status, 200); assert.equal(read.data.orders.length, 1);
  const denied = await request('/refund', { requestId: randomUUID(), orderId, amount: '1.00', currency: 'GBP', note: 'Test', confirmed: true }, 'limited-token');
  assert.equal(denied.status, 403); assert.equal(journal.size, 0);
});

test('draft creation calculates shipping/tax server-side and replays the same request exactly once', async () => {
  reset();
  const quote = await request('/quote', body); assert.equal(quote.status, 200); assert.equal(quote.data.rates[0].handle, 'standard'); assert.equal(quote.data.total, null);
  const payload = { ...body, requestId: randomUUID(), shippingRateHandle: 'standard', expectedTotal: '30.00', currency: 'GBP' };
  const first = await request('/drafts', payload); assert.equal(first.status, 200); assert.equal(first.data.draft.id, draftId);
  const replay = await request('/drafts', payload); assert.equal(replay.data.replayed, true);
  assert.equal(calls.filter(call => call.query === operations.create).length, 1);
  const created = calls.find(call => call.query === operations.create)!;
  assert.equal(created.variables.input.email, email); assert.deepEqual(created.variables.input.shippingLine, { shippingRateHandle: 'standard' });
  assert.equal((await request('/drafts', { ...payload, expectedTotal: '0.01' })).status, 409);
  assert.equal(activities.length, 1);
});

test('price changes and unavailable products stop draft creation before mutation', async () => {
  reset();
  const stale = await request('/drafts', { ...body, requestId: randomUUID(), shippingRateHandle: 'standard', expectedTotal: '29.00', currency: 'GBP' });
  assert.equal(stale.status, 409); assert.equal(calls.filter(call => call.query === operations.create).length, 0);
  overrides = query => query === operations.variants ? { nodes: [null] } : undefined;
  assert.equal((await request('/quote', body)).status, 409);
});

test('invoices use the verified customer email and enforce draft ownership', async () => {
  reset();
  const response = await request('/invoice', { requestId: randomUUID(), draftId }); assert.equal(response.status, 200);
  assert.deepEqual(calls.find(call => call.query === operations.invoice)!.variables.email, { to: email });
  overrides = query => query === operations.draft ? { draftOrder: { email: 'other@example.test', tags: [], status: 'OPEN' } } : undefined;
  assert.equal((await request('/invoice', { requestId: randomUUID(), draftId })).status, 404);
  assert.equal(calls.filter(call => call.query === operations.invoice).length, 1);
});

test('customer mismatch, missing confirmation and over-refunds never reach Shopify mutations', async () => {
  reset();
  const payload = { requestId: randomUUID(), orderId, amount: '1.00', currency: 'GBP', note: 'Test refund', confirmed: true };
  assert.equal((await request('/refund', { ...payload, confirmed: false })).status, 400);
  overrides = query => query === operations.order ? { order: { ...order(), email: 'other@example.test' } } : undefined;
  assert.equal((await request('/refund', payload)).status, 404);
  overrides = null;
  assert.equal((await request('/refund', { ...payload, requestId: randomUUID(), amount: '30.01' })).status, 400);
  assert.equal(calls.filter(call => call.query === operations.refund).length, 0);
});

test('refund requests carry Shopify idempotency and distinguish pending and failed payment results', async () => {
  reset();
  const payload = { requestId: randomUUID(), orderId, amount: '15.01', currency: 'GBP', note: 'Test refund', confirmed: true };
  const response = await request('/refund', payload); assert.equal(response.status, 200); assert.equal(response.data.state, 'succeeded');
  const mutation = calls.find(call => call.query === operations.refund)!;
  assert.equal(mutation.variables.key, payload.requestId); assert.equal(mutation.variables.input.allowOverRefunding, false);
  assert.equal(mutation.variables.input.transactions[1].amount, '5.01');
  assert.equal((await request('/refund', payload)).data.replayed, true);
  assert.equal(calls.filter(call => call.query === operations.refund).length, 1);
  overrides = query => query === operations.refund ? { refundCreate: { refund: { id: 'gid://shopify/Refund/2', transactions: { nodes: [{ status: 'PENDING' }] } }, userErrors: [] } } : undefined;
  const pending = await request('/refund', { ...payload, requestId: randomUUID() }); assert.equal(pending.data.state, 'submitted');
  const blocked = await request('/refund', { ...payload, requestId: randomUUID() }); assert.equal(blocked.status, 409);
});

test('cancellation is asynchronous, serialized, and only marked complete after Shopify confirms it', async () => {
  reset();
  const payload = { requestId: randomUUID(), orderId, reason: 'CUSTOMER', restock: false, refund: true, note: 'Customer request', confirmed: true };
  const response = await request('/cancel', payload); assert.equal(response.status, 200); assert.equal(response.data.state, 'submitted');
  const cancelCall = calls.find(call => call.query === operations.cancel)!; assert.deepEqual(cancelCall.variables.refund, { originalPaymentMethodsRefund: true });
  assert.equal((await request('/cancel', { ...payload, requestId: randomUUID() })).status, 409);
  overrides = query => query === operations.job ? { job: { done: true } } : query === operations.order ? { order: { ...order(), cancelledAt: new Date().toISOString(), displayFinancialStatus: 'REFUNDED' } } : undefined;
  const refreshed = await request(''); assert.equal(refreshed.data.history[0].state, 'succeeded');
});

test('unknown mutation outcomes remain locked and cannot be replayed as a second refund', async () => {
  reset();
  overrides = query => { if (query === operations.refund) throw new MerchandiseError('Network result unknown', 502, true); };
  const payload = { requestId: randomUUID(), orderId, amount: '1.00', currency: 'GBP', note: 'Test', confirmed: true };
  const response = await request('/refund', payload); assert.equal(response.status, 502); assert.equal(response.data.state, 'unknown');
  assert.equal((await request('/refund', payload)).status, 409);
  assert.equal((await request('/refund', { ...payload, requestId: randomUUID() })).status, 409);
  assert.equal(calls.filter(call => call.query === operations.refund).length, 1);
});

test('fulfilled orders and Shopify validation errors are reported without claiming cancellation success', async () => {
  reset();
  const payload = { requestId: randomUUID(), orderId, reason: 'CUSTOMER', restock: false, refund: false, note: 'Test', confirmed: true };
  overrides = query => query === operations.order ? { order: { ...order(), displayFulfillmentStatus: 'FULFILLED' } } : undefined;
  assert.equal((await request('/cancel', payload)).status, 409);
  assert.equal(calls.filter(call => call.query === operations.cancel).length, 0);
  overrides = query => query === operations.cancel ? { orderCancel: { job: null, orderCancelUserErrors: [{ message: 'Order has active fulfilments.' }] } } : undefined;
  const rejected = await request('/cancel', { ...payload, requestId: randomUUID() }); assert.equal(rejected.status, 422); assert.equal(rejected.data.state, 'failed');
});

test('Shopify client rejects non-Shopify domains before any network call', async () => {
  const previousDomain = process.env.SHOPIFY_STORE_DOMAIN, previousToken = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
  try {
    process.env.SHOPIFY_STORE_DOMAIN = 'shop.example.test/evil'; process.env.SHOPIFY_ADMIN_ACCESS_TOKEN = 'test-only';
    await assert.rejects(shopifyAdmin(operations.order, { id: orderId }), /not configured/);
  } finally {
    if (previousDomain === undefined) delete process.env.SHOPIFY_STORE_DOMAIN; else process.env.SHOPIFY_STORE_DOMAIN = previousDomain;
    if (previousToken === undefined) delete process.env.SHOPIFY_ADMIN_ACCESS_TOKEN; else process.env.SHOPIFY_ADMIN_ACCESS_TOKEN = previousToken;
  }
});

test('a partial mutation response with a resource ID retains an uncertain result', () => {
  assert.throws(() => mutationResult({ refundCreate: { refund: { id: 'refund/1' }, userErrors: [{ message: 'One payment failed' }] } }, 'refundCreate'), (error: unknown) => error instanceof MerchandiseError && error.uncertain);
});

test('cancelled orders stay locked until their requested refund is confirmed', async () => {
  reset();
  const payload = { requestId: randomUUID(), orderId, reason: 'CUSTOMER', restock: false, refund: true, note: 'Customer request', confirmed: true };
  await request('/cancel', payload);
  overrides = query => query === operations.job ? { job: { done: true } } : query === operations.order ? { order: { ...order(), cancelledAt: new Date().toISOString(), displayFinancialStatus: 'PAID', transactions: [{ kind: 'REFUND', status: 'PENDING' }] } } : undefined;
  assert.equal((await request('')).data.history[0].state, 'submitted');
  overrides = query => query === operations.job ? { job: { done: true } } : query === operations.order ? { order: { ...order(), cancelledAt: new Date().toISOString(), displayFinancialStatus: 'PAID', transactions: [{ kind: 'REFUND', status: 'FAILURE' }] } } : undefined;
  assert.equal((await request('')).data.history[0].state, 'review');
});

test('failed gateway refunds are marked for review and lock the order against another refund', async () => {
  reset();
  overrides = query => query === operations.refund ? { refundCreate: { refund: { id: 'gid://shopify/Refund/3', transactions: { nodes: [{ status: 'FAILURE' }] } }, userErrors: [] } } : undefined;
  const payload = { requestId: randomUUID(), orderId, amount: '5.00', currency: 'GBP', note: 'Test', confirmed: true };
  assert.equal((await request('/refund', payload)).data.state, 'review');
  assert.equal((await request('/refund', { ...payload, requestId: randomUUID() })).status, 409);
});

