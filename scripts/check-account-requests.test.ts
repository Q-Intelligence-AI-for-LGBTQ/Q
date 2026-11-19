import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountAuthHeaders, updateAccountUser, upsertAccountProfile } from '../src/services/accountRequests';

const config = { url: 'https://fixture.supabase.co', key: 'fixture-public-key', isConfigured: true };
const session = (id = 'account-a') => ({ data: { session: { access_token: `fixture-token-${id}`, user: { id } } }, error: null });
const client = { auth: { getSession: async () => session() } };

test('missing and mismatched sessions fail before a credential-bearing request', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; throw new Error('Unexpected request'); };
  await assert.rejects(updateAccountUser('account-a', { password: 'fixture password' }, { config, client: null, fetcher }), /unavailable/);
  await assert.rejects(updateAccountUser('account-a', { password: 'fixture password' }, { config, client: { auth: { getSession: async () => session('account-b') } }, fetcher }), /Account changed/);
  assert.equal(calls, 0);
});

test('updates capture input and the original token even if the SDK account changes before transport', async () => {
  let release!: (value: ReturnType<typeof session>) => void;
  const delayed = { auth: { getSession: () => new Promise<ReturnType<typeof session>>(resolve => { release = resolve; }) } };
  const attributes = { data: { name: 'Original name' } };
  const pending = updateAccountUser('account-a', attributes, { config, client: delayed, fetcher: async (url, init) => {
    assert.equal(url, 'https://fixture.supabase.co/auth/v1/user');
    assert.equal(init?.method, 'PUT');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-token-account-a');
    assert.equal(init?.body, JSON.stringify({ data: { name: 'Original name' } }));
    assert.equal(init?.redirect, 'error'); assert.equal(init?.credentials, 'omit');
    return Response.json({ id: 'account-a', user_metadata: { name: 'Original name' } });
  } });
  attributes.data.name = 'Changed while waiting';
  delayed.auth.getSession = async () => session('account-b');
  release(session());
  assert.equal((await pending).id, 'account-a');
});

test('cancellation interrupts a pending SDK session lookup without making a network request', async () => {
  const controller = new AbortController(); let calls = 0;
  const pending = updateAccountUser('account-a', { password: 'fixture password' }, {
    config, signal: controller.signal, client: { auth: { getSession: () => new Promise(() => {}) } },
    fetcher: async () => { calls++; throw new Error('Unexpected request'); }
  });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' }); assert.equal(calls, 0);
});

test('cancellation reaches transport and a late response is not accepted as success', async () => {
  const controller = new AbortController();
  const pending = updateAccountUser('account-a', { password: 'fixture password' }, { config, client, signal: controller.signal, fetcher: async (_url, init) => {
    controller.abort(); assert.equal(init?.signal?.aborted, true);
    return Response.json({ id: 'account-a' });
  } });
  await assert.rejects(pending, { name: 'AbortError' });
});

test('unexpected users, weak passwords and proxy errors cannot produce success or echo private content', async () => {
  await assert.rejects(updateAccountUser('account-a', {}, { config, client, fetcher: async () => Response.json({ id: 'account-b' }) }), /did not match/);
  await assert.rejects(updateAccountUser('account-a', { password: 'PRIVATE_PASSWORD' }, { config, client, fetcher: async () => Response.json({ error_code: 'weak_password', msg: 'PRIVATE_PASSWORD' }, { status: 422 }) }), /stronger password/);
  await assert.rejects(updateAccountUser('account-a', {}, { config, client, fetcher: async () => new Response('PRIVATE_PROXY_CONTENT', { status: 502 }) }), error => error instanceof Error && error.message === 'Your account could not be updated. Please try again.');
});

test('profile upsert remains owner-bound, captures its row and accepts an empty committed response', async () => {
  await assert.rejects(upsertAccountProfile('account-a', { id: 'account-b' }, { config, client }), /another account/);
  await upsertAccountProfile('account-a', { id: 'account-a', preferred_name: 'Fixture' }, { config, client, fetcher: async (url, init) => {
    assert.equal(url, 'https://fixture.supabase.co/rest/v1/profiles?on_conflict=id');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-token-account-a');
    assert.equal(new Headers(init?.headers).get('Prefer'), 'resolution=merge-duplicates,return=minimal');
    assert.deepEqual(JSON.parse(init?.body as string), { id: 'account-a', preferred_name: 'Fixture' });
    return new Response(null, { status: 204 });
  } });
});

test('configuration cannot forward account credentials to insecure or lookalike origins', async () => {
  for (const url of ['http://fixture.supabase.co', 'https://fixture.supabase.co.evil.test', 'https://fixture.supabase.co@evil.test', 'https://fixture.supabase.co/other']) {
    await assert.rejects(updateAccountUser('account-a', {}, { config: { ...config, url }, client, fetcher: async () => { throw new Error('Unexpected request'); } }), /configuration is invalid/);
  }
  assert.equal((await accountAuthHeaders('account-a', { client })).Authorization, 'Bearer fixture-token-account-a');
});
