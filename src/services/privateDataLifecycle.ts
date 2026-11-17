import { isAccountPrivateKey, privateAccountKeys } from './accountVault';
import { modifyPrivateItems } from './privatePersistence';

type BrowserStore = Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem'>;
export type ClearPrivateDataResult = { retainedPlaintext: number; cleanupUnavailable: boolean };

// Erasure commits before any source is removed. Matching plaintext is cleaned
// only for this owner; changed sources and other accounts remain untouched.
export async function clearAccountPrivateData(owner: string, stores?: readonly BrowserStore[]): Promise<ClearPrivateDataResult> {
  const knownKeys = privateAccountKeys(owner);
  const marker = `q_vault_migrations_v1:${owner}`;
  const result: ClearPrivateDataResult = { retainedPlaintext: 0, cleanupUnavailable: false };
  const captured: Array<{ store: BrowserStore; key: string; text: string }> = [];
  const sources: BrowserStore[] = stores ? [...stores] : [];
  if (!stores) {
    for (const name of ['localStorage', 'sessionStorage'] as const) {
      try { sources.push(window[name]); } catch { result.cleanupUnavailable = true; }
    }
  }
  for (const store of sources) {
    try {
      for (let index = 0; index < store.length; index++) {
        const key = store.key(index);
        if (!key || key === marker || !isAccountPrivateKey(key, owner)) continue;
        const text = store.getItem(key);
        if (text !== null) captured.push({ store, key, text });
      }
    } catch { result.cleanupUnavailable = true; }
  }
  await modifyPrivateItems(marker, current => {
    const migrated = JSON.parse(current[marker] ?? '{}');
    if (!migrated || typeof migrated !== 'object' || Array.isArray(migrated) || !Object.entries(migrated).every(([key, stamp]) => key !== marker && isAccountPrivateKey(key, owner) && (stamp === null || typeof stamp === 'string' && /^[0-9a-f]{64}$/.test(stamp)))) throw new Error('Migration history needs recovery before clearing private records.');
    const completed = { ...migrated } as Record<string, string | null>;
    const changes: Record<string, string | null> = {};
    for (const key of [...knownKeys, ...Object.keys(current), ...captured.map(item => item.key)]) {
      if (key === marker) continue;
      changes[key] = null;
      if (!Object.hasOwn(completed, key)) completed[key] = null;
    }
    changes[marker] = JSON.stringify(completed);
    return changes;
  });
  for (const { store, key, text } of captured) {
    try {
      if (store.getItem(key) === text) store.removeItem(key);
      if (store.getItem(key) !== null) result.retainedPlaintext++;
    } catch { result.retainedPlaintext++; result.cleanupUnavailable = true; }
  }
  // Another tab can create a previously absent key during the encrypted
  // commit. Web Storage has no cross-tab transaction; detect and report it.
  result.retainedPlaintext = 0;
  for (const store of sources) {
    try {
      for (let index = 0; index < store.length; index++) {
        const key = store.key(index);
        if (key && key !== marker && isAccountPrivateKey(key, owner) && store.getItem(key) !== null) result.retainedPlaintext++;
      }
    } catch { result.cleanupUnavailable = true; }
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('q-local-cleared', { detail: { owner } }));
  return result;
}
