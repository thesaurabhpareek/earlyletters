# Proposal: a rescue file for words that could not be written (BL-2377)

Owner: `mobile`. Status: proposal, docs only, revised to the privacy read on #2419 (CPrivO, APPROVE WITH CHANGES, comment 7423096883; ruling number left to Karma). The build follows in its own PR, stacked on #2417. Nothing here was run on a device.
Read at `origin/develop` `b08af4877` (4 Dec 2026), with the Review writer as it stands on the open stack #2403, #2409, #2412, #2413, #2415 and #2417.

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
  - **The draft id, and its book (`childId`).**
  - **`hadRow`:** whether the draft had a row when the write failed.
  - **`firstFailedAt`:** when the first failure of the current waiting run happened. A rewrite after a good partial write keeps it; a waiting run that starts after the file was deleted starts a new clock. It sets the 30-day limit below.
  - **The waiting state, whole:**
    - On Write, the words.
    - On Review, the words, put-backs and view, and the `base` the edit was made against (`setDraftReview` refuses without it, and the restore matches on it). Review writes partial patches, so a put-back can be written while typed words still wait; the file always holds the full waiting state, not the last patch.
  - **`rowSeal`:** a fingerprint of the fields this surface writes, as the row holds them now: `typed_text` for Write; `review_text`, `review_put_back`, `review_view` and `review_base` for Review. Nothing else on the row counts, so a held draft's push ack writing `held_v` (`sync/outbox.ts`) or a server pull changing `child_id` or `occurred_on` (`sync/merge.ts`) never makes waiting words look stale. It is set when a write fails, and the file is rewritten with a new seal after any good write that still leaves something waiting (a Review put-back written while typed words wait), so a partial good write never makes the waiting words look stale. For a Write draft with no row yet, the file also holds what `createDraft` needs, and the id is made before that first save, so the file and any later row share it. Those fields are `promptKey`, `captureMode` and the created time, with the book above.
- **Never logged:** an error in the rescue store logs one fixed code and nothing else: never the path or file name (the name holds a draft id), the owner key, the contents, `base` or the length of the words (PRIV-R10). A canary test writes an Asha fixture through every failing path and finds none of it in any log or console sink.
- **One reader, no exits:** only the rescue module reads or writes `rescue/`, and an import-boundary test keeps every other module out (ADR 0032 item 7). The file is never in the app export, the recovery export ZIP, the backup state file, sync or the outbox. Write's words reach the server only for a held draft (D-023), and only by the two routes a screen's words already take: `setDraftTyped` after an apply, or, for words kept as a conflict copy (rules 2 and 4), the person later choosing this phone's version (`resolveConflict`, `store.ts`). A conflict copy is also in every export, as `data/other-versions.json`. Review's words leave the phone only through Keep, as today.

### Writing it on the failing path

Both writers fail inside synchronous code, including on the path where the app goes to the background. So the rescue write is synchronous too:

- It follows the per-file order of ADR 0032 item 2 and `days/store-file.ts`, using the synchronous file calls of `expo-file-system`: create an empty temp file, set its backup exclusion, read the flag back (if it reads false, delete the temp and write nothing), write, move it over the old file, and read the flag back again. Only the days writer's awaited rename is replaced by a synchronous move.
- If any step fails, nothing is written and the screen behaves as today.
- A temp file that a kill leaves is deleted by a sweep at launch, as `sweepDaysTemp` does for `days/`, so it never outlives its draft.
- Whether a synchronous write inside the background transition reliably completes before iOS suspends the app is a device question. It is in the device check below.

### Protection and backup

- **Protection class:** the app's default, `NSFileProtectionCompleteUntilFirstUserAuthentication` (`apps/mobile/app.config.ts`, PSEC-05), the same as `scribe.db` and the days file. Privacy chose the default over `Complete`: `Complete` would refuse the write while the phone is locked, which is the background case this file exists for, and would be stricter than the store that already holds the same words once a write succeeds. The store has no app-layer encryption, so this is parity; if the store ever gains its own, the rescue file moves with it in the same PR. The code passes no weaker option, and a source pin like `days-file-protection.test.ts` checks that. A pin only proves the code asks for nothing weaker; the class on a real file is a device check (as BL-2156 is for the days file).
- **Backup:** each file is excluded from the iPhone backup with `setExcludedFromBackup` before any bytes are written, and the flag is read back after the move and again before the file is applied. A file whose flag reads false is deleted, never applied. A rescue file is a short-lived copy and must not travel to another phone.

