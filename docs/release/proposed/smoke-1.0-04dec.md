# Device smoke plan: the 4 Dec 2026 release build

What this is: the steps one person runs on an iPhone to see every change a parent can see that reached `develop` after the build now on TestFlight, plus the open pull requests in the queue that change what a parent sees.
Date: Fri 4 Dec 2026. Owner: stream 3 (QA). Status: proposed. Asked for by Karma (CTO), 4 Dec 2026.
Open-PR list read at 18:31 UTC on Fri 4 Dec 2026. Merged scope read at `develop` `b08af487` (11:27 UTC 4 Dec). Before the run, list what merged after the cutoff (section 3).

## 1. The build this plan starts from

Not pinned with certainty. The repo cannot show a build made on the founder's own computer, and the EAS build page and TestFlight are not readable from here. What the repo and GitHub Actions do show:

| Evidence | What it says |
|---|---|
| `testflight.yml` run 42977800495 (run 26), Wed 11 Nov, 07:12 UTC (Tue 10 Nov, 11:12 PM PT) | The last run whose "Build on EAS" step succeeded and submitted. Profile `preview`, commit `db97d13ba43b1ff2c357ce0af21ed9e25e843cd3`, build 1.0.0 (14). Its log ends "Submitted your app to Apple App Store Connect!" |
| `testflight.yml` run 42907784682 (run 24), created Tue 10 Nov, 21:43 UTC (1:43 PM PT); its job ran 06:33 to 06:48 UTC Wed 11 Nov | The last servers-off build. Profile `testflight`, commit `6800a54f49dbcf7a03ee2da2febe3eda16c245d0`, build 1.0.0 (13), submitted |
| `testflight.yml` runs 27 and 28 (24 Nov) | Pull request runs; skipped, built nothing |
| `release-ios.yml`, 4 runs (19, 22 and 24 Nov) | Each ran only its `checks (G2)` job; no build step ran |
| Tags and branches | No `ios-v*` tag. `release/1.0` exists at `7429febb` (24 Nov) with no build from it |
| `docs/release/PIPELINE_LEDGER.md`, `docs/release/DISPATCH-LOG.md` | The ledger was last generated 1 Nov; the dispatch log has no rows. Neither names a later build |
| `docs/release/1.0.0.md` rows 27 and 28 | "which build is on TestFlight now is not visible from the repo [UNVERIFIED]" |

