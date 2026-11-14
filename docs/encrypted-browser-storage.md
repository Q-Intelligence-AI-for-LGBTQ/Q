# Encrypted browser storage migration

This work is incomplete. `src/services/secureStorage.ts` is the asynchronous
persistence primitive; application screens still use plaintext browser storage.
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
