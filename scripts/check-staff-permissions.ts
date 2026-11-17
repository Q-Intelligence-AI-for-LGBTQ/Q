import assert from 'node:assert/strict';
import express from 'express';
import { adminRouter } from '../server/routes/admin';

const actor = '11111111-1111-4111-8111-111111111111';
const target = '22222222-2222-4222-8222-222222222222';
let actorRole = 'partner_admin';
let targetRole = 'staff';
let permissions: string[] = [];
let writes = 0;
const upstream = express();
upstream.use(express.json());
upstream.get('/auth/v1/user', (_req, res) => res.json({ id: actor, aud: 'authenticated', role: 'authenticated' }));
upstream.get('/rest/v1/profiles', (_req, res) => res.json([{ role: actorRole, staff_permissions: [] }]));
upstream.post('/rest/v1/security_events', (_req, res) => res.status(201).json({}));
upstream.post('/rest/v1/crm_activities', (_req, res) => res.status(201).json({}));
upstream.patch('/rest/v1/profiles', (req, res) => {
  assert.equal(req.query.id, `eq.${target}`);
  assert.equal(req.query.role, 'eq.staff');
  if (targetRole !== 'staff') return res.json([]);
  writes++;
  permissions = req.body.staff_permissions;
  return res.json([{ id: target, role: targetRole, staff_permissions: permissions }]);
});
const provider = upstream.listen(0, '127.0.0.1');
await new Promise<void>(resolve => provider.once('listening', resolve));
process.env.VITE_SUPABASE_URL = `http://127.0.0.1:${(provider.address() as any).port}`;
process.env.VITE_SUPABASE_ANON_KEY = 'fixture-anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-service';
const app = express(); app.use(express.json()); app.use('/admin', adminRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as any).port}/admin/users`;
const update = (body: unknown, id = target, authenticated = true) => fetch(`${base}/${id}/permissions`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: 'Bearer fixture' } : {}) }, body: JSON.stringify(body)
});
try {
  assert.equal((await update({ permissions: ['merchandise.write'] }, target, false)).status, 401);
  actorRole = 'staff';
  assert.equal((await update({ permissions: ['merchandise.write'] })).status, 403);
  actorRole = 'partner_admin';
  for (const body of [{ permissions: ['unknown'] }, { permissions: [1] }, { permissions: 'merchandise.write' }, { permissions: [], role: 'partner_admin' }]) {
    assert.equal((await update(body)).status, 400);
  }
  assert.equal((await update({ permissions: [] }, 'invalid')).status, 400);
  assert.equal(writes, 0);
  const response = await update({ permissions: ['crm.read', 'merchandise.write', 'merchandise.write'] });
  assert.equal(response.status, 200);
  assert.deepEqual(permissions, ['crm.read', 'merchandise.write']);
  assert.deepEqual((await response.json()).staff_permissions, permissions);
  targetRole = 'partner_admin';
  assert.equal((await update({ permissions: ['merchandise.write'] })).status, 404);
  assert.equal(writes, 1);
  targetRole = 'staff';
  assert.equal((await update({ permissions: [] })).status, 200);
  assert.deepEqual(permissions, []);
  console.log('PASS admin-only staff capability updates, merchandise grants, deduplication, role protection and invalid-input denial. No hosted records changed.');
} finally {
  await Promise.all([new Promise<void>(resolve => server.close(() => resolve())), new Promise<void>(resolve => provider.close(() => resolve()))]);
}
