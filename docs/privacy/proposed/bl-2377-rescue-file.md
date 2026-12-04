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
    - On Review, the words, put-backs and view, and the `base` the edit was made against (`setDraftReview` refuses without it, and the restore matches on it). Review writes partial patches, so a put-back can be written while typed words still wait; the file always holds the full waiting state, not the last patch.
  - **`rowSeal`:** a fingerprint of what the row holds now. It is set when a write fails, and the file is rewritten with a new seal after any good write that still leaves something waiting (a Review put-back written while typed words wait), so a partial good write never makes the waiting words look stale. For a Write draft with no row yet, the file also holds what `createDraft` needs, and the id is made before that first save, so the file and any later row share it. Those fields are the book (`childId`), `promptKey`, `captureMode` and the created time.
- **Never logged:** nothing logs the path or the contents, as with the days file.

### Writing it on the failing path

Both writers fail inside synchronous code, including on the path where the app goes to the background. So the rescue write is synchronous too:

- It follows the per-file order of ADR 0032 item 2 and `days/store-file.ts`, using the synchronous file calls of `expo-file-system`: create an empty temp file, set its backup exclusion, read the flag back (if it reads false, delete the temp and write nothing), write, move it over the old file, and read the flag back again. Only the days writer's awaited rename is replaced by a synchronous move.
- If any step fails, nothing is written and the screen behaves as today.
- A temp file that a kill leaves is deleted by a sweep at launch, as `sweepDaysTemp` does for `days/`, so it never outlives its draft.
- Whether a synchronous write inside the background transition reliably completes before iOS suspends the app is a device question. It is in the device check below.

### Protection and backup

- **Protection class:** the app's default, `NSFileProtectionCompleteUntilFirstUserAuthentication` (`apps/mobile/app.config.ts`, PSEC-05), the same as `scribe.db` and the days file. The code passes no weaker option, and a source pin like `days-file-protection.test.ts` checks that. A pin only proves the code asks for nothing weaker; the class on a real file is a device check (as BL-2156 is for the days file).
- **Backup:** each file is excluded from the iPhone backup with `setExcludedFromBackup` before any bytes are written, and the flag is read back after the move and again before the file is applied. A file whose flag reads false is deleted, never applied. A rescue file is a short-lived copy and must not travel to another phone.

### When it is deleted

- **When nothing waits any more:** after the good write that leaves nothing waiting for that draft and surface. On Review that is when the writer's `settled` callback runs; on Write it is the next good save.
- **When the draft ends:** Keep, Let it go and `deleteDraft` delete that draft's rescue files in the same code path, before they report success. A kept or let-go draft then has no file left to bring it back.
- **When Write's words are cleared with no row:** if the first save threw, the draft has no row, and the person then clears the field, there is nothing left to rescue. An empty field returns neither a throw nor a good save (`writeWords` in `review-view.logic.ts`), so no other delete point runs. Write deletes its rescue file whenever its words become empty while it has no draft id, and on any exit with no row and an empty field: Close, a swipe that dismisses the sheet, and unmount. It never deletes the file while words still wait.
- **When it is applied or dropped at launch.**
- **On erase:** the whole folder goes in `eraseDeviceFiles` (`erase-everything.ts`), first and synchronously before any await, as ADR 0032 item 3 does for `days/`. That covers Erase everything, Erase this phone, and an erase resumed at launch.
- **Not on sign-out.** This differs from the days file, which is deleted at sign-out unless its owner is `local` (ADR 0032 item 3 and Amendment 1 item 4). The reason is that a rescue file belongs to a draft, not to a profile. Sign-out is local (`session-provider.tsx`, `signOut({ scope: 'local' })`) and leaves drafts on the phone, so deleting the file would lose words whose draft stays. The file stays under its owner key, is applied when that owner is next the owner on this phone, and is removed by erase. Account deletion is different: the owner can never return, so the account-deletion wipe (DATA-REQ-023, which ends in the same local sign-out, `use-account-deletion.ts`) deletes every rescue file under that owner key. That wipe is not built yet (`recordings.ts`), so the build PR adds the rescue folder to it, or to its list if it lands first.
- **A `local` file at sign-in:** it follows the days file. The claim step (`adoptDeviceOnlyLocal` in `local-claim.ts`) adopts it into the account. A first sign-in that is not a claim deletes it, as ADR 0032 item 5 does for days, so its words are not read into another person's drafts. That loses those unsaved words; it is one of the questions for `privacy` below.