Lower bound used here: `db97d13b` (build 14). Every change below merged to `develop` after it. A tester holding build 13 (servers off) also lacks the 21 first-parent commits from `6800a54f` to `db97d13b`; those are the account-first slices (#722, #724, #728 and their fixes), which show only with servers on.
Check before the run: in App Store Connect, TestFlight, the newest build of the `.preview` app. If it is later than 14, it was built off CI and its commit is unknown here, so this list is a superset.
This plan assumes tonight's build is an alpha from `develop` through `testflight.yml` (`docs/release/TESTFLIGHT.md`). If it is a release candidate from `release/1.0` through `release-ios.yml`, it uses the `production` profile (Delete account on), and its content is `release/1.0` plus cherry-picks, not `develop`. This list does not fit that build; say so before the run.

## 2. Which build each item needs

Read from `apps/mobile/eas.json` on `develop` at `b08af487`.

| Short name | Profile | What a parent gets |
|---|---|---|
| TF | `testflight` (lines 84 to 104) | Servers off: no sign-in, no account, no sync. Tabs Home, Book, Me |
| PV | `preview` (lines 40 to 61) | Servers on against staging: sign-in, sync, co-parent invites |

Both profiles set every media flag off: `EXPO_PUBLIC_PHOTOS`, `MEDIA_METADATA`, `LIBRARY_CHOOSER`, `PHOTO_MOMENTS`, `MOMENTS_BACKGROUND`, `VIDEO`, `OCCASIONS` are `off`. Neither sets `EXPO_PUBLIC_ACCOUNT_DELETION`, so the Delete account row is hidden unless the EAS `preview` environment sets it (`docs/release/TESTFLIGHT.md` step 9).
No profile sets these, so their features are dark: `EXPO_PUBLIC_BOOK_SEARCH` (Find), `MOMENTS_TAB`, `READ_THE_YEAR` (year rows and "Read from here"), `SIGN_AS_OTHER` (the From line on Review), `DAYS`, `TYPED_DAYS`, `BACKUP_LINE`, `NEW_DEVICE_EMAIL`, `SERVER_ERASE`. The EAS `preview` environment on expo.dev could still set one; the repo cannot read it. If the phone shows any of them, write it down: the build is not what `eas.json` says.

Any account and email-code item needs PV and drill data only (`docs/qa/run-sheets/README.md`, "Drill identities"). Never the family phone. Two drill accounts:
- Account 1, for the first pass: a drill account that has never made a book. Only such an account reaches the promise and the child step after sign-in. An account that already holds a book opens "Opening your book." and then Home; a returning account with no book gets "No book here yet" (`apps/mobile/src/lib/first-run/gate.logic.ts:125-131`, `new-phone.logic.ts:63-64`). Use a drill mailbox alias that has never signed in. The spare aliases in the README are kept for named steps, so ask the founder for a new one if none is free. The first pass makes the drill book "Asha" under this account, and 5.4 to 5.8 run on that book.
- Account 2, for the second pass: a second drill account that has never made a book (6.5).
The second child in 6.9 is the drill name "Asha Two". The README names only Asha; this keeps the second book plainly a drill book.

## 3. What is in scope, and the counts

Merged after `db97d13b` (Wed 11 Nov, 07:03 UTC) up to `develop` at `b08af487` (11:27 UTC 4 Dec): 1380, from two sources.
- The local clone is shallow. Its `develop` history starts at `e4501012` (#874, Fri 20 Nov, 13:00 UTC), a commit with no parents. `git log --first-parent origin/develop` there gives 1329 commits, #874 included.
- The gap from 11 Nov 07:03 to 20 Nov 13:00 UTC comes from GitHub: `gh api -X GET search/issues -f q='repo:thesaurabhpareek/earlyletters is:pr is:merged base:develop merged:2026-11-11T07:03:30Z..2026-11-20T13:00:53Z'` gives 52 PRs. One is #728, which is `db97d13b` itself. That leaves 51.
- 1016 dropped (981 from the clone, 35 from the gap): they touch no path a parent sees (`apps/mobile/src/**`, `packages/content/src/**` other than email, store, website and release text, `packages/core/src/**`). Tests, docs, CI, harness, server and web.
- 364 touch those paths (348 and 16). 162 change what a parent sees: 105 on both builds, 57 on PV only. 79 sit behind a flag no profile turns on (section 7). 123 change nothing on screen (logic, data rules, analytics names, tests and docs inside the app folder, web only).
- The 16 from the gap: on both builds #699, #720, #738 (the three tabs and the Me tab), #801 (capture reliability), #828 (one capture entry), #832 (a let-go draft leaves no recording), #901 (Reminders skip a quieted book). PV only: #737 (new account to the child step), #764 (Opening your book on a new phone), #803 (export during an open deletion request), #825 (the birthday control when the name is optional). Behind the photos flag: #834, #841, #842. Nothing on screen: #824 (a failure path, section 7), #869 (an account reader).
- These were sorted by title and touched files, with the PR body read for each item in the first pass and for each of the 16. The other merged items were not each read line by line.

Queued (open PRs at 18:31 UTC on Fri 4 Dec 2026, any base): 160. 93 touch no phone path. 67 do; the visible ones are in this plan, marked "queued". A queued item is tested only if its PR merged before the build's commit. Fill in the last column before the run (`gh api repos/thesaurabhpareek/earlyletters/pulls/<n> --jq .merged_at`).
Before the run, on the build day, list every PR merged into `develop` after the cutoff: `gh api -X GET search/issues -f q='repo:thesaurabhpareek/earlyletters is:pr is:merged base:develop merged:>=2026-12-04T18:31:52Z' --jq '.items[] | [.number, .title] | @tsv'` (or `git log --first-parent --since=2026-12-04T18:31:52Z origin/develop`). Any of them that changes a phone path and is not named here is not in this plan; note it before you start.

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
| The three promises as one even group (5.3 step 1) | #2395 | TF or PV | |
| A tap on the red disc on Listen pauses the take; pausing moves nothing (6.3) | #2400 | TF or PV | |
| Export everything gives VoiceOver its reason while there is no letter (6.7) | #2394 | TF or PV | |
| Photos off | `eas.json` (no PR) | TF and PV | n/a |
| Refusal when signing as someone else | #2361, #2379, #2358 | none (flag off, section 7) | |

## 4. Before you start

- One iPhone, the build installed fresh from TestFlight, and account 1 (section 2). For the second pass, a second iPhone and account 2.
- Settings, Accessibility, VoiceOver: know the triple-click shortcut. Display and Text Size: know where Larger Text is.
- A stopwatch. A notes app for what you see. Screenshots stay in your own storage.
- Mark each item PASS, FAIL (with what you saw), N/A (with why) or BLOCKED.

## 5. First pass, about 30 minutes

One phone, PV build, fresh install, signed in with account 1 (section 2), in this order: 5.2, 5.3, 5.1, then 5.4 to 5.7 (5.8 runs inside 5.6, after its step 2). The minutes add up to 30, plus the speech download and the one-minute resend wait. On TF, skip 5.2; in 5.3 there is no "Signed in as" line, the name field reads "Name", and the birthday shows only once a letter is typed (#825 changes PV only).

### 5.1 The version and the Me tab (1 min, right after 5.3)
Steps: when first run ends, tap Me. Read the top card (there is no row named "Account"). Scroll to the end.
Expected on PV: the top card is titled with the name the letters are signed as ("Mama" after 5.3), with "Signed in with email" under it. The last row is "Version", reading "1.0.0 (N)" with N above 14.
Expected on TF: the top card reads "Mama" with "On this phone" under it; the signed-in part (#738) is N/A. The Version row is the same.
Proves: the build is newer than the lower bound; the Me tab signed in, #738 (PV only). Words: the card, `apps/mobile/src/components/settings/settings-home.logic.ts:65-76`; `packages/content/src/features/auth.en.ts:301` ("Signed in with email"), `packages/content/src/strings.en.ts:1448` ("On this phone"), `:1500` ("Version") and `:1503` ("{version} ({build})").

### 5.2 Sign in with an email code (PV only, 8 min)
Steps:
1. "Are you 18 or older?": tap Yes, tick the box, tap Continue.
2. On the welcome, tap "Sign in with email". Type account 1's address. Tap "Send link".
3. With VoiceOver on, wait the one minute and tap "Send a new email" once. Turn VoiceOver off.
4. Open the newest email. Count the digits in its code and write the number down.
5. On "Check your email", type one digit by hand. Then copy the code from the newest email and paste it into the field.
6. If step 5 sent a wrong code (rows 1 and 2) or sent nothing: clear the field and type the code from the newest email by hand, digit by digit. If nothing has been sent when the last digit is in, tap "Continue".
7. Finish the consent screens as your run sheet says.

Expected, by what merged, for a 6-digit code:

| Merged | Step 5 (one digit, then paste) | Step 6 (6 digits typed by hand) |
|---|---|---|
| Neither #2275 nor #2378 | Sent at once and refused: "That code didn't match. Check the newest email, or send a new one." This uses one of five tries. Do not repeat | Sent at the sixth digit, and it signs in |
| #2275 only | 7 digits sent at once and refused (the edge #2275 names). Do not repeat | Not sent by itself. "Continue" is on from 6 digits, and tapping it signs in |
| #2275 and #2378 | Nothing is sent. The digits wait for "Continue" | Not sent by itself. "Continue" signs in |

For an 8-digit code (step 4 counted 8): without #2275 the field keeps 6 digits and sends them, so no code can sign in on this build. Stop, mark 5.2 FAIL with "8-digit code, build expects 6", and do not use up the tries. With #2275, step 6 signs in at the eighth digit or on "Continue".
Step 3: with #2273 merged VoiceOver says "A new email is on its way."; without it, nothing is spoken.
Proves: CR-189 (#2275, #2378); BL-489 (#2273); the hosted code length (step 4). Words: `packages/content/src/features/auth.en.ts:92` ("Check your email"), `:99` ("Continue"), `:101` ("Send a new email"), `:103` ("A new email is on its way."), `:230` (wrong code line). The code length rule: `apps/mobile/src/lib/auth/email.ts:28-29` on `develop` (6 unless `EXPO_PUBLIC_EMAIL_OTP_LENGTH` says otherwise; #2275 makes it 8 and accepts 6).
Stop rule: never type more than one wrong code. Five wrong codes pause typing for 15 minutes (`auth.en.ts:231`).

### 5.3 The promise and resuming first run (4 min)
Needs account 1, which has never made a book. With an account that has one, the app opens "Opening your book." and then Home, and this item is N/A.
Steps:
1. On the promise screen, read the title and the line under it. Tap "Continue".
2. On the child step, before typing anything, look at the name field, the date block and the lines under it. Then type "Asha" and choose a birthday. Do not tap Continue. Do not tap "Use another account" (it signs out).
3. Force-quit the app (swipe it away in the app switcher). Open it again.

Expected:
- Step 1: the promise reads "It stays in your words." then "Every word we change is marked, and your original recording is kept unchanged. We never rewrite your words, shorten them or write for you." The button reads "Continue". Queued #2395: with it merged, the three promises sit together straight under the title, each with an icon, all in the same size and colour of text, and the sample comes after them. Without it, the first promise is plain text under the title and the other two (recording, private) are below the sample in smaller, lighter text. Mark which you saw.
- Step 2: the field reads "Name, if you like" with "You can add a name later." The birthday control is there before any letter is typed. Under the date block: "Signed in as" with account 1's masked address, and "Use another account".
- Step 3: the app opens on the child step with "Asha" and the birthday still filled in.
Proves: #1499 (BL-424), queued #2395 (BL-424), #1431 (D-133), #1743 (BL-1816); a new account goes to the child step, #737; the date control with an optional name, #825. Words: `strings.en.ts:82`, `:86`, `:95`, `:106` and `:107` (the name field), `:132` ("Signed in as {email}."), `:138` ("Use another account").
Then finish first run: Continue, choose "Mama", tap "Sign my letters". Tap "Not now" on the speech download card only if you will type; to record, download on Wi-Fi. Then run 5.1.

### 5.4 Photos are off, and three tabs (2 min)
Steps: look at Home, then the Book, then (in 5.5) Review.
Expected: no "Start from a photo" button on Home. No "Show letters by" row with "Months" and "Photos" on the Book. Nothing on Review offers a picture. The tab bar shows exactly Home, Book, Me: no Moments tab and no Family tab.
Proves: `EXPO_PUBLIC_PHOTOS=off` (`apps/mobile/eas.json:53` and `:97`); `MOMENTS_TAB` is set in no profile; three tabs in every build and Family never a tab, #699, #720, #737. Words that must not appear: `packages/content/src/features/photos.en.ts:10`, `:37`, `:41`. Tabs: `strings.en.ts:61-63`.

### 5.5 Record a letter, Review, the day it is about (7 min)
Steps:
1. On Home, start a recording, say nothing, and tap "Finish" within a second.
2. On the screen that follows, tap "Let it go" and confirm.
2a. Force-quit the app (swipe it away in the app switcher). Open it again and look at Home.
3. On Home, record about 20 seconds with a filler word or two ("um", a repeated word). Tap "Finish".
4. While the words are written, read the waiting card.
5. On Review, look under the header. If small fixes were made, a row says how many; tap it to open and close it.
6. Tap the date line under the Review title. In the sheet "When was this?", tap "A month", choose an earlier month, then tap "Save". Closing the sheet without "Save" keeps the old date.
7. Read the line under each of the two buttons at the foot. Tap the add button ("Add to Asha's book").
8. Open the Book.

Expected:
- Step 1: "That was very short" with "Keep it, or let it go?", and Let it go offered first, not the failed heading.
- Step 2: a confirm comes before anything is removed. After it, nothing waits on Home for that take.
- Step 2a: after the relaunch, Home shows no waiting card. A card reading "Recorded before the app closed." (with "Read it back") or "The recording ended before any sound came in." is a FAIL for #832: the launch sweep found the let-go take's file still on the phone and, with a book open, made it a draft again (`apps/mobile/src/lib/capture/sweep.logic.ts:189`; the card words from `apps/mobile/src/components/tonight/draft-card.logic.ts:59-60`, `strings.en.ts:285` and `:425`). The sweep runs only at launch, so the relaunch is what makes this visible.
- Waiting card: "Listening back to what you said. Your voice is kept. You can close this and come back to it from Tonight." (The tab is named Home; note it if it reads oddly, it is not a fail here.)
- Review opens folded: one row "N small fixes, marked in your words." (or "1 small fix, ..."), the fix rows hidden until tapped. With VoiceOver on, it opens unfolded.
- Under the add button: "It goes in the book, and Read together can play it." Under "Keep private": "It stays in your book, marked Private, and Read together skips it."
- The letter is in the month you chose in step 6, not this month.
Proves: the very short take and the confirmed Let it go, #801 (BL-379); a let-go take leaves no recording, #832 (step 2a); Speak starts through the one capture entry, #828; #1509 (BL-399), #1833 (BL-1984), #2136 (BL-945). Words: `strings.en.ts:408` and `:409` (short take), `:321` ("Let it go"), `:322` ("Let this recording go?"), `:383` ("A month"), `:42` ("Save"), `:397`, `:445`, `:446`, `:524`, `:527`, `:530`, `:531`. The sheet saves only on "Save": `apps/mobile/src/components/book/date-sheet.tsx:73-79`.

### 5.6 Change words, and Undo on the Book (5 min)
Steps:
1. Open the letter from the Book. Tap "Change words". Change one word. Save.
2. On the letter page, tap "Put it back" on that change.
3. Run 5.8 now, while this letter is still open (this step deletes the only letter). Then tap Delete, then "Delete letter".
4. On the Book, see the toast. Tap the Home tab, then the Book tab again.
5. On Home, tap "Not much today". Read the line, tap its Undo.
6. Tap "Not much today" again. On the Book, press and hold the "A quiet day" row for about half a second (a tap does nothing; the hold removes it at once, `apps/mobile/src/components/book/quiet-day-row.tsx:34-35`) so "Mark removed." shows. Tap the Home tab, then the Book again.

Expected:
- Step 1: the letter shows the new word. Step 2: the word is back as kept, with "Put back." shown.
- Step 3: back on the Book, "Letter deleted." with Undo and Close. No timer.
- Step 4: the toast is gone after leaving the Book, and no Undo comes back.
- Step 5: "Marked as a quiet day." with Undo; Undo removes the mark and the line leaves.
- Step 6: with #2317 merged, "Mark removed." and its Undo are gone after leaving the Book. Without #2317 the toast can stay on other tabs; mark which you saw.
Proves: #2096 (BL-413); Not much today through the one capture entry, #828; queued #2317 (BL-954) and #2350 (BL-2339). Words: `strings.en.ts:463` ("Change words"), `:461` ("Put it back"), `:462` ("Put back."), `:938` ("Letter deleted."), `:373` ("Marked as a quiet day."), `:630` ("Mark removed.").

### 5.7 Home has one slip; Settings keeps its counts (2 min)
Steps: on Home, look at what sits under the capture controls. Then Me, "Where your letters live".
Expected: Home shows at most one card or line (a waiting letter, a past letter, or nothing), never two, and no number of things waiting. Counts in Settings are allowed (CR-269), for example "2 recordings on this phone are not part of a letter yet. They stay on this phone." Expect no such row on this phone: the row counts only recordings found at launch while no book was open (`sweep.logic.ts:190`, read at `apps/mobile/src/app/settings/where-letters-live.tsx:36` and `:78-80`). With a book open, a stray recording becomes a waiting card on Home instead, which 5.5 step 2a checks. This row cannot show #832.
Proves: NS-50-R11 as ruled by CR-269 (#2384 erratum E102; tests #2371, #2373). Words: `strings.en.ts:916` and `:917`.

### 5.8 The app switcher hides a letter (1 min)
Steps: run this inside 5.6, after its step 2, on the letter that is open there (5.6 step 3 deletes the only letter). App lock is off on a fresh install, so do not leave the letter to check it. Swipe up and hold to show the app switcher, then go back to the app.
Expected: the app's card shows a cover, not the letter's words.
Proves: #1442 (BL-1407). No words.

## 6. Second pass

Shorter. Same phone unless it says two phones. Each line: what to do, what you should see, the PRs. 6.9 and 6.10 are full items moved here from the first pass to keep it near 30 minutes.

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
- TF only; N/A on PV. The row shows only on a phone that has never signed in (`localDeletionAllowed()`, `apps/mobile/src/app/settings/index.tsx:190`). PV opens on the account-first Welcome, and its only unsigned way into the app is "Start on this phone" on the outage or offline screen (`apps/mobile/src/lib/first-run/gate.logic.ts:120-122` and `:151-159`, `auth.en.ts:142`); a phone signed in during this run fails the check. Steps on TF: Me, tap "Erase everything on this phone" (`strings.en.ts:1002`), then "Erase everything" (`:1025`), then "Erase" in the confirm (`:1029`). After that confirm, a Face ID or passcode sheet asks, with the reason "Confirm it is you to erase this phone" (proposed words, `apps/mobile/src/lib/security/copy.ts:4`; `apps/mobile/src/app/settings/erase.tsx:85`). Cancel it: nothing is erased and no message shows. Run it again and pass the check: the erase runs. With no passcode set on the phone, the confirm runs alone. #1124 (FR-SEC-06). Destructive: run last, on the drill phone only.
- Queued, TF only (as above): after Erase everything, VoiceOver says "Your books, letters, recordings and settings are erased from this phone." #2060 (destructive: run last, on the drill phone only).

### 6.3 Recording
- Pause a take: under "Paused." reads "If the phone locks while paused, the recording ends." (`strings.en.ts:257`). #1718 (BL-1787).
- Queued: during a take, tap the red disc itself (not the Pause button). With #2400 merged, the take pauses, and a second tap on the disc keeps talking, as the Pause and Keep talking button does. Pausing moves nothing: "Say it however it comes." (`strings.en.ts:251`) and the lock note keep their places and only fade. Without #2400, a tap on the disc does nothing during a take, and pausing shifts the lines. #2400 (BL-417).
- One take past 30 minutes: "This is a long one. Finish whenever you like, or keep talking." (`strings.en.ts:254`). #1510 (BL-432). 31 minutes; run only if time allows.
- Review uses the letter page's player, and its position can be moved. #1711 (BL-1825).
- Without the speech download, Listen offers Type instead. #1956 (BL-1999).
- Not much today always answers. #1744 (BL-1723).

### 6.4 Reminders and asks
- Lock screen with names off: the body names no child. #1391, #1172.
- Turning names off clears notes already planned with names. #2215.
- Tap a reminder with the app closed: it opens where the note says. #1285.
- After a Yes to reminders, the reminder ask never comes again. #1419. Two asks a day at most, none while recording or exporting. #1742, #1800.
- A quieted book gives the evening note nothing, and no month or birthday note. #2133, #901.

### 6.5 Account (PV, drill accounts 1 and 2)
- A wrong code, and the pause ending, say "You can type a code again." and the field takes focus (`auth.en.ts:118`). #1766 (BL-476). Needs five wrong codes and 15 minutes: only on a spare account.
- Sign-in error words match the cause. #1518 (BL-452). Sign-in buttons give no tap buzz. #2091.
- The consent words say usage only. #1999 (BL-389). Privacy's sensitive-data row follows a later answer. #1555.
- An account with consent still to give sees "Finish setting up to open your book here." (`auth.en.ts`, `newPhone.consentBody`). #1126.
- A second account on the same phone sees a held screen, never the first account's book. #871, #879.
- Keep the book is offered once more after the third letter while signed out; its sheet has Close in the header. #1331, #1465, #1466.
- The early-end line shows on the next Account visit. #2239. Queued #2256 changes that line's words (`authCopy.account.signOutEarly`); with it merged, read "Your newest letters are kept on this phone. They're sent once you sign in to this account and Sync is on." as the line, not a fail.
- Erase this phone only on a signed-in phone, and a book in Recently deleted at first sign-in. #2222, #2116.
- Sign out from Me (tap the top card to open Account): Me shows "Not signed in" with "Sign in" (`auth.en.ts:294`, `:297`), and the book stays on the phone. #738.
- Sign-out clears the first-run draft (second phone, fresh install). Sign in with account 2. On the child step, type "Asha" and choose a birthday. Tap "Use another account". Back on the Welcome, sign in with account 2 again. Expected: the child step opens empty, with no name and no date from before. #1879 (BL-2002). The sign-outs #1879 mainly fixes (Settings, forced, under 18, "Try another way") are not reachable from the child step, so this path passed before #1879 too when sign-out finished; it still checks that the draft goes.
- Then, on the same phone, tap "Use another account" again and sign in with account 1, which holds Asha's book from the first pass. Expected: "Opening your book.", then Home with Asha's book, not the child step. #764 (S17 tier 0). Words: `auth.en.ts:159`.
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
- Queued: Export everything says why it waits. Needs a book with no letter. On PV: run this right after 5.6, before anything else adds a letter; the book has no letter left (quiet-day marks are never counted as letters, `apps/mobile/src/lib/export/device.ts:280`). On TF: after the Erase everything item in 6.2 (run last), make the drill book again (first run: "Asha", a birthday, "Mama"). Me, "Export your book" (`strings.en.ts:1481`). The line "You can export once the book has a letter." shows above the disabled button (`packages/content/src/features/export.en.ts:22`). With VoiceOver on the button, with #2394 merged it reads that line as its hint; without #2394 it gives no reason. #2394 (BL-425).
- PV, only if the Delete account row shows (section 2): with a deletion request open, Export still holds the letters the request moved to Recently deleted. Cancel the request after. #803 (BL-446).

### 6.8 Words and motion (spot check while doing the above)
- No screen a parent reads says "transcription". #2054 (BL-393).
- Copy waves: #1136, #1137, #1134, #1272, #1142, #1492, #1494, #1715, #1783, #1784, #1644, #1767, #1768, #1445, #1437, #1184, #2188; prompts #1171 (library version 5), #681, #1032. Read for anything that sounds wrong; there is no single step for these.
- With Reduce Motion on, moves become fades. #1443. Moving loops stop by themselves after 30 seconds. #1731, #1798. Hairlines and progress lines are visible on light and dark. #2154, #2253.
- Recently deleted shows on the first screen while a deleted book waits. #1584 (BL-776).
- A baby born early can leave the before-birth state before the due date. #1511 (BL-472).
- No App lock offer appears on first run. #1128.

### 6.9 The Book header, Quiet, and two books (4 min; moved from the first pass)
Steps:
1. On the Book, tap the round button at the top right (VoiceOver: "More for this book").
2. Tap "Quiet this book". Open the sheet again and tap "Turn Quiet off".
3. Me, tap "Add a child" (its own row under the children list). Type the name "Asha Two", choose a birthday, and tap the form's add button.
4. Go to Home.
5. Open "More for this book" on the Book again.

Expected:
- Step 1: a sheet titled "More for this book" with "Quiet this book". No gear on the Book header.
- Step 2: toast "Asha's book is quiet for you.", then "Quiet is off for Asha's book."
- Step 3: the app returns to the Book, and the new child is now the open book (`apps/mobile/src/components/child/add-child-form.tsx:80` and `:83`).
- Step 4: Home shows "For Asha Two" with a chevron above the dateline; tapping it opens "Whose book?" with both books. With one book this row is absent.
- Step 5: the sheet, now for Asha Two's book, also has "Hide this book".
Proves: #2128 (BL-938), #1577 (BL-985), #2121 (BL-941). Words: `strings.en.ts:590`, `:1224`, `:1226`, `:1227`, `:1228`, `:1171`, `:1173`, `:1208`.

### 6.10 Reminders (4 min; moved from the first pass)
Steps:
1. Me, Reminders. Turn the switch on. When iOS asks, tap Don't Allow.
2. Open iOS Settings from "Open Settings", allow notifications, come back.
3. Read the footer under the switch.
4. Change Asha's name to "Asha Drillbook Long Name Check" (30 characters, child settings). Turn on "Names in notifications". Look at "How it will look".

Expected:
- Step 1: the switch draws off, "Not sending yet." under its title, and a "Notifications are off" card with "Open Settings". The choices stay on screen while the alert is up.
- Step 2: the switch is on.
- Step 3: "Changes save as you go." With #2391 merged, it goes on: "Reminders ease off by themselves after a few weeks, and start again when you save a letter."
- Step 4, with #2363 merged: the preview title is never cut and never longer than 40 characters; a title that would pass 40 with the name shows its names-off form ("A minute to write?", "A minute for the book?" or "Say a few words"). Without #2363: a long named title such as "A minute for <name>?" can show in full. Either way, which evening line shows depends on the day.
Then change the name back to "Asha".
Proves: #2212 and #2249 (BL-428); queued #2391 (BL-428), #2363 (BL-2323). Words: `packages/content/src/features/reminders.en.ts:85`, `:70`, `:72`, `:78`, `:79`, `:17`, `:19`, `:22`; named titles `strings.en.ts:787`, `:789`, `:792`; "Names in notifications" `strings.en.ts:1094`.

## 7. Not covered

What a phone cannot show here, or what this plan could not check.

Behind a flag no `eas.json` profile turns on (79 merged PRs and these queued ones). Nothing to see unless the EAS environment sets the flag:
- Photos with a letter, the Photos lens, picture export: #835 to #840, #1340, #1365, #1388, #1389, #1474, #1581, #1585, #1608, #2095, #2110, #2111, #2155, #2229, #1237, #834, #841, #842; queued #2083, #2388.
- Find: #881 to #885, #894, #895, #1208, #1241, #1307.
- Moments: #1414, #1417, #1421, #1435, #1446, #1447, #1477, #1479, #1481, #1482, #1528, #1532, #1561, #2084, #2113, #2230.
- Library and typed days: #1175, #1226, #1239, #1529, #1557, #1559, #1560, #1613, #1620, #1652, #2101, #2165, #2168, #2178, #2201, #2246; queued #2061, #2321.
- Read the year and "Read from here": #1565, #1569, #2097.
- Signing as someone else on Review: #2093, #2179, #2216; queued #2361, #2379, #2358 (the refusal when a typed From name is over 30 under the pause), and #2396 (Review reads a kept letter's own signature once, never the parent's after a failed read; stacked on #2379). `EXPO_PUBLIC_SIGN_AS_OTHER` is in no profile (`apps/mobile/src/lib/capture/sign-as-other.ts:22`).
- Others: #1672 (backup line), #1230 (new-device email), #1728 and #1795 (Erase now while signed in, held), #1874 (right-to-left, English only), #866, #1554, #1804 (words not drawn).

Cannot be reached on a phone in this run:
- Timed Undo windows (#2353): no Undo has a timer while photos are off.
- The letter page's Undo reached from Home's "A month ago" (#2362): needs a letter a month old.
- The refused-region screen and its words (#1243, #1998, #1906; queued #2297, #2364, #2372, #2352 part 1): needs a refused place.
- Launch recovery and the crash body (#1505, #1765, #2134): needs a failed launch.
- Failure paths: Let it go when the recording will not delete keeps the row (#824), a retry of a failed Erase everything (#2102), a failed Let it go keeps Review usable (#1556). The phone cannot be made to fail a file delete on demand.
- The very long letter line at 100,000 typed characters (#801, BL-378 part): not worth the time in a smoke run.
- Claim into an account that has a book (#737 part): needs a book made on the phone before sign-in, and PV's account-first first run offers that only through the local start fallback (`gate.logic.ts`, `localStartAllowed`).
- A recording whose delete failed three times (queued #2266), a full disk during export (#2236), an export over 4 GB (queued #2252).
- Plus screens (#1723, #1867): the `.preview` app cannot load Plus (TESTFLIGHT.md step 2.5).
- The store-build Welcome line (queued #2270): alpha builds show the test note instead.
- The stop screen held open across 24 hours (#1463; queued #2264). Android (queued #2011).
- "That letter wasn't restored." (queued #2299): the phone cannot be made to refuse on demand.
- Change words on a letter in a deleted book (queued #2386): reachable only by restoring one letter of a deleted book.
- A forced sign-out saying why (queued #2332): needs the sign-everyone-out switch on staging.
- Withdraw sensitive-data consent in Me, Privacy (queued #2278, BL-1040): stacked on the database PR #2271, so it cannot reach `develop` before that merges.
- Signed-in Erase this phone only words (queued #2331): no screen draws them yet.
- Analytics (queued #1086, #2366, #2367, #2381; merged wire-name PRs): analytics is off in both profiles.

Not verified by this plan:
- Which build is on TestFlight now (section 1).
- The EAS `preview` environment's flags and the hosted email code length (6 today per `docs/ops/AUTH_SETTINGS.md`; not readable from here, so 5.2 step 4 counts the digits on the phone).
- Placement on screen, VoiceOver order and large-text layout: every expected result here is read from source and PR bodies, not seen on a phone.
- The merged-item sort in section 3 is by title and files; the 123 "nothing on screen" items were not each opened, and are not listed here. The 51 gap PRs from GitHub were sorted by their touched files and the bodies of the 16 that touch a phone path.
- "Settings counts" in the task was read as CR-269 (the Settings lines keep their counts; Home shows none). If Karma meant another change, it is not in this plan.
