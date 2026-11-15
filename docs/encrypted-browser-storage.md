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

## Typed application storage API

`encryptedAppStorage.ts` now provides account-bound APIs for memory profiles,
guides, lived experiences, journals, mood, chat, programme progress, local sync
metadata and plaintext JSON backup/restore. `encryptedStorageFor(owner)` captures
ownership for delayed callbacks; the standalone functions require an explicit
owner. `privatePersistence.ts` connects these APIs to the unlocked handle and
has no plaintext fallback for locked or wrong-account access.

Mutations recompute against the latest committed snapshot inside the serialized
vault queue, so overlapping updates to the same list do not lose a record. Input
objects are captured before asynchronous work; callers cannot mutate a pending
save through a shared reference. Default profiles and seed guides are copied.
Payload validation rejects malformed private records and executable or
credential-bearing source links. Bad stored data remains available through the
explicit raw recovery export rather than being silently replaced by defaults.
Backup categories validate before one atomic restore transaction.

The browser fixture's journal now uses this application API, including encrypted
reload recovery. Nine focused API tests cover concurrency, captured inputs,
locked/wrong-account denial, quota, atomic restore, malformed data recovery and
unsafe imported links. Eleven vault tests, the five browser flows, TypeScript
and the production build passed at that checkpoint. The journal consumer
cutover below supersedes its integration status. Remaining imports, awaited
saves, continuity, Premium workspace and CRM drafts still need migration before
deployment. Existing plaintext sources have not been removed.

## Application migration still required

### Journal consumer cutover in progress

The local main-app tree now mounts behind `AccountVaultGate`. Its preparation
migrates owner-scoped journal and mood categories before those screens mount.
`JournalView`, `MoodTracker` and `JournalInsights` now read from the encrypted
application API. Journal saves/deletes and mood check-ins await durable commits;
failed saves retain entered fields. Mood tags and notes use an explicit save
action rather than blur/timer callbacks. New journal entries are not marked
cloud-synced, and journal/mood dates use the local calendar date.

`AccountVault.migratePlaintextOnce` commits source data and migration fingerprints
in one transaction, decrypts the committed snapshot for verification, and keeps
every source. It records absent categories too, so deleting an encrypted entry
cannot resurrect an older source on the next unlock. Changed retained sources
cause a persistent conflict requiring recovery rather than silent overwrite.
Unscoped records and other accounts are excluded. Fourteen vault tests include
quota retry, deletion/reload and concurrent source changes.

Two actual-component Chrome stories pass for journal and mood quota retry,
retained inputs, encrypted reload recovery, deletion and recovered selected tags.
The five existing boundary stories also pass. The mobile journal screenshot was
inspected, and TypeScript and the production bundle compile. External services
are isolated in these browser stories; they do not prove hosted authentication,
cloud journal, Premium calculations or the complete signed-in app flow.

**This branch remains an incomplete migration and must not be deployed yet.**
The additional consumer/data-control cutover below supersedes the original
journal-only checkpoint. Continuity/cloud application, programme reflections,
Premium workspace and CRM drafts still require migration. Plaintext cleanup,
conflict-resolution/recovery UI and complete app acceptance remain required.
The unlock boundary alone does not encrypt the remaining consumers.

### Personal consumers, backup and explicit erasure

Profile, saved reflections, Life Guides and Q Assistant now use the owner-bound
encrypted app API. Save failures retain form input or an in-memory generated
draft. Chat keeps an in-memory queue of unsaved messages and retries persistence
without calling an AI provider again; crisis support opens before persistence
finishes. The browser crisis story proves that user/support messages commit once
after quota retry, with no hosted AI request and no plaintext chat write. Hosted
generation, local model inference, remote profile changes and all interactive
guide/reflection flows still need full acceptance coverage.

Backup now exports from the unlocked vault and awaits atomic restore. Invalid,
wrong-owner and quota-failed imports keep existing records and the pasted JSON.
Restore pauses continuity and resets local sync metadata in the same transaction;
the old cloud baseline cannot immediately replace the restored data. A browser
story verifies failed restore/retry, screen refresh and the actual downloaded
plaintext JSON. Export files remain explicitly labelled plaintext.

Explicit account erasure uses `privateDataLifecycle.ts`: commit encrypted erasure
first, retain migration markers, then remove matching owner-scoped plaintext in
local/session storage. Other accounts, device security settings and unconfirmed
unscoped records stay untouched. Changed, inaccessible or newly appearing
plaintext sources are reported. A final rescan detects keys created during the
commit; cross-tab Web Storage has no atomic compare/delete operation. Five
focused erasure tests cover those cases, wrong-owner calls and failed commits.
The browser erasure story proves quota failure preserves sources, then successful
retry removes matching sources and ciphertext records across reload.

Preparation copies the supported backup categories once. The workspace and
continuity cutover below supersedes their previous legacy-writer status. General
source cleanup has not been enabled. Only the explicit erasure action removes
verified matching sources. CRM drafts and recovery/conflict UI remain open.

### Programme, Premium workspace and continuity cutover

Programme answers/completion and Premium workspace drafts now stay in memory
until an explicit save. Commits await the encrypted transaction and compare the
saved baseline inside the vault queue. Failed or stale saves retain the draft
for retry/export; successful older saves do not mark newer edits as saved.
Programme answers remain readable and exportable after Premium ends without
fetching the gated course catalogue. The existing workspace read/export path
also remains available after expiry.

Continuity reads selected categories from the unlocked vault. Its config,
private baseline and local recovery snapshot are encrypted too. Cloud pulls
commit selected records, the preceding local recovery copy and the new baseline
in one transaction. The queue checks captured records/config and cancellation;
local edits, paused settings and account changes cannot silently replace data.
Cloud payloads use the same typed validators as app records, including safe chat
links. Non-sensitive language/theme preferences stay in device settings; changes
detected during sync are preserved. Push acknowledgement can advance its cloud
baseline while retaining local edits made during the upload.

Category selection is a local draft applied by the explicit Enable action.
Ownership-confirmed legacy guide/chat import validates both categories before
one encrypted merge, keeps existing IDs and original sources, and pauses sync.
Recovery downloads are explicitly plaintext. Main-app sync metadata now reads
the unlocked vault and refreshes on commits, restore, clear and lock/unlock.

Nine new storage tests cover captured workspace values, quota/stale writes,
programme concurrency, atomic pull/recovery, intervening edits/settings/display
changes, push acknowledgement, legacy merge and late account callbacks. The
14 app-storage regression tests also pass. Browser stories pass for workspace
and programme quota retry/reload, continuity conflict/pull/recovery download,
and read/export of programme answers after expiry. The mobile workspace render
was inspected. A test-only Vite config isolates Premium transport behind local
fixture routes; production compilation uses the original config, and a bundle
scan found no fixture route. TypeScript and production build checks pass.
These fixtures do not prove live authentication, billing or two-device provider
acceptance. No deployment has been made.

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