### The apply rules

The apply runs when the owner is known, not before `runLaunchSweep`. `runLaunchSweep` starts on the first frame, before the session is released and the owner is set. So `local-claim.ts`'s `setOwners` gains the rescue folder as a third owner-bound store, beside days and moments. Each file is handled as below. The insert of a never-written draft and its words share `writeDraft`'s own transaction rather than one wrapped around it, since the store's transactions do not nest (`store.ts`, `expo-adapter.ts`). A draft that is open on a screen at that moment is skipped and kept for the next launch, so a screen's older words can never be written over the rescued ones.

1. **Another owner's file** is left as it is: never read into this person's drafts, and never deleted except by an erase or by that owner's account deletion.
2. **A draft that had a row** (`hadRow`) and has none now is dropped. Keep, Let it go or a delete ended it, even if a kill came before the file was deleted.
3. **A draft that never had a row** is created with the id made up front, using insert-or-ignore, so `createDraft` takes an optional id. Only a file with `hadRow` false can create a row, and never when a draft or a kept entry already has that id.
4. **Otherwise the file is applied only if the row still matches `rowSeal`.** If the row has changed, a later good write landed (a kill may have come between that write and the file's delete), and the file is dropped rather than writing older words over newer ones. This covers Write as well as Review.
5. **A draft that is being let go** (`discarding`) or already kept is dropped.
6. **The apply goes through the same writes the screens use:** `setDraftTyped` (through `writeDraft`, `store.ts`) for Write and `setDraftReview` for Review. So a held draft's upload is queued in the same transaction (D-023). If the apply throws, the file stays for the next launch and does not count as applied.

## The honest limit

A full disk can stop the rescue file being written too, so this does not cover every full-disk case. A small ballast file that the app deletes to free room could close that gap; it is a separate row if we want it.

## Options I did not choose

- **Retry in the background:** iOS pauses timers there, and a retry only helps the BUSY case.
- **A journal:** inside the store it fails with the store; outside it, it adds a second ordering problem.
- **Telling the person more:** needs new words, and still does not keep their text.

## Size and checks

About 400 lines of source and 450 of tests, with no new dependency and no new words.

Tests:
- a simulated kill: close the store, reopen, apply once the owner is set;
- a stale file after a later good write is dropped;
- a kept, let-go or deleted draft is not brought back;
- a never-written Write draft is created once, and its file goes when Write closes with no row;
- a Review put-back written while words wait reseals the file, and the waiting words still apply;
- a held draft's apply queues its upload in the same transaction, and a throwing apply keeps the file;
- a file whose backup flag reads false is deleted, never applied;
- another owner's file is left alone, and a `local` file is adopted at the claim step or deleted at a first sign-in that is not a claim;
- Review's partial writes leave the full waiting state in the file;
- erase, including Erase this phone and a resumed erase, removes the folder, and account deletion removes that owner's files;
- clearing Write's words with no row, then a kill or a swipe, leaves no file, while a kill with words still waiting keeps it;
- a draft open on a screen is skipped at apply;
- a leftover temp file is swept at launch;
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
- It is deleted when nothing waits, when the draft ends, when it is applied, on account deletion, and on erase.
- It is never sent anywhere and never logged.

The file holds free text, so under `docs/legal/DATA_CLASSIFICATION.md` section 1.1 it reads as L4. Section 2 says L4 never goes in a new store without an inventory update. Those rows stay founder-merged (ADR 0032 item 10), so the build PR would propose, in its description, the three rows Amendment 1 item 6 names: the `DATA_CLASSIFICATION.md` section 4.6 row, the Devices row in `data-policy.md` section 4.4, and the rescue folder on the `DELETION_AND_EXPORT_SPEC` wipe list.

The questions for `privacy`:

- Is the default protection class enough, or should it use `Complete`? That would mean a write made while the phone is locked could not write the file, which is the background case this exists for.
- Is keeping a signed-out owner's rescue file until that owner returns, the account is deleted or the phone is erased acceptable? It goes further than the days file, which keeps only a `local` file at sign-out; the alternative is deleting it at sign-out and losing those unsaved words.
- Is deleting an unclaimed `local` rescue file at a first sign-in that is not a claim right, as for the days file, given that it loses those unsaved words?
