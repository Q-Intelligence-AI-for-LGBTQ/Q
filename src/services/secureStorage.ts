// Passphrases and derived keys stay in memory. Records are authenticated against
// their key and revision; a wrong passphrase must never reset existing data.
const DATABASE = 'q-secure-storage-v1';
const STORE = 'records';
const ITERATIONS = 310_000;
const MAX_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
type Envelope = { version: 1 | 2; salt: number[]; iv: number[]; ciphertext: number[]; revision?: number };
export type SecureRecord<T> = { value: T; revision: number };

export class SecureStorageConflictError extends Error {
  constructor() { super('This record changed in another tab. Reload it before saving.'); this.name = 'SecureStorageConflictError'; }
}

function validateKey(recordKey: string) {
  if (typeof recordKey !== 'string' || !recordKey || recordKey.length > 512) throw new Error('Invalid encrypted record key.');
}
function validateRevision(revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid encrypted record revision.');
}
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) { reject(new Error('Encrypted storage requires a secure browser with IndexedDB and WebCrypto.')); return; }
    let settled = false;
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const db = request.result;
      if (settled) { db.close(); return; }
      settled = true;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => { settled = true; reject(request.error || new Error('Encrypted storage could not be opened.')); };
    request.onblocked = () => { settled = true; reject(new Error('Close other Q tabs and retry opening encrypted storage.')); };
  });
}

// A successful request is not a committed transaction. In particular, a later
// abort/quota failure must reject the save rather than acknowledge persistence.
async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore, done: (value: T) => void, fail: (error: unknown) => void) => void): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      let value: T, finished = false, failure: unknown;
      tx.oncomplete = () => finished ? resolve(value) : reject(new Error('Encrypted storage transaction returned no result.'));
      tx.onabort = () => reject(failure || tx.error || new Error('Encrypted storage transaction was aborted.'));
      tx.onerror = () => { failure ??= tx.error; };
      const fail = (error: unknown) => { failure = error; try { tx.abort(); } catch { reject(error); } };
      try { operation(tx.objectStore(STORE), result => { value = result; finished = true; }, fail); } catch (error) { fail(error); }
    });
  } finally { db.close(); }
}

async function readEnvelope(recordKey: string): Promise<unknown> {
  return transaction('readonly', (store, done) => {
    const request = store.get(recordKey);
    request.onsuccess = () => done(request.result ?? null);
  });
}
function envelope(value: unknown): Envelope {
  const item = value as Envelope;
  const bytes = (v: unknown, minimum: number, maximum = minimum): v is number[] => Array.isArray(v) && v.length >= minimum && v.length <= maximum && v.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
  if (!item || typeof item !== 'object' || ![1, 2].includes(item.version) || !bytes(item.salt, 16) || !bytes(item.iv, 12) || !bytes(item.ciphertext, 16, MAX_BYTES + 16) || (item.version === 2 && (!Number.isSafeInteger(item.revision) || item.revision! < 1))) {
    throw new Error('The encrypted record is damaged or unsupported. Keep a recovery copy before making changes.');
  }
  return item;
}
async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, usage: KeyUsage[]): Promise<CryptoKey> {
  if (typeof passphrase !== 'string' || passphrase.length < 12) throw new Error('Use a passphrase of at least 12 characters.');
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, usage);
}
const aad = (recordKey: string, revision: number) => encoder.encode(JSON.stringify(['q-secure-storage-v2', recordKey, revision]));
async function decrypt<T>(recordKey: string, item: Envelope, passphrase: string): Promise<T> {
  const key = await deriveKey(passphrase, new Uint8Array(item.salt), ['decrypt']);
  try {
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(item.iv), ...(item.version === 2 ? { additionalData: aad(recordKey, item.revision!) } : {}) }, key, new Uint8Array(item.ciphertext));
    return JSON.parse(decoder.decode(plaintext)) as T;
  } catch { throw new Error('Unable to unlock this record. Check the passphrase or restore a recovery copy.'); }
}

export async function readSecureRecord<T>(recordKey: string, passphrase: string): Promise<SecureRecord<T> | null> {
  validateKey(recordKey);
  const raw = await readEnvelope(recordKey);
  if (raw === null) return null;
  const item = envelope(raw);
  return { value: await decrypt<T>(recordKey, item, passphrase), revision: item.version === 2 ? item.revision! : 0 };
}
export async function hasSecureRecord(recordKey: string): Promise<boolean> {
  validateKey(recordKey);
  return (await readEnvelope(recordKey)) !== null;
}
export async function getSecureRecord<T>(recordKey: string, passphrase: string): Promise<T | null> {
  return (await readSecureRecord<T>(recordKey, passphrase))?.value ?? null;
}

// Revision 0 creates a record or migrates an authenticated legacy v1 record.
// Every edit must use the revision returned by readSecureRecord. Encryption
// happens before opening the write transaction, then compare-and-swap is atomic.
export async function setSecureRecord<T>(recordKey: string, value: T, passphrase: string, expectedRevision = 0): Promise<number> {
  validateKey(recordKey); validateRevision(expectedRevision);
  const serialized = JSON.stringify(value);
  if (typeof serialized !== 'string' || encoder.encode(serialized).byteLength > MAX_BYTES) throw new Error('Encrypted records must contain JSON data up to 2 MB.');
  const observed = await readEnvelope(recordKey);
  const previous = observed === null ? null : envelope(observed);
  if ((previous?.revision ?? 0) !== expectedRevision) throw new SecureStorageConflictError();
  if (previous) await decrypt(recordKey, previous, passphrase);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const revision = expectedRevision + 1;
  const key = await deriveKey(passphrase, salt, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(recordKey, revision) }, key, encoder.encode(serialized));
  const next: Envelope = { version: 2, revision, salt: Array.from(salt), iv: Array.from(iv), ciphertext: Array.from(new Uint8Array(ciphertext)) };
  return transaction('readwrite', (store, done, fail) => {
    const read = store.get(recordKey);
    read.onsuccess = () => {
      try {
        if (JSON.stringify(read.result ?? null) !== JSON.stringify(observed)) throw new SecureStorageConflictError();
        const write = store.put(next, recordKey);
        write.onsuccess = () => done(revision);
      } catch (error) { fail(error); }
    };
  });
}

export async function deleteSecureRecord(recordKey: string, expectedRevision: number): Promise<void> {
  validateKey(recordKey); validateRevision(expectedRevision);
  return transaction('readwrite', (store, done, fail) => {
    const read = store.get(recordKey);
    read.onsuccess = () => {
      try {
        const current = read.result === undefined ? null : envelope(read.result);
        if ((current?.revision ?? 0) !== expectedRevision) throw new SecureStorageConflictError();
        const request = store.delete(recordKey);
        request.onsuccess = () => done(undefined);
      } catch (error) { fail(error); }
    };
  });
}
