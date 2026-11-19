import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('legacy admin checks reject editable metadata, follow canonical role revocation and deny public callers', async () => {
  const db = new PGlite();
  const member = '11111111-1111-4111-8111-111111111111';
  const staff = '22222222-2222-4222-8222-222222222222';
  const admin = '33333333-3333-4333-8333-333333333333';
  const newcomer = '44444444-4444-4444-8444-444444444444';
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls; create role supabase_auth_admin;
      create schema auth; create schema extensions;
      create table auth.users(id uuid primary key, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}');
      create table public.profiles(id uuid primary key references auth.users(id), role text not null default 'user', staff_permissions text[] not null default '{}', org_id text, preferred_name text);
      grant usage on schema auth, public to service_role;
      grant select on auth.users, public.profiles to service_role;
      grant select, insert, update on public.profiles to authenticated;
      grant usage on schema auth to supabase_auth_admin;
      grant insert on auth.users to supabase_auth_admin;
      insert into auth.users values ('${member}', '{}', '{"isAdmin":true}'), ('${staff}', '{"isAdmin":true}', '{}'), ('${admin}', '{}', '{}');
      insert into auth.users(id) values ('${newcomer}');
      insert into public.profiles(id,role) values ('${member}', 'user'), ('${staff}', 'staff'), ('${admin}', 'partner_admin');
      -- PGlite does not bundle pgvector. This placeholder verifies only the
      -- ALTER target/config/grant preservation; real-vector migration creation
      -- and lint run against local Supabase in CI, not against this stub.
      create domain extensions.vector as real[];
      create function public.match_vetted_knowledge(extensions.vector,double precision,integer) returns integer language sql stable as 'select 7';
      grant execute on function public.match_vetted_knowledge(extensions.vector,double precision,integer) to anon, authenticated, service_role;
    `);
    const profileBaseline = await readFile('supabase/migrations/20260801000002_rbac_audit_and_trusted_access.sql', 'utf8');
    const triggerStart = profileBaseline.indexOf('create or replace function public.handle_new_user_profile()');
    const triggerEnd = profileBaseline.indexOf('alter table public.profiles enable row level security;');
    assert.ok(triggerStart >= 0 && triggerEnd > triggerStart);
    await db.exec(profileBaseline.slice(triggerStart, triggerEnd));
    await db.exec(await readFile('supabase/migrations/20261001094510_protect_profile_access_fields.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/20260802000006_admin_access.sql', 'utf8'));
    const before = await db.query<{ elevated: boolean }>('select public.is_admin_user($1::uuid) as elevated', [member]);
    assert.equal(before.rows[0].elevated, true, 'The fixture reproduces the obsolete editable-metadata behavior.');
    const vectorBefore = await db.query<{ grants: string }>("select proacl::text as grants from pg_proc where oid='public.match_vetted_knowledge(extensions.vector,double precision,integer)'::regprocedure");
    await db.exec(await readFile('supabase/migrations/20261117115748_harden_legacy_admin_and_knowledge_search.sql', 'utf8'));
    await db.exec('set role service_role');
    const roles = await db.query<{ member: boolean; staff: boolean; admin: boolean }>('select public.is_admin_user($1::uuid) as member, public.is_admin_user($2::uuid) as staff, public.is_admin_user($3::uuid) as admin', [member, staff, admin]);
    assert.deepEqual(roles.rows[0], { member: false, staff: false, admin: true });
    await db.exec('reset role');
    await db.query("update public.profiles set role='staff' where id=$1", [admin]);
    await db.exec('set role service_role');
    assert.equal((await db.query<{ elevated: boolean }>('select public.is_admin_user($1::uuid) as elevated', [admin])).rows[0].elevated, false);
    await db.exec('reset role');
    for (const role of ['anon', 'authenticated']) {
      assert.equal((await db.query<{ allowed: boolean }>("select has_function_privilege($1, 'public.is_admin_user(uuid)', 'execute') as allowed", [role])).rows[0].allowed, false);
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query('select public.is_admin_user($1::uuid)', [member]), /permission denied for function is_admin_user/);
      await db.exec('reset role');
    }
    // The canonical role is protected by the existing deployed trigger, even
    // though self-service profile columns have table-level write grants.
    await db.exec('set role authenticated');
    await assert.rejects(db.query("update public.profiles set role='partner_admin' where id=$1", [member]), /Account access fields can only be managed/);
    await assert.rejects(db.query("insert into public.profiles(id,role) values($1,'partner_admin')", [newcomer]), /Account access fields can only be managed/);
    await db.query('insert into public.profiles(id) values($1)', [newcomer]);
    await db.query("update public.profiles set preferred_name='Fixture member' where id=$1", [member]);
    await db.exec('reset role');
    for (const role of ['anon', 'authenticated']) {
      assert.equal((await db.query<{ allowed: boolean }>("select has_function_privilege($1, 'public.handle_new_user_profile()', 'execute') as allowed", [role])).rows[0].allowed, false);
    }
    // GoTrue's database role still creates a default profile through the
    // existing SECURITY DEFINER trigger, without any client RPC grant.
    const signup = '55555555-5555-4555-8555-555555555555';
    await db.exec('set role supabase_auth_admin');
    await db.query('insert into auth.users(id) values($1)', [signup]);
    await db.exec('reset role');
    assert.equal((await db.query<{ role: string }>('select role from public.profiles where id=$1', [signup])).rows[0].role, 'user');
    const configs = await db.query<{ name: string; fixed: string[]; definer: boolean }>("select proname as name, proconfig as fixed, prosecdef as definer from pg_proc where oid in ('public.is_admin_user(uuid)'::regprocedure,'public.match_vetted_knowledge(extensions.vector,double precision,integer)'::regprocedure)");
    assert.equal(configs.rows.length, 2);
    for (const row of configs.rows) { assert.ok(row.fixed.includes('search_path=""')); assert.equal(row.definer, false); }
    const vectorAfter = await db.query<{ grants: string }>("select proacl::text as grants from pg_proc where oid='public.match_vetted_knowledge(extensions.vector,double precision,integer)'::regprocedure");
    assert.equal(vectorAfter.rows[0].grants, vectorBefore.rows[0].grants);
  } finally { await db.close(); }
});
