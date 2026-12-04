# Proposal: a rescue file for words that could not be written (BL-2377)

Owner: `mobile`, for a `privacy` read before any code. Status: proposal, docs only. Nothing here is built or was run on a device.
Read at `origin/develop` `b08af4877` (4 Dec 2026), with the Review writer as it stands on the open stack #2403, #2409, #2412, #2413, #2415 and #2417.

## The problem

On Write and on Review, a draft's words reach `scribe.db` through a writer that saves at most every 300 ms. When a write throws, the words stay in memory and the screen says "Not saved yet". The writer tries again on the next keystroke, on Close or Keep, on unmount, and when the app goes inactive or to the background. It does not try again when the app comes back to active.

If the write that throws is the one made as the app goes to the background, and iOS then ends the app, the only copy of those words was in memory and they are gone. On Write, if the very first save throws, the draft has no id yet, so there is not even a row to come back to.

A write throws when the disk is full, on a corrupt file or an I/O error, when a held draft's outbox entry throws and rolls the transaction back (`apps/mobile/src/lib/store.ts`, the held-draft path), or on a BUSY database, which is close to impossible on our one connection.

## What I propose

On every failed write, the writer also writes one small rescue file for that draft and surface. The next good write for that draft deletes it. On the next launch, any rescue file left is applied to the draft once, then deleted.

### The folder and the file

- **Folder:** `rescue/` in Application Support, beside `days/` (ADR 0032), never in `scribe.db`.
- **Name:** one file per draft and surface: `w-<id>.json` for Write, `r-<id>.json` for Review. A later failure for the same draft replaces the file, so there is never more than one per draft and surface.
- **Contents:** the owner key (the same owner rule the days file uses), the draft id, the full value that failed to write (Write: the words; Review: the words, put-backs and view), and a `wordsBase` fingerprint of the words the Review edit was made against. For a Write draft whose first save failed, the draft id is made before the save, so the rescue file and the later row share it.
- **No logging:** nothing logs the path or the contents, as with the days file.

### Protection and backup

- **Protection class:** the app's default, `NSFileProtectionCompleteUntilFirstUserAuthentication` (`apps/mobile/app.config.ts`, PSEC-05), the same as `scribe.db` and the days file. The code passes no weaker option; a source pin like `days-file-protection.test.ts` checks that.
- **Backup:** the file is excluded from the iPhone backup with `setExcludedFromBackup`, in the same order as `apps/mobile/src/lib/days/store-file.ts`. That order is: create an empty temp file, set the exclusion, read it back (if the exclusion reads false, delete the file and write nothing), write, rename, then read back again. A rescue file is a short-lived copy and must not travel to another phone in a backup.

### When it is deleted

- After the next good write of that draft and surface.
- When it is applied on launch.
- When the draft is gone, being let go, or already kept: on launch it is dropped, not applied.
- On erase everything (`apps/mobile/src/lib/erase-everything.ts`) and on sign-out (`apps/mobile/src/lib/auth/sign-out-leftovers.ts`): the whole folder.

### The launch rules

Before `runLaunchSweep` (`apps/mobile/src/app/_layout.tsx`), each file is checked in one transaction:

1. If another owner wrote it, it is ignored, never read into this person's drafts (as the days file's foreign-owner rule).
2. If the draft is gone, being let go or already kept, it is dropped.
3. A Review file is applied only if the fingerprint still matches the draft's words; otherwise it is dropped, so it never lands on words it was not made for.
4. A Write file whose draft has no row yet is written with insert-or-ignore on the id made up front, so `createDraft` takes an optional id.

## The honest limit

A full disk can stop the rescue file being written as well, so this does not cover every case where the disk is full. A small ballast file that the app deletes to free room could close that gap; it is a separate row if we want it.

## Options I did not choose

- **Retry in the background:** iOS pauses timers there, and a retry only helps the BUSY case.
- **A journal:** inside the store it fails with the store; outside it, it adds a second ordering problem.
- **Telling the person more:** needs new words, and still does not keep their text.

## Size and checks

About 300 lines of source and 350 of tests, with no new dependency and no new words. Tests:

- a simulated kill: close the store, reopen, apply;
- the fingerprint, owner, kept and let-go cases;
- deletion after a good write;
- erase and sign-out removing the folder;
- a source pin on the protection class.

A device check comes before release: a full disk on an iPhone SE 3, a kill in the background, a relaunch, and confirming the folder stays out of the backup.

## For the privacy read

This is a new place where family words live on the phone: a plain copy of a draft, outside `scribe.db`, for as long as a write keeps failing. What keeps it in bounds:

- It is the same protection class as the store, and it is excluded from backup.
- There is one file per draft and surface, with no history.
- It is deleted at the first good write, on launch, on erase and on sign-out.
- It is never sent anywhere and never logged.

The questions for `privacy`:

- Does it need a row in `docs/legal/DATA_CLASSIFICATION.md` section 4.6, and at which level?
- Is the default protection class enough, or should it use `Complete`? That would mean a write made while the phone is locked could not write the file.
