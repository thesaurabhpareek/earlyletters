# Device smoke plan: the 4 Dec 2026 release build

What this is: the steps one person runs on an iPhone to see every change a parent can see that reached `develop` after the build now on TestFlight, plus the open pull requests in the queue that change what a parent sees.
Date: Fri 4 Dec 2026. Owner: stream 3 (QA). Status: proposed. Asked for by Karma (CTO), 4 Dec 2026.

## 1. The build this plan starts from

Not pinned with certainty. The repo cannot show a build made on the founder's own computer, and the EAS build page and TestFlight are not readable from here. What the repo and GitHub Actions do show:

| Evidence | What it says |
|---|---|
| `testflight.yml` run 42977800495 (run 26), Wed 11 Nov, 07:12 UTC (Tue 10 Nov, 11:12 PM PT) | The last run whose "Build on EAS" step succeeded and submitted. Profile `preview`, commit `db97d13ba43b1ff2c357ce0af21ed9e25e843cd3`, build 1.0.0 (14). Its log ends "Submitted your app to Apple App Store Connect!" |
| `testflight.yml` run 42907784682 (run 24), Tue 10 Nov, 21:43 UTC (1:43 PM PT) | The last servers-off build. Profile `testflight`, commit `6800a54f49dbcf7a03ee2da2febe3eda16c245d0`, build 1.0.0 (13), submitted |
| `testflight.yml` runs 27 and 28 (24 Nov) | Pull request runs; skipped, built nothing |
| `release-ios.yml`, 4 runs (19, 22 and 24 Nov) | Each ran only its `checks (G2)` job; no build step ran |
| Tags and branches | No `ios-v*` tag. `release/1.0` exists at `7429febb` (24 Nov) with no build from it |
| `docs/release/PIPELINE_LEDGER.md`, `docs/release/DISPATCH-LOG.md` | The ledger was last generated 1 Nov; the dispatch log has no rows. Neither names a later build |
| `docs/release/1.0.0.md` rows 27 and 28 | "which build is on TestFlight now is not visible from the repo [UNVERIFIED]" |

