import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { merchandiseIdentityMatches } from '../server/merchandiseIdentity.js';

test('identity lookup calls a targeted RPC and rejects ambiguous or malformed responses', async () => {
  const calls: any[] = [];
  const db = { rpc: async (name: string, args: any) => {
    calls.push({ name, args });
    return { data: [{ id: 'one' }], error: null };
  } };
  assert.deepEqual((await merchandiseIdentityMatches(db, '  Test@Example.COM ')).data, [{ id: 'one' }]);
  assert.deepEqual(calls, [{ name: 'crm_merchandise_identity_matches', args: { p_email: 'test@example.com' } }]);
  assert.deepEqual((await merchandiseIdentityMatches(db, '  ')).data, []);
  assert.equal(calls.length, 1);
  const ambiguous = { rpc: async () => ({ data: [{ id: 'one' }, { id: 'two' }], error: null }) };
  assert.equal((await merchandiseIdentityMatches(ambiguous, 'a@b.test')).data?.length, 2);
  const broken = { rpc: async () => ({ data: null, error: null }) };
  assert.ok((await merchandiseIdentityMatches(broken, 'a@b.test')).error);
});

test('identity migration returns at most two matching users and restricts public execution', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key, email text);
      insert into auth.users values
      ('11111111-1111-4111-8111-111111111111','Test@Example.com'),
      ('22222222-2222-4222-8222-222222222222',' test@example.com '),
      ('33333333-3333-4333-8333-333333333333','TEST@example.com'),
      ('44444444-4444-4444-8444-444444444444','other@example.com');
      grant usage on schema public to service_role;`);
    await pg.exec(readFileSync(new URL('../supabase/migrations/20261111235000_merchandise_identity_lookup.sql', import.meta.url), 'utf8'));
    const matches = await pg.query('select * from public.crm_merchandise_identity_matches($1)', ['test@example.com']);
    assert.equal(matches.rows.length, 2);
    assert.equal((await pg.query('select * from public.crm_merchandise_identity_matches($1)', ['missing@example.com'])).rows.length, 0);
    const permissions = await pg.query<any>(`select has_function_privilege('authenticated','public.crm_merchandise_identity_matches(text)','execute') as authenticated,
      has_function_privilege('anon','public.crm_merchandise_identity_matches(text)','execute') as anonymous,
      has_function_privilege('service_role','public.crm_merchandise_identity_matches(text)','execute') as service`);
    assert.deepEqual(permissions.rows[0], { authenticated: false, anonymous: false, service: true });
  } finally { await pg.close(); }
});
