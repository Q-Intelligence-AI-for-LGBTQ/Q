import { readSecureRecord, setSecureRecord, SecureStorageConflictError } from './secureStorage';

const accountKeys = new Set([
  'q_user_profile_v1', 'q_life_guides_v1', 'q_lived_experiences_v1',
  'q_journal_entries_v1', 'q_chat_history_v1', 'q_daily_mood_logs_v1',
  'q_sync_state_v1', 'q_programmes_v1', 'q_premium_workspace_v1',
  'q_continuity_v1', 'q_continuity_recovery', 'q_continuity_recovery_v1',
  'q_vault_migrations_v1'
]);
type Snapshot = { format: 1; owner: string; values: Record<string, string> };
export type MigrationResult = { copied: string[]; retained: string[] };
type SourceStorage = Pick<Storage, 'length' | 'key' | 'getItem'>;
type Changes = Readonly<Record<string, string | null>>;
type ChangeFactory = (current: Readonly<Record<string, string>>) => Changes;

export class PlaintextMigrationConflictError extends Error {
  readonly sources: Readonly<Record<string, string | null>>;
  constructor(readonly owner: string, sources: Record<string, string | null>) {
    super('Older browser records differ from the encrypted copies. Save both copies before choosing which to use.');
    this.name = 'PlaintextMigrationConflictError';
    this.sources = Object.freeze({ ...sources });
  }
}
const fingerprint = async (text: string | null): Promise<string | null> => text === null ? null
  : Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2, '0')).join('');

function migrationHistory(raw: string | undefined, owner: string): Record<string, string | null> {
  const migrated: unknown = JSON.parse(raw ?? '{}');
  if (!migrated || typeof migrated !== 'object' || Array.isArray(migrated) || !Object.entries(migrated).every(([key, stamp]) => key !== `q_vault_migrations_v1:${owner}` && isAccountPrivateKey(key, owner) && (stamp === null || typeof stamp === 'string' && /^[0-9a-f]{64}$/.test(stamp)))) {
    throw new Error('The migration history is damaged. Keep a recovery copy.');
  }
  return { ...migrated };
}

export function privateAccountKeys(owner: string): string[] {
  validateOwner(owner);
  return [...accountKeys].filter(key => key !== 'q_vault_migrations_v1').map(key => `${key}:${owner}`);
}

function validateOwner(owner: string) {
  if (typeof owner !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(owner)) throw new Error('Invalid vault account.');
}
function validateJSON(text: string) {
  try { JSON.parse(text); }
  catch { throw new SyntaxError('A private record contains invalid JSON. Export a recovery copy before changing it.'); }
}
export function isAccountPrivateKey(key: string, owner: string): boolean {
  if (typeof owner !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(owner) || typeof key !== 'string' || key.length > 512) return false;
  const suffix = `:${owner}`;
  return (key.endsWith(suffix) && accountKeys.has(key.slice(0, -suffix.length)))
    || key.startsWith(`q-crm-draft-v1:${owner}:`) && key.length > `q-crm-draft-v1:${owner}:`.length;
}
function validateSnapshot(value: unknown, owner: string): Snapshot {
  const record = value as Snapshot;
  if (!record || typeof record !== 'object' || Array.isArray(record) || record.format !== 1 || record.owner !== owner || !record.values || typeof record.values !== 'object' || Array.isArray(record.values) || Object.keys(record.values).length > 1000 || Object.keys(record).some(key => !['format', 'owner', 'values'].includes(key))) {
    throw new Error('The account vault is damaged or belongs to a different account. Keep a recovery copy.');
  }
  for (const [key, text] of Object.entries(record.values)) {
    if (!isAccountPrivateKey(key, owner) || typeof text !== 'string') throw new Error('The account vault contains an invalid record. Keep a recovery copy.');
    validateJSON(text);
  }
  return record;
}

// Each handle is permanently bound to one account. No global "current account"
// is consulted by async callbacks, so a late A operation cannot write into B.
export class AccountVault {
  readonly owner: string;
  private readonly recordKey: string;
  private passphrase: string;
  private values: Record<string, string>;
  private revision: number;
  private locked = false;
  private stale = false;
  private queue: Promise<void> = Promise.resolve();

  private constructor(owner: string, passphrase: string, snapshot: Snapshot, revision: number) {
    this.owner = owner;
    this.recordKey = `q-account-vault-v1:${owner}`;
    this.passphrase = passphrase;
    this.values = { ...snapshot.values };
    this.revision = revision;
  }

