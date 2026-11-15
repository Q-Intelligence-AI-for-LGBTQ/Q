# Encrypted browser storage migration

This work is incomplete. `src/services/secureStorage.ts` is the asynchronous
persistence primitive. `accountVault.ts` and `AccountVaultContext.tsx` provide
the account-bound session and unlock/setup boundary, but are not yet connected
to the application screens, which still use plaintext browser storage.
Do not describe current application records or exports as encrypted at rest.

## Verified persistence contract

- Passphrases and derived non-extractable AES-GCM keys remain in memory.
- `readSecureRecord` returns the JSON value and its committed revision.
- Creating a record uses expected revision 0. Editing requires the last read
  revision. The atomic transaction rejects concurrent/stale edits instead of
  silently choosing a winner. Callers must retain their unsaved work on failure.
- Saves and deletions resolve after transaction completion. A successful
  individual IndexedDB request is insufficient evidence of persistence.
- New version 2 ciphertext authenticates its record key and revision as AES-GCM
  additional data. Moving ciphertext to another account/key or changing its
  revision fails authentication.
- Legacy version 1 records remain readable. Rewriting one first authenticates
  the old ciphertext with the supplied passphrase, then atomically checks it
  has not changed and writes version 2. Legacy ciphertext did not bind its key;
  that limitation cannot be retroactively repaired without unlocking it.
- Wrong passphrases, damaged/unknown envelopes, invalid JSON and quota errors
  do not erase or replace a previously committed record. A lost passphrase has
  no server-side recovery mechanism.
- The maximum plaintext JSON payload is 2 MB. Browser quota and eviction limits
  still apply. Browser scripts with access to an unlocked key/plaintext remain
  in the threat model; this does not replace XSS protection.

`npm run check:secure-storage` uses Node's real WebCrypto implementation and
the pinned test-only `fake-indexeddb` implementation. It verifies round-trips,
randomized ciphertext, record/revision tampering, competing writers, stale
saves/deletes, late transaction aborts, quota failures, wrong-key protection,
legacy migration and malformed input. Browser engine tests remain required.

## Account session and unlock boundary

`AccountVault` permanently binds each handle to one owner. It rejects unscoped
and other-account keys, explicitly distinguishes creation from unlocking, and
never resets an existing vault after a wrong passphrase. Writes queue and update
the memory cache only after commit. A stale tab stays blocked until the user
opens a fresh handle. Lock revokes access, clears the handle's memory references
and prevents queued writes. A transaction already in flight may finish for its
original owner; it cannot populate the next account or revive a locked handle.
JavaScript does not guarantee secure zeroization of strings in memory.

`copyPlaintext` stages only keys owned by that account, decrypts the committed
copy to verify it, and reports sources changed during copying. It does not
remove plaintext. Differing encrypted/plaintext copies, malformed sources and
an edit queued before migration fail rather than overwrite either version.
Source cleanup and the actual application-consumer migration remain open.

`AccountVaultGate` mounts its children only after unlock and optional migration
preparation succeed. Wrong credentials and failed preparation retain a locked
screen; owner changes/unmount revoke the old handle. It supports sign-out and
crisis-support controls while locked. Do not mount it around current plaintext
consumers and claim the migration is finished.

15 November 2026: eleven account-vault tests and five isolated real-Chrome flow
tests pass. The browser checks cover mobile setup, actual IndexedDB persistence
through reload, wrong-key denial, confirmation validation/focus, keyboard order,
show/hide, switching accounts during preparation, failed preparation and
sign-out/support access. No uncaught page errors or network transmission of the
fixture passphrase were observed. Mobile layout screenshots were inspected.
These results validate the isolated boundary, not signed-in application flows.

## Application migration still required

1. Add an account-bound unlock/setup lifecycle before sensitive records load.
   Explain the separate passphrase and key-loss consequences. Never persist the
   passphrase/key in Web Storage or silently create a new vault after unlock
   failure. Explicitly lock on logout/account switch and prevent late callbacks
   from writing into the next account.
2. Convert the sensitive consumers to await committed writes: memory profiles,
   lived experiences, journals, mood, guides, chat, programme reflections,
   Premium workspace, continuity/recovery snapshots, and CRM recovery drafts.
   Do not intercept or replace the global Web Storage API as a shortcut.
3. Migrate only records with established ownership. Preserve legacy unscoped
   records for explicit owner-confirmed recovery. Commit and verify encrypted
   data before removing a matching plaintext source; preserve changed sources
   and offer conflict recovery if another tab edits during migration.
4. Expose pending/failed saves and keep entered text on failure. Validate
   imported schemas before writes. Provide explicit backup/recovery export and
   explain that an exported plaintext file remains plaintext.
5. Integrate multi-tab revision conflicts, clear-data controls, key loss,
   browser quota/eviction, offline use and cancellation during account changes.
6. Verify complete flows in actual supported browsers and reconcile the
   privacy/security notices with the final behaviour before deployment.

References: [IndexedDB transaction lifecycle](https://w3c.github.io/IndexedDB/#transaction-lifecycle),
[WebCrypto AES-GCM](https://w3c.github.io/webcrypto/#aes-gcm).
