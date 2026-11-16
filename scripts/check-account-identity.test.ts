import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { setTimeout as nextTask } from 'node:timers/promises';
import { observeAccountIdentity } from '../src/services/accountIdentity';

const user = (id: string, name = 'Cached name'): User => ({ id, aud: 'authenticated', email: `${id}@example.test`, app_metadata: {}, user_metadata: { name }, created_at: '2026-11-16T00:00:00Z' });
const session = (id: string): Session => ({ access_token: `fixture-token-${id}`, refresh_token: 'fixture-refresh', expires_in: 3600, token_type: 'bearer', user: user(id) });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function fixture() {
  const initial = deferred<{ data: { session: Session | null }; error: null }>();
  const identities = new Map<string, ReturnType<typeof deferred<{ data: { user: User }; error: null }>>>();
  let listener!: (event: AuthChangeEvent, session: Session | null) => void; let unsubscribed = false;
  const seenSessions: Array<string | null> = [], seenUsers: User[] = [], tokens: string[] = [];
  const client = { auth: {
    getSession: () => initial.promise,
    getUser: (jwt?: string) => { assert.ok(jwt); tokens.push(jwt); const response = deferred<{ data: { user: User }; error: null }>(); identities.set(jwt, response); return response.promise; },
    onAuthStateChange: (callback: typeof listener) => { listener = callback; return { data: { subscription: { unsubscribe: () => { unsubscribed = true; } } } }; }
  } };
  const observer = observeAccountIdentity(client as Parameters<typeof observeAccountIdentity>[0], value => seenSessions.push(value?.user.id ?? null), value => seenUsers.push(value));
  return { initial, identities, seenSessions, seenUsers, tokens, observer, emit: (value: Session | null) => listener(value ? 'SIGNED_IN' : 'SIGNED_OUT', value), get unsubscribed() { return unsubscribed; } };
}

test('startup obtains fresh display metadata with the explicit original JWT', async () => {
  const f = fixture();
  f.initial.resolve({ data: { session: session('account-a') }, error: null }); await nextTask(10);
  assert.deepEqual(f.tokens, ['fixture-token-account-a']);
  f.identities.get(f.tokens[0])!.resolve({ data: { user: user('account-a', 'Fresh server name') }, error: null }); await nextTask(0);
  assert.equal(f.seenUsers[0].user_metadata.name, 'Fresh server name');
  f.observer.unsubscribe();
});

test('a late initial session and identity reply cannot replace a newer account', async () => {
  const f = fixture();
  f.emit(session('account-a')); await nextTask(10);
  f.emit(session('account-b')); await nextTask(10);
  f.initial.resolve({ data: { session: session('account-a') }, error: null });
  f.identities.get('fixture-token-account-a')!.resolve({ data: { user: user('account-a') }, error: null });
  f.identities.get('fixture-token-account-b')!.resolve({ data: { user: user('account-b') }, error: null }); await nextTask(0);
  assert.deepEqual(f.seenSessions, ['account-a', 'account-b']);
  assert.deepEqual(f.seenUsers.map(value => value.id), ['account-b']);
  f.observer.unsubscribe();
});

test('a successful profile save supersedes an older identity read without changing sessions', async () => {
  const f = fixture(); f.emit(session('account-a')); await nextTask(10);
  assert.equal(f.observer.invalidate('account-b'), false);
  assert.equal(f.observer.invalidate('account-a'), true);
  f.identities.get('fixture-token-account-a')!.resolve({ data: { user: user('account-a', 'Old response') }, error: null }); await nextTask(0);
  assert.deepEqual(f.seenUsers, []); assert.deepEqual(f.seenSessions, ['account-a']);
  f.observer.unsubscribe();
});

test('sign-out and unmount discard pending replies and unsubscribe', async () => {
  const f = fixture(); f.emit(session('account-a')); await nextTask(10); f.emit(null);
  f.identities.get('fixture-token-account-a')!.resolve({ data: { user: user('account-a') }, error: null }); await nextTask(0);
  assert.deepEqual(f.seenUsers, []); assert.deepEqual(f.seenSessions, ['account-a', null]);
  f.observer.unsubscribe(); assert.equal(f.unsubscribed, true);
  f.emit(session('account-b')); await nextTask(0); assert.deepEqual(f.seenSessions, ['account-a', null]);
  assert.equal(f.observer.invalidate('account-a'), false);
});

test('mismatched identity responses do not update the current display user', async () => {
  const f = fixture(); f.emit(session('account-a')); await nextTask(10);
  f.identities.get('fixture-token-account-a')!.resolve({ data: { user: user('account-b') }, error: null }); await nextTask(0);
  assert.deepEqual(f.seenUsers, []); assert.deepEqual(f.seenSessions, ['account-a']);
  f.observer.unsubscribe();
});
