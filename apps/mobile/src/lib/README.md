# src/lib: local store and capture services (owner: Mobile A)

Other screens import from here; only Mobile A edits these files. Ask for a new
function rather than writing SQL elsewhere. Everything is synchronous SQLite
(expo-sqlite) and works in Expo Go.

## Database: versioned migrator (`db/`)
`db/migrations.ts` holds numbered, append-only migrations; the version is
`PRAGMA user_version`. Each step runs in one transaction with its version
bump; a failure rolls back and throws `local_db_migration_failed:<n>` (no
SQLite text). Every open sets `journal_mode=WAL` and `synchronous=FULL`.
`db/sql.ts` is the engine-neutral `SqlDb` interface (expo-sqlite in the app,
node:sqlite in `test/`). To change the schema: add migration n+1, add a test
in `test/migrations.test.ts`, and add the column to DATA_CLASSIFICATION 4.5.
`localSchemaVersion()` reports the version.

## store.ts

### Children (multi-child, PRD B F2)
| Function | Notes |
|---|---|
| `listChildren(): Child[]` | Visible books, oldest first. Hidden books excluded. |
| `getChild(id)` / `getActiveChild()` | `null` when missing. |
| `getActiveChildId(): string \| null` | Falls back to the first visible child. |
| `setActiveChildId(id)` | Fires `subscribe` listeners (Tonight re-renders). |
| `addChild({ name, birthday, dueDate, signsAs }): Child` | `birthday` or `dueDate`, the other `null`. |
| `addChildren([{ name, birthday, dueDate, signsAs }, ...]): Child[]` | First run's finish: every book in one transaction, all or none (NS-43-R9). |
| `updateChild(id, patch)` | Any of `name, birthday, dueDate, signsAs, remindersOn, familyCanRead`. Expecting to born = set `birthday`, clear `dueDate`. |
| `hideChild(id)` / `unhideChild(id)` / `listHiddenChildren()` | "Hide this book" (B-REQ-014). |

`Child = { id, name, birthday, dueDate, signsAs, remindersOn, familyCanRead }`. Per-child settings are fields on `Child`.

### Entries
| Function | Notes |
|---|---|
| `listEntriesForChild(childId): Entry[]` | Newest first, tombstoned excluded. |
| `listEntries()` | Same, for the active child (unchanged signature). |
| `getEntry(id)` | |
| `setEntryInBook(id, inBook)` | Add to book / make private. Never touches text. |
| `deleteLeftBookLetter(id)` | The delete rule's own door for a letter in a left book (BL-1960): a local tombstone and one `entry.delete` queued (the server takes it from the author who left, so the remaining parent's book loses the letter within one sync), false for any other letter. `eraseEntry` and the 30-day purge then erase it here and queue `entry.erase` like any other letter; the local erase never waits on the server's answer (`missing`, `deferred` under a legal hold, or offline). The book's row goes with its last letter, but stays until the ops queued for that book are answered. |
| `deleteEntry(id)` / `undeleteEntry(id)` | Tombstone only (the letter waits on the Recently deleted shelf). Each returns false, with nothing queued, for a missing letter or one in a left book (BL-1959); `undeleteEntry` also for one in a book the pull closed as deleted (`isBookClosed`, CPrivO-56). |
| `listDeleted()` | The shelf, newest deletion first (`deletedAt`). |
| `eraseEntry(id, eraser)` | Erase a deleted letter for good: the recording file first, then the row, idempotent; false for a live letter, a sync build, or a file that would not go. Native eraser: `capture/erase.ts`. |
| `purgeExpired(nowMs, eraser)` / `recordLaunch(nowMs)` | Launch purge of letters deleted 30 days ago or more (D-085). Counts time by the last recorded launch, not the clock now, so a clock that jumps ahead erases nothing at that launch (QE-05). No purge at a launch with no readable earlier launch, or whose clock is earlier than the last one (DL-04); the recorded launch follows the clock both ways. `purgeThenRecordLaunch` keeps the order (purge, then record) in one place. The server rules letters it holds when sync is on. |
| `saveEntry(entry)` | Entries without a draft (Not much today, dev seed). False, nothing queued, for a letter in or aimed at a left book (BL-1959). `raw_transcript`, `captured_at` and audio never change after insert; `child_id` never changes once synced. |
| `saveLetterFromDraft(draftId, entry, audioExists)` | Review's save: insert the letter and delete the draft in **one transaction** (DATA-REQ-048). Hash the audio first (`capture/recorder.ts` `ensureAudioHash`). Throws `AudioMissingError` for a spoken letter whose file is gone. Returns false, draft intact, for a letter aimed at a left book (BL-1959). |
| `saveVoiceOnlyFromDraft(draft, opts)` | Keep a recording as a letter **waiting for its words**: `raw_transcript = final_text = ''`, `transcriptStatus = 'waiting'`, private by default. |
| `listWaitingForWords(childId)` / `setWordsForWaitingEntry(id, words)` | For the transcription queue (BL-063). Words are set once; the first transcript becomes the immutable raw. |

