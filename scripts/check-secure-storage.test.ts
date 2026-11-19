import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { deleteSecureRecord, getSecureRecord, readSecureRecord, setSecureRecord, SecureStorageConflictError } from '../src/services/secureStorage';

const passphrase = 'test passphrase never persisted';
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

async function raw(key: string, value?: unknown): Promise<any> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('q-secure-storage-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('records');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('records', value === undefined ? 'readonly' : 'readwrite');
      const request = value === undefined ? tx.objectStore('records').get(key) : tx.objectStore('records').put(value, key);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

test('authenticated round-trip, revisions and randomized ciphertext persist no plaintext or keys', async () => {
  assert.equal(await getSecureRecord('journal:a', passphrase), null);
  assert.equal(await setSecureRecord('journal:a', { text: 'Private journal fixture' }, passphrase), 1);
  const first = await raw('journal:a');
  assert.equal(first.version, 2);
  assert.deepEqual(await readSecureRecord('journal:a', passphrase), { value: { text: 'Private journal fixture' }, revision: 1 });
  const persisted = JSON.stringify(first);
  assert(!persisted.includes('Private journal fixture'));
  assert(!persisted.includes(passphrase));
  assert.deepEqual(Object.keys(first).sort(), ['ciphertext','iv','revision','salt','version']);
  assert.equal(await setSecureRecord('journal:a', { text: 'Private journal fixture' }, passphrase, 1), 2);
  const second = await raw('journal:a');
  assert.notDeepEqual(second.salt, first.salt);
  assert.notDeepEqual(second.iv, first.iv);
  assert.notDeepEqual(second.ciphertext, first.ciphertext);
});

test('wrong passphrase and damaged authentication never replace existing records', async () => {
  await setSecureRecord('journal:a', { text: 'Retain me' }, passphrase);
  const original = await raw('journal:a');
  await assert.rejects(getSecureRecord('journal:a', 'incorrect passphrase'), /Unable to unlock/);
  await assert.rejects(setSecureRecord('journal:a', { text: 'Reset' }, 'incorrect passphrase', 1), /Unable to unlock/);
  assert.deepEqual(await raw('journal:a'), original);
  await raw('journal:a', { ...original, ciphertext: [original.ciphertext[0] ^ 1, ...original.ciphertext.slice(1)] });
  await assert.rejects(getSecureRecord('journal:a', passphrase), /Unable to unlock/);
});

test('record substitution and revision tampering fail authentication', async () => {
  await setSecureRecord('journal:a', ['Private A'], passphrase);
  const original = await raw('journal:a');
  await raw('journal:b', original);
  await assert.rejects(getSecureRecord('journal:b', passphrase), /Unable to unlock/);
  await raw('journal:a', { ...original, revision: 2 });
  await assert.rejects(getSecureRecord('journal:a', passphrase), /Unable to unlock/);
});

test('two concurrent edits have one winner; stale saves and deletes retain that winner', async () => {
  await setSecureRecord('journal:a', 'initial', passphrase);
  const results = await Promise.allSettled([
    setSecureRecord('journal:a', 'first tab', passphrase, 1),
    setSecureRecord('journal:a', 'second tab', passphrase, 1)
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
  assert.ok(rejected.reason instanceof SecureStorageConflictError);
  const winner = await readSecureRecord('journal:a', passphrase);
  assert.equal(winner?.revision, 2);
  await assert.rejects(setSecureRecord('journal:a', 'stale', passphrase, 1), SecureStorageConflictError);
  await assert.rejects(deleteSecureRecord('journal:a', 1), SecureStorageConflictError);
  assert.deepEqual(await readSecureRecord('journal:a', passphrase), winner);
  await deleteSecureRecord('journal:a', 2);
  assert.equal(await getSecureRecord('journal:a', passphrase), null);
});

test('a transaction aborted after put success rejects instead of claiming the data was saved', async () => {
  await setSecureRecord('journal:a', 'original', passphrase);
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function(value: any, key?: IDBValidKey) {
    const request = original.call(this, value, key!);
    request.addEventListener('success', () => this.transaction.abort(), { once: true });
    return request;
  };
  try { await assert.rejects(setSecureRecord('journal:a', 'lost write', passphrase, 1), /aborted/); }
  finally { IDBObjectStore.prototype.put = original; }
  assert.equal(await getSecureRecord('journal:a', passphrase), 'original');
});

test('quota errors reject and preserve the previously committed record', async () => {
  await setSecureRecord('journal:a', 'original', passphrase);
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = () => { throw new DOMException('Test quota exhausted', 'QuotaExceededError'); };
  try { await assert.rejects(setSecureRecord('journal:a', 'not saved', passphrase, 1), { name: 'QuotaExceededError' }); }
  finally { IDBObjectStore.prototype.put = original; }
  assert.equal(await getSecureRecord('journal:a', passphrase), 'original');
});

test('aborted deletion reports failure and keeps the record', async () => {
  await setSecureRecord('journal:a', 'original', passphrase);
  const original = IDBObjectStore.prototype.delete;
  IDBObjectStore.prototype.delete = function(key: IDBValidKey | IDBKeyRange) {
    const request = original.call(this, key);
    request.addEventListener('success', () => this.transaction.abort(), { once: true });
    return request;
  };
  try { await assert.rejects(deleteSecureRecord('journal:a', 1), /aborted/); }
  finally { IDBObjectStore.prototype.delete = original; }
  assert.equal(await getSecureRecord('journal:a', passphrase), 'original');
});

test('legacy v1 ciphertext is authenticated before migration and becomes bound to its key', async () => {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:310_000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify({text:'Legacy fixture'})));
  const legacy = {version:1,salt:Array.from(salt),iv:Array.from(iv),ciphertext:Array.from(new Uint8Array(ciphertext))};
  await raw('legacy:a',legacy);
  await assert.rejects(setSecureRecord('legacy:a', {}, 'incorrect passphrase'), /Unable to unlock/);
  assert.deepEqual(await raw('legacy:a'), legacy);
  const record = await readSecureRecord<{text:string}>('legacy:a',passphrase);
  assert.equal(record?.revision,0);
  assert.equal(await setSecureRecord('legacy:a',record!.value,passphrase,0),1);
  assert.equal((await raw('legacy:a')).version,2);
  assert.deepEqual(await getSecureRecord('legacy:a',passphrase),record?.value);
  await raw('legacy:b',await raw('legacy:a'));
  await assert.rejects(getSecureRecord('legacy:b',passphrase),/Unable to unlock/);
});

test('malformed envelopes and invalid inputs fail closed', async () => {
  for (const value of [{version:99},{version:2,salt:[],iv:[],ciphertext:[]},{version:2,salt:Array(16).fill(0),iv:Array(12).fill(0),ciphertext:Array(16).fill(256),revision:1}]) {
    await raw('broken',value);
    await assert.rejects(getSecureRecord('broken',passphrase),/damaged or unsupported/);
    await assert.rejects(setSecureRecord('broken',{},passphrase),/damaged or unsupported/);
    assert.deepEqual(await raw('broken'),value);
  }
  await assert.rejects(setSecureRecord('',{},passphrase),/Invalid encrypted record key/);
  await assert.rejects(setSecureRecord('key',undefined,passphrase),/JSON data/);
  await assert.rejects(setSecureRecord('key','💜'.repeat(600_000),passphrase),/2 MB/);
  await assert.rejects(setSecureRecord('key',{},'short'),/12 characters/);
  await assert.rejects(setSecureRecord('key',{},passphrase,-1),/revision/);
});

test('successful and failed operations release database connections for browser cleanup', { timeout: 3000 }, async () => {
  await setSecureRecord('journal:a', 'original', passphrase);
  await getSecureRecord('journal:a', passphrase);
  await assert.rejects(getSecureRecord('journal:a', 'incorrect passphrase'), /Unable to unlock/);
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('q-secure-storage-v1');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('An encrypted-storage connection was leaked.'));
  });
});
