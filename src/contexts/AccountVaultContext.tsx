import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { AccountVault, PlaintextMigrationConflictError } from '../services/accountVault';
import { hasSecureRecord } from '../services/secureStorage';
import { activatePrivateVault, deactivatePrivateVault } from '../services/privatePersistence';
import { encryptedStorageFor } from '../services/encryptedAppStorage';

const VaultContext = createContext<{ vault: AccountVault; lock: () => void } | null>(null);
export function useAccountVault() {
  const value = useContext(VaultContext);
  if (!value) throw new Error('Private records require an unlocked account vault.');
  return value;
}
export function useEncryptedStorage() {
  const { vault } = useAccountVault();
  return React.useMemo(() => encryptedStorageFor(vault.owner), [vault]);
}

type Props = {
  owner: string;
  children: React.ReactNode;
  onSignOut: () => void;
  onOpenCrisis?: () => void;
  prepare?: (vault: AccountVault) => Promise<void>;
};

// This boundary mounts sensitive consumers only after the owner-bound handle
// has unlocked and preparation/migration has completed. It does not intercept
// Web Storage, and must be connected with the encrypted consumer migration.
export function AccountVaultGate(props: Props) {
  return <AccountVaultSession key={props.owner} {...props} />;
}
function AccountVaultSession({ owner, children, onSignOut, onOpenCrisis, prepare }: Props) {
  const id = useId();
  const [exists, setExists] = useState<boolean | null>(null);
  const [vault, setVault] = useState<AccountVault | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [passphraseError, setPassphraseError] = useState('');
  const [confirmationError, setConfirmationError] = useState('');
  const [recovery, setRecovery] = useState<{ vault: AccountVault; conflict: PlaintextMigrationConflictError } | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [confirmedRecovery, setConfirmedRecovery] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  const handle = useRef<AccountVault | null>(null);
  const generation = useRef(0);
  const submitting = useRef(false);

  useEffect(() => {
    const attempt = ++generation.current;
    void hasSecureRecord(`q-account-vault-v1:${owner}`).then(value => {
      if (attempt === generation.current) setExists(value);
    }).catch((failure: unknown) => {
      if (attempt === generation.current) setError(failure instanceof Error ? failure.message : 'Private storage is unavailable in this browser.');
    });
    return () => { generation.current++; if (handle.current) deactivatePrivateVault(handle.current); handle.current = null; };
  }, [owner]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  const lock = () => {
    generation.current++;
    if (handle.current) deactivatePrivateVault(handle.current); handle.current = null;
    setVault(null); setPassphrase(''); setConfirmation(''); setShowPassphrase(false);
    setRecovery(null); setDownloaded(false); setConfirmedRecovery(false);
    setError(''); setExists(true);
  };
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || exists === null) return;
    setError(''); setConfirmationError('');
    if (!exists && passphrase !== confirmation) {
      setConfirmationError('Please enter the same passphrase in both fields.');
      confirmationRef.current?.focus(); return;
    }
    const attempt = generation.current;
    submitting.current = true; setBusy(true);
    let opened: AccountVault | null = null;
    try {
      opened = await AccountVault.open(owner, passphrase, exists ? 'unlock' : 'create');
      if (attempt !== generation.current) { opened.lock(); return; }
      handle.current = opened;
      setExists(true);
      if (prepare) await prepare(opened);
      if (attempt !== generation.current) { opened.lock(); return; }
      setPassphrase(''); setConfirmation(''); setShowPassphrase(false);
      activatePrivateVault(opened);
      setExists(true); setVault(opened);
    } catch (failure) {
      if (attempt === generation.current) {
        if (opened && failure instanceof PlaintextMigrationConflictError) {
          setRecovery({ vault: opened, conflict: failure });
          setPassphrase(''); setConfirmation(''); setShowPassphrase(false);
          setDownloaded(false); setConfirmedRecovery(false);
        } else { opened?.lock(); handle.current = null; }
        setError(failure instanceof Error ? failure.message : 'Unable to unlock private storage. Your existing data has not been reset.');
      } else opened?.lock();
    } finally {
      submitting.current = false;
      if (attempt === generation.current) setBusy(false);
    }
  }
  function downloadRecovery() {
    if (!recovery || busy) return;
    try {
      const content = JSON.stringify({ format: 'q-vault-conflict-recovery-v1', owner, createdAt: new Date().toISOString(), vaultRecords: recovery.vault.exportPlaintext(), legacyRecords: recovery.conflict.sources }, null, 2);
      const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'q-private-conflict-recovery-plaintext.json';
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setDownloaded(true);
    } catch { setError('The recovery download could not start. Keep this page open and try again.'); }
  }
  async function continueRecovery() {
    if (!recovery || !downloaded || !confirmedRecovery || submitting.current) return;
    const attempt = generation.current;
    submitting.current = true; setBusy(true); setError('');
    try {
      await recovery.vault.keepEncryptedCopies(localStorage, recovery.conflict);
      if (attempt !== generation.current) return;
      if (prepare) await prepare(recovery.vault);
      if (attempt !== generation.current) return;
      activatePrivateVault(recovery.vault);
      setVault(recovery.vault); setRecovery(null);
    } catch (failure) {
      if (attempt === generation.current) {
        if (failure instanceof PlaintextMigrationConflictError) {
          setRecovery({ vault: recovery.vault, conflict: failure });
          setDownloaded(false); setConfirmedRecovery(false);
        }
        setError(failure instanceof Error ? failure.message : 'Recovery could not finish. Both copies have been retained.');
      }
    } finally {
      submitting.current = false;
      if (attempt === generation.current) setBusy(false);
    }
  }
  if (vault) return <VaultContext.Provider value={{ vault, lock }}>{children}</VaultContext.Provider>;
  return <main className="min-h-dvh bg-slate-50 px-4 py-10 text-slate-950">
    <div className="mx-auto max-w-lg rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
      <h1 id={`${id}-title`} className="text-2xl font-bold">{exists === false ? 'Protect your private data' : 'Unlock your private data'}</h1>
      <p className="mt-3 text-sm leading-6">Your vault passphrase protects private data in this browser. It is separate from your Q account password. Q cannot recover a forgotten vault passphrase.</p>
      {exists === false && <p className="mt-3 text-sm leading-6">No encrypted vault was found for this account in this browser. If you expected one, check the browser profile or restore your backup before creating a new vault.</p>}
      {exists === null && !error && <div className="mt-4"><progress aria-label="Checking private storage" /><p>Checking private storage…</p></div>}
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="mt-4 rounded-lg border border-rose-500 bg-rose-50 p-3 text-sm text-rose-950">{error}</p>}
      {recovery && <section aria-labelledby={`${id}-recovery`} aria-busy={busy} className="mt-6 space-y-4">
        <h2 id={`${id}-recovery`} className="text-xl font-bold">Choose which private records to use</h2>
        <p className="text-sm leading-6">Close other Q tabs first. Download a recovery file containing your unlocked vault records and the conflicting older browser records. This file is plaintext: store it somewhere private.</p>
        <button type="button" disabled={busy} onClick={downloadRecovery} className="min-h-12 rounded-lg border border-slate-500 px-4 py-2 font-semibold">Download both copies (plaintext)</button>
        {downloaded && <p role="status" className="text-sm">Download started. Check that you saved the file before continuing.</p>}
        <label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" disabled={busy || !downloaded} checked={confirmedRecovery} onChange={event => setConfirmedRecovery(event.target.checked)} className="mt-1 size-5 shrink-0" />I saved the recovery file and want to keep the encrypted versions. Older conflicting entries will stay in the recovery file and browser storage; they will not replace my vault records.</label>
        <button type="button" disabled={busy || !downloaded || !confirmedRecovery} onClick={() => void continueRecovery()} className="min-h-12 rounded-lg bg-violet-800 px-4 py-3 font-bold text-white disabled:opacity-60">{busy ? 'Checking recovery…' : 'Keep encrypted versions and continue'}</button>
        <button type="button" disabled={busy} onClick={lock} className="min-h-12 rounded-lg border border-slate-500 px-4 py-2 font-semibold">Back to unlock</button>
      </section>}
      {exists !== null && !recovery && <form method="post" onSubmit={event => void submit(event)} aria-labelledby={`${id}-title`} aria-busy={busy} className="mt-6 space-y-5">
        <div>
          <label htmlFor={`${id}-passphrase`} className="block font-semibold">Vault passphrase (required)</label>
          <p id={`${id}-hint`} className="my-2 text-sm text-slate-700">Use at least 12 characters. Pasting from a password manager is supported.</p>
          <input id={`${id}-passphrase`} name="vault-passphrase" type={showPassphrase ? 'text' : 'password'} autoComplete={exists ? 'current-password' : 'new-password'} required minLength={12} maxLength={512} value={passphrase} onChange={event => { setPassphrase(event.target.value); setError(''); setPassphraseError(''); }} onInvalid={event => setPassphraseError(event.currentTarget.validationMessage)} aria-invalid={!!passphraseError} aria-describedby={`${id}-hint${passphraseError ? ` ${id}-passphrase-error` : ''}`} className="min-h-12 w-full rounded-lg border border-slate-500 px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700" />
          {passphraseError && <p id={`${id}-passphrase-error`} className="mt-2 text-sm text-rose-900">{passphraseError}</p>}
          <button type="button" aria-pressed={showPassphrase} onClick={() => setShowPassphrase(value => !value)} className="mt-2 min-h-12 rounded-lg px-2 text-sm underline">{showPassphrase ? 'Hide passphrase' : 'Show passphrase'}</button>
        </div>
        {!exists && <div>
          <label htmlFor={`${id}-confirmation`} className="mb-2 block font-semibold">Confirm passphrase (required)</label>
          <input ref={confirmationRef} id={`${id}-confirmation`} name="vault-confirmation" type={showPassphrase ? 'text' : 'password'} autoComplete="new-password" required minLength={12} maxLength={512} value={confirmation} onChange={event => { setConfirmation(event.target.value); setConfirmationError(''); }} onInvalid={event => setConfirmationError(event.currentTarget.validationMessage)} aria-invalid={!!confirmationError} aria-describedby={confirmationError ? `${id}-confirmation-error` : undefined} className="min-h-12 w-full rounded-lg border border-slate-500 px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700" />
          {confirmationError && <p id={`${id}-confirmation-error`} className="mt-2 text-sm text-rose-900">{confirmationError}</p>}
        </div>}
        <button type="submit" disabled={busy} className="min-h-12 w-full rounded-lg bg-violet-800 px-4 py-3 font-bold text-white disabled:opacity-60">{busy ? 'Opening private storage…' : exists ? 'Unlock private data' : 'Create encrypted vault'}</button>
      </form>}
      <p className="mt-5 text-sm leading-6">Keep a safe copy of your passphrase and backups. Downloaded JSON backups are plaintext unless explicitly labelled encrypted.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" onClick={() => { generation.current++; if (handle.current) deactivatePrivateVault(handle.current); handle.current = null; setVault(null); setRecovery(null); setDownloaded(false); setConfirmedRecovery(false); setPassphrase(''); setConfirmation(''); onSignOut(); }} className="min-h-12 rounded-lg border border-slate-500 px-4 py-2 font-semibold">Sign out</button>
        {onOpenCrisis && <button type="button" onClick={onOpenCrisis} className="min-h-12 rounded-lg border border-slate-500 px-4 py-2 font-semibold">Open crisis support</button>}
      </div>
    </div>
  </main>;
}