  static async open(owner: string, passphrase: string, mode: 'create' | 'unlock'): Promise<AccountVault> {
    validateOwner(owner);
    if (!['create', 'unlock'].includes(mode)) throw new Error('Choose whether to create or unlock the account vault.');
    const key = `q-account-vault-v1:${owner}`;
    const existing = await readSecureRecord<unknown>(key, passphrase);
    if (existing) {
      if (mode === 'create') throw new Error('An encrypted vault already exists. Unlock it or restore a recovery copy.');
      return new AccountVault(owner, passphrase, validateSnapshot(existing.value, owner), existing.revision);
    }
    if (mode !== 'create') throw new Error('No encrypted vault was found. Restore a backup or explicitly create a new vault.');
    const snapshot: Snapshot = { format: 1, owner, values: {} };
    const revision = await setSecureRecord(key, snapshot, passphrase, 0);
    return new AccountVault(owner, passphrase, snapshot, revision);
  }

  private assertUnlocked() {
    if (this.locked) throw new Error('Unlock this account vault before accessing private records.');
  }
  private assertKey(key: string) {
    if (!isAccountPrivateKey(key, this.owner)) throw new Error('This private record does not belong to the unlocked account.');
  }
  getItem(key: string): string | null {
    this.assertUnlocked(); this.assertKey(key);
    return this.values[key] ?? null;
  }
  // Callers must label this as plaintext if they export it to a file.
  exportPlaintext(): Record<string, string> {
    this.assertUnlocked();
    return { ...this.values };
  }

  private async update(changes: Changes | ChangeFactory, expected?: Changes): Promise<void> {
    this.assertUnlocked();
    const captured = typeof changes === 'function' ? changes : { ...changes };
    const operation = this.queue.then(async () => {
      this.assertUnlocked();
      if (this.stale) throw new SecureStorageConflictError();
      if (expected && Object.entries(expected).some(([key, text]) => (this.values[key] ?? null) !== text)) {
        throw new Error('Private records changed while migration was queued. Export both copies before resolving this conflict.');
      }
      const copy = { ...(typeof captured === 'function' ? captured(Object.freeze({ ...this.values })) : captured) };
      for (const [key, text] of Object.entries(copy)) {
        this.assertKey(key);
        if (text !== null) {
          if (typeof text !== 'string') throw new Error('Private records must contain JSON text.');
          validateJSON(text);
        }
      }
      const next = { ...this.values };
      for (const [key, text] of Object.entries(copy)) {
        if (text === null) delete next[key]; else next[key] = text;
      }
      const snapshot = validateSnapshot({ format: 1, owner: this.owner, values: next }, this.owner);
      try {
        const revision = await setSecureRecord(this.recordKey, snapshot, this.passphrase, this.revision);
        // A commit already in flight may finish for its original account after
        // lock. Do not revive its memory cache, or expose it to another session.
        if (!this.locked) { this.values = next; this.revision = revision; }
      } catch (error) {
        if (error instanceof SecureStorageConflictError) this.stale = true;
        throw error;
      }
    });
    this.queue = operation.catch(() => {});
    await operation;
  }
  setItems(changes: Readonly<Record<string, string | null>>): Promise<void> { return this.update(changes); }
  modify(change: ChangeFactory): Promise<void> { return this.update(change); }
  setItem(key: string, text: string): Promise<void> { return this.setItems({ [key]: text }); }
  removeItem(key: string): Promise<void> { return this.setItems({ [key]: null }); }

