import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { AccountVault, isAccountPrivateKey, PlaintextMigrationConflictError } from '../src/services/accountVault';
import { readSecureRecord, setSecureRecord, SecureStorageConflictError } from '../src/services/secureStorage';

const passphrase = 'Fixture passphrase for account A';
const journalA = 'q_journal_entries_v1:account-a';
const moodA = 'q_daily_mood_logs_v1:account-a';
const journalB = 'q_journal_entries_v1:account-b';
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
function sourceStorage(records: Record<string, string>) {
  return { get length() { return Object.keys(records).length; }, key: (index: number) => Object.keys(records)[index] ?? null, getItem: (key: string) => records[key] ?? null };
}

test('vault creation is explicit and wrong-passphrase unlock never recreates existing data', async () => {
  await assert.rejects(AccountVault.open('account-a', passphrase, 'unlock'), /No encrypted vault/);
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  await vault.setItem(journalA, JSON.stringify(['Private A']));
  await assert.rejects(AccountVault.open('account-a', 'incorrect passphrase', 'unlock'), /Unable to unlock/);
  await assert.rejects(AccountVault.open('account-a', passphrase, 'create'), /already exists/);
  vault.lock();
  const reopened = await AccountVault.open('account-a', passphrase, 'unlock');
  assert.equal(reopened.getItem(journalA), JSON.stringify(['Private A']));
});

test('one account cannot read or write another account or an unscoped record', async () => {
  const a = await AccountVault.open('account-a', passphrase, 'create');
  const b = await AccountVault.open('account-b', passphrase, 'create');
  await a.setItem(journalA, '[]');
  assert.throws(() => b.getItem(journalA), /does not belong/);
  await assert.rejects(a.setItem(journalB, '[]'), /does not belong/);
  await assert.rejects(a.setItem('q_journal_entries_v1', '[]'), /does not belong/);
  assert.equal(isAccountPrivateKey('q-crm-draft-v1:account-a:mail:compose', 'account-a'), true);
  assert.equal(isAccountPrivateKey('q-crm-draft-v1:account-b:mail', 'account-a'), false);
  assert.equal(isAccountPrivateKey('q_journal_entries_v1:', ''), false);
});

test('serialized writes preserve independent changes and exports cannot mutate the cache', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  await Promise.all([vault.setItem(journalA, '["Journal"]'), vault.setItem(moodA, '["Mood"]')]);
  const exported = vault.exportPlaintext();
  exported[journalA] = '["Tampered export"]';
  assert.equal(vault.getItem(journalA), '["Journal"]');
  const reopened = await AccountVault.open('account-a', passphrase, 'unlock');
  assert.equal(reopened.getItem(journalA), '["Journal"]');
  assert.equal(reopened.getItem(moodA), '["Mood"]');
  await vault.removeItem(moodA);
  assert.equal(vault.getItem(moodA), null);
});

test('stale tabs cannot retry edits over a newer committed vault', async () => {
  const a = await AccountVault.open('account-a', passphrase, 'create');
  const b = await AccountVault.open('account-a', passphrase, 'unlock');
  await a.setItem(journalA, '["Newer"]');
  await assert.rejects(b.setItem(moodA, '[]'), SecureStorageConflictError);
  await assert.rejects(b.setItem(journalA, '["Overwrite"]'), SecureStorageConflictError);
  assert.equal(b.getItem(journalA), null);
  const current = await AccountVault.open('account-a', passphrase, 'unlock');
  assert.equal(current.getItem(journalA), '["Newer"]');
});

test('lock blocks queued writes and permanently revokes the handle', async () => {
  const a = await AccountVault.open('account-a', passphrase, 'create');
  const queued = a.setItem(journalA, '["Not committed"]');
  a.lock();
  await assert.rejects(queued, /Unlock this account vault/);
  assert.throws(() => a.getItem(journalA), /Unlock this account vault/);
  assert.throws(() => a.exportPlaintext(), /Unlock this account vault/);
  const b = await AccountVault.open('account-b', passphrase, 'create');
  await b.setItem(journalB, '["Only B"]');
  const reopened = await AccountVault.open('account-a', passphrase, 'unlock');
  assert.equal(reopened.getItem(journalA), null);
});

test('quota failures do not update cache and allow a later successful retry', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  await vault.setItem(journalA, '["Original"]');
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = () => { throw new DOMException('Fixture quota', 'QuotaExceededError'); };
  try { await assert.rejects(vault.setItem(journalA, '["Not saved"]'), { name: 'QuotaExceededError' }); }
  finally { IDBObjectStore.prototype.put = put; }
  assert.equal(vault.getItem(journalA), '["Original"]');
  await vault.setItem(journalA, '["Retried"]');
  assert.equal(vault.getItem(journalA), '["Retried"]');
});

