# Proposal: a rescue file for words that could not be written (BL-2377)

Owner: `mobile`, for a `privacy` read before any code. Status: proposal, docs only. Nothing here is built or was run on a device.
Read at `origin/develop` `b08af4877` (4 Dec 2026), with the Review writer as it stands on the open stack #2403, #2409, #2412, #2413, #2415 and #2417. Revised after the first counted reviews on #2419.

## The problem

On Write and on Review, a draft's words reach `scribe.db` through a writer that batches typing: Write saves every 500 ms (`WRITE_AUTOSAVE_MS`, `write-session.logic.ts`), and Review writes at most every 300 ms (`TYPED_WRITE_DEBOUNCE_MS`, `review-persist.logic.ts`). When a write throws, the words stay in memory and the screen says "Not saved yet". The writer tries again on the next keystroke, on Close or Keep, on unmount, and when the app goes inactive or to the background. It does not try again when the app comes back to active.

If the write that throws is the one made as the app goes to the background, and iOS then ends the app, the only copy of those words was in memory and they are gone. On Write, if the very first save throws, the draft has no id yet, so there is not even a row to come back to.

A write throws when the disk is full, or on a corrupt file or an I/O error. On Write only, it also throws when a held draft's outbox entry throws and rolls the transaction back (`store.ts`, the held-draft path). Review's `setDraftReview` never touches the outbox. A BUSY database is close to impossible on our one connection.

## What I propose

When a write fails, the writer also writes one small rescue file holding everything that is still waiting for that draft and surface. The file is deleted only when nothing is waiting any more. On a later launch, once the owner is known, any rescue file left is applied to its draft at most once, and only if the draft is still exactly as it was when the write failed. Otherwise it is dropped.

### The folder and the file

- **Folder:** `rescue/` in Application Support, beside `days/` (ADR 0032), never in `scribe.db`.
- **Name:** one file per draft and surface, `w-<id>.json` for Write and `r-<id>.json` for Review. Each failure rewrites the file whole, so there is never more than one file per draft and surface and never any history.
- **Contents:**
  - **The owner key:** the same `ownerKey` the days file uses (`local-claim.ts`).
  - **The draft id.**
  - **`hadRow`:** whether the draft had a row when the write failed.
  - **The waiting state, whole:**
    - On Write, the words.
    - On Review, the words, put-backs and view. Review writes partial patches, so a put-back can be written while typed words still wait; the file always holds the full waiting state, not the last patch.
  - **`rowSeal`:** a fingerprint of what the row held when the write failed. For a Write draft with no row yet, the file also holds what `createDraft` needs, and the id is made before that first save, so the file and any later row share it. Those fields are the book (`childId`), `promptKey`, `captureMode` and the created time.
- **Never logged:** nothing logs the path or the contents, as with the days file.

### Writing it on the failing path

Both writers fail inside synchronous code, including on the path where the app goes to the background. So the rescue write is synchronous too:

- It uses the synchronous file calls of `expo-file-system`, writing a temp file and then moving it over the old one.
- The `rescue/` folder is created once, excluded from backup and read back, as `store-file.ts` does for `days/`. The days writer's awaited rename is not used here.
- If the folder's exclusion reads false, nothing is written and the screen behaves as today.
- Whether a synchronous write inside the background transition reliably completes before iOS suspends the app is a device question. It is in the device check below.

### Protection and backup

- **Protection class:** the app's default, `NSFileProtectionCompleteUntilFirstUserAuthentication` (`apps/mobile/app.config.ts`, PSEC-05), the same as `scribe.db` and the days file. The code passes no weaker option, and a source pin like `days-file-protection.test.ts` checks that. A pin only proves the code asks for nothing weaker; the class on a real file is a device check (as BL-2156 is for the days file).
- **Backup:** the folder is excluded from the iPhone backup with `setExcludedFromBackup` and read back. A rescue file is a short-lived copy and must not travel to another phone.

### When it is deleted