  // Mark the category even when no plaintext source exists. Once a consumer
  // switches to the vault, retained legacy data must never resurrect on unlock.
  // Source retention is deliberate: Web Storage cannot atomically compare and
  // delete across tabs. Cleanup needs its own verified, quiescent workflow.
  async migratePlaintextOnce(source: SourceStorage, keys: readonly string[]): Promise<void> {
    this.assertUnlocked();
    const marker = `q_vault_migrations_v1:${this.owner}`;
    const requested = [...new Set(keys)];
    for (const key of requested) { this.assertKey(key); if (key === marker) throw new Error('Invalid migration category.'); }
    const captured: Record<string, string | null> = {};
    for (const key of requested) captured[key] = source.getItem(key);
    const stamps = Object.fromEntries(await Promise.all(requested.map(async key => [key, await fingerprint(captured[key])] as const)));
    await this.modify(current => {
      const completed = migrationHistory(current[marker], this.owner);
      const changes: Record<string, string> = {};
      const conflicts: Record<string, string | null> = {};
      for (const key of requested) {
        if (Object.hasOwn(completed, key)) {
          if (captured[key] !== null && completed[key] !== stamps[key]) conflicts[key] = captured[key];
          continue;
        }
        const text = captured[key];
        if (text !== null) {
          try { validateJSON(text); } catch { conflicts[key] = text; continue; }
          if (current[key] !== undefined && current[key] !== text) { conflicts[key] = text; continue; }
          changes[key] = text;
        }
        completed[key] = stamps[key];
      }
      if (Object.keys(conflicts).length) throw new PlaintextMigrationConflictError(this.owner, conflicts);
      changes[marker] = JSON.stringify(completed);
      return changes;
    });
    this.assertUnlocked();
    const verified = await readSecureRecord<unknown>(this.recordKey, this.passphrase);
    this.assertUnlocked();
    if (!verified) throw new Error('The encrypted migration could not be verified. Keep the original data.');
    const snapshot = validateSnapshot(verified.value, this.owner);
    // No consumers mount before this verification. A newer tab revision is a
    // conflict, even if it happens to contain an identical migration marker.
    if (verified.revision !== this.revision || requested.some(key => !Object.hasOwn(JSON.parse(snapshot.values[marker] ?? '{}'), key))) {
      this.stale = true;
      throw new SecureStorageConflictError();
    }
    for (const key of requested) {
      const text = source.getItem(key);
      if (text !== null && await fingerprint(text) !== stamps[key]) throw new PlaintextMigrationConflictError(this.owner, { [key]: text });
    }
    this.assertUnlocked();
  }

  // Explicit recovery choice: acknowledge exactly the exported source versions,
  // without overwriting encrypted records or deleting any original source.
  async keepEncryptedCopies(source: SourceStorage, conflict: PlaintextMigrationConflictError): Promise<void> {
    this.assertUnlocked();
    if (!(conflict instanceof PlaintextMigrationConflictError) || conflict.owner !== this.owner || !Object.keys(conflict.sources).length) throw new Error('This recovery choice belongs to another account.');
    const marker = `q_vault_migrations_v1:${this.owner}`;
    const keys = Object.keys(conflict.sources);
    for (const key of keys) { this.assertKey(key); if (key === marker) throw new Error('Invalid recovery category.'); }
    const checkSources = () => {
      const latest = Object.fromEntries(keys.map(key => [key, source.getItem(key)]));
      if (keys.some(key => latest[key] !== conflict.sources[key])) throw new PlaintextMigrationConflictError(this.owner, latest);
    };
    checkSources();
    const stamps = Object.fromEntries(await Promise.all(keys.map(async key => [key, await fingerprint(conflict.sources[key])] as const)));
    await this.modify(current => {
      checkSources();
      return { [marker]: JSON.stringify({ ...migrationHistory(current[marker], this.owner), ...stamps }) };
    });
    checkSources();
    this.assertUnlocked();
  }

  // Stage a verified copy, never silently remove the plaintext source. The UI
  // must finish cleanup only after old plaintext-writing tabs are closed. A
  // source changed during migration is retained and reported for recovery.
  async copyPlaintext(source: SourceStorage): Promise<MigrationResult> {
    this.assertUnlocked();
    const captured: Record<string, string> = {};
    for (let index = 0; index < source.length; index++) {
      const key = source.key(index);
      if (!key || !isAccountPrivateKey(key, this.owner)) continue;
      const text = source.getItem(key);
      if (text === null) continue;
      validateJSON(text);
      captured[key] = text;
    }
    if (!Object.keys(captured).length) return { copied: [], retained: [] };
    const expected: Record<string, string | null> = {};
    for (const [key, text] of Object.entries(captured)) {
      const existing = this.getItem(key);
      if (existing !== null && existing !== text) throw new Error('Plaintext and encrypted copies differ. Export both copies before resolving this conflict.');
      expected[key] = existing;
    }
    await this.update(captured, expected);
    this.assertUnlocked();
    // Decrypt the committed copy rather than treating the in-memory cache as
    // migration evidence. No source deletion occurs on any failure.
    const verified = await readSecureRecord<unknown>(this.recordKey, this.passphrase);
    this.assertUnlocked();
    if (!verified) throw new Error('The encrypted migration copy could not be verified. Keep the original data.');
    const snapshot = validateSnapshot(verified.value, this.owner);
    const copied: string[] = [], retained: string[] = [];
    for (const [key, text] of Object.entries(captured)) {
      if (snapshot.values[key] === text && source.getItem(key) === text) copied.push(key);
      else retained.push(key);
    }
    return { copied, retained };
  }

  lock(): void {
    this.locked = true;
    this.passphrase = '';
    this.values = {};
  }
}
