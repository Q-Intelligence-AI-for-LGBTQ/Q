import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import express from 'express';
import { serviceReportsRouter } from '../server/routes/serviceReports.js';
import { userActivityRouter } from '../server/routes/userActivity.js';

const userId = '93e8d037-e47c-4c64-bfa7-77d64cb4966a';
const staffId = '53e8d037-e47c-4c64-bfa7-77d64cb4966a';
const customerId = '13e8d037-e47c-4c64-bfa7-77d64cb4966a';
const inserted: Record<string, unknown>[] = [];
const securityEvents = [
  { id: '00000000-0000-4000-8000-000000000001', occurred_at: '2026-07-15T10:00:00.000Z', actor_id: staffId, subject_id: null, action: 'auth.sign_in', outcome: 'allowed' },
  { id: '00000000-0000-4000-8000-000000000002', occurred_at: '2026-07-15T11:00:00.000Z', actor_id: staffId, subject_id: null, action: 'auth.sign_out', outcome: 'allowed' },
  { id: '00000000-0000-4000-8000-000000000003', occurred_at: '2026-07-15T12:00:00.000Z', actor_id: userId, subject_id: staffId, action: 'admin.test', outcome: 'allowed' },
  { id: '00000000-0000-4000-8000-000000000004', occurred_at: '2026-07-15T13:00:00.000Z', actor_id: userId, subject_id: null, action: 'admin.unrelated', outcome: 'allowed' },
];
const crmActivities = [
  { id: '00000000-0000-4000-8000-000000000005', created_at: '2026-07-15T14:00:00.000Z', actor_id: staffId, user_id: userId, activity_type: 'staff_note' },
  { id: '00000000-0000-4000-8000-000000000006', created_at: '2026-07-15T15:00:00.000Z', actor_id: userId, user_id: staffId, activity_type: 'customer_update' },
  { id: '00000000-0000-4000-8000-000000000007', created_at: '2026-07-15T16:00:00.000Z', actor_id: userId, user_id: userId, activity_type: 'unrelated' },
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
  if (url.pathname === `/auth/v1/admin/users/${staffId}`) {
    return Response.json({ user: { id: staffId, user_metadata: { full_name: 'Support Tester' } } });
  }
  if (url.pathname === '/rest/v1/security_events' && (init?.method ?? request?.method) === 'POST') {
    const body = init?.body ?? await request?.clone().text();
    inserted.push(JSON.parse(String(body)) as Record<string, unknown>);
    return new Response(null, { status: 201 });
  }
  if (url.pathname === '/rest/v1/profiles') {
    const select = url.searchParams.get('select');
    if (select === 'role') return Response.json({ role: 'partner_admin' });
    if (select === 'id,role,preferred_name') {
      const profile = { id: staffId, role: 'staff', preferred_name: null };
      if (url.searchParams.get('id') === `eq.${staffId}`) return Response.json(profile);
      if (url.searchParams.get('id') === `eq.${customerId}`) {
        return Response.json({ id: customerId, role: 'user', preferred_name: null });
      }
      return Response.json([profile]);
    }
    const actorFilter = url.searchParams.get('id') || '';
    return Response.json(actorFilter.includes(staffId) ? [{ id: staffId }] : []);
  }
  if (url.pathname === '/rest/v1/rpc/support_ticket_performance_range') {
    return Response.json({
      code: 'PGRST202',
      message: 'Could not find the function support_ticket_performance_range',
    }, { status: 404 });
  }
  if (url.pathname === '/rest/v1/rpc/support_ticket_assigned_performance_range') {
    const body = JSON.parse(String(init?.body ?? await request?.clone().text())) as { p_staff_id: string };
    if (body.p_staff_id !== staffId) return Response.json({ message: 'Unexpected staff filter' }, { status: 400 });
    return Response.json({
      fromDate: '2026-07-15',
      throughDate: '2026-07-15',
      performance: { assigned: 1, received: 1, responded: 1, completed: 0, reopened: 0, medianResponseMinutes: 30, p90ResponseMinutes: 30, medianCompletionMinutes: null, p90CompletionMinutes: null },
      agents: [{ id: staffId, role: 'staff', preferred_name: null, tickets: 1, replies: 1, completed: 0 }],
      daily: [],
      breakdown: [],
    });
  }
  if (url.pathname === '/rest/v1/crm_activities') {
    const timestamps = url.searchParams.getAll('created_at');
    const start = timestamps.find(value => value.startsWith('gte.')) ?? '';
    const end = timestamps.find(value => value.startsWith('lt.')) ?? '';
    const staffFilter = url.searchParams.get('or')?.includes(staffId) ?? false;
    let rows = crmActivities.filter(row =>
      (!start || !start.startsWith('gte.') || row.created_at >= start.slice(4))
      && (!end || !end.startsWith('lt.') || row.created_at < end.slice(3))
      && (!staffFilter || row.actor_id === staffId || row.user_id === staffId));
    if ((init?.method ?? request?.method) === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-range': `*/${rows.length}` } });
    }
    return Response.json(rows);
  }
  if (url.pathname === '/rest/v1/security_events') {
    const timestamps = url.searchParams.getAll('occurred_at');
    const start = timestamps.find(value => value.startsWith('gte.'));
    const end = timestamps.find(value => value.startsWith('lt.'));
    let rows = securityEvents.filter(row => {
      return (!start || !start.startsWith('gte.') || row.occurred_at >= start.slice(4))
        && (!end || !end.startsWith('lt.') || row.occurred_at < end.slice(3))
        && (!url.searchParams.get('or')?.includes(staffId) || row.actor_id === staffId || row.subject_id === staffId);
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

async function getStaffReport() {
  const query = new URLSearchParams({
    from: '2026-07-15',
    through: '2026-07-15',
    tickets: 'true',
    audit: 'true',
    signIns: 'true',
    signOuts: 'true',
    audience: 'all',
    staffId,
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

test('service reports list safe staff options and filter tickets and audit events by staff member', async () => {
  const staffResponse = await fetch(`${origin}/api/v1/admin/service-report/staff`, {
    headers: { Authorization: 'Bearer valid-session' },
  });
  assert.equal(staffResponse.status, 200);
  const staffList = await staffResponse.json();
  assert.deepEqual(staffList.staff, [{ id: staffId, name: 'Support Tester', role: 'staff' }]);

  const report = await getStaffReport();
  assert.equal(report.staffName, 'Support Tester');
  assert.equal(report.tickets.performance.assigned, 1);
  assert.deepEqual(report.audit.events.map((event: { action: string }) => event.action), [
    'Signed in', 'Signed out', 'admin.test', 'crm.staff_note', 'crm.customer_update',
  ]);
});

test('service reports reject malformed and non-staff filters', async () => {
  for (const selectedId of ['not-a-uuid', customerId]) {
    const query = new URLSearchParams({
      from: '2026-07-15',
      through: '2026-07-15',
      tickets: 'false',
      audit: 'false',
      signIns: 'true',
      signOuts: 'false',
      staffId: selectedId,
    });
    const response = await fetch(`${origin}/api/v1/admin/service-report?${query}`, {
      headers: { Authorization: 'Bearer valid-session' },
    });
    assert.equal(response.status, 400, `selected ID ${selectedId}`);
  }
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