### When it is deleted

This is the one list of every delete; rule 1 below points here.

- **After 30 days:** the launch sweep deletes, for every owner, any rescue file whose `firstFailedAt` is more than 30 days ago or in the future (a clock moved back counts as expired). This also covers a signed-out owner whose account is deleted from another phone, where this phone never runs the DATA-REQ-023 wipe.
- **When the book is deleted:** `removeBook` (`lib/db/repos/wipe.ts`) deletes that book's drafts inside its caller's transaction. The rescue module registers an `onBookErased` hook (`store.ts`), as the moments store does, and deletes every rescue file that names that book and whose draft has no row after the commit, including a Write file whose draft was never saved. A draft can move books between failures (`setDraftChild`, or a pull), so a file whose draft still has a row is left to the other rules. If a kill comes before the hook runs, rule 2 drops a file whose draft had a row, and the apply refuses to create a row in a book that is absent, marked deleted or marked erasing on this phone.
- **When nothing waits any more:** after the good write that leaves nothing waiting for that draft and surface. On Review that is when the writer's `settled` callback runs; on Write it is the next good save.
- **When the draft ends:** Keep, Let it go and `deleteDraft` delete that draft's rescue files in the same code path, after their transaction commits and before they report success. A kept or let-go draft then has no file left to bring it back, and a transaction that rolls back leaves the file with its draft.
- **When Write's words are cleared with no row:** if the first save threw, the draft has no row, and the person then clears the field, there is nothing left to rescue. An empty field returns neither a throw nor a good save (`writeWords` in `review-view.logic.ts`), so no other delete point runs. Write deletes its rescue file whenever its words become empty while the draft has no row, and on any exit with no row and an empty field: Close, a swipe that dismisses the sheet, and unmount. It never deletes the file while words still wait.
- **When it is applied or dropped at launch,** including a draft open on a screen at that moment (see the apply rules).
- **On erase:** the whole folder goes in `eraseDeviceFiles` (`erase-everything.ts`), first and synchronously before any await, as ADR 0032 item 3 does for `days/`. That covers Erase everything, Erase this phone, and an erase resumed at launch.
- **Not on sign-out** (privacy's answer: keep it). This differs from the days file, which is deleted at sign-out unless its owner is `local` (ADR 0032 item 3 and Amendment 1 item 4). The reason is that a rescue file belongs to a draft, not to a profile. Sign-out is local (`session-provider.tsx`, `signOut({ scope: 'local' })`) and leaves drafts on the phone, so deleting the file would lose words whose draft stays. The file stays under its owner key, is applied when that owner is next the owner on this phone, and is removed at the other points in this list. Account deletion is different: the owner can never return, so the account-deletion wipe (DATA-REQ-023, which ends in the same local sign-out, `use-account-deletion.ts`) deletes every rescue file under that owner key. That wipe is not built yet (`recordings.ts`), so the build PR adds the rescue folder to it, or to its list if it lands first.
- **A `local` file at sign-in:** it follows the days file. The claim step (`adoptDeviceOnlyLocal` in `local-claim.ts`) adopts it into the account. A first sign-in that is not a claim deletes it, as ADR 0032 item 5 does for days, so its words are not read into another person's drafts (privacy's answer). The delete runs before any apply for the new owner and fails closed: a file that cannot be deleted is never read. This loses the words written since the last good save, or the whole draft if its first save failed; privacy accepted that and recorded it.

### The apply rules