test('migration verifies only owner-scoped copies and retains all source records', async () => {
  const records = { [journalA]: '["Private A"]', [journalB]: '["Private B"]', q_journal_entries_v1: '["Unknown legacy owner"]', theme: 'dark' };
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  const result = await vault.copyPlaintext(sourceStorage(records));
  assert.deepEqual(result, { copied: [journalA], retained: [] });
  assert.equal(vault.getItem(journalA), records[journalA]);
  assert.equal(Object.keys(records).length, 4);
  const persisted = await readSecureRecord<any>('q-account-vault-v1:account-a', passphrase);
  assert.deepEqual(persisted?.value.values, { [journalA]: records[journalA] });
});

test('migration preserves differing or malformed sources rather than replacing either copy', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  await vault.setItem(journalA, '["Encrypted"]');
  const records = { [journalA]: '["Different plaintext"]' };
  await assert.rejects(vault.copyPlaintext(sourceStorage(records)), /copies differ/);
  assert.equal(vault.getItem(journalA), '["Encrypted"]');
  assert.equal(records[journalA], '["Different plaintext"]');
  await assert.rejects(vault.copyPlaintext(sourceStorage({ [moodA]: 'PRIVATE_CORRUPT_SOURCE not JSON' })), error => error instanceof SyntaxError && !error.message.includes('PRIVATE_CORRUPT_SOURCE'));
  assert.equal(vault.getItem(moodA), null);
});

test('a local edit queued before migration cannot be overwritten by the migration copy', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  const editing = vault.setItem(journalA, '["User edit"]');
  const migrating = vault.copyPlaintext(sourceStorage({ [journalA]: '["Older plaintext"]' }));
  await editing;
  await assert.rejects(migrating, /changed while migration was queued/);
  assert.equal(vault.getItem(journalA), '["User edit"]');
});

test('sources changed during copy are retained for recovery and not marked migrated', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  let reads = 0;
  const source = { length: 1, key: () => journalA, getItem: () => ++reads === 1 ? '["Captured"]' : '["Concurrent edit"]' };
  assert.deepEqual(await vault.copyPlaintext(source), { copied: [], retained: [journalA] });
  assert.equal(vault.getItem(journalA), '["Captured"]');
});

test('an encrypted snapshot with a mismatched owner or unscoped values fails closed', async () => {
  await setSecureRecord('q-account-vault-v1:account-a', { format: 1, owner: 'account-b', values: {} }, passphrase);
  await assert.rejects(AccountVault.open('account-a', passphrase, 'unlock'), /different account/);
  await setSecureRecord('q-account-vault-v1:account-c', { format: 1, owner: 'account-c', values: { q_journal_entries_v1: '[]' } }, passphrase);
  await assert.rejects(AccountVault.open('account-c', passphrase, 'unlock'), /invalid record/);
});

test('one-time migration commits data and markers together and never resurrects deleted encrypted records', async () => {
  const records: Record<string, string> = { [journalA]: '["Original"]', [journalB]: '["Other account"]', q_journal_entries_v1: '["Unknown owner"]' };
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  await vault.migratePlaintextOnce(sourceStorage(records), [journalA, moodA]);
  await vault.removeItem(journalA);
  vault.lock();
  const reopened = await AccountVault.open('account-a', passphrase, 'unlock');
  await reopened.migratePlaintextOnce(sourceStorage(records), [journalA, moodA]);
  assert.equal(reopened.getItem(journalA), null);
  assert.equal(reopened.getItem(moodA), null);
  assert.equal(records[journalA], '["Original"]');
  records[moodA] = '["Late legacy write"]';
  await assert.rejects(reopened.migratePlaintextOnce(sourceStorage(records), [moodA]), PlaintextMigrationConflictError);
  assert.equal(reopened.getItem(moodA), null);
  await assert.rejects(reopened.migratePlaintextOnce(sourceStorage(records), [journalB]), /does not belong/);
});

test('migration quota failure leaves no marker and a successful retry retains the original source', async () => {
  const records = { [journalA]: '["Original"]' };
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = () => { throw new DOMException('Fixture quota', 'QuotaExceededError'); };
  try { await assert.rejects(vault.migratePlaintextOnce(sourceStorage(records), [journalA]), { name: 'QuotaExceededError' }); }
  finally { IDBObjectStore.prototype.put = put; }
  assert.equal(vault.getItem('q_vault_migrations_v1:account-a'), null);
  assert.equal(vault.getItem(journalA), null);
  await vault.migratePlaintextOnce(sourceStorage(records), [journalA]);
  assert.equal(vault.getItem(journalA), records[journalA]);
  records[journalA] = '["Changed source"]';
  await assert.rejects(vault.migratePlaintextOnce(sourceStorage(records), [journalA]), PlaintextMigrationConflictError);
  assert.equal(vault.getItem(journalA), '["Original"]');
});