Lower bound used here: `db97d13b` (build 14). Every change below merged to `develop` after it. A tester holding build 13 (servers off) also lacks the 21 first-parent commits from `6800a54f` to `db97d13b`; those are the account-first slices (#722, #724, #728 and their fixes), which show only with servers on.
Check before the run: in App Store Connect, TestFlight, the newest build of the `.preview` app. If it is later than 14, it was built off CI and its commit is unknown here, so this list is a superset.

## 2. Which build each item needs

Read from `apps/mobile/eas.json` on `develop` at `b08af487`.

| Short name | Profile | What a parent gets |
|---|---|---|
| TF | `testflight` (lines 84 to 104) | Servers off: no sign-in, no account, no sync. Tabs Home, Book, Me |
| PV | `preview` (lines 40 to 61) | Servers on against staging: sign-in, sync, co-parent invites |

Both profiles set every media flag off: `EXPO_PUBLIC_PHOTOS`, `MEDIA_METADATA`, `LIBRARY_CHOOSER`, `PHOTO_MOMENTS`, `MOMENTS_BACKGROUND`, `VIDEO`, `OCCASIONS` are `off`. Neither sets `EXPO_PUBLIC_ACCOUNT_DELETION`, so the Delete account row is hidden unless the EAS `preview` environment sets it (`docs/release/TESTFLIGHT.md` step 9).
No profile sets these, so their features are dark: `EXPO_PUBLIC_BOOK_SEARCH` (Find), `MOMENTS_TAB`, `READ_THE_YEAR` (year rows and "Read from here"), `SIGN_AS_OTHER` (the From line on Review), `DAYS`, `TYPED_DAYS`, `BACKUP_LINE`, `NEW_DEVICE_EMAIL`, `SERVER_ERASE`. The EAS `preview` environment on expo.dev could still set one; the repo cannot read it. If the phone shows any of them, write it down: the build is not what `eas.json` says.

Any account and email-code item needs PV and a staging test account that holds only the fictional family Asha (`docs/qa/run-sheets/README.md`, "Drill identities"). Never the family phone.

## 3. What is in scope, and the counts

Merged (`git log --first-parent db97d13b..origin/develop`, `develop` at `b08af487`, 11:27 UTC 4 Dec): 1329 commits.
- 981 dropped: they touch no path a parent sees (`apps/mobile/src/**`, `packages/content/src/**` other than email, store, website and release text, `packages/core/src/**`). Tests, docs, CI, harness, server and web.
- 348 touch those paths. 151 change what a parent sees: 98 on both builds, 53 on PV only. 76 sit behind a flag no profile turns on (section 7). 121 change nothing on screen (logic, data rules, analytics names, tests and docs inside the app folder, web only).
- These were sorted by title and touched files, with the PR body read for each item in the first pass. The other merged items were not each read line by line.

Queued (open PRs on 4 Dec, any base): 152. 89 touch no phone path. 63 do; the visible ones are in this plan, marked "queued". A queued item is tested only if its PR merged before the build's commit. Fill in the last column before the run (`gh api repos/thesaurabhpareek/earlyletters/pulls/<n> --jq .merged_at`).

| Queued item | PRs | Build | Merged before the cut? |
|---|---|---|---|
| 8-digit email code, paste waits for Continue | #2275, then #2378 | PV | |
| Sign-in notes spoken by VoiceOver; safe line with only hidden books | #2273 | PV | |
| Every Undo closes with its button (Book, quiet day) | #2317, then #2350 | TF or PV | |
| Letter page Undo closes when the parent moves on | #2349, then #2362 (stacked on #2317) | TF or PV | |
| Timed Undo waits while away and for VoiceOver | #2353 (draft, on #2317) | none today (section 7) | |
| Reminder title over 40 characters uses its names-off title | #2363 | TF or PV | |
| Reminders page says reminders ease off | #2391 | TF or PV | |
| Home shows one slip, no count; Settings keeps its counts | #2371, #2373 (tests); CR-269 via #2384 (doc) | TF or PV | |
| Photos off | `eas.json` (no PR) | TF and PV | n/a |
| Refusal when signing as someone else | #2361, #2379, #2358 | none (flag off, section 7) | |

## 4. Before you start

- One iPhone, the build installed fresh from TestFlight. For the second pass, a second iPhone and a second staging account.
- Settings, Accessibility, VoiceOver: know the triple-click shortcut. Display and Text Size: know where Larger Text is.
- A stopwatch. A notes app for what you see. Screenshots stay in your own storage.
- Mark each item PASS, FAIL (with what you saw), N/A (with why) or BLOCKED.

## 5. First pass, about 30 minutes

One phone, PV build, fresh install, in this order. Item 2 also runs on TF without the sign-in part.

### 5.1 The version (2 min)
Steps: open the app once. Tap Me, scroll to the end.
Expected: a "Version" row reading "1.0.0 (N)" with N above 14.
Proves: the build is newer than the lower bound. Words: `packages/content/src/strings.en.ts:1500` ("Version") and `:1503` ("{version} ({build})").

### 5.2 Sign in with an email code (PV only, 8 min)
Steps:
1. "Are you 18 or older?": tap Yes, tick the box, tap Continue.
2. On the welcome, tap "Sign in with email". Type the test address. Tap "Send link".
3. On "Check your email", before the email arrives, type one digit by hand. Then copy the code from the email and paste it into the field.
4. If nothing was sent: clear the field, type the code by hand digit by digit.
5. Tap "Continue". Finish the consent screens as your run sheet says.

Expected, by what merged:

| Merged | Step 3 (one digit, then paste) | Step 4 (6 digits typed by hand) |
|---|---|---|
| Neither #2275 nor #2378 | Sent at once and refused: "That code didn't match. Check the newest email, or send a new one." This uses one of five tries. Do not repeat | Sent at the sixth digit |
| #2275 only | 7 digits sent at once and refused (the edge #2275 names). Do not repeat | Not sent by itself. "Continue" is on from 6 digits, and tapping it signs in |
| #2275 and #2378 | Nothing is sent. The digits wait for "Continue" | Not sent by itself. "Continue" signs in |

Also, with VoiceOver on, tap "Send a new email" once (after the one-minute wait). With #2273 merged VoiceOver says "A new email is on its way."; without it, nothing is spoken.
Proves: CR-189 (#2275, #2378); BL-489 (#2273). Words: `packages/content/src/features/auth.en.ts:92` ("Check your email"), `:99` ("Continue"), `:101` ("Send a new email"), `:103` ("A new email is on its way."), `:230` (wrong code line). The code length rule: `apps/mobile/src/lib/auth/email.ts:28-29` on `develop` (6 unless `EXPO_PUBLIC_EMAIL_OTP_LENGTH` says otherwise; #2275 makes it 8 and accepts 6).
Stop rule: never type more than one wrong code. Five wrong codes pause typing for 15 minutes (`auth.en.ts:231`).

### 5.3 The promise and resuming first run (4 min)
Steps:
1. On the promise screen, read the title and the line under it. Tap "Continue".
2. On the child step, type "Asha" and choose a birthday. Do not tap Continue.
3. Force-quit the app (swipe it away in the app switcher). Open it again.

Expected: the promise reads "It stays in your words." then "Every word we change is marked, and your original recording is kept unchanged. We never rewrite your words, shorten them or write for you." The button reads "Continue". After the relaunch the app opens on the child step with "Asha" and the birthday still filled in.
Proves: #1499 (BL-424), #1431 (D-133), #1743 (BL-1816). Words: `strings.en.ts:82`, `:86`, `:95`.
Then finish first run: Continue, choose "Mama", tap "Sign my letters". Tap "Not now" on the speech download card only if you will type; to record, download on Wi-Fi.

### 5.4 Photos are off (2 min)
Steps: look at Home, then the Book, then (in 5.5) Review.
Expected: no "Start from a photo" button on Home. No "Show letters by" row with "Months" and "Photos" on the Book. Nothing on Review offers a picture. The tab bar shows exactly Home, Book, Me (no Moments tab).
Proves: `EXPO_PUBLIC_PHOTOS=off` and `MOMENTS_TAB` unset (`apps/mobile/eas.json:53` and `:97`). Words that must not appear: `packages/content/src/features/photos.en.ts:10`, `:37`, `:41`. Tabs: `strings.en.ts:61-63`.

### 5.5 Record a letter, Review, the day it is about (5 min)
Steps:
1. On Home, record about 20 seconds with a filler word or two ("um", a repeated word). Tap "Finish".
2. While the words are written, read the waiting card.
3. On Review, look under the header. If small fixes were made, a row says how many; tap it to open and close it.
4. Tap the date line under the Review title. In the sheet, choose an earlier month. Close the sheet.
5. Read the line under each of the two buttons at the foot. Tap the add button ("Add to Asha's book").
6. Open the Book.

Expected:
- Waiting card: "Listening back to what you said. Your voice is kept. You can close this and come back to it from Tonight." (The tab is named Home; note it if it reads oddly, it is not a fail here.)
- Review opens folded: one row "N small fixes, marked in your words." (or "1 small fix, ..."), the fix rows hidden until tapped. With VoiceOver on, it opens unfolded.
- Under the add button: "It goes in the book, and Read together can play it." Under "Keep private": "It stays in your book, marked Private, and Read together skips it."
- The letter is in the month you chose in step 4, not this month.
Proves: #1509 (BL-399), #1833 (BL-1984), #2136 (BL-945). Words: `strings.en.ts:397`, `:445`, `:446`, `:524`, `:527`, `:530`, `:531`.

### 5.6 Change words, and Undo on the Book (5 min)
Steps:
1. Open the letter from the Book. Tap "Change words". Change one word. Save.
2. On the letter page, tap "Put it back" on that change.
3. Tap Delete, then "Delete letter".
4. On the Book, see the toast. Tap the Home tab, then the Book tab again.
5. On Home, tap "Not much today". Read the line, tap its Undo.
6. Tap "Not much today" again. On the Book, open the quiet-day mark and remove it so "Mark removed." shows. Tap the Home tab, then the Book again.

Expected:
- Step 1: the letter shows the new word. Step 2: the word is back as kept, with "Put back." shown.
- Step 3: back on the Book, "Letter deleted." with Undo and Close. No timer.
- Step 4: the toast is gone after leaving the Book, and no Undo comes back.
- Step 5: "Marked as a quiet day." with Undo; Undo removes the mark and the line leaves.
- Step 6: with #2317 merged, "Mark removed." and its Undo are gone after leaving the Book. Without #2317 the toast can stay on other tabs; mark which you saw.
Proves: #2096 (BL-413); queued #2317 (BL-954) and #2350 (BL-2339). Words: `strings.en.ts:463` ("Change words"), `:461` ("Put it back"), `:462` ("Put back."), `:938` ("Letter deleted."), `:373` ("Marked as a quiet day."), `:630` ("Mark removed.").

### 5.7 The Book header, Quiet, and two books (4 min)
Steps:
1. On the Book, tap the round button at the top right (VoiceOver: "More for this book").
2. Tap "Quiet this book". Open the sheet again and tap "Turn Quiet off".
3. Me, the child's row, add a second child ("Add a child"). Go to Home.
4. Open "More for this book" on the Book again.

Expected:
- Step 1: a sheet titled "More for this book" with "Quiet this book". No gear on the Book header.
- Step 2: toast "Asha's book is quiet for you.", then "Quiet is off for Asha's book."
- Step 3: Home shows "For Asha" with a chevron above the dateline; tapping it opens "Whose book?". With one book this row is absent.
- Step 4: the sheet now also has "Hide this book".
Proves: #2128 (BL-938), #1577 (BL-985), #2121 (BL-941). Words: `strings.en.ts:590`, `:1224`, `:1226`, `:1227`, `:1171`, `:1173`, `:1208`.

### 5.8 Reminders (4 min)
Steps:
1. Me, Reminders. Turn the switch on. When iOS asks, tap Don't Allow.
2. Open iOS Settings from "Open Settings", allow notifications, come back.
3. Read the footer under the switch.
4. Change the child's name to 30 letters or more (child settings). Turn on "Names in notifications". Look at "How it will look".

Expected:
- Step 1: the switch draws off, "Not sending yet." under its title, and a "Notifications are off" card with "Open Settings". The choices stay on screen while the alert is up.
- Step 2: the switch is on.
- Step 3: "Changes save as you go." With #2391 merged, it goes on: "Reminders ease off by themselves after a few weeks, and start again when you save a letter."
- Step 4: the preview title is never cut and never longer than 40 characters. With #2363 merged, a title that would pass 40 with the name shows its names-off form ("A minute to write?", "A minute for the book?" or "Say a few words"). Without #2363, a long named title such as "A minute for <name>?" can show in full. Which evening line shows depends on the day.
Proves: #2212 and #2249 (BL-428); queued #2391 (BL-428), #2363 (BL-2323). Words: `packages/content/src/features/reminders.en.ts:85`, `:70`, `:72`, `:78`, `:79`, `:17`, `:19`, `:22`; named titles `strings.en.ts:787`, `:789`, `:792`; "Names in notifications" `strings.en.ts:1094`.

### 5.9 Home has one slip; Settings keeps its counts (2 min)
Steps: on Home, look at what sits under the capture controls. Then Me, "Where your letters live".
Expected: Home shows at most one card or line (a waiting letter, a past letter, or nothing), never two, and no number of things waiting. Settings may show a count, for example "2 recordings on this phone are not part of a letter yet. They stay on this phone." Counts in Settings are allowed (CR-269).
Proves: NS-50-R11 as ruled by CR-269 (#2384 erratum E102; tests #2371, #2373). Words: `strings.en.ts:917`.

### 5.10 The app switcher hides a letter (1 min)
Steps: with App lock off (Me, Privacy), open a letter. Swipe up and hold to show the app switcher.
Expected: the app's card shows a cover, not the letter's words.
Proves: #1442 (BL-1407). No words.

## 6. Second pass

Shorter. Same phone unless it says two phones. Each line: what to do, what you should see, the PRs.

### 6.1 Largest text (Settings, Accessibility, Larger Text, the largest size)
- Delete a letter: the toast's words sit above Undo and Close, nothing cut. #877 (BL-927).
- Review's fix rows show the parent's words whole. #893 (BL-928).
- The Book's title is not cut. #1671. The empty Book's heading is left-aligned. #1865.
- The letter page's top bar follows Back. #1717. "Size" sits beside "Aa" and wraps, never cut (`strings.en.ts:1345`). #1732, #1807.
- Play sits under the dateline. #1803. Read together's buttons are at the end of the scroll. #1720.
- One filled button pinned at the foot on the empty Book, Export and the end of Read together ("That's every letter so far."). #1396, #1478, #1475.
- First run: "Add another child" sits under the date block; the finale title keeps its last two words together. #1501, #1506. Queued: the stop screen heading does not end on one word, #2115.
- Queued: the export-ready heading wraps inside its row (#2337, #2351); End of book and Plus confirmed headings stay balanced (#2312).

### 6.2 VoiceOver
- The letter page dateline and the Me title are headings. #892.
- Review: an early stop and "Put back." are spoken. #1703.
- The letter's Delete row says what it does. #1708, #1859.
- Listen's ready line says what to double tap and is spoken whole. #2037, #2114.
- Live changes on the letter page and the state screens are spoken. #1891, #2181, #2118.
- The sign-in sheet reads as a sheet with a title (PV). #1713.
- First run: a tap on the waiting Continue moves focus to the name. #2200.
- Queued: "Asha is here?" on a child's settings while expecting reads "Opens a step to set Asha's birthday." #2314 (BL-1661).
- Queued: after Erase everything, VoiceOver says "Your books, letters, recordings and settings are erased from this phone." #2060 (destructive: run last, on the drill phone only).

### 6.3 Recording
- Pause a take: under "Paused." reads "If the phone locks while paused, the recording ends." (`strings.en.ts:257`). #1718 (BL-1787).
- One take past 30 minutes: "This is a long one. Finish whenever you like, or keep talking." (`strings.en.ts:254`). #1510 (BL-432). 31 minutes; run only if time allows.
- Review uses the letter page's player, and its position can be moved. #1711 (BL-1825).
- Without the speech download, Listen offers Type instead. #1956 (BL-1999).
- Not much today always answers. #1744 (BL-1723).

### 6.4 Reminders and asks
- Lock screen with names off: the body names no child. #1391, #1172.
- Turning names off clears notes already planned with names. #2215.
- Tap a reminder with the app closed: it opens where the note says. #1285.
- After a Yes to reminders, the reminder ask never comes again. #1419. Two asks a day at most, none while recording or exporting. #1742, #1800.
- A quieted book gives the evening note nothing. #2133.

### 6.5 Account (PV, staging test account)
- A wrong code, and the pause ending, say "You can type a code again." and the field takes focus (`auth.en.ts:118`). #1766 (BL-476). Needs five wrong codes and 15 minutes: only on a spare account.
- Sign-in error words match the cause. #1518 (BL-452). Sign-in buttons give no tap buzz. #2091.
- The consent words say usage only. #1999 (BL-389). Privacy's sensitive-data row follows a later answer. #1555.
- An account with consent still to give sees "Finish setting up to open your book here." (`auth.en.ts`, `newPhone.consentBody`). #1126.
- A second account on the same phone sees a held screen, never the first account's book. #871, #879.
- Keep the book is offered once more after the third letter while signed out; its sheet has Close in the header. #1331, #1465, #1466.
- The early-end line shows on the next Account visit. #2239.
- Erase this phone only on a signed-in phone, and a book in Recently deleted at first sign-in. #2222, #2116.
- Delete account flows only if the row shows (section 2): #1333, #1514, #1758, #1761, #2120, #2144, #2166, #2191, #2217, #2231. Queued: the row also shows while new Terms are owed, #2329.
- Queued: on the code step, "Your letters are still on this phone." shows when the only book is hidden. #2273. Setup is in `docs/qa/DEVICE_TEST_PLAN.md` S1-27 row (n) on that PR.

### 6.6 Two phones (PV)
- Invite and join: the joined book with no name reads "You're in the book" (`packages/content/src/features/family.en.ts:116`). #2006, #2078, #2195, #2234, #1317, #1438.
- A book this phone has left opens as "Letters to Asha" (`packages/content/src/features/left-book.en.ts:11`), can be exported and its letters deleted, and takes no new letters. #1735, #1756, #1815, #1816, #1802.
- Book cards name the writer only when two people write. #2146. Letters synced in get a soft wash on the next Book open. #2197.
- The Family tab keeps invites while closed. #2103. A book not born yet has its own dateline there. #1266.
- Queued: a member who was removed gets "That letter wasn't restored. You're no longer part of its book." on Undo or Restore. #2352.

### 6.7 Export
- Export on a phone with a recording that has no letter: the file holds a `not-in-the-book/` folder (`packages/content/src/features/export.en.ts:185`). #2243, #2251 (BL-388).
- PV: the export carries the phone's copy of the consent record, and its README says usage only. #2094, #2008.

### 6.8 Words and motion (spot check while doing the above)
- No screen a parent reads says "transcription". #2054 (BL-393).
- Copy waves: #1136, #1137, #1134, #1272, #1142, #1492, #1494, #1715, #1783, #1784, #1644, #1767, #1768, #1445, #1437, #1184, #2188; prompts #1171 (library version 5), #681, #1032. Read for anything that sounds wrong; there is no single step for these.
- With Reduce Motion on, moves become fades. #1443. Moving loops stop by themselves after 30 seconds. #1731, #1798. Hairlines and progress lines are visible on light and dark. #2154, #2253.
- Recently deleted shows on the first screen while a deleted book waits. #1584 (BL-776).
- A baby born early can leave the before-birth state before the due date. #1511 (BL-472).
- No App lock offer appears on first run. #1128.

## 7. Not covered

What a phone cannot show here, or what this plan could not check.

Behind a flag no `eas.json` profile turns on (76 merged PRs and these queued ones). Nothing to see unless the EAS environment sets the flag:
- Photos with a letter, the Photos lens, picture export: #835 to #840, #1340, #1365, #1388, #1389, #1474, #1581, #1585, #1608, #2095, #2110, #2111, #2155, #2229, #1237; queued #2083, #2388.
- Find: #881 to #885, #894, #895, #1208, #1241, #1307.
- Moments: #1414, #1417, #1421, #1435, #1446, #1447, #1477, #1479, #1481, #1482, #1528, #1532, #1561, #2084, #2113, #2230.
- Library and typed days: #1175, #1226, #1239, #1529, #1557, #1559, #1560, #1613, #1620, #1652, #2101, #2165, #2168, #2178, #2201, #2246; queued #2061, #2321.
- Read the year and "Read from here": #1565, #1569, #2097.
- Signing as someone else on Review: #2093, #2179, #2216; queued #2361, #2379, #2358 (the refusal when a typed From name is over 30 under the pause). `EXPO_PUBLIC_SIGN_AS_OTHER` is in no profile (`apps/mobile/src/lib/capture/sign-as-other.ts:22`).
- Others: #1672 (backup line), #1230 (new-device email), #1728 and #1795 (Erase now while signed in, held), #1874 (right-to-left, English only), #866, #1554, #1804 (words not drawn).

Cannot be reached on a phone in this run:
- Timed Undo windows (#2353): no Undo has a timer while photos are off.
- The letter page's Undo reached from Home's "A month ago" (#2362): needs a letter a month old.
- The refused-region screen and its words (#1243, #1998, #1906; queued #2297, #2364, #2372, #2352 part 1): needs a refused place.
- Launch recovery and the crash body (#1505, #1765, #2134): needs a failed launch.
- A recording whose delete failed three times (queued #2266), a full disk during export (#2236), an export over 4 GB (queued #2252).
- Plus screens (#1723, #1867): the `.preview` app cannot load Plus (TESTFLIGHT.md step 2.5).
- The store-build Welcome line (queued #2270): alpha builds show the test note instead.
- The stop screen held open across 24 hours (#1463; queued #2264). Android (queued #2011).
- "That letter wasn't restored." (queued #2299): the phone cannot be made to refuse on demand.
- Change words on a letter in a deleted book (queued #2386): reachable only by restoring one letter of a deleted book.
- A forced sign-out saying why (queued #2332): needs the sign-everyone-out switch on staging.
- Signed-in Erase this phone only words (queued #2331): no screen draws them yet.
- Analytics (queued #1086, #2366, #2367, #2381; merged wire-name PRs): analytics is off in both profiles.

Not verified by this plan:
- Which build is on TestFlight now (section 1).
- The EAS `preview` environment's flags and the hosted email code length (6 today per `docs/ops/AUTH_SETTINGS.md`; unverified).
- Placement on screen, VoiceOver order and large-text layout: every expected result here is read from source and PR bodies, not seen on a phone.
- The merged-item sort in section 3 is by title and files; the 121 "nothing on screen" items were not each opened.
- "Settings counts" in the task was read as CR-269 (the Settings lines keep their counts; Home shows none). If Karma meant another change, it is not in this plan.
