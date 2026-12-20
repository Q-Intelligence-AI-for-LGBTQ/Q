import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import express from 'express';
import { serviceReportsRouter } from '../server/routes/serviceReports.js';
import { userActivityRouter } from '../server/routes/userActivity.js';

const userId = '93e8d037-e47c-4c64-bfa7-77d64cb4966a';
const inserted: Record<string, unknown>[] = [];
const securityEvents = [
  { id: '00000000-0000-4000-8000-000000000001', occurred_at: '2026-07-15T10:00:00.000Z', actor_id: userId, action: 'auth.sign_in', outcome: 'allowed' },
  { id: '00000000-0000-4000-8000-000000000002', occurred_at: '2026-07-15T11:00:00.000Z', actor_id: userId, action: 'auth.sign_out', outcome: 'allowed' },
  { id: '00000000-0000-4000-8000-000000000003', occurred_at: '2026-07-15T12:00:00.000Z', actor_id: userId, action: 'admin.test', outcome: 'allowed' },
];
const previousFetch = globalThis.fetch;
const previousEnv = {
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  viteSupabaseUrl: process.env.VITE_SUPABASE_URL,
  viteSupabaseAnonKey: process.env.VITE_SUPABASE_ANON_KEY,
};

delete process.env.VITE_SUPABASE_URL;
delete process.env.VITE_SUPABASE_ANON_KEY;
process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = input instanceof Request ? input : undefined;
  const url = new URL(request ? request.url : input.toString());
  if (url.origin !== 'http://supabase.test') return previousFetch(input, init);
  if (url.pathname === '/auth/v1/user') {
    if (new Headers(init?.headers ?? request?.headers).get('Authorization') !== 'Bearer valid-session') {
      return Response.json({ message: 'Invalid token' }, { status: 401 });
    }
    return Response.json({ id: userId, aud: 'authenticated', role: 'authenticated' });
  }
  if (url.pathname === '/rest/v1/security_events' && (init?.method ?? request?.method) === 'POST') {
    const body = init?.body ?? await request?.clone().text();
    inserted.push(JSON.parse(String(body)) as Record<string, unknown>);
    return new Response(null, { status: 201 });
  }
  if (url.pathname === '/rest/v1/profiles') {
    return url.searchParams.get('select') === 'role'
      ? Response.json({ role: 'partner_admin' })
      : Response.json([{ id: userId }]);
  }
  if (url.pathname === '/rest/v1/rpc/support_ticket_performance_range') {
    return Response.json({
      code: 'PGRST202',
      message: 'Could not find the function support_ticket_performance_range',
    }, { status: 404 });
  }
  if (url.pathname === '/rest/v1/security_events') {
    let rows = securityEvents.filter(row => {
      const start = url.searchParams.get('occurred_at');
      const end = url.searchParams.get('occurred_at');
      return (!start || !start.startsWith('gte.') || row.occurred_at >= start.slice(4))
        && (!end || !end.startsWith('lt.') || row.occurred_at < end.slice(3));
    });
    const actionFilter = url.searchParams.get('action');
    if (actionFilter?.startsWith('in.(')) {
      const actions = actionFilter.slice(4, -1).split(',');
      rows = rows.filter(row => actions.includes(row.action));
    }
    if ((init?.method ?? request?.method) === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-range': `*/${rows.length}` } });
    }
    return Response.json(rows);
  }
  return Response.json({ message: 'Unexpected Supabase request' }, { status: 500 });
};

const app = express();
app.use(express.json());
app.use('/api/activity', userActivityRouter);
app.use('/api/v1/admin', serviceReportsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

after(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  globalThis.fetch = previousFetch;
  for (const [key, value] of [
    ['SUPABASE_URL', previousEnv.supabaseUrl],
    ['SUPABASE_ANON_KEY', previousEnv.supabaseAnonKey],
    ['SUPABASE_SERVICE_ROLE_KEY', previousEnv.supabaseServiceRoleKey],
    ['VITE_SUPABASE_URL', previousEnv.viteSupabaseUrl],
    ['VITE_SUPABASE_ANON_KEY', previousEnv.viteSupabaseAnonKey],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function post(body: unknown, token?: string) {
  return fetch(`${origin}/api/activity/auth-events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function getReport(signIns: boolean, signOuts: boolean, tickets = false) {
  const query = new URLSearchParams({
    from: '2026-07-15',
    through: '2026-07-15',
    tickets: String(tickets),
    audit: 'false',
    signIns: String(signIns),
    signOuts: String(signOuts),
    audience: 'all',
  });
  const response = await fetch(`${origin}/api/v1/admin/service-report?${query}`, {
    headers: { Authorization: 'Bearer valid-session' },
  });
  assert.equal(response.status, 200);
  return response.json();
}

test('records only authenticated sign-in and sign-out events for the verified user', async () => {
  for (const action of ['auth.sign_in', 'auth.sign_out']) {
    const response = await post({ action }, 'valid-session');
    assert.equal(response.status, 202);
  }
  assert.equal(inserted.length, 2);
  assert.deepEqual(inserted.map(({ action }) => action), ['auth.sign_in', 'auth.sign_out']);
  for (const row of inserted) {
    assert.equal(row.actor_id, userId);
    assert.equal(row.outcome, 'allowed');
    assert.deepEqual(row.metadata, { source: 'q_auth_state' });
    assert.equal(typeof row.request_id, 'string');
  }
});

test('rejects invalid and unauthenticated authentication activity', async () => {
  assert.equal((await post({ action: 'auth.password_reset' }, 'valid-session')).status, 400);
  assert.equal((await post({ action: 'auth.sign_in', actor_id: userId }, 'valid-session')).status, 400);
  assert.equal((await post({ action: 'auth.sign_in' })).status, 401);
  assert.equal(inserted.length, 2);
});

test('service reports can select sign-in and sign-out logs independently', async () => {
  const signInsOnly = await getReport(true, false);
  assert.deepEqual(signInsOnly.audit.events.map((event: { action: string }) => event.action), ['Signed in']);
  const signOutsOnly = await getReport(false, true);
  assert.deepEqual(signOutsOnly.audit.events.map((event: { action: string }) => event.action), ['Signed out']);
});

test('service reports explain when the range-report migration is not deployed', async () => {
  const query = new URLSearchParams({
    from: '2026-07-15',
    through: '2026-07-15',
    tickets: 'true',
    audit: 'false',
    signIns: 'false',
    signOuts: 'false',
    audience: 'all',
  });
  const response = await fetch(`${origin}/api/v1/admin/service-report?${query}`, {
    headers: { Authorization: 'Bearer valid-session' },
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'SERVICE_REPORT_MIGRATION_REQUIRED');
});