The apply runs when the owner is known, not before `runLaunchSweep`. `runLaunchSweep` starts on the first frame, before the session is released and the owner is set. So `local-claim.ts`'s `setOwners` gains the rescue folder as a third owner-bound store, beside days and moments. The apply does not take the early return that each store's `setOwner` makes when the owner has not changed (`days/index.ts`): it runs at every launch once the owner is known, with or without a session. `subscribeAuth` does not replay the current state to a late subscriber, so the apply is started from the same place `setOwners` is first called, not from a new subscription. Each file is handled as below. The insert of a never-written draft and its words share `writeDraft`'s own transaction rather than one wrapped around it, since the store's transactions do not nest (`store.ts`, `expo-adapter.ts`). A draft that is open on a screen at that moment is skipped and its file is kept, so a screen's older words can never be written over the rescued ones. If that screen then makes a good write, rule 4 drops the file at the next pass and the person never sees those rescued words; whether any screen can open a draft before the owner is set is part of the device check.

1. **Another owner's file** is never read into this person's drafts. It is deleted only at the points in "When it is deleted": the 30-day limit, its book's deletion, the end of its draft, a `local` file at a sign-in that is not a claim, that owner's account deletion, and erase.
2. **A draft that had a row** (`hadRow`) and has none now:
   - **A Write file whose id is now a letter on this phone** (kept here, or kept on another phone and adopted by a pull, `adoptHeldDraft` in `sync/merge.ts`): the rescued words are kept as a held conflict copy of that letter, as `adoptHeldDraft` does for a row's own unsent words, unless they are empty, equal the letter's words or are already a copy. Then the file is dropped. A Keep on this phone writes the screen's words first, so its letter already holds them and no copy is made.
   - **Otherwise** (Let it go or a delete ended it, or a Review file) the file is dropped, even if a kill came before it was deleted. A Review edit that a pull's adoption ends is lost today as well, since Review's words leave the phone only through Keep; this file does not change that.
3. **A draft that never had a row** is created with the id made up front, using insert-or-ignore, so `createDraft` takes an optional id. Only a file with `hadRow` false can create a row, never when a draft or a kept entry already has that id, and never when its book (`childId`) is absent, marked deleted or marked erasing on this phone; such a file is dropped.
4. **Otherwise the file is applied only if the row still matches `rowSeal`.** When it does not:
   - **Review, or a Write draft that is not held:** only this phone's own screen writes those fields, so a later good write landed (a kill may have come between that write and the file's delete). The file is dropped rather than writing older words over newer ones.
   - **A held Write draft:** sync also rewrites `typed_text`, on a pull with nothing queued (`sync/merge.ts`) and when an upload's answer takes the server's words (`sync/outbox.ts`). A failed write rolls back its own upload, so nothing of the rescued words was queued. If the row's `typed_text` now equals its `held_typed` (the words the server last confirmed), the change may have come from the server, so the rescued words are kept as a held conflict copy, the same way an upload's answer keeps this phone's words (`addHeldConflictCopy`), unless they are empty, equal the row's current words or are already a copy. The draft keeps the server's words, and both versions stay. If `typed_text` differs from `held_typed`, a local good write landed and the file is dropped. A local write that was then uploaded also leaves the two equal, so this can make one extra copy of older words; that costs a copy, never words. No screen shows a conflict copy yet: until the conflict note ships, a parent reaches one only through the export.
5. **A draft that is being let go** (`discarding`) or already kept is dropped.
6. **The apply goes through the same writes the screens use:** `setDraftTyped` (through `writeDraft`, `store.ts`) for Write and `setDraftReview` for Review. For Write, a held draft's upload is queued in the same transaction (D-023); Review's `setDraftReview` is local only. If the apply throws, the file stays for the next launch and does not count as applied, until the 30-day limit.

## The honest limit

A full disk can stop the rescue file being written too, so this does not cover every full-disk case. A small ballast file that the app deletes to free room could close that gap; it is a separate row if we want it.

## Options I did not choose

- **Retry in the background:** iOS pauses timers there, and a retry only helps the BUSY case.
- **A journal:** inside the store it fails with the store; outside it, it adds a second ordering problem.
- **Telling the person more:** needs new words, and still does not keep their text.

## Size and checks

