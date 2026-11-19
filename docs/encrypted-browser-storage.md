# Encrypted browser storage migration

The personal app uses an account-bound encrypted vault on the production-readiness
branch and its protected preview. This migration is still incomplete: CRM recovery
drafts use session storage, retained legacy sources have not been generally
removed, and key-loss/eviction recovery and complete hosted acceptance remain open.
Production has not been updated. Do not claim that all browser records or exported
files are encrypted.

## Persistence and ownership

`secureStorage.ts` stores authenticated ciphertext in IndexedDB. PBKDF2 derives
non-extractable AES-GCM keys; passphrases and keys remain in memory. Version 2
additional authenticated data binds the record key and revision. Legacy version 1
records can be read and rewritten after authentication, but their original
cross-key binding limitation cannot be retroactively repaired.

Saves resolve after transaction completion. Every update compares the committed
revision atomically; stale tabs must reopen before writing. Wrong passphrases,
unsupported/damaged envelopes, quota failures and transaction aborts never reset
an existing vault. The maximum plaintext JSON payload is 2 MB. Browser eviction
and scripts accessing an unlocked page remain in the threat model; this does not
replace backups or XSS protection. JavaScript cannot guarantee string zeroization.

`AccountVault` permanently binds each handle to one account. It rejects unscoped
and other-account keys. Mutations queue, recompute against the latest committed
snapshot and update the cache only after commit. Lock revokes access and queued
writes. An already-running transaction may finish for its original account, but
cannot revive a locked handle or populate another account's cache.

`AccountVaultGate` mounts private consumers only after explicit create/unlock and
migration preparation. The separate passphrase is not the Q password and cannot
be recovered by Q. Logout, account switching and unmount revoke the handle.
Crisis support, disguise and sign-out remain available outside the private tree.

## Integrated personal records

`encryptedStorageFor(owner)` captures ownership for delayed operations.
`privatePersistence.ts` requires an unlocked, matching account and has no Web
Storage fallback. The personal app uses these APIs for profile, saved reflections,
guides, journal, mood, chat, programme progress and local sync metadata.
Programme/workspace editors expose explicit committed saves; failed and stale
saves retain entered text. Chat persistence retry does not call an AI provider
again. Crisis support opens before persistence finishes.

Premium workspace records, continuity config, private baselines and recovery
snapshots also use the vault. Cloud pulls atomically commit selected records,
the preceding recovery copy and the new baseline. Captured record/config checks
reject intervening edits, pauses and account changes. Push acknowledgement can
advance the cloud baseline while preserving newer local edits. Language/theme
remain non-sensitive device settings. Programme answers remain readable and
exportable after Premium expiry without fetching the gated course catalogue.

Backup restore validates every category before one atomic transaction, resets
sync metadata and pauses continuity. Failed or wrong-owner restore keeps current
records and pasted input. Downloads are explicitly plaintext. Imported links are
validated against executable and credential-bearing URLs.

## Migration and conflict recovery

`migratePlaintextOnce` copies only known, owner-scoped categories. It commits data
and source fingerprints together and decrypts the committed snapshot to verify
the result. Absent categories receive markers too, so a deleted encrypted record
cannot resurrect from an older retained source. Unscoped records and other
accounts are never assigned automatically. Every original source is retained.

Changed retained sources, malformed source JSON and differing encrypted/legacy
copies stop preparation with `PlaintextMigrationConflictError`. Private consumers
remain unmounted. The recovery screen can download both the unlocked vault values
and the conflicting raw source versions in a labelled plaintext JSON file. The
file excludes other accounts and never contains the vault passphrase. This raw
recovery file preserves evidence; it is not a regular backup import format.

After starting the download, the user must confirm that they saved it and want
to keep the encrypted versions. `keepEncryptedCopies` acknowledges only those
exact source versions; it neither overwrites vault values nor deletes sources.
Preparation then retries, migrating any remaining uncontested categories normally.
A source change after export requires a fresh export/confirmation. A competing
vault revision fails atomically. Quota failure retains the recovery screen and
supports retry. Back to unlock, sign-out and account changes lock the recovery
handle. Choosing older data or merging versions currently requires recovering
the relevant content from the downloaded file; no automatic merge is claimed.

General source cleanup remains separate. Explicit account erasure commits the
encrypted deletion first, preserves migration markers, then removes only matching
owner-scoped plaintext sources. Changed, inaccessible or newly appearing sources
are reported. Other accounts, unconfirmed unscoped records and device security
settings are preserved. Web Storage has no atomic cross-tab compare-and-delete.

## Verification and remaining gates

The shared release gate includes real WebCrypto/fake-IndexedDB storage tests and
isolated Chromium/Chrome stories using the actual components. Tests cover wrong
keys, tampering, aborted/quota commits, stale tabs, account changes, reload,
immutable inputs, atomic restore, erasure, continuity recovery and Premium expiry.
The recovery additions also check both downloaded versions, changed-source
confirmation, failed-commit retry and account-switch revocation. Fixture routes
are excluded from deployment and do not replace production providers.

`docs/production-readiness.md` records commit/environment evidence. These fixtures
do not prove successful hosted user/staff sessions, live billing or two-device
provider acceptance. Remaining work includes:

1. Migrate CRM recovery drafts with an explicit durability/lifetime contract.
2. Complete ownership-confirmed legacy recovery, general source cleanup and
   recovery from key loss, damaged envelopes and browser eviction.
3. Verify full personal/CRM journeys in supported browsers, including offline
   use, cancellation and multiple real sessions.
4. Verify live continuity and provider flows, reconcile public privacy/security
   notices with actual behavior, and pass the release gates on the release commit.

References: [IndexedDB transaction lifecycle](https://w3c.github.io/IndexedDB/#transaction-lifecycle),
[WebCrypto AES-GCM](https://w3c.github.io/webcrypto/#aes-gcm).
