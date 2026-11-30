import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { userActivityRouter } from '../server/routes/userActivity';

test('admin audit log interleaves CRM and security activity without losing entries across pages', async () => {
  const actor = '11111111-1111-4111-8111-111111111111';
  const subject = '22222222-2222-4222-8222-222222222222';
  const id = (number: number) => `33333333-3333-4333-8333-${String(number).padStart(12, '0')}`;
  const second = new Date().toISOString().slice(0, 19);
  const timestamp = (fraction: string) => `${second}.${fraction}+00:00`;
  const crmRow = {
    id: id(1), created_at: timestamp('123456'), actor_id: actor, user_id: subject,
    activity_type: 'role_changed', summary: 'private summary',
    metadata: { previousRole: 'user', role: 'staff', note: 'private note', email: 'private@example.com' },
  };
  const securityRows = [
    { id: id(2), occurred_at: timestamp('123456'), actor_id: actor, action: 'ui.click', outcome: 'allowed', request_id: 'request-2' },
    { id: id(3), occurred_at: timestamp('123455'), actor_id: actor, action: 'security.admin', outcome: 'denied', request_id: 'request-3' },
  ];
  let role = 'staff';
  const upstream = express();
  const authUser = { id: actor, email: 'admin@example.com', aud: 'authenticated', role: 'authenticated' };
  upstream.get('/auth/v1/user', (_req, res) => res.json(authUser));
  upstream.get('/auth/v1/admin/users/:id', (_req, res) => res.json(authUser));
  upstream.get('/rest/v1/profiles', (req, res) => {
    if (req.query.select === 'id') {
      assert.match(String(req.query.role), /staff.*partner_admin.*outreach/);
      return res.json([{ id: actor }]);
    }
    res.json([{ role }]);
  });
  upstream.get('/rest/v1/security_events', (req, res) => {
    const cursor = req.query.or;
    if (req.query.limit === '100') {
      return res.json([
        ...securityRows,
        { ...securityRows[0], id: id(4), occurred_at: timestamp('123454'), actor_id: null, metadata: { visitorId: id(5) } },
        { ...securityRows[0], id: id(5), occurred_at: timestamp('123453'), actor_id: subject },
      ]);
    }
    const rows = cursor === undefined ? securityRows : securityRows.slice(1);
    if (cursor !== undefined) {
      assert.equal(cursor, `(occurred_at.lt.${crmRow.created_at},and(occurred_at.eq.${crmRow.created_at},id.lt.${crmRow.id}))`);
    }
    res.json(rows);
  });
  upstream.get('/rest/v1/crm_activities', (req, res) => {
    const cursor = req.query.or;
    if (cursor !== undefined) {
      assert.equal(cursor, `(created_at.lt.${crmRow.created_at},and(created_at.eq.${crmRow.created_at},id.lt.${crmRow.id}))`);
    }
    res.json(cursor === undefined ? [crmRow] : []);
  });

  const provider = upstream.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => provider.once('listening', resolve));
  const providerAddress = provider.address();
  assert(providerAddress && typeof providerAddress !== 'string');
  process.env.VITE_SUPABASE_URL = `http://127.0.0.1:${providerAddress.port}`;
  process.env.VITE_SUPABASE_ANON_KEY = 'fixture-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-service';

  const app = express();
  app.use(userActivityRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const address = server.address();
    assert(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/audit-log`;
    const headers = { Authorization: 'Bearer fixture' };
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers })).status, 403);

    role = 'partner_admin';
    const first = await fetch(`${url}?limit=2`, { headers });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    const { events } = await first.json();
    assert.deepEqual(events.map((event) => event.id), [id(2), id(1)]);
    assert.deepEqual(events[1], {
      id: crmRow.id, occurred_at: crmRow.created_at, actor_id: actor, actor_email: authUser.email,
      subject_id: subject, action: 'crm.role_changed', outcome: 'recorded', request_id: null,
      metadata: { previousRole: 'user', role: 'staff' },
    });

    const cursor = new URLSearchParams({ limit: '2', beforeTime: events[1].occurred_at, beforeId: events[1].id });
    const next = await fetch(`${url}?${cursor}`, { headers });
    assert.equal(next.status, 200);
    assert.deepEqual((await next.json()).events.map((event) => event.id), [id(3)]);

    const staff = await fetch(`${url}?audience=staff&limit=2`, { headers });
    assert.equal(staff.status, 200);
    const staffPage = await staff.json();
    assert.deepEqual(staffPage.events.map((event) => event.id), [id(2), id(1)]);
    assert.deepEqual(staffPage.nextCursor, { occurred_at: crmRow.created_at, id: crmRow.id });

    const customers = await fetch(`${url}?audience=customers`, { headers });
    assert.equal(customers.status, 200);
    const customerPage = await customers.json();
    assert.deepEqual(customerPage.events.map((event) => event.id), [id(4), id(5)]);
    assert.equal(customerPage.events[0].actor_email, null);
    assert.equal(customerPage.nextCursor, null);
  } finally {
    await Promise.all([provider, server].map((listener) => new Promise<void>((resolve) => listener.close(() => resolve()))));
  }
});