`Entry` gained optional `childId, authorId, authorSignsAs, audioUri, audioDurationMs, audioSha256, audioBytes, transcriptStatus`. `authorSignsAs` is frozen at save time. A `transcriptStatus: 'waiting'` letter has no text: show `pendingCopy.book.waitingForWords`.

### Device settings
`getSetting(key): string | null`, `setSetting(key, value)`. Keys in use:
`activeChildId`, `appearance` (`system|light|dark`, applied in `app/_layout.tsx`), `readingSize`, `reminders.cadence`, `reminders.paused`, `review.firstNoteSeen`, `ageGate.passed` (`1` after Yes, a boolean, never an age), `ageGate.stoppedAt` (only after No: the time of the No, for the 24-hour stop; DECISIONS D-026; the Terms and Privacy accept from Before you begin is not a setting but the `agreements` table, local schema v10, written with `ageGate.passed` in one transaction: `recordAgreement`, `hasAgreement`), `letters.keptEver` (the letter ledger's database mirror, a JSON count; see billing/letter-ledger.logic.ts). Other modules keep their own keys (language, speech, packs, sync, reminders, analytics; DATA_CLASSIFICATION 4.5); typed days are one key a date, `typedDay.<yyyy-mm-dd>` (reminders/typed-days.ts), listed and cleared with `settingKeysWithPrefix` and `deleteSettings`. `deleteSetting(key)` removes one.

Delete a book and Erase everything (BL-387; F17 6.2 D, 6.2 F; `db/repos/wipe.ts`), only while `localDeletionAllowed()` (the phone never signed in): `deleteBook(id)` hides the book everywhere (lists, Tonight, Export) and puts it in Recently deleted for 30 days (`listDeletedBooks()`, `restoreBook(id)`); `eraseBook(id, eraser)` (Erase now, or the launch purge at day 30 through `purgeExpired`) removes every recording of the book, then its rows. `eraseEverythingLocal(eraser, filesEraser)` and `finishEraseEverything()` are the store's part of `lib/erase-everything.ts` (`eraseEverything()` for the screen, `resumeEraseAtLaunch()` for the root layout). Keys: `book.deletedAt.<child id>` (the deletion time), `book.erasing.<child id>` (an erase began; a relaunch finishes it) and `erase.everything.pending` (an Erase everything began; finished before any screen reads the store), written with `erase.everything.scope` (BL-775: the ids of every row and the settings keys present when it began, L3, never a value; a retry or the launch resume removes only those, so what is written after a failed try is kept; `db/repos/wipe.ts` EraseScope says how old is told from new for each table). The two `book.*.<child id>` keys are L3 (the value is an L2 time, but the key holds a book id, so the row is handled as L3, like `readTogether.sessions.<book id>`); `erase.everything.pending` is L2 (a time under a fixed key). `discard.failures.<draft id>` (NS-09-R15; an integer count of failed deletes of a let-go recording, L3 key and L2 value, never logged; `noteDiscardFailure(id)` and `discardFailures(id)` in the store; it goes with the draft row, with its book, and with Erase everything). `book.readMark.<child id>` (BL-2225; `bookArrivals.kept` and `keep` in the store): the row number the Book's first-seen wash has told this book's rows apart up to, so the other parent's letter synced in since this phone last read the book washes once when its page is read; a row number only, L3 key (a book id) and L2 value, never synced, exported or logged, and it goes with its book. Erase everything removes every row of every table (read from the schema), so the app lock's two settings and the purge's launch stamp go too; `eraseEverything()` then calls `reloadAppLock()` so the lock in memory follows.

`family.leftHere.<child id>` (BL-2330; `markBookLeftHere(id)` and `restoreRefusal(entryId)` in the store, `db/repos/children.ts` `leftHereKey`): `1` once this phone's Leave of that book was answered `left`, so a refused Undo or Restore there says "Its book is one you left." and a person removed from a book (the server says `not_member` for both) never hears that they left. L3 key (a book id), no other value; never synced, exported or logged; it goes with its book, and joining the book again clears it (`sync/merge.ts` mergeBook).

### Plus gates (in `billing/`, not here)
Plus is StoreKit 2 on this phone through the plan engine (ADR 0013, founder decision 3); this file stays free of it. From `@/lib/billing`: `hasPlus()` (Plus on right now), `keepGateFor({ wordsOnScreen })` (D-082, D-083: the first 2 letters kept are free across every book, then Keep needs Plus; M17, D-103: null when no words are on screen, so that save never counts and never opens the sheet; async, heals the ledger, never throws), `lettersKeptNow()`, `eraseLetterLedger()` (Erase everything clears the count), `usePlan()` for screens, `redeemOfferCode()` (Apple's sheet). Starting a book and Read together are never gated. `startPlus()` and `startLetterLedger()` run at boot.

### Account and members
`currentUserId()`: the account that owns this phone's synced data (sync owner setting), or `null` before sign-in. `listMembers(childId)`: the book's other members as the server last listed them (sync), `[]` for a book only on this phone.

### Change events
`subscribe(listener): unsubscribe` fires on any write (child switch, save, delete, setting).

### Drafts (capture only)
`createDraft`, `getDraft`, `listDrafts(childId)` (excludes takes still `recording`), `setDraftTranscript` (set once), `setDraftTyped`, `setDraftChild`, `deleteDraft` (row only, never the file). Recording drafts: `createRecordingDraft` (written **before** the mic is live), `setRecordingProgress`, `finalizeDraftAudio` (path, length, SHA-256, size, state), `setDraftAudioHash`. `Draft.state` is `recording | ready | unrecoverable`; `recoveredAt` marks takes the launch sweep rescued. Tonight shows "waiting to be read back" when one exists.

### Launch sweep support
`audioRows()`, `rebaseAudioUri`, `listOrphanAudio()` (Settings > Recordings), `reportOrphanAudio`, `reattachOrphanAudio`. Used by `capture/sweep.ts` only.

### Legacy
`getFamily()` / `saveFamily()` read and write the active child. The old single `family` setting is migrated into `children` on first open.

## Capture (`capture/`)
- `recorder.ts`: `beginTake(recorder, {childId, promptKey})` (prepare, draft row, record), `finalizeTake(recorder, draftId, reason, ms)` (stop, hash, mark ready; idempotent, so Finish, background, interruption and dismiss can all call it), `abandonTake` (confirmed Discard only), `ensureAudioHash(draft)`, `hashAudioFile`, `activeTakeId()`.
- `sweep.logic.ts` (pure, tested) and `sweep.ts`: `runLaunchSweep()` once per process after the first frame. Finishes takes cut off by a kill, rebases paths after an iOS container move (matches by file name), re-attaches stray recordings to the active book as drafts or reports them when no book exists. Never deletes audio. A killed take is probed first (`probe.ts`): one that will not open is kept, hashed, marked `unrecoverable` and listed in Settings > Recordings. After the sweep, `erase.ts` `purgeShelfAtLaunch()` runs the 30 day shelf purge, never during a recording; a deleted letter whose file is already gone is not reported as missing.

## Other modules
- `age-gate.logic.ts` (pure, tested) and `age-gate.ts`: `useAgeGate()` for the root layout, `answerAgeGate`, `reopenAgeGate`.
- `capabilities.ts`: the build-time switch for server features (`EXPO_PUBLIC_SERVER_FEATURES=on`; `apps/mobile/eas.json` sets it on in `preview` and `production` and off in `testflight`, `development` and the e2e profile; D-170 puts servers on in every profile that ships to people, and the `testflight` switch waits on the tester notice and tester docs, BL-1887) and the build flags on top of it, `EXPO_PUBLIC_BACKUP` and `EXPO_PUBLIC_STATUS_REPORT` (off in every profile; each needs the server switch too), `EXPO_PUBLIC_SERVER_ERASE` (Erase now on a signed-in phone, BL-1854; needs the server switch too; listed in `scripts/release/store-flags.mjs` with no store profile allowed, so it is on only in development, e2e and test builds until BL-1805 is cleared, BL-1987) and `EXPO_PUBLIC_ACCOUNT_DELETION` (the Delete account row and page; written `on` in the `development`, `e2e` and `production` profiles, left out of the two alpha profiles so it reads off unless the EAS `preview` environment sets it, and never in a `.env*` file; the open-request screen does not read it). `serverFeaturesEnabled()`, `capabilities.{signIn,sync,coParent,backup,statusReport,accountDeletion,analytics}`, and `mayRun(feature, config)`, the one check backup and status-report code calls: the build flag, then its remote kill switch (`backupUploads`, `escrow`, `statusReport`), which can pause a feature but never start one. Off: no Supabase client is constructed, `startSync()` returns at once, remote documents never fall back to the Supabase URL, sign-in, Account and Delete account are not offered, and no co-parent entry point is drawn (`family/entry.logic.ts`; routes still reached redirect to Tonight, 11 Nov 2026). Remote config cannot change it.
- `build-env.ts`: `APP_ENV` from `EXPO_PUBLIC_APP_ENV` (eas.json profile; `.env.development` locally) and `devShortcutsAllowed` (development profile AND `__DEV__`). Every dev bypass checks this, never `__DEV__` alone.
- `model-files.ts`: Whisper models in Application Support, excluded from backup (ADR 0001) through `modules/scribe-files`; falls back to Documents/models without the native module.
- `permission-copy.ts`: OS purpose strings (part of `pendingCopy`), read by `app.config.ts` at build time.
- `copy.ts`: `copy`, `fill`, `greetingKey`, and `pendingCopy` (strings awaiting the PM, see TODO there).
- `transcribe.ts`: `Transcriber` interface and `getTranscriber()`. Adapters: `transcribe-whisper.ts` (dev build + model + decoder), `transcribe-sample.ts` (development profile only; Review never saves its words).
- `dates.ts`: the one date format, via `Intl` in the device's English locale (en-US "Tuesday, September 29, 2026"; other English locales their own order; non-English falls back to en-GB): `dayDate(iso)`, `longDate(iso)`, `letterDateline(child, iso)` (age sentence from core), `ageText(child, iso)`, `isoOf(date)`. Never call `toLocaleDateString` in screens.
- `copy.ts`: also `plural(count, one, other)` until content has plural forms.
- `billing/letter-ledger.ts`: the letter ledger (D-082, D-083): a never-decreasing count of letters ever kept. `lettersKept(db)` is the largest of the Keychain item, the database mirror (`letters.keptEver`) and the letters present; `saveLetterFromDraft` counts a kept letter in the same transaction (`db/repos/ledger.ts`); `syncLedger` at launch heals a reinstall or a backup restore; `clearLedger` is Erase everything. Holds a number only: no id, hash, timestamp or content.
- `haptics.ts`: `haptic('tap' | 'press' | 'soft' | 'success' | 'warning')`; vocabulary and throttle in `haptics.shared.ts` (tested).
- `a11y.ts`: `announce`, `useFocusOnMount`, `useTheme`, `useIsAccessibilitySize`, `useIsLargeText`; the pure thresholds (`isAccessibilitySize`, `isLargeText`, `FONT_SCALE`) live in `a11y.logic.ts` (tested).
- `analytics/`: `track.ts` is what screens call (plus `childIndexOf`, `ordinalOf`, `promptKindOf`, `wordCountOf`, `fromReminderWithin2h`); `ask.ts` + `ask-sequencer.logic.ts` (tested) decide when the consent sheet appears, and `components/consent/consent-ask.tsx` (mounted in the root layout) shows it.
- `motion.ts`: `useMotion()`, `useReducedMotion()`; never read Reduce Motion elsewhere.
- `audio-mode.ts`: `setAudioMode('idle' | 'recording' | 'playback')`; always restore `idle`.

## Boot (`app/_layout.tsx`)
After the 18+ gate passes and after the first frame, once per process, each in its own try: `runLaunchSweep()`, then `startRemote()`, `startPacks()`, `startTranscriptionQueue()` (registers the speech plan as a pack language resolver), `startListeningCopies()`, `startSync()` (waits for a signed-in, consented session), `startPlus()`, `startReminders()`, `cleanupExports()`, `startAnalytics()` and `startAnalyticsObservers()` (nothing is sent before a yes). `UIProvider` wraps the gate and the app; `SessionProvider` wraps only the app, inside the gate.

Find (NS-02, behind `EXPO_PUBLIC_BOOK_SEARCH`; `lib/find/`): an FTS5 table `letter_search` and its map `letter_search_rows` inside `scribe.db`, made by the launch catch-up after the first frame (store.ts `startFindCatchUp`, called by the root layout; `find/rebuild.ts`: 200 letters per transaction, never while a take is recording), not by a migration, and dropped (not row-deleted) by Erase everything. One function, `reindexLetter`, runs in the transaction of every letter write (repos and the sync engine's `tx`); `searchable_letters` is the one definition of what may be found. Settings keys: `find.dirtyAt` (L2, an ISO time: a removal waits for the FTS5 merge) and `find.secureDelete` (L2, '1' or '0'). Never synced, exported or backed up by the app.

New-device sign-in email (NDR-1, NS-08-R21; `lib/auth/new-device/`, behind `EXPO_PUBLIC_NEW_DEVICE_EMAIL`, off, in `store-flags.mjs`, never in eas.json): once per fresh sign-in, after the session is ready, sync is on and consent is recorded, `reportNewDeviceFor` posts `{ class, device_id }` to `new-device-fill` with the access token as bearer (no ids in the body; one retry; 8 s; silent). Keychain key `scribe.auth.deviceId` (32 random bytes, hex, per install; cleared by Erase everything, kept by Sign out). NDA-1 closed: an email-link sign-in sets its method before the PKCE exchange, so it counts as fresh even at a cold start from the link; INITIAL_SESSION never carries a method (restore never reports). Sync is judged once, when the fresh sign-in reaches ready: not on drops the mark. One report in flight per account (a second sign-in of the same account is not served an earlier one; a session with no user id sends nothing); a timed-out attempt is aborted.