About 500 lines of source and 600 of tests, with no new dependency and no new words.

Tests:
- a simulated kill: close the store, reopen, apply once the owner is set, including a launch with no session and owner `local`;
- a stale file after a later good write is dropped, and a `held_v` change between the failure and the apply still applies;
- on a held Write draft, a pull that changes `typed_text` between the failure and the apply keeps the rescued words as a held conflict copy, and a local good write in that gap drops the file;
- a held Write draft kept on another phone and adopted by a pull between the failure and the apply keeps the rescued words as a conflict copy of the letter, and a Keep on this phone makes no copy;
- deleting a book leaves the file of a draft that moved to another book;
- each draft-end and book delete removes the file only after its transaction commits, and a rolled-back one leaves it;
- a kept, let-go or deleted draft is not brought back;
- a never-written Write draft is created once, and its file goes when Write closes with no row;
- a Review put-back written while words wait reseals the file, keeps `firstFailedAt`, and the waiting words still apply;
- a held Write draft's apply queues its upload in the same transaction, and a throwing apply keeps the file;
- a file whose backup flag reads false is deleted, never applied;
- another owner's file is left alone, and a `local` file is adopted at the claim step or deleted, before any apply, at a first sign-in that is not a claim;
- Review's partial writes leave the full waiting state in the file;
- erase, including Erase this phone and a resumed erase, removes the folder, and account deletion removes that owner's files;
- a file older than 30 days, and a file dated in the future, are deleted at launch for every owner;
- deleting a book removes every rescue file that names it, a never-saved Write file included, and a never-written draft whose book is gone, deleted or erasing is not created;
- clearing Write's words with no row, then a kill or a swipe, leaves no file, while a kill with words still waiting keeps it;
- a draft open on a screen is skipped at apply;
- a leftover temp file is swept at launch;
- sign-out keeps it;
- an Asha canary through every failing path leaves nothing in any log or console sink;
- an import-boundary test keeps every module but the rescue module out of `rescue/`, and the export, recovery ZIP, backup state, sync and outbox code never name it;
- a source pin on the protection class.

Release gate: before any store build with the rescue file on, on a real iPhone, (1) read the protection class back from a real rescue file and confirm `NSFileProtectionCompleteUntilFirstUserAuthentication`, and (2) confirm the file is absent from a Finder or iCloud backup. Privacy asked for both to be queued once as device tests in `docs/release/FOUNDER_QUEUE.md`; another session owns that file, so Karma carries them there, and this PR and the build PR do not edit it. The same device pass checks a full disk on an iPhone SE 3 with a kill in the background and a relaunch, that the synchronous write completes in the background transition, and whether any screen can open a draft before the owner is set.

## The privacy read and the inventory

This is a new place where family words live on the phone: a plain copy of a draft's waiting words, outside `scribe.db`, for as long as a write keeps failing. Under `docs/legal/DATA_CLASSIFICATION.md` section 1.1 it is L4 (free text), so section 2 applies in full: no new store without an inventory update, and a recorded encryption control before release.

The privacy read (comment 7423096883 on #2419) approved it with six changes, all above: the 30-day limit; book deletion as a delete point; a fixed code only in logs, with a canary; one reader and no exits; the device proof as a release gate; and the inventory rows. Its answers to the three questions:

- **Protection class:** the default class, not `Complete`.
- **Sign-out:** keep the file; it stays bound to its owner key and the 30-day limit closes the account-deleted-elsewhere gap.
- **A `local` file at a sign-in that is not a claim:** delete it before any apply, failing closed.

The build PR names `Data classes touched:` (PRIV-R01) in its description and proposes the three rows Amendment 1 item 6 names: the `DATA_CLASSIFICATION.md` section 4.6 row, the Devices row in `data-policy.md` section 4.4, and the rescue folder on the `DELETION_AND_EXPORT_SPEC` DATA-REQ-023 wipe list. Each row states the default protection class as the encryption control, the 30-day limit and the delete points above. Karma merges those rows under D-168 and CR-176, as the days row in 4.6 already says. Nothing goes under `docs/legal` from the build PR.