test('a source edit during migration remains a conflict on subsequent unlocks', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  let reads = 0;
  const source = { length: 1, key: () => journalA, getItem: () => ++reads === 1 ? '["Captured"]' : '["Concurrent edit"]' };
  await assert.rejects(vault.migratePlaintextOnce(source, [journalA]), PlaintextMigrationConflictError);
  const reopened = await AccountVault.open('account-a', passphrase, 'unlock');
  await assert.rejects(reopened.migratePlaintextOnce(source, [journalA]), PlaintextMigrationConflictError);
  assert.equal(reopened.getItem(journalA), '["Captured"]');
});

async function captureConflict(vault: AccountVault, records: Record<string, string>, keys = [journalA, moodA]) {
  try { await vault.migratePlaintextOnce(sourceStorage(records), keys); }
  catch (error) { if (error instanceof PlaintextMigrationConflictError) return error; throw error; }
  throw new Error('Expected a migration conflict.');
}

test('explicit recovery keeps encrypted conflicts, migrates other categories and preserves both originals across reload', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  await vault.setItem(journalA, '["Encrypted journal"]');
  const records = { [journalA]: '["Older conflicting journal"]', [moodA]: '["Uncontested mood"]', [journalB]: '["Other owner"]' };
  const conflict = await captureConflict(vault, records);
  assert.deepEqual(conflict.sources, { [journalA]: records[journalA] });
  assert.throws(() => { (conflict.sources as Record<string, string>)[journalA] = '[]'; });
  await vault.keepEncryptedCopies(sourceStorage(records), conflict);
  await vault.migratePlaintextOnce(sourceStorage(records), [journalA, moodA]);
  vault.lock();
  const reopened = await AccountVault.open('account-a', passphrase, 'unlock');
  await reopened.migratePlaintextOnce(sourceStorage(records), [journalA, moodA]);
  assert.equal(reopened.getItem(journalA), '["Encrypted journal"]');
  assert.equal(reopened.getItem(moodA), records[moodA]);
  assert.equal(records[journalA], '["Older conflicting journal"]');
  assert.equal(records[journalB], '["Other owner"]');
});

test('recovery rejects changed sources and wrong owners; quota failure remains retryable', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  await vault.setItem(journalA, '["Encrypted"]');
  const records = { [journalA]: '["Older"]' };
  const conflict = await captureConflict(vault, records);
  const other = await AccountVault.open('account-b', passphrase, 'create');
  await assert.rejects(other.keepEncryptedCopies(sourceStorage(records), conflict), /another account/);
  records[journalA] = '["Changed after export"]';
  await assert.rejects(vault.keepEncryptedCopies(sourceStorage(records), conflict), PlaintextMigrationConflictError);
  assert.equal(vault.getItem('q_vault_migrations_v1:account-a'), null);
  const current = await captureConflict(vault, records);
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = () => { throw new DOMException('Fixture quota', 'QuotaExceededError'); };
  try { await assert.rejects(vault.keepEncryptedCopies(sourceStorage(records), current), { name: 'QuotaExceededError' }); }
  finally { IDBObjectStore.prototype.put = put; }
  assert.equal(vault.getItem('q_vault_migrations_v1:account-a'), null);
  await vault.keepEncryptedCopies(sourceStorage(records), current);
  assert.equal(vault.getItem(journalA), '["Encrypted"]');
});

test('malformed legacy text is available for recovery and never imported; stale-tab recovery cannot overwrite a newer vault', async () => {
  const vault = await AccountVault.open('account-a', passphrase, 'create');
  const records = { [journalA]: 'PRIVATE_MALFORMED_SOURCE' };
  const conflict = await captureConflict(vault, records);
  assert.equal(conflict.sources[journalA], records[journalA]);
  assert.ok(!conflict.message.includes(records[journalA]));
  const newer = await AccountVault.open('account-a', passphrase, 'unlock');
  await newer.setItem(journalA, '["Newer tab edit"]');
  await assert.rejects(vault.keepEncryptedCopies(sourceStorage(records), conflict), SecureStorageConflictError);
  const current = await captureConflict(newer, records);
  await newer.keepEncryptedCopies(sourceStorage(records), current);
  await newer.migratePlaintextOnce(sourceStorage(records), [journalA, moodA]);
  assert.equal(newer.getItem(journalA), '["Newer tab edit"]');
  assert.equal(records[journalA], 'PRIVATE_MALFORMED_SOURCE');
});