- **When nothing waits any more:** after the good write that leaves nothing waiting for that draft and surface. On Review that is when the writer's `settled` callback runs; on Write it is the next good save.
- **When the draft ends:** Keep, Let it go and `deleteDraft` delete that draft's rescue files in the same code path, before they report success. A kept or let-go draft then has no file left to bring it back.
- **When it is applied or dropped at launch.**
- **On erase everything** (`erase-everything.ts`): the whole folder, first and synchronously before any await, as ADR 0032 item 3 does for `days/`.
- **Not on sign-out.** This differs from the days file, which is deleted at sign-out unless its owner is `local` (ADR 0032 item 3 and Amendment 1 item 4). The reason is that a rescue file belongs to a draft, not to a profile: `sign-out-leftovers.ts` keeps drafts through sign-out, so deleting the file would lose words whose draft stays on the phone. The file stays under its owner key, is applied when that owner is next the owner on this phone, and is removed by erase everything.

### The apply rules

The apply runs when the owner is known, not before `runLaunchSweep`. `runLaunchSweep` starts on the first frame, before the session is released and the owner is set. So `local-claim.ts`'s `setOwners` gains the rescue folder as a third owner-bound store, beside days and moments. Each file is handled in one transaction:

1. **Another owner's file** is left as it is: never read into this person's drafts, and never deleted except by erase everything.
2. **A draft that had a row** (`hadRow`) and has none now is dropped. Keep, Let it go or a delete ended it, even if a kill came before the file was deleted.
3. **A draft that never had a row** is created with the id made up front, using insert-or-ignore, so `createDraft` takes an optional id. Only a file with `hadRow` false can create a row.
4. **Otherwise the file is applied only if the row still matches `rowSeal`.** If the row has changed, a later good write landed (a kill may have come between that write and the file's delete), and the file is dropped rather than writing older words over newer ones. This covers Write as well as Review.
5. **A draft that is being let go** (`discarding`) or already kept is dropped.

## The honest limit

A full disk can stop the rescue file being written too, so this does not cover every full-disk case. A small ballast file that the app deletes to free room could close that gap; it is a separate row if we want it.

## Options I did not choose

- **Retry in the background:** iOS pauses timers there, and a retry only helps the BUSY case.
- **A journal:** inside the store it fails with the store; outside it, it adds a second ordering problem.
- **Telling the person more:** needs new words, and still does not keep their text.

## Size and checks

About 350 lines of source and 400 of tests, with no new dependency and no new words.

Tests:
- a simulated kill: close the store, reopen, apply once the owner is set;
- a stale file after a later good write is dropped;
- a kept, let-go or deleted draft is not brought back;
- a never-written Write draft is created once;
- another owner's file is left alone;
- Review's partial writes leave the full waiting state in the file;
- erase removes the folder;
- sign-out keeps it;
- a source pin on the protection class.

Before release, a device check:
- a full disk on an iPhone SE 3, a kill in the background, then a relaunch;
- confirming the synchronous write completes in the background transition;
- the file's protection class on disk;
- the folder staying out of the backup.

## For the privacy read

This is a new place where family words live on the phone: a plain copy of a draft's waiting words, outside `scribe.db`, for as long as a write keeps failing. What keeps it in bounds:

- It has the same protection class as the store, and it is excluded from backup.
- There is one file per draft and surface, with no history.
- It is deleted when nothing waits, when the draft ends, when it is applied, and on erase everything.
- It is never sent anywhere and never logged.

The file holds free text, so under `docs/legal/DATA_CLASSIFICATION.md` section 1.1 it reads as L4. Section 2 says L4 never goes in a new store without an inventory update, so the build PR would carry a proposed section 4.6 row, as ADR 0032 item 10 does for the days file.

The questions for `privacy`:

- Is the default protection class enough, or should it use `Complete`? That would mean a write made while the phone is locked could not write the file, which is the background case this exists for.
- Is keeping a signed-out owner's rescue file until that owner returns or the phone is erased acceptable? It goes further than the days file, which keeps only a `local` file at sign-out; the alternative is deleting it at sign-out and losing those unsaved words.
