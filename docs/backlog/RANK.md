# Backlog rank

The order the dispatcher gives agents their tasks. One row per ranked backlog id; this file is the only place rank lives. How it is used and who recomputes it: `docs/agents/OPERATING_MODEL.md`, "Backlog rank". Checked by `scripts/agents/rank-check.mjs`.

Rules: ranks are 1..N, each used once, no gaps. Tier is T0, T1, T2 or T3 (T0 first). An id must be in `docs/BACKLOG.md` and not done or superseded. A ready agent row with no rank still runs, after the ranked rows, in file order. Ranking only orders; it never makes a row eligible (`proposed` rows stay undispatchable until Karma sets them `ready`).

Built 24 Nov 2026 from the product draft of the same day, the T0 verification and the T1 verification, against `origin/develop` BACKLOG.md (with the twelve bullet rows given headings, see the end of this file). Only rank-check was run on it; no row was re-read beyond what the two verification files and the draft record.

Tags in Why: **[V]** a verifier read the row to its Done-when or a decision or the queue and the Why says what was found; **[Vs]** the verifier read the Status, Mode, Owner and Depends on on 24 Nov and the tier is the rule default, not independently read; **[U]** not verified: tier from the rule (title, Status line and Depends on only), order kept from the draft. Counts: 685 ranked (T0 26, T1 214, T2 72, T3 373); [V] 61, [Vs] 62, [U] 562.

Order inside a tier: the verified rows follow the T0 verifier's corrected order and the T1 verifier's recomputed order; the [U] rows keep the draft order, which applied tier, then cost of delay divided by size, then fan-out, then risk flag, then lowest id (rule 4 and 5 below).

New proposed rows are not ranked yet: the filing PRs add compliance BL-2040 to BL-2059, design BL-2060 to BL-2079 and product BL-2080 to BL-2099 (the highest id on develop at the time of building was BL-2033; #1926 files BL-2034). Recompute after they merge. An unranked ready agent row still runs after the ranked rows.

Refreshed 4 Dec 2026: 99 rows that are now done or superseded were pruned, 25 ready agent rows that had no rank were added (T1 for the website, store-text and security-scan rows, T2 for the rest, tags not verified) and ranks were renumbered. The order of the surviving rows is unchanged from the 24 Nov build.

## The ranking

| Rank | Id | Tier | Why |
|---|---|---|---|
| 1 | BL-338 | T0 | [V] Critical: without published terms and sensitive-data rows every new account stops at "We couldn't finish setting up your account" (AUTH_SETUP 1.4); same gate as G7 and BL-1884; exec read (D-172) |
| 2 | BL-977 | T0 | [V] NS-09 persisted failure counter and R13/R15 test titles not built (status line: no discard.failures in apps/mobile/src); BL-1446 trigger needs it |
| 3 | BL-1446 | T0 | [V] Remove-now row for a recording that will not delete; depends on BL-925 and BL-977 (add BL-977 to Depends on); P1 holds the first store build; Karma sets ready |
| 4 | BL-551 | T0 | [V] ops_open_account_deletion migration not built (runbook underage-account.md lines 51, 65); D-170 item 4; must be on main before the production tag run; needs heading and Status line first |
| 5 | BL-559 | T0 | [V] Deleted books may still be claimed at first sign-in: books query in sync/ownership.ts has no deleted filter (letters query does); first test decides scope; needs heading |
| 6 | BL-553 | T0 | [V] Refused sign-up: screen built in #1243; remainder is DB-IP attribution, BL-1945 routing and exec read of words (XS to S); D-170 item 4; needs heading |
| 7 | BL-1944 | T0 | [V] Item 4 only (wire shape of the refusal path) is T0; rest of the row is T3; split or note on the row |
| 8 | BL-1945 | T0 | [V] Route Apple refusals to the BL-553 screen; remainder of D-170 item 4 refusal path (Google is after the first build, D-171); depends on BL-1944 |
| 9 | BL-1993 | T0 | [V] Terms 8.1 says a held letter "waits on your phone"; servers-on sync contradicts it; edit BOTH docs/legal/terms-of-service.md and drafts/store-1.0/terms-1.0.0.md before the sha256 retake |
| 10 | BL-1957 | T0 | [V] PR #1778 merged; remainder is one recorded line on who retakes the sha256 on published bytes (XS, was M); exec review of the 1.0.0 drafts not recorded |
| 11 | BL-1973 | T0 | [V] Code row; waits on BL-1957 then the exec reading of "initial or major"; must merge before the cut; queue row 6 SQL needs its sensitive-data row |
| 12 | BL-1974 | T0 | [V] Privacy label 2.2.0 option B disagrees with the build as it ships; label is entered at queue row 3, so merge before it; label files not opened by the filer |
| 13 | BL-555 | T0 | [V] No compliance_check row in DATA_CLASSIFICATION.md (921 lines); "founder merges (D-125)" is stale (D-168: Karma merges after exec read); needs heading |
| 14 | BL-554 | T0 | [V] Scheduled regulatory-watch job plus monthly check; D-170 item 4 names it; not in the RC build, place before public sign-up opens; needs heading |
| 15 | BL-1853 | T0 | [V] Frame 6 recapture ("Your book is private.", D-169 item 5) independent of the photo gate; caption and PNG fix first, then BL-340 captures all frames |
| 16 | BL-1871 | T0 | [V] Release PR into main and release/1.0; live blockers after the stale flips: BL-925, BL-977, BL-1446 (plus BL-551, BL-553, BL-559, BL-1973 to add); G2 and G3 not met on 24 Nov |
| 17 | BL-1873 | T0 | [V] Production half (queue row 5) needs the release PR on main first (16 migrations on develop not on main, G2); rows 1, 2, 4 can go now; physical act |
| 18 | BL-1884 | T0 | [V] Publish policy versions (queue row 6): waits on BL-1873, G7, BL-338, BL-1957, BL-1972, BL-1973, BL-1993; hashes retaken on final published bytes; physical act |
| 19 | BL-1870 | T0 | [V] App Review demo account: notes half can go any time; seed and sign-in check need production schema and published policy rows (after BL-1884; inference from the two rows); physical act |
| 20 | BL-1872 | T0 | [V] RC tag after BL-1871, BL-1873, BL-1884 (add the last two to Depends on); app-store Environment approval |
| 21 | BL-340 | T0 | [V] Screenshots from the RC: needs BL-1872 (the draft had it before the cut); row lacks Size, Done-when; drop "founder approval" (D-168); after BL-1853 |
| 22 | BL-1874 | T0 | [V] P0 device rows on the RC after BL-1872; SE 3 rows run simulated (D-172), no row may say tested on iPhone SE 3 |
| 23 | BL-1875 | T0 | [V] Submit: one-way, last and alone (queue row 9); after BL-340, BL-1870, BL-1874 (add BL-1884) |
| 24 | BL-1861 | T1 | [V] part 1 merged (#1680, #1824); rest is BL-1928. Edits DEVICE_TEST_PLAN.md, serialise with BL-1928 and BL-1935. |
| 25 | BL-777 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: The VoiceOver line after Erase everything says no more than the screen |
| 26 | BL-1989 | T1 | [V] #1830 merged the erase-all test; open part is the DATA_CLASSIFICATION 4.5 and data-policy 4.4 rows (not on develop: grep finds firstRun.draft only in BACKLOG.md). Status should say partly done; the ... |
| 27 | BL-1469 | T1 | [V] option (b) "servers-off Welcome line" no longer describes the store build (D-157, D-170). Ruling stands for a servers-off line only; Karma re-rules. |
| 28 | BL-1536 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Docs sweep of the old lock-screen reminder string, starting at notification-catalogue.md line 190 |
| 29 | BL-1624 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: AX5 checks C1 and C2 are name-only: state it as a floor and list what they do not cover |
| 30 | BL-1661 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Born-early row: pin what the screen passes, and check letters across the new birthday |
| 31 | BL-417 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Listening screen: the disc is the Pause control, the timer does not jitter, pause does not shift the layout [High] |
| 32 | BL-1045 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: modules/REVIEWED.sha256 manifest (NSC-01) |
| 33 | BL-928 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Accessibility floor fixes on the letter page, Me and the Book header (N-02) |
| 34 | BL-1021 | T1 | [V] Mode pair with no founder act named; "Karma or the founder sets it ready" is void under D-168. Not dispatchable until Karma sets ready. |
| 35 | BL-1239 | T1 | [V] #1809 merged; open part is the privacy read and the DATA_CLASSIFICATION row; "founder route" is void under D-168. |
| 36 | BL-1046 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Entitlement allowlist in preflight (NSC-02) |
| 37 | BL-1025 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: killSwitches.signIn in packages/api, parse and drift tests (CL-111). CL-111 adds libraryDays in the same two f (FP-5) |
| 38 | BL-1576 | T1 | [V] #1612 and #1619 merged and cover the first done-when (test shows non-seam build has no EXPO_PUBLIC_E2E). The web-scan note is not found: UNVERIFIED. May be nearly done. |
| 39 | BL-1788 | T1 | [V] #1804 merged keys and test; the privacy read against the PRD rows is left. |
| 40 | BL-1816 | T1 | [V] #1743 merged; the rest is BL-1989. |
| 41 | BL-362 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Sign-in providers removed at account deletion |
| 42 | BL-426 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Under-18 stop: the way back is mentioned, layout stays put, device limits are recorded |
| 43 | BL-455 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Delete account page clean-up from the #358 review |
| 44 | BL-458 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Pins for the refused-Save line and the shelf after a refused Erase, and the Book's first-mount subscribe window |
| 45 | BL-513 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Website `/delete-account/confirm` page (TPL-06) |
| 46 | BL-775 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: A failed Erase everything that the person keeps using erases only what existed when it began |
| 47 | BL-1037 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: FR-SEC-06 ownerCheck() for Erase everything; NS-45 titles (FP-16b) |
| 48 | BL-1352 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: AI governance: the EU question to counsel, the third-party consent rule, the one public claim, a request to make it nicer is declined |
| 49 | BL-1507 | T1 | [V] needs a behaviour decision first; Karma and exec team decide under D-168 (row asks for a decision, not a founder). |
| 50 | BL-1918 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Sync consent gate: the app side of a withheld page (follow-up to #1676, merged 29ea7945) |
| 51 | BL-1931 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Sync consent gate: show the consent state in the app (follow-up to #1676; when it lands) |
| 52 | BL-1939 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Sign in with Apple: the server-to-server endpoint and the REST revoke parameters are unverified |
| 53 | BL-363 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Website serves brand assets, email images and fonts |
| 54 | BL-424 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Promise screen: plain button label, equal weight for the three promises, shorter first paragraph |
| 55 | BL-425 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Disabled buttons say why: Continue, Export everything, Sign my letters |
| 56 | BL-454 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Keep sheet and Settings follow-ups from #312 |
| 57 | BL-475 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Sign-in code step words: five claims that need a verdict |
| 58 | BL-489 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: The sign-in code step and Account: notes VoiceOver does not hear, a Not now that sends no event, and a safe line that skips hidden books |
| 59 | BL-490 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Sign-in sheet departures from the spec and the checks only a phone can make: the tap haptic, the sheet's shape, the wrapped-label pill and ... |
| 60 | BL-776 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: A person with one book can reach Recently deleted after a cold start (CPO-10: onboarding shows the existing row) |
| 61 | BL-1038 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: docs/ops/AUTH_SETTINGS.md register and the AUTH_SETUP fix (FS-26) (FP-17) |
| 62 | BL-1039 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: NS-45: purge-worker titles for R8, R17 (supabase/functions/purge-worker/test) (FP-18) |
| 63 | BL-1049 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Emails to an address a person gave in the app are transactional only (FR-MKT-44) |
| 64 | BL-1494 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Shipped planner and the notifications.birthday and notifications.monthOpen keys still name the child and the month number |
| 65 | BL-1503 | T1 | [V] "waits for PR #1455 to merge" is stale, #1455 merged 22 Nov. Ready now. |
| 66 | BL-1549 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Pre-validate date and boolean casts with a fixed message (book_update, sync_push first run) |
| 67 | BL-1616 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: First-run test 5 proves a conditional shape, not that a new book has no card |
| 68 | BL-1885 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: BL-1844 follow-ups: a concurrent-claim test, a role-change test of the inner accept, and the rollback line |
| 69 | BL-1923 | T1 | [V] #1895 merged parts 1, 3, 4 (names, audit set, lock order); part 2 waits on BL-1922. Status should say partly done. |
| 70 | BL-1700 | T1 | [V] the simulated sitting is due before the 27 Nov gate (D-169, D-172); every result must say "simulated". Never "tested on an iPhone SE 3". |
| 71 | BL-2025 | T1 | [V] it is fix 1 of BL-1887, which gates turning on servers and analytics in testflight (D-170 item 1, BL-1867). Exec read recorded on the PR, not "counsel". |
| 72 | BL-414 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: App code only contacts allowlisted hosts (CI test), and the speech model has a mirror [High] |
| 73 | BL-377 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Review keeps what the person changed: autosave edits, warn on Close, mark person edits [High] |
| 74 | BL-381 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Recording start failures say the real cause; the permission card is a proper sheet [High] |
| 75 | BL-390 | T1 | [V] CONFIRM, verify-only (three backup sentences and claims row). Not run. |
| 76 | BL-392 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: The v1.0 binary carries only what v1.0 uses; size, entitlements and Info.plist are checked in CI [High] |
| 77 | BL-394 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Dark mode uses dark values on every screen: tab bar, icons, scrubber, recording disc, Appearance screen [High] |
| 78 | BL-397 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: One selection pattern, and value rows that look tappable [High] |
| 79 | BL-400 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Every control reaches 44 pt: text links, quiet buttons, close X, gear, Aa [High] |
| 80 | BL-404 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Settings leads with the person's book, not an apology or money; Recordings and Storage merged; accessibility statement [High] |
| 81 | BL-419 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: First-run and stop screens: balanced headings, art on the gutter, cards with one fill, stable layout [High] |
| 82 | BL-961 | T1 | [V] remaining is the device row (BL-1863) and the D1 sign-out key (BL-965). Dependents BL-1161, 1162, 1345, 1346 ranked after it. |
| 83 | BL-1345 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Security: a hidden book reaches no other account, no data in a doorway or notification, a blank snapshot, a public page shows nothing, no ... |
| 84 | BL-1346 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Security and risk: a signed config can only hide or stop, the code length and the Notes sentence, the reviewer account, the leak runbook ... |
| 85 | BL-1161 | T1 | [V] title and scope say "servers off"; D-157 and D-170 put servers on (draft D2). Depends on BL-237 remainder. |
| 86 | BL-1162 | T1 | [V] same servers-off premise as BL-1161. |
| 87 | BL-364 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Website legal and account routes |
| 88 | BL-1022 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: NS-42: consent builder, hash manifest, contract test (R7, R2, R3, FS-21, FS-22) (FP-2) |
| 89 | BL-1032 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: NS-39: lock offer removed, no-prompt and offline tests, stub kit (R9, R1, R2, R12, R14) (FP-12) |
| 90 | BL-1359 | T1 | [V] the row says "founder approve-migration". D-168: Karma approves the label, only the hosted apply is physical (FOUNDER_QUEUE). |
| 91 | BL-1027 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: NS-41: one address form, reasons, persisted pause, 900 s note (R8, R9, R11, R24) (FP-7) |
| 92 | BL-1047 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Perf profile with markers: the `perf` build and the content-free marker harness (NS-34-R6) |
| 93 | BL-1854 | T1 | [V] #1728 merged; keeps its hold marker until BL-1805 (needs-decision, human) is cleared: Karma rules under D-168. |
| 94 | BL-1034 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: NS-44: first-run no-Plus test, allowance titles, free-space line (R1 to R12, FS-31) (FP-14) |
| 95 | BL-1044 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: withdraw_sensitive_data function (DA-3) |
| 96 | BL-448 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Deletion words and docs agree with the S64 page: emails, website page, register rows, spec, run sheets |
| 97 | BL-491 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Delete account: decisions the 30 Oct critics' pass left open (re-authentication, the held intro, a warning on Export, four spec rows, the ... |
| 98 | BL-501 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: Words that send a person to Settings, Delete account while the row is hidden: three emails, the Terms, the policy, the pages and a runbook ... |
| 99 | BL-1028 | T1 | [Vs] Status line read 24 Nov, tier by rule not independently read: NS-41: eight-digit code in one release (R10, FS-18) (FP-8) |
| 100 | BL-1340 | T1 | [V] HOLD: depends on BL-577 (deferred); fix Depends on or drop; not dispatchable until the dependency lands |
| 101 | BL-1160 | T1 | [V] HOLD: depends on BL-053 (needs-founder, FT-07/12/13/14/15 physical); not dispatchable until the dependency lands |
| 102 | BL-1158 | T1 | [V] HOLD: depends on BL-053 (needs-founder, physical); not dispatchable until the dependency lands |
| 103 | BL-1159 | T1 | [V] HOLD: depends on BL-053 (needs-founder, physical); not dispatchable until the dependency lands |
| 104 | BL-1329 | T1 | [V] HOLD: depends on BL-566 (needs-founder, queue row 12) and BL-978; not dispatchable until the dependency lands |
| 105 | BL-1364 | T1 | [V] HOLD: depends on BL-577 (deferred); server half is BL-1359; not dispatchable until the dependency lands |
| 106 | BL-958 | T1 | [V] Remainder only: eas.json preview/testflight flags filed as BL-1867; production stays off, the cut does not need it; drop from BL-1871 Depends on |
| 107 | BL-1958 | T1 | [V] Partly done (#1772): queue row 16 now carries File 47; open is the row 12 clause (do not set BACKUP_DB_URL before the role is narrowed); not on the store path (XS) |
| 108 | BL-349 | T1 | [V] Privacy manifest: remaining is Apple upload email (B1-10) and the archived .ipa check (ITMS-91053); a check on the RC after BL-1872; moved from T3 |
| 109 | BL-1029 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-41, NS-45: Apple email-only scope, foreground revocation |
| 110 | BL-1040 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-42: sensitive-data withdrawal in Me, Privacy (FR-CMP-16, |
| 111 | BL-1048 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: The new-device sign-in email, built and tested before the fi |
| 112 | BL-1166 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: Terms step: unticked box, a new version, a decline, Not now, |
| 113 | BL-1250 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Global properties build_kind and ... |
| 114 | BL-1637 | T1 | [U] Deletion coverage phone half of BL-1252; D-170 item 4 and D-163 gate need the deletion drill; row: Deletion coverage, phone half (a to c) of BL-1252, as its ow |
| 115 | BL-1919 | T1 | [U] Servers on (D-170): sync consent gate and invite-claim server rows merged in #1676/#1686 need their test and security follow-ups; row: Sync consent gate: shape, security pack and test hygiene (fo |
| 116 | BL-1921 | T1 | [U] Servers on (D-170): sync consent gate and invite-claim server rows merged in #1676/#1686 need their test and security follow-ups; row: Server read surface: engine_version in sync_pull, and a test |
| 117 | BL-251 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: Consent version and pending acts |
| 118 | BL-341 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: App Review notes and demo account (new) |
| 119 | BL-354 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: App icon and splash from the registry |
| 120 | BL-372 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Notes the app writes are not signed as the parent: "Not much |
| 121 | BL-376 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: A letter waiting for its words has a way forward: write the |
| 122 | BL-378 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Typing, Finish and Save cannot lose or double a letter: auto |
| 123 | BL-379 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Drafts are visible and can be let go; short or empty takes a |
| 124 | BL-393 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: "Word for word" vocabulary replaces "tidy", "lightly tidied" |
| 125 | BL-398 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: One StateScreen for empty, error and loading states, and one |
| 126 | BL-418 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: One primary action pinned at the bottom on every screen that |
| 127 | BL-421 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Book list: the month placeholder is one quiet line, voice le |
| 128 | BL-428 | T1 | [U] reminders are live in the first build (plan 17 3a); row: The reminders switch shows the true state, and absence behav |
| 129 | BL-430 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Failed store load and restore show their own calm states wit |
| 130 | BL-431 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: A letter's date can be corrected and warns before the child' |
| 131 | BL-432 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Very long takes: soft warning at 30 minutes and a memory run |
| 132 | BL-452 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: Sign-in error words match the cause |
| 133 | BL-468 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Device and layout checks: a deep arrival on a cold Book, and |
| 134 | BL-479 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: The Account page's sign-out wait: the early-end line's home |
| 135 | BL-484 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: A device walk of the 5.8 transitions: does any unlit frame s |
| 136 | BL-486 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: A server guard: a new book, or a joined book, while an accou |
| 137 | BL-494 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: The deletion screen after #393: the sign-in sheet's words, T |
| 138 | BL-507 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: QA docs after D-129 and D-130: the S1-35 row's build, how B2 |
| 139 | BL-509 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Website `authConfirm.expired` names an error the app never s |
| 140 | BL-954 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: Undo windows wait for VoiceOver and never leave a dead butto |
| 141 | BL-1023 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-42: versioned links, version pin, no invite promise (R9, |
| 142 | BL-1024 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-42: local agreement rows reach the account (R12, FS-23) ( |
| 143 | BL-1026 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-40, NS-41: region_refused, signIn pause, Apple on outage |
| 144 | BL-1033 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-43: addChildren in one transaction (R9, R6, R10) (FP-13) |
| 145 | BL-1035 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-45: the update-line reader and Me line (R13, FS-33) (FP-1 |
| 146 | BL-1042 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: File 28 re-stamp and apply path (DA-1) |
| 147 | BL-1043 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: Purge of never-confirmed auth.users after 7 days (DA-2) |
| 148 | BL-1172 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: Accessibility floor: headings, tab names, touch targets, Voi |
| 149 | BL-1173 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: Accessibility floor: Reduce Motion, Bold Text, Increase Cont |
| 150 | BL-1189 | T1 | [U] reminders are live in the first build (plan 17 3a); row: Reminder scheduler reads pending notifications before checki |
| 151 | BL-1190 | T1 | [U] reminders are live in the first build (plan 17 3a); row: Plan reminders set `lastSignature` before the re-plan awaits |
| 152 | BL-1191 | T1 | [U] reminders are live in the first build (plan 17 3a); row: No DST test for the reminder planner |
| 153 | BL-1324 | T1 | [U] reminders are live in the first build (plan 17 3a); row: Notification words: a ticked day takes the slot, lock-screen |
| 154 | BL-1490 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: The no-words card has logic tests only: a mounted test at de |
| 155 | BL-1555 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: End of book: iOS ignores accessibilityLiveRegion and EndOfBo |
| 156 | BL-1619 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: BL-423 device check: VoiceOver order and flows J01-13 and J0 |
| 157 | BL-1705 | T1 | [U] First-letter step count and stopwatch on simulated SE 3 profile; D-172 limits what it proves |
| 158 | BL-1922 | T1 | [U] Servers on (D-170): sync consent gate and invite-claim server rows merged in #1676/#1686 need their test and security follow-ups; row: Invite claim: a two-connection test on the local stack (foll |
| 159 | BL-1984 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: Review opens folded: build the quiet default and the two lin |
| 160 | BL-388 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: Export is complete and safe: drafts, orphans and deleted let |
| 161 | BL-373 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: Free-letters allowance in the app: counter, gate at the thir |
| 162 | BL-966 | T1 | [U] reminders are live in the first build (plan 17 3a); row: One notification budget, with plan notices outside it (NS-32 |
| 163 | BL-163 | T1 | [U] reminders are live in the first build (plan 17 3a); row: The pending-notification ceiling test at 60 in total (NS-32- |
| 164 | BL-1007 | T1 | [U] reminders are live in the first build (plan 17 3a); row: Day-only reminder gate and the first-tick permission door (s |
| 165 | BL-1152 | T1 | [U] reminders are live in the first build (plan 17 3a); row: Reminder planner follow-ups from the BL-966 reviews |
| 166 | BL-1323 | T1 | [U] reminders are live in the first build (plan 17 3a); row: Notification words: the pure choice of a key, the same plan |
| 167 | BL-1786 | T1 | [U] Simulated persona script; after BL-1700 |
| 168 | BL-358 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Subscription status table and endpoint |
| 169 | BL-1009 | T1 | [U] reminders are live in the first build (plan 17 3a); row: Notification categories with a preview placeholder, opaque i |
| 170 | BL-351 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Brand system: primary mark, asset registry, brand book |
| 171 | BL-353 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: Copy and legal web drafts after the founder decisions of 3 O |
| 172 | BL-357 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: App reports subscription status to the server |
| 173 | BL-943 | T1 | [U] reminders are live in the first build (plan 17 3a); row: Reminders proven on a phone, with back-off and stop (NS-13) |
| 174 | BL-1626 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: BL-279 device VoiceOver evidence for the four AX5 screens |
| 175 | BL-1796 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: VoiceOver parent hears "Listening" before the mic opens; Pau |
| 176 | BL-1953 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: Shrink the live-region baseline: 11 files have a live region |
| 177 | BL-1235 | T1 | [U] PostHog adapter P1-P8 split; P1-P4c merged (#1259-#1261); D-163 wants it before the production-readiness build, D-170 gates on it |
| 178 | BL-1253 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Stale vendor and version wording ... |
| 179 | BL-1240 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: PostHog adapter in one module with ... |
| 180 | BL-1245 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Region, host and key checks (ER-A10) |
| 181 | BL-1244 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Off switch, withdrawal and Erase empty ... |
| 182 | BL-1249 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Production-only build gating and the ... |
| 183 | BL-1243 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: V17 SDK options test and V18 ... |
| 184 | BL-1248 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Remote flags off, own exposure event ... |
| 185 | BL-1251 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Offline, flush timer and client caps ... |
| 186 | BL-1255 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Rename the catalogue to wire names ... |
| 187 | BL-1256 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Typed helpers generated from the ... |
| 188 | BL-1260 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Impression hook with one dedupe rule ... |
| 189 | BL-1257 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Screen views for the 29 routes (ER-B04) |
| 190 | BL-1241 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: before_send as the last gate: tier ... |
| 191 | BL-1246 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: PostHog-only error tracking: reducer ... |
| 192 | BL-1247 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Exception canary and a real exception ... |
| 193 | BL-1263 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Canary and registry tests: every ... |
| 194 | BL-1242 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Static validators V1 to V10 and V16 ... |
| 195 | BL-1258 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Click wiring: capture and book areas ... |
| 196 | BL-1259 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Click and impression wiring: family ... |
| 197 | BL-1261 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Domain and funnel-step events wired ... |
| 198 | BL-1264 | T1 | [U] D-163 analytics before production-readiness build; D-170 analytics on in preview/testflight once SDK (P5-P8) and notice exist; production stays off (BL-1886); row: Generated tracking plan, registry doc ... |
| 199 | BL-409 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: Accessibility evidence in CI: AX5 snapshots, RN accessibilit |
| 200 | BL-1041 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-41: bot check on email send: Turnstile token, widget, sub |
| 201 | BL-396 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: One ScreenHeader and one Sheet pattern replace five navigati |
| 202 | BL-402 | T1 | [U] milestone M4-M12 row on a live surface; read status line only; row: The app carries the brand: mark on the first screens, one At |
| 203 | BL-964 | T1 | [U] M15 or untagged row with no first-build signal in title or status; row: Traceability sees the NS ids (gate G0); tier pulled up by dependent BL-1342 |
| 204 | BL-1342 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: Quality journeys: first-run journeys, canaries on the new fi |
| 205 | BL-1060 | T1 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Staging deletion drill on a throwaway project: send events u ... |
| 206 | BL-1572 | T1 | [U] M15 or untagged row with no first-build signal in title or status; row: Raise the server length checks on `children.name` and the fo; tier pulled up by dependent BL-1962 |
| 207 | BL-162 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: An XCUITest audit target for the accessibility audit (NS-33- |
| 208 | BL-965 | T1 | [U] M15 or untagged row with no first-build signal in title or status; row: Words for the locked pack; tier pulled up by dependent BL-198 |
| 209 | BL-1318 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: Store candidate: age gate before any account, Delete account |
| 210 | BL-198 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: The age gate and the country hook (NS-40) |
| 211 | BL-1316 | T1 | [U] principle 9: AX5 and VoiceOver on every screen; first-build line; row: Store candidate: the App Store Connect answers, the label fi |
| 212 | BL-1036 | T1 | [U] NS-38 to NS-45 first-run, consent, sign-in, deletion P0 rows live in a servers-on store build (D-157, D-170); row text names the NS id; row: NS-45: deletion step 1 words, typed-word reason, D1 line (R5 |
| 213 | BL-1133 | T1 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Withdrawal route: ops.forget_quota_anon migration (6a), with ... |
| 214 | BL-1165 | T1 | [U] live first-build surface (privacy, deletion, consent, first run, Plus); row text names it; row: First book: returning account, English-only build, AX5 and V |
| 215 | BL-1062 | T1 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: withdrawal reason and signed-out path with a tight rate limi ... |
| 216 | BL-2124 | T1 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 217 | BL-2125 | T1 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 218 | BL-2128 | T1 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 219 | BL-2129 | T1 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 220 | BL-556 | T1 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 221 | BL-558 | T1 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 222 | BL-1911 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Email audit: five facts to correct (follow-up to #1678) |
| 223 | BL-1509 | T2 | [U] D-162 keeps co-parent out of a store build; D-121 item 2(a) sign-in/sync/co-parent order; row: Create the threat-model entry for the CISO-2 invite-token re |
| 224 | BL-1618 | T2 | [U] D-121 item 2(d): other languages ship as each passes its reviewers; first build is English only; row: BL-423 remainder: edit the Done-when to the ruled wording an |
| 225 | BL-1893 | T2 | [U] Linking rules; D-171 makes linking merged a condition of Google in the first build after submission |
| 226 | BL-1890 | T2 | [U] D-171: Google ships in the first build after the submission build; phone verification P1 later; row: Google in the store build: profiles, button, help line and t |
| 227 | BL-1150 | T2 | [U] D-121 item 2(c) owner backup; EXPO_PUBLIC_BACKUP is off in production (eas.json per grooming note); row: Backup is iOS only: a platform gate before the flag can turn |
| 228 | BL-524 | T2 | [U] D-162 keeps co-parent out of a store build; D-121 item 2(a) sign-in/sync/co-parent order; row: #306: typed-code app copy, including `codes_paused` |
| 229 | BL-1313 | T2 | [U] D-121 item 2(d): other languages ship as each passes its reviewers; first build is English only; row: Languages: the chosen code on every call, never translate, a |
| 230 | BL-1314 | T2 | [U] D-121 item 2(d): other languages ship as each passes its reviewers; first build is English only; row: Languages: the gate, native review of the pack, the dossier, |
| 231 | BL-1315 | T2 | [U] D-121 item 2(d): other languages ship as each passes its reviewers; first build is English only; row: Languages: store words, translated text only through counsel |
| 232 | BL-1151 | T2 | [U] D-121 item 2(c) owner backup; EXPO_PUBLIC_BACKUP is off in production (eas.json per grooming note); row: Backup launch result is shown and late sidecar files are re- |
| 233 | BL-1179 | T2 | [U] D-121 item 2(c) owner backup; EXPO_PUBLIC_BACKUP is off in production (eas.json per grooming note); row: Recording backup, flip build: second phone, another account, |
| 234 | BL-1199 | T2 | [U] D-121 item 2(c) owner backup; EXPO_PUBLIC_BACKUP is off in production (eas.json per grooming note); row: Backup: a session blob without a string user id reads as no |
| 235 | BL-1327 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Lifecycle: restore from a backup, another sign-in, a deleted |
| 236 | BL-1913 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: email_outbox: retention and data classification (follow-up t |
| 237 | BL-1003 | T2 | [U] D-162 keeps co-parent out of a store build; D-121 item 2(a) sign-in/sync/co-parent order; row: Content rules drift test: every key family is under ALL, not |
| 238 | BL-1180 | T2 | [U] D-121 item 2(c) owner backup; EXPO_PUBLIC_BACKUP is off in production (eas.json per grooming note); row: Recording backup, flip build: deletion purge, lapsed plan, q |
| 239 | BL-1326 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Lifecycle: old files open in the newest build, migrations on |
| 240 | BL-1328 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Lifecycle: no server, a required update, a copy that opens a |
| 241 | BL-1347 | T2 | [U] D-162 keeps co-parent out of a store build; D-121 item 2(a) sign-in/sync/co-parent order; row: Engine guards: the seven edit types, every edit through the |
| 242 | BL-1361 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Lifecycle: nothing unsent is dropped, the outbox survives, o |
| 243 | BL-1754 | T2 | [U] D-121 item 2(d): other languages ship as each passes its reviewers; first build is English only; row: No duration, delay, curve or translate typed in a component |
| 244 | BL-1905 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Notice email when a sign-in method or a phone number is adde |
| 245 | BL-1906 | T2 | [U] D-171: Google ships in the first build after the submission build; phone verification P1 later; row: Measure the phone step without the number (NS-54-R36) |
| 246 | BL-1912 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Email audit: five questions that need an answer before an em |
| 247 | BL-1936 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Email audit: delivery rules and the suppression key (follow- |
| 248 | BL-1937 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Email audit: the invite class, the legal basis wording and t |
| 249 | BL-1030 | T2 | [U] AB 1043 starts 1 Jan 2027 (D-121 risks); D-121 default is a 1.0.x that requests the age signal; cost of delay has a date; row: NS-40: modules/age-range Swift module and scan (FS-12) (FP-1 |
| 250 | BL-1031 | T2 | [U] AB 1043 starts 1 Jan 2027 (D-121 risks); D-121 default is a 1.0.x that requests the age signal; cost of delay has a date; row: NS-40: signal at launch, entitlement, preflight allowlist, l |
| 251 | BL-1896 | T2 | [U] D-171: Google ships in the first build after the submission build; phone verification P1 later; row: Phone verification: SMS provider and Supabase phone-auth spi |
| 252 | BL-445 | T2 | [U] D-162 keeps co-parent out of a store build; D-121 item 2(a) sign-in/sync/co-parent order; row: Typed invite codes: a code-registration route, the S04 clien |
| 253 | BL-476 | T2 | [U] D-171: Google ships in the first build after the submission build; phone verification P1 later; row: Sign-in code step: say when the pause ends, and give a way t |
| 254 | BL-322 | T2 | [U] D-162 keeps co-parent out of a store build; D-121 item 2(a) sign-in/sync/co-parent order; row: Invite asks before it joins, and never switches the open boo |
| 255 | BL-411 | T2 | [U] D-121 item 2(d): other languages ship as each passes its reviewers; first build is English only; row: Localisation position for v1.0 is stated; letter fixtures an |
| 256 | BL-460 | T2 | [U] D-162 keeps co-parent out of a store build; D-121 item 2(a) sign-in/sync/co-parent order; row: Join wait and invite residuals from the #375 review |
| 257 | BL-1636 | T2 | [U] D-121 item 2(b) status report and reminder emails; row: Account-stop Edge Function (prerequisite of the /stop page, |
| 258 | BL-1894 | T2 | [U] Ways to sign in screen; Google follows the submission build (D-171) |
| 259 | BL-1903 | T2 | [U] D-171: Google ships in the first build after the submission build; phone verification P1 later; row: Test rows for NS-54: staging tests for Google, linking and p |
| 260 | BL-985 | T2 | [U] M15 or untagged row with no first-build signal in title or status; row: Quiet this book has a home (F12-REQ-011, NS-22); tier pulled up by dependent BL-1380 |
| 261 | BL-947 | T2 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Read the year back (NS-24); tier pulled up by dependent BL-1175 |
| 262 | BL-1947 | T2 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: Phone-shape canary #1695: documented gaps and two misses (fo; tier pulled up by dependent BL-1948 |
| 263 | BL-1312 | T2 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Languages: only what is shipped is offered, one language to ; tier pulled up by dependent BL-1358 |
| 264 | BL-1358 | T2 | [U] D-121 item 2(d): other languages ship as each passes its reviewers; first build is English only; row: Voice and language handling: honest report limits, native re |
| 265 | BL-1336 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Marketing claims: a claims row for every public sentence, th |
| 266 | BL-1332 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Operations: Route 1 before server additions, a restore never |
| 267 | BL-1338 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Marketing limits: no tracker anywhere, no brand on a share, |
| 268 | BL-1356 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Messaging: nothing personal in a notification, the permissio |
| 269 | BL-444 | T2 | [U] M15 or untagged row with no first-build signal in title or status; row: A book this phone has left stays readable under "Letters to ; tier pulled up by dependent BL-1335 |
| 270 | BL-1334 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Support answers: billing and refunds, deletion, the struggli |
| 271 | BL-1333 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Support: the mail link, the help centre, true sentences, mac |
| 272 | BL-1360 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Server migration for operations: a reversible access limit w |
| 273 | BL-1363 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Operations: suspend sign-in, a restricted project reads as a |
| 274 | BL-1948 | T2 | [U] hygiene/follow-up row; row: Before BL-1902: one phone-shape list, a catalogue test and t; tier pulled up by dependent BL-1902 |
| 275 | BL-1331 | T2 | [U] launch-support and policy content that follows the build (D-121 1.0.x line); not blocking; row: Finance and free-tier limits: the weekly limits job, the spe |
| 276 | BL-1380 | T2 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Pictures and videos with a letter: the where-it-lives lines,; tier pulled up by dependent BL-1391 |
| 277 | BL-952 | T2 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Find on the phone, as eight reviewable PRs (NS-02); tier pulled up by dependent BL-1175 |
| 278 | BL-1175 | T2 | [U] D-162 keeps co-parent out of a store build; D-121 item 2(a) sign-in/sync/co-parent order; row: Letter page stragglers: who can read it, other parent contro |
| 279 | BL-1300 | T2 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Suggestions pick: the system picker, one copy of the file, c; tier pulled up by dependent BL-1374 |
| 280 | BL-1305 | T2 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Photo library holds: no doorway before its exit, no level 3 ; tier pulled up by dependent BL-1374 |
| 281 | BL-1374 | T2 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Photo moments: off until the parent turns it on, one honest ; tier pulled up by dependent BL-1391 |
| 282 | BL-327 | T2 | [U] D-121 item 2(d): other languages ship as each passes its reviewers; first build is English only; row: English output on other languages is measured (NS-17-R2) |
| 283 | BL-2130 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 284 | BL-2225 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 285 | BL-2227 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 286 | BL-2143 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 287 | BL-2148 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 288 | BL-2122 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 289 | BL-2104 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 290 | BL-2136 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 291 | BL-2137 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 292 | BL-2145 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 293 | BL-2146 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 294 | BL-2018 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 295 | BL-2019 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 296 | BL-2161 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 297 | BL-2162 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 298 | BL-2191 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 299 | BL-2192 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 300 | BL-2243 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 301 | BL-2244 | T2 | Ready agent row added 4 Dec 2026, tier by milestone (M9, M12 and security scans T1); not verified |
| 302 | BL-127 | T3 | [V] Moved T1 to T3: depends on BL-935; pilot privacy handling |
| 303 | BL-129 | T3 | [V] Moved T1 to T3: depends on BL-127; pilot process checks |
| 304 | BL-1445 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Design-conformance swap for the photo frame after the stack |
| 305 | BL-1599 | T3 | [U] hygiene/follow-up row; row: Stale sha256Hex comment in lib/auth/local-claim.ts |
| 306 | BL-1928 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: Device rows: letter page dateline, Me title, and three scree |
| 307 | BL-1155 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Chapter 06 still says "not yet" for secret scanning after PR |
| 308 | BL-1482 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: The timing summary (#1339): pin the anchored TIMING regex, a |
| 309 | BL-1508 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Hardening: run forgetAppleUser first in the SIGNED_OUT branc |
| 310 | BL-1550 | T3 | [U] hygiene/follow-up row; row: Wording after PR #1480: the describe title still says 'fails |
| 311 | BL-1604 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: P0 test: at most one Moments impression per slot per local d |
| 312 | BL-1632 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Baseline claim: name the files behind '9 files, 79 tests fai |
| 313 | BL-1848 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Refresh docs/legal/in-app-disclosures.md lines 25 and 59 for |
| 314 | BL-1929 | T3 | [U] hygiene/follow-up row; row: SE 3 speed run sheet: four small corrections (follow-up to # |
| 315 | BL-1971 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: `CLAIMS-1.0.md`: fix the S-08 proof cite and add the omitted |
| 316 | BL-1442 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Open reviewer notes on #1242 (NDA-1), and a note on its prem |
| 317 | BL-1486 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Design decision check: does the "Add to this letter" heading |
| 318 | BL-1487 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Confirm with the B motion owner that dropping the lens thumb |
| 319 | BL-1496 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: Analytics note for the picker spec: catalog moment_shown nam |
| 320 | BL-1502 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: The new-device report fails closed when a session has a toke |
| 321 | BL-1504 | T3 | [U] hygiene/follow-up row; row: Pin that the provider passes `state.userId`, and fix lib/REA |
| 322 | BL-1517 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: The E3 ruling record `council-batch-2.md` is missing from th |
| 323 | BL-1523 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments rank and collage: the ROTATE_K and tiles values come |
| 324 | BL-1527 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments spec: name the includeHiddenAssets proof duty, and c |
| 325 | BL-1528 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Hold the public line on hidden and shared pictures until G1a |
| 326 | BL-1552 | T3 | [U] hygiene/follow-up row; row: Stale COMPONENTS.md 2.15a 'Built today' line, and L.align.te |
| 327 | BL-1557 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments strings: approval of 'From a month day for {child}' |
| 328 | BL-1575 | T3 | [U] hygiene/follow-up row; row: PR #1476 notes: make owner a required argument of leave(), a |
| 329 | BL-1581 | T3 | [U] hygiene/follow-up row; row: PR #1523: boot sweep of stale takeover keys, notes after it |
| 330 | BL-1592 | T3 | [U] hygiene/follow-up row; row: Stale 'three builds' wording in e2e-web docs and comment |
| 331 | BL-1596 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments companion docs and spec G3-x row still show old coun |
| 332 | BL-1600 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Failed-adopt test: 'claim not confirmed' half is only a sour |
| 333 | BL-1601 | T3 | [U] hygiene/follow-up row; row: useForYou hook has no unit test; 'no new import' rests on a |
| 334 | BL-1602 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: useForYou: subscribe race, unguarded folder import, unmemois |
| 335 | BL-1603 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Spec 28 section 18 event names: amend to the catalog names |
| 336 | BL-1605 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Registry test: only the two exact moments_ event names; fate |
| 337 | BL-1606 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Add ids.ts and registry.ts rows for the two Moments events w |
| 338 | BL-1628 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Tonight month-ago window: derive the bounds from RESURFACE_D |
| 339 | BL-1639 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Words a parent reads: 'Your voice is kept' and 'Recording ke |
| 340 | BL-1645 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: BL-480 point 3: retired words in flow titles and notes |
| 341 | BL-1657 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Add child: the calm retry card for a failing addChild |
| 342 | BL-1662 | T3 | [U] hygiene/follow-up row; row: Harness lesson: a base-side fix needs update-branch, not a C |
| 343 | BL-1663 | T3 | [U] hygiene/follow-up row; row: Harness lesson: the compliance-fence 'expected' block |
| 344 | BL-1664 | T3 | [U] hygiene/follow-up row; row: Harness lesson: never queue an app PR before its tests job i |
| 345 | BL-1667 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: sha256.ts header: say the 16-hex truncation is guessable |
| 346 | BL-1671 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Add child twins: move the comparison into handoff.logic.ts s |
| 347 | BL-1881 | T3 | [U] pr-size and founder-ask workflow files: physical act (app token cannot write .github/workflows) |
| 348 | BL-1925 | T3 | [U] Policy call for Karma: founder-ask guard verbs |
| 349 | BL-1926 | T3 | [U] hygiene/follow-up row; row: Words packet: the "recordings elsewhere" line and packet row |
| 350 | BL-1927 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: BL-1867: a sentence spliced into the scope, and the prefligh |
| 351 | BL-1930 | T3 | [U] hygiene/follow-up row; row: BL-1899 and the registry: a missing C28 row and a folder tha |
| 352 | BL-2012 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: The `production` profile line in `apps/mobile/src/lib/README |
| 353 | BL-2031 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: F16-REQ-029a to c and F14-REQ-043b: map the tests that exist |
| 354 | BL-2033 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Decide how CI runs the NS ratchet while plain `trace.mjs --c |
| 355 | BL-963 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Home slips: one registry, one fixed order (FRAME-SLIP) |
| 356 | BL-1001 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Record the level 3 and multi-media reversals and the CR-66 p |
| 357 | BL-1104 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Id registry (slugs and IA ids) plus the test against IA (IN- |
| 358 | BL-1139 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Replace the three date-bearing throws with code-only errors; |
| 359 | BL-1140 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: R1 to R3 lint or scan tests, typed device log lib/diagnostic |
| 360 | BL-1375 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Photo moments: the moment index, the newest moment only, the |
| 361 | BL-1450 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: NS-53 Moments: picker threat-model rows (PR 18b-0) |
| 362 | BL-1475 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: NS-53 Moments: the G3-x exclusion spike (wave A, not a PR) |
| 363 | BL-1847 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Regenerate the content map: about 1,900 lines of unrelated d |
| 364 | BL-987 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Engineering facts the cards are waiting on |
| 365 | BL-1050 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Event standard review and merge (this file set) (IN-01/an) |
| 366 | BL-1063 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Retention job or store setting plus runbook; release gate co |
| 367 | BL-1074 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Generate the closed screen, control and element id lists fro |
| 368 | BL-1112 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: onboarding.summary.sent, with E-INSTR-2 parts held until cou |
| 369 | BL-1129 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: EXPLAIN every insights view on seeded data; index only where |
| 370 | BL-1134 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Release gate: the staging deletion drill passes and the poli |
| 371 | BL-1434 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: NS-53 Moments: device spikes G1a-L (library) and G1a-P (pick |
| 372 | BL-1916 | T3 | [U] hygiene/follow-up row; row: Content map: the store description carries the promise and i |
| 373 | BL-1949 | T3 | [U] hygiene/follow-up row; row: Design spec #1691: three open rules for the duplicate line a |
| 374 | BL-254 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Data follows the letter: the ADR acceptance record and the i |
| 375 | BL-290 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Documentation checks: spike findings, counsel page, flip con |
| 376 | BL-851 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Threat model for media on the phone: the app switcher, thumb |
| 377 | BL-858 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Phase switches, TestFlight text, App Review notes and a kill |
| 378 | BL-878 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Native module gate: dependency review checklist for media, b |
| 379 | BL-945 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: A letter for another day (NS-15) |
| 380 | BL-980 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Someone else speaks: the From name on Review (NS-16) |
| 381 | BL-1128 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Founder rules F-1, F-2, F-3 and F-10; the production erratum |
| 382 | BL-1145 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Runbooks: crash-triage, perf-regression, observability-leak |
| 383 | BL-1157 | T3 | [U] hygiene/follow-up row; row: Regenerate DATA_CLASSIFICATION section 4.1 from the column c |
| 384 | BL-1163 | T3 | [U] sealed letters, print and photo export are dark or v1.1+; row: Delete account: sealed letters, pictures on the phone, Voice |
| 385 | BL-1167 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Sensitive-data step: equal answers, decline, the server refu |
| 386 | BL-1181 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Let it go: the launch sweep, a failing delete, the line show |
| 387 | BL-1185 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: New-device refresh-token cascade is unproven on hosted |
| 388 | BL-1188 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Issued access tokens stay valid until they expire: privacy w |
| 389 | BL-1197 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Nothing reads the `signIn` kill switch yet |
| 390 | BL-1202 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: DATA_CLASSIFICATION has no row for the days file |
| 391 | BL-1208 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days file: `writeDays` must not overwrite a newer file |
| 392 | BL-1270 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Export README and inventory name the days file (before the d |
| 393 | BL-1303 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Suggestions pick: entitlement, plain words, big text and voi |
| 394 | BL-1306 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days we mark: what is stored, held in memory while choosing, |
| 395 | BL-1307 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days we mark: never synced or sent, outside the backup, clai |
| 396 | BL-1308 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days we mark: a tapped note is an ordinary prompt, the canar |
| 397 | BL-1309 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days we mark: sign out, Erase everything, Delete account, fi |
| 398 | BL-1310 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days we mark: untick, Clear all, the call-out claims, the pr |
| 399 | BL-1311 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days we mark: blank snapshot, the static call-out, lock-scre |
| 400 | BL-1319 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days: the planner order, one note a day, nothing recurs, one |
| 401 | BL-1339 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Privacy engineering: canaries in every field, error messages |
| 402 | BL-1343 | T3 | [U] sealed letters, print and photo export are dark or v1.1+; row: Legal texts: deletion words, Terms and Privacy for the sign- |
| 403 | BL-1353 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Measurement guardrails: no question or number asked of a par |
| 404 | BL-1365 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Quality candidate passes: the kill harness, the App Review p |
| 405 | BL-1376 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Photo moments: Pause, Turn off, sign-out and restore, App lo |
| 406 | BL-1377 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Photo moments: the store label, the Notes for Review, no fac |
| 407 | BL-1378 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Pictures and videos with a letter: one picker, words needed |
| 408 | BL-1379 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Pictures and videos with a letter: never described, hidden w |
| 409 | BL-1467 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: A purged book id is accepted again after the 60 day purge le |
| 410 | BL-1477 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Harden the app-source network allowlist test (#1336): built |
| 411 | BL-1481 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: The web journeys (#1337) run in no CI workflow and have neve |
| 412 | BL-1488 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: A mounted-provider behavioural test for the three #1340 wiri |
| 413 | BL-1537 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: The founder-marker rule (#1470): merge-queue.mjs line 226 an |
| 414 | BL-1538 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: The founder-marker rule (#1470): the workflow files claude.y |
| 415 | BL-1542 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments store: the account-deletion wipe-list line for momen |
| 416 | BL-1654 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Undo windows: the Switch Control signal for holdOpen (native |
| 417 | BL-1655 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Undo windows: the other undos still run on their own timers |
| 418 | BL-1840 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Installed speech model: verified by size at load and by hash |
| 419 | BL-1849 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: Docs and journey snapshots that quote the old privacy lines |
| 420 | BL-1851 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: CI check: fail a pull request that contains "founder review |
| 421 | BL-1917 | T3 | [U] hygiene/follow-up row; row: Content map: the build-dependent flags are too wide and too |
| 422 | BL-1942 | T3 | [U] hygiene/follow-up row; row: R16 duplicate-line trigger: narrow or wide, and the card tex |
| 423 | BL-299 | T3 | [U] sealed letters, print and photo export are dark or v1.1+; row: Printed fonts are embedded, licensed and complete (NS-07-C28 |
| 424 | BL-427 | T3 | [U] hygiene/follow-up row; row: Names and signature: duplicate warning, cut at a character n |
| 425 | BL-461 | T3 | [U] hygiene/follow-up row; row: Spec and test nits after the P7-7 corrections (#381): cover |
| 426 | BL-466 | T3 | [U] hygiene/follow-up row; row: Repo hygiene in the journey scripts and `.gitignore` |
| 427 | BL-483 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: Re-check the backlog entries that cite journey step ids the |
| 428 | BL-852 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: The sync payload carries no media and no derived field (NX-3 |
| 429 | BL-870 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: The photo bucket accepts no writes and no payload carries a |
| 430 | BL-873 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Content keys: fixed reminder lines for typed days, and the n |
| 431 | BL-957 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: One length rule for typed words that become part of a letter |
| 432 | BL-1064 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Nightly store-side invariant: no property outside the catalo |
| 433 | BL-1065 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: FR-DAT-01 build test (any 1.0.x profile with analytics on fa |
| 434 | BL-1070 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Interval and sample-size helper in repo (pure TS, tested; no |
| 435 | BL-1071 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Reconcile TRACKING_PLAN 1.1 and FR-DAT-16 text (Proposed E83 |
| 436 | BL-1080 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: perf.*.measured markers mapped to budget ratio for Book, Fin |
| 437 | BL-1091 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: system.email.sent daily counter in the sender function, no a |
| 438 | BL-1093 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Device run: delivered-versus-opened bias check on a real pho |
| 439 | BL-1096 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Closed control-id list for E-S10, E-S11, E-S12, Me Help (IN- |
| 440 | BL-1098 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Gate-before-words unit test (G-P1) and refund test (G-P3) (I |
| 441 | BL-1125 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Flip-time rows reserved for NS-08 (R9, R21): server totals f |
| 442 | BL-1142 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Gate tests OG-1, OG-2, OG-7 (seam-guard extension, proposed |
| 443 | BL-1144 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Weekly ops report script (numbers only, one issue) and SLO t |
| 444 | BL-1146 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Evidence file template and no-real-family-data scan for docs |
| 445 | BL-1148 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: OTel spike on one Edge Function (1 hour, no commit) (IN-ops- |
| 446 | BL-1149 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Upptime-style check job in the private repo (checks and issu |
| 447 | BL-1153 | T3 | [U] hygiene/follow-up row; row: Gate G4 hygiene: `listen.tsx` and `review.tsx` import expo m |
| 448 | BL-1154 | T3 | [U] hygiene/follow-up row; row: Gate G5 hygiene: the billing lazy-import cycle |
| 449 | BL-1156 | T3 | [U] hygiene/follow-up row; row: Triage the stale October PRs, #35 to #660 |
| 450 | BL-1174 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Capture and doorway stragglers: no new take outside Home, do |
| 451 | BL-1182 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Let it go on two phones and the child switcher: queued disca |
| 452 | BL-1192 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Boundary scan: JSX text with `/*` hides later imports, and a |
| 453 | BL-1193 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Boundary scan: `KNOWN_COUNT` lives in the same file as the e |
| 454 | BL-1194 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Boundary scan: `unreadRoots` excludes `apps/web` and `lib` i |
| 455 | BL-1195 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: No test pins the Apple revoke watch wiring in `session-provi |
| 456 | BL-1196 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Confirm Apple's NOT_FOUND semantics for the revocation read |
| 457 | BL-1200 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days file: a size cap on read and tick validation |
| 458 | BL-1205 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: APPLY.md file 36: founder steps for the refresh-token cascad |
| 459 | BL-1207 | T3 | [U] hygiene/follow-up row; row: Boundary scan: a scratch-tree test for `scan()`, and the `/* |
| 460 | BL-1269 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days file: a test that dropping the post-rename exclusion ch |
| 461 | BL-1301 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Suggestions pick: what is read, what shows, what the letter |
| 462 | BL-1302 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Suggestions pick: locked phone, notification id, canary, no |
| 463 | BL-1304 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Suggestions pick: Apple licence, child and other adult pictu |
| 464 | BL-1317 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Store candidate: the gate record, Notes for Review, flags, c |
| 465 | BL-1322 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Days: one library file for every phone, listing words, hidde |
| 466 | BL-1325 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: Pilot read-out file holds counts and the outcome only |
| 467 | BL-1337 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Store listing and screens: every line true of the submitted |
| 468 | BL-1344 | T3 | [U] sealed letters, print and photo export are dark or v1.1+; row: Legal texts and print: font and model licences, a signed-as- |
| 469 | BL-1348 | T3 | [U] sealed letters, print and photo export are dark or v1.1+; row: Engine guards: a fictional corpus, a stale gate on any model |
| 470 | BL-1349 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Research rules: moderated sessions on a founder phone, adult |
| 471 | BL-1350 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Research rules: no incentive before the founder rules, a kin |
| 472 | BL-1351 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: AI governance: no audio or models in git, who makes a test s |
| 473 | BL-1354 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: Measurement guardrails: no price experiments, events that ne |
| 474 | BL-1362 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: Reliability: the log canary, error codes, record latency und |
| 475 | BL-1431 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: The `j18-dark-mode` web flow: reported failing on #1293 (unv |
| 476 | BL-1440 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Find part 2 gates before the Book-header slice mounts Find |
| 477 | BL-1444 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Photo wiring slice: discard pending photos on leaving, one a |
| 478 | BL-1470 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: Sampling can drop an analytics event that must never be samp |
| 479 | BL-1471 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: The analytics catalogue guard is looser than the promise (ke |
| 480 | BL-1478 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: The import-graph walk (#1353): require() literals, `typeof i |
| 481 | BL-1479 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: The docs lane in ci.yml (#1347): bind the file list to the h |
| 482 | BL-1485 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: AX5 and Increase Contrast device pass for the photo surfaces |
| 483 | BL-1489 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: A late adopt in #1340 can drop a fresh pick through the shar |
| 484 | BL-1513 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Device pass for BL-420: J04-02, J06, J10-05 and J02-04 |
| 485 | BL-1520 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments rules notes from PR #1435: unit in constant names, f |
| 486 | BL-1522 | T3 | [U] hygiene/follow-up row; row: Place module notes from PR #1414: the fixture moves under te |
| 487 | BL-1525 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments: SUBTYPE parity with the native module, and a video- |
| 488 | BL-1539 | T3 | [U] hygiene/follow-up row; row: Notes from the #1471 council batch: the export duty file, tw |
| 489 | BL-1541 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments store wiring: cleanupAtLaunch at boot with the owner |
| 490 | BL-1547 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments PR 9b: wire the flag default off, and keep the test |
| 491 | BL-1554 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Words typed to picture A before a replacement pick B are not |
| 492 | BL-1579 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: PR #1503 follow-ups: inventory the uuid, int and timestamptz |
| 493 | BL-1580 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments PR 3c buildMoments: decisions the wiring PR must hon |
| 494 | BL-1629 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Tonight: readRoom discards two of five reads and refresh run |
| 495 | BL-1634 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Council batch 6: live rows whose Depends on names a supersed |
| 496 | BL-1635 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Rows BL-939 and BL-946 stay held behind the deferred BL-937: |
| 497 | BL-1653 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Read the year back: year row order, label check, and the mis |
| 498 | BL-1656 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Undo windows: the toast timer and announcementFinished wirin |
| 499 | BL-1660 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: BL-852 second half: the second phone's photo line |
| 500 | BL-1784 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Two setup asks a day: change `nextAsk` and its tests to the |
| 501 | BL-1823 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Three small words for a reader new to apps: Size beside Aa, |
| 502 | BL-1935 | T3 | [U] hygiene/follow-up row; row: Device rows DJ-X1 and DJ-A2: corrections (follow-up to #1687 |
| 503 | BL-1951 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Words typed during a photo commit that ends failed, unreadab |
| 504 | BL-2011 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: e2e-web: restore or replace the lost J01 focus assertion and |
| 505 | BL-1176 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: A letter with a picture: delete, restore, purge, no bucket o |
| 506 | BL-1177 | T3 | [U] sealed letters, print and photo export are dark or v1.1+; row: Export 1.7.0 and the seal clock: every part, schema rejectio |
| 507 | BL-1178 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: New columns: level comment, content trigger tuple, log canar |
| 508 | BL-1075 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Add the section 3 rows to catalog.ts and the generated plan; |
| 509 | BL-1077 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Home slip impression hook for the past-letter slip, deduped |
| 510 | BL-1078 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Find host events (book.search.used, b_s06_*) with the NS-02- |
| 511 | BL-1079 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Share events and error codes; test shared text carries no fo |
| 512 | BL-1010 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Days store module: outside scribe.db, backup-excluded, fail |
| 513 | BL-1107 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Typed screen, ui, perf helpers, dedupe, validator V1 to V16 |
| 514 | BL-1110 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Home impressions: prompt, slips, plus line (IN-07/pm1) |
| 515 | BL-1111 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: notifications.* wiring (IN-08/pm1) |
| 516 | BL-1118 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Keeping registry rows (section 2b), denied names and the clo |
| 517 | BL-1120 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Retire account_deletion, letter_deleted, export_started.lett |
| 518 | BL-1119 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: T0 emit-nothing test and the no-import source scan ([IN-K2], |
| 519 | BL-1085 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Add the reminder rows (2.3) to the catalogue and the generat |
| 520 | BL-1094 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Registry rows for section 3, 4, 5 events (docs and catalog e |
| 521 | BL-1095 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Content-free validator test for plus.* and perf.*, canary wi |
| 522 | BL-841 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Counsel brief for photos, videos, places, background reads a |
| 523 | BL-1051 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: ids.ts and generated registry doc (M1, M2) (IN-02/an) |
| 524 | BL-1056 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Five funnels saved in PostHog; weekly read-out inputs (IN-07 |
| 525 | BL-1109 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Wire capture.* events and sheet taps; capture.media.saved be |
| 526 | BL-1130 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Write reporting_reader migration and reporting_role.test.mjs |
| 527 | BL-1136 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Metabase on demand: saved questions as text in the ops repo, |
| 528 | BL-1132 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Counters migration (5.2), kill switch, _bump call sites in p |
| 529 | BL-1137 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Staging drill: events under a test id reach PostHog, forget |
| 530 | BL-138 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Review says when a recording is not gone yet: an announce po |
| 531 | BL-329 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: The perf EAS profile and the marker harness (S19, S20; measu |
| 532 | BL-932 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: The Book list stays light with photos: two derivatives (N-06 |
| 533 | BL-1053 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Validators V1 to V16 as tests (M4) (IN-04/an) |
| 534 | BL-1081 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Canary test across Find, letter page, share, Read together, |
| 535 | BL-1082 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: SQL views for the six funnels and the weekly "Read" report ( |
| 536 | BL-1084 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Release gate: turn-on checklist for this area (consent sheet |
| 537 | BL-1086 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Add the family rows (4.2) and the slip rows (1.3) to the cat |
| 538 | BL-1089 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Evening reminder delivered (foreground scan) and opened (res |
| 539 | BL-1090 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Server counters for invite peek and accept, and the weekly s |
| 540 | BL-1114 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Canary suite over every flow here (IN-11/pm1) |
| 541 | BL-1121 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: T1 weekly keeping summary: bucketed counters, consent-time i |
| 542 | BL-1126 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Consent sheet sentence and label change draft for T1 and T2 |
| 543 | BL-1131 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Views weekly_second_voice and weekly_invites_accepted (5.1) |
| 544 | BL-1141 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Canary tests R4 and R5 (IN-ops-03) |
| 545 | BL-1341 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: Quality evidence: a miss holds the feature, the test plan ta |
| 546 | BL-1433 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: NS-53 Moments: tab shell, decisions store and content (PRs 6 |
| 547 | BL-1474 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: NS-53 Moments: the G1a-P simulator picker spike (wave A, not |
| 548 | BL-326 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: Insights increments each pass k (review L12) |
| 549 | BL-401 | T3 | [U] sealed letters, print and photo export are dark or v1.1+; row: Letter page and Read together scale with Large print and kee |
| 550 | BL-495 | T3 | [U] hygiene/follow-up row; row: Launch recovery after #394: a render that opens the store ag |
| 551 | BL-563 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Listen never sticks on "finishing" (APP-01) |
| 552 | BL-565 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Publish the app's own Terms and Privacy before build 2 signs |
| 553 | BL-1058 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Create docs/legal/data-map.yaml with the section 9 rows and |
| 554 | BL-1066 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Label, Privacy Policy, deletion page, subprocessors row and |
| 555 | BL-1123 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Canary fixtures through export, let-go, erase, versions, hel |
| 556 | BL-1530 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: The agent-PR path guard and the seeded pilot tasks: re-cut # |
| 557 | BL-1571 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: merge-queue: relax NEEDS-UPDATE for no-overlap PRs behind a |
| 558 | BL-110 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Requirement ids in test titles; database harness sections |
| 559 | BL-118 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Content rule additions and claims registry [High] |
| 560 | BL-119 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: `child-input` flag in the prompt selector [High] |
| 561 | BL-139 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Voice Control and Switch Control scans (NS-33-R9, R10) |
| 562 | BL-168 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: A miss holds the feature, and markers carry no content (NS-3 |
| 563 | BL-324 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Native modules never crash or hang on bad input (review L9) |
| 564 | BL-339 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: EAS project id and environment variables (new) |
| 565 | BL-344 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Redeem an offer code (new) |
| 566 | BL-403 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Tonight reaches Settings and the child switcher, and settles |
| 567 | BL-438 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Release records (new, D-089) |
| 568 | BL-439 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Release health watch (new, D-090) |
| 569 | BL-443 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Slow tests that flake under load |
| 570 | BL-453 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Database photo policy follow-ups after #311 |
| 571 | BL-464 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Find the cause of the web e2e boot flake `local_db_migration |
| 572 | BL-467 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Pins and guards: recovery export re-entrancy, DrawingBoundar |
| 573 | BL-480 | T3 | [U] hygiene/follow-up row; row: Journey record hygiene: a duplicate-id lint, run-day dates, |
| 574 | BL-481 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: Journey steps no web flow reaches: add flows or accept phone |
| 575 | BL-867 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Claims registry, compliance-register rows and the counsel pa |
| 576 | BL-894 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: Test seams and Maestro rows for the happy paths H1 to H9 and |
| 577 | BL-938 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Book header calm: one bar for Find, the lens row and the mon |
| 578 | BL-1016 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: NS-48 recency and last-letter layers (step 4.2, Drop C) |
| 579 | BL-1087 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Planner returns suppression reasons and a planned-nudge coun |
| 580 | BL-1099 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Asha seeded book generator H2 (IN-06/pm5) |
| 581 | BL-1101 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: system.* events dark, MetricKit class-only reader (IN-08/pm5 |
| 582 | BL-1102 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Server aggregate view for Plus and release health, k at leas |
| 583 | BL-1105 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: No-event-before-consent and no-autocapture tests over first |
| 584 | BL-1115 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Reporting view for server onboarding.* counts, only if FQ-01 |
| 585 | BL-1116 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Dashboards as code for section 7 (IN-13/pm1) |
| 586 | BL-1122 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Screen, tap and impression wiring for C-S04, C-S06, C-S08, C |
| 587 | BL-1124 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Weekly keeping read-out in docs/research/: format, SQL view |
| 588 | BL-1138 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Fallback B design (separate project, 30 day raw, daily roll- |
| 589 | BL-1143 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Perf marker module and registry rows for perf.*.measured (wi |
| 590 | BL-1147 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Crash client wrapper, dark: scrubber, consent gate, per-clas |
| 591 | BL-1186 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: `access_matrix` and `explicit_grants` do not guard new objec |
| 592 | BL-1420 | T3 | [U] proposed row with no first-build signal; spec/test or follow-up; row: Each new claim is its own file, so adding a claim never conf |
| 593 | BL-1472 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: NS-53 Moments: the multi-picture pending set (only if the fo |
| 594 | BL-1497 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: BL-412 follow-up: the other four entry columns (captured_at, |
| 595 | BL-1534 | T3 | [U] analytics instrumentation rows: production analytics stays off behind BL-1886 (D-170); not first-build; row: Analytics consent per person, not per phone (CPrivO-15), for |
| 596 | BL-1548 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Moments PR 12b: what 12a left out |
| 597 | BL-1558 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Book header Find action and FindMode mount in book.tsx behin |
| 598 | BL-1638 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: NS-53 Moments: the Asha generator for the N test layer, as i |
| 599 | BL-1752 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: Missing tokens exist and screens use them |
| 600 | BL-1753 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: A test fails when a component animates without the shared mo |
| 601 | BL-1792 | T3 | [U] M15 or untagged row with no first-build signal in title or status; row: "Read from here": start Read together at a month or the lett |
| 602 | BL-1088 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Screen and control ids for D-S04 to D-S07 and D-S12 to D-S19 |
| 603 | BL-352 | T3 | [U] D-169 item 3: library read ships off; photo/media/Moments features dark or v1.1+; row: Email library and Supabase auth templates |
| 604 | BL-371 | T3 | [U] D-169 item 3: library read ships off; feature dark or v1.1+; row: Delete asks first, is undoable for 30 days, and purges for r |
| 605 | BL-408 | T3 | [U] test and evidence rows; supports gates, not a first-build blocker; row: Performance budgets have a harness: SQL perf test with a 5-y |
| 606 | BL-1059 | T3 | [U] older IN-* analytics rows (20 Nov); production analytics stays off behind BL-1886 (D-170); overlap with the ER-A/ER-B stack unverified; row: Closed screen, control, surface and marker lists generated i |
| 607 | BL-864 | T3 | [U] Back in the pool (not taken by an open PR on 24 Nov); tier by rule 3, hygiene: Plist and preflight lint per phase; UIBackgroundModes stays forbidden (NX-39-R4, R51) |
| 608 | BL-2008 | T3 | [U] Back in the pool (not taken by an open PR on 24 Nov); tier by rule 3, hygiene: e2e-web J02 "I answered by mistake" leaves the stop screen in place |
| 609 | BL-2009 | T3 | [U] Back in the pool (not taken by an open PR on 24 Nov); tier by rule 3, hygiene: e2e-web J06e and J25 need the seeded store build, and the seed hook does not work on the store build: say so in the code ... |
| 610 | BL-2010 | T3 | [U] Back in the pool (not taken by an open PR on 24 Nov); tier by rule 3, hygiene: e2e-web J04h: the Home tab click times out (an array buffer failure) |
| 611 | BL-1061 | T3 | [U] Back in the pool (not taken by an open PR on 24 Nov); tier by rule 3, hygiene: analytics-forget: read persons_queued_for_deletion and deletion_errors, log coun (IN-DS-03) |


## Not ranked, and why (read this with the table)

### Flip to done or close (stale, evidence from the verifiers)
- BL-557: T0 verifier: story.private.v1 line already fixed on develop; flip to done (PR sha not named)
- BL-922: remainder BL-1859 done (#1666)
- BL-926: BL-1864 done (#1687), PRs #1556
- BL-978: BL-1865 (#1672) and BL-1866 (#1676) done
- BL-2004: #1838; #1926 flips
- BL-2026: #1897; #1926 flips
- BL-1439: #1305
- BL-1598: #1652
- BL-1623: #1596 (effectively)
- BL-2027: #1899; #1926 flips
- BL-1709: #1826; #1926 flips
- BL-384: #1858 (verify and close; /review /write /read-together cases unread)
- BL-2002: #1879
- BL-1562: #1759
- BL-1981: #1867
- BL-1642: moot if #1926 merges (supersedes BL-471)
- BL-1827: #1708 / #1907
- BL-1961: #1816 / #1907
- BL-1964: #1761 / #1907
- BL-1969: #1781 / #1907
- BL-1985: #1800 / #1907
- BL-1991: #1821 #1885 #1892 / #1907
- BL-104: counsel engagement, D-172
- BL-365: counsel review, D-172 / D-168
- BL-1019: superseded in design (CPO to re-home NS-51 R5 R24 R26 R29 first)
- BL-279: done (#1926)
- BL-1672: done (#1620)
- BL-1673: done (#1619)
- BL-1998: done (#1818 #1822)
- BL-2001: done (#1819)

### Taken by an open PR (excluded while the PR is open)
- BL-117: #806 (stale draft, dirty, 11 Nov; return to pool or close #806)
- BL-385: #1910
- BL-389: #805 (live draft, 24 Nov; consent words need the exec read)
- BL-410: #1399
- BL-512: #809 (stale draft, dirty, 11 Nov)
- BL-845: #759 (stale draft, 10 Nov)
- BL-862: #759 (stale draft, 10 Nov)
- BL-1252: #1911 and #1901
- BL-1441: #1906
- BL-1968: #1861 (draft; T0 verifier says it belongs in T0 in flight, ranked when #1861 merges or is dropped)
- BL-2013: #1908
- BL-1466: #1925

### Reassign, residual physical acts and founder-owned (not agent-pickable; D-168)
- BL-1920: Mode human, counsel reading; D-172 exec read
- BL-1514: founder device check (pair); #1438 merged 22 Nov
- BL-1553: founder device check (pair)
- BL-1887: Mode human; re-mode to agent or split (BL-2025 first)
- BL-1183: text says founder or counsel merges; reword, Mode agent, then T1
- BL-1886: Mode human, physical acts; D-170 item 4 puts it before public sign-up, so T0 by that text once Karma re-owns it
- BL-330: residual physical: deploy with FT-11 secrets, migration apply
- BL-334: residual physical: hosted apply, APPLY.md files 13 to 16, FT-10 pepper
- BL-347: residual physical: device check (AUTH_SETUP 11.10) and ADR 0023 decision
- BL-594: residual physical: live staging check
- BL-510: residual: needs /open and AASA path on main, comes with BL-1871
- BL-380: residual physical: Auto-Lock 30 s on a device
- BL-1519: residual physical: VoiceOver check (BL-1555)
- Owner founder, Mode other than human or status proposed (49 open rows, owner begins with "founder"; under D-168 the founder gets physical acts only, Karma re-owns): BL-1057, BL-1067, BL-1068, BL-1069, BL-1072, BL-1073, BL-1083, BL-1092, BL-1100, BL-1103, BL-1106, BL-1117, BL-1127, BL-1135, BL-132, BL-1366, BL-1367, BL-1368, BL-1369, BL-1370, BL-1371, BL-1372, BL-1373, BL-1381, BL-1382, BL-1383, BL-1384, BL-1385, BL-1386, BL-1387, BL-1388, BL-1389, BL-1390, BL-1391, BL-1392, BL-1393, BL-1394, BL-1395, BL-1396, BL-1397, BL-1398, BL-1399, BL-1400, BL-1401, BL-1491, BL-1595, BL-1607, BL-1620, BL-1633.
- Owner founder and Mode human (needs-decision rows go to Karma under D-168): BL-365, BL-366, BL-367, BL-368, BL-526, BL-1057, BL-1127, BL-1620, BL-1633, BL-1805, BL-1742, BL-1830, BL-1838, BL-1714 (per the T1 verifier finding 4; the five needs-founder or physical ones sit in section B2 of the draft).

### Held (ranked at the end of the verified T1 block; a dependency is unfinished, so the dispatcher cannot start them)
- BL-1340: depends on BL-577 (deferred); fix Depends on or drop
- BL-1160: depends on BL-053 (needs-founder, FT-07/12/13/14/15 physical)
- BL-1158: depends on BL-053 (needs-founder, physical)
- BL-1159: depends on BL-053 (needs-founder, physical)
- BL-1329: depends on BL-566 (needs-founder, queue row 12) and BL-978
- BL-1364: depends on BL-577 (deferred); server half is BL-1359
- BL-184: depends on BL-984 (blocked on BL-928)

### Held and not ranked
- BL-1544: fourth-tab row vs D-161 three tabs; Karma line needed (T3 hold)
- BL-1545: same
- BL-1546: same

### Moved T1 to T3 (ranked at the head of T3)
- BL-935: research pilot kit, not on the first-build line; waits on the consent-text read
- BL-127: depends on BL-935; pilot privacy handling
- BL-129: depends on BL-127; pilot process checks

### Blocked or needs-* rows not on the T0 chain (rank them when the unblocker lands)
- BL-1994 (blocked), tier if unblocked T1: Exec-team read of the DATA_CLASSIFICATION edit
- BL-1996 (blocked), tier if unblocked T3: PR #1796 merges; then fix the AUTH_SETUP 9.1 wording
- BL-1867 (blocked), tier if unblocked T1: Merge BL-2025 (0.9.1 test texts) and BL-2026 (tester doc row); both are ready
- BL-2003 (blocked), tier if unblocked T1: BL-1235 P5 to P8 merged, BL-1886 gate closed or kept, BL-1887 notice, BL-1867, BL-2004; then the PostHog account (FOUNDER_QUEUE row 10, physical)
- BL-1805 (needs-decision), tier if unblocked T1: CLO ruling on dropping "for good" from Erase now (CLO-22); D-169 item 5 holds it; BL-1854 builds the gating first
- BL-1857 (needs-decision), tier if unblocked T1: Exec-team review answers Q51 (deletion exceptions, retention) in place of counsel (D-172)
- BL-1785 (needs-decision), tier if unblocked T1: Exec-team ruling: age step "No" during the 24-hour closure, read/play/Save a copy reachable; touches LEGAL-REQ-002
- BL-1830 (needs-decision), tier if unblocked T3 if photos stay off: Exec-team review of the five photo gates (Export fails closed) and retention words by Fri 27 Nov (D-169 item 3). Default: library read off
- BL-1838 (needs-decision), tier if unblocked T3: Exec-team review of the photo Never line and where-kept line, same date
- BL-1858 (blocked), tier if unblocked T3: BL-1830 and BL-1838 done, then content updates dormant photo text
- BL-1742 (needs-founder), tier if unblocked T3: Row says the founder confirms (edits G-05 and R73); under D-168 this is not a physical act, so Karma records the CPO/CPrivO ruling and the row becomes ready
- BL-1744 (needs-decision), tier if unblocked T3: CDesO and CPO reconcile the Moments landing row with the spec, then product rewrites scope
- BL-2020 (needs-decision), tier if unblocked T1: CDesO rules whether the capped sheet title may be overtaken at AX3/AX5 or the cap lifts
- BL-1856 (needs-decision), tier if unblocked T1: Karma records whether earlyletters.com is live and `SITE_MODE=film` is set (no repo record)
- BL-1976 (blocked), tier if unblocked T3: Karma supplies the text of exec rulings 7 and 12 (in a Project doc no agent run can open)
- BL-1977 (blocked), tier if unblocked T1: A Mac session with Xcode and the SE 3 simulator; D-172 settled the operator question (simulation, no person)
- BL-1999 (blocked), tier if unblocked T1: BL-1709 spec merges (in review) and content reads its section 6
- BL-1959 (blocked), tier if unblocked T1: PR #1756 merges (letter page and isLeftBookLetter); items 1, 2, 4 can start now
- BL-1962 (blocked), tier if unblocked T1: Hosted apply of File 47 (founder hands, FOUNDER_QUEUE row 16)
- BL-447 (needs-decision), tier if unblocked T3: Exec-team review answers the legal-hold deletion question (counsel relay item 11 addendum)
- BL-527 (needs-decision), tier if unblocked T1: Exec-team review reads the counsel-locked rewrites of 31 Oct
- BL-1897 (needs-decision), tier if unblocked T2: Exec-team reads the SMS questions; then BL-1909 relaxes LEGAL-REQ-012; Karma rules the relaxation
- BL-511 (blocked), tier if unblocked T2: File and build BL-1636 (account-stop Edge Function) first
- Section B2 (founder physical acts) and B3 (blocked on a dependency or a later build) of the draft are unchanged and not ranked: B2: BL-005, BL-015, BL-030, BL-043, BL-044, BL-053, BL-101 to BL-103, BL-106 to BL-109, BL-135, BL-177, BL-222, BL-245, BL-247, BL-280, BL-284, BL-286, BL-346, BL-360, BL-366 to BL-368, BL-526, BL-533, BL-547, BL-566, BL-779, BL-780, BL-783, BL-843, BL-871, BL-872, BL-879, BL-976, BL-1198, BL-1412, BL-1422, BL-1438, BL-1551, BL-1556, BL-1714, BL-1717, BL-1836, BL-1869, BL-1891, BL-1898, BL-1900, BL-1904, BL-1909.

### Bullet rows the dispatcher cannot see (twelve: BL-551 to BL-562)
They are `- **BL-551 ...**` bullets with no `####` heading and no `- Status:` line, so `parseBacklog` does not return them and `rank-check` would reject them as "not in docs/BACKLOG.md". This variant ranks BL-551, BL-553, BL-554, BL-555 and BL-559 (T0); BL-552, BL-556 and BL-558 (T1 by the draft) are left out until the heading PR gives them a Status. It passes rank-check only against a BACKLOG.md where the headings exist (checked on a scratch copy with simulated headings); merge the heading PR first. Step 0 fix (T0 verifier section 2): give each a `#### BL-nnn Title` heading and a `- Status:` line (proposed for BL-551 to BL-555; ready for BL-556 to BL-559; BL-557 is stale), with an Owner that maps in agents/roster.json (unverified).

## The ten ranking rules (from the draft, section H)
1. Scope: ready, partly, proposed, in-progress and in-review rows without an open implementing PR, plus blocked rows on the T0 release chain; stale and taken rows leave the ranking.
2. T0: blocks the first store build (cut chain BL-1871 to BL-1875, hosted apply, App Review demo account, D-170 item 4 sign-up gates) or leaves a published statement false (store text, labels, consent words, review notes).
3. T1: first-build line, not blocking (live surfaces, servers-on sync and deletion, reminders, AX5/VoiceOver, Plus, analytics stack for preview/testflight). T2: D-121 order (sign-in extras, sync/co-parent, status report and emails, owner backup, languages, age signal before 1 Jan 2027). T3: v1.1+, dark features, hygiene.
4. Within a tier sort by cost of delay divided by size points (CoD 1 to 5 from the tier rule, +1 for High or Critical rows in T0 and T1; XS 1, S 2, M 3, L 5, XL 8, no size 3).
5. Tie 1: dependency fan-out (count of open rows that list the id in Depends on), higher first. Tie 2: risk flag (security, privacy, deletion, legal-REQ, never-list words). Tie 3: lowest id.
6. Dependencies: a row appears only after its ranked dependencies (priority-queue topological sort); a dependency inherits the tier of its most urgent dependent.
7. Decisions of record win over row text: D-157/D-170 servers on, D-162 no co-parent in a store build, D-169 library read off unless five gates close Fri 27 Nov, D-171 Google after the submission build, D-172 simulated SE 3 and exec-team review, D-168 founder physical acts only.
8. Rows with an open implementing PR are taken; rows whose merged PR meets the Done-when are stale; a row stays [U] until someone reads its Scope and Done-when.
9. Blocked or needs-* rows are not ranked except on the release chain; list the exact unblocker (section B1) and rank the row when the unblocker lands.
10. Recompute: re-fetch `origin/develop` BACKLOG.md, re-read open PRs, re-run the parser (`#### BL-` rows plus the nine bullet rows until they get headings), apply rules 1 to 9, and keep curated [V] notes for T0 and the first-build rows.

## Collision groups (rows in different groups touch different files and can run at once; rows in one group serialise)
- G-STORE: `packages/content/src/store.en.ts`, `docs/store/**`, `app-store-connect-1.0.md`, screenshots, review notes (one PR at a time; marketing/content owns)
- G-LEGAL: `docs/legal/**`, `policy-1-0-0-rows.md`, labels, `DATA_CLASSIFICATION.md` (exec-team read first; Karma merges, D-168)
- G-STRINGS: `packages/content/src/strings.en.ts` and pinned content tests (rules.test.ts fails on any banned character)
- G-FIRSTRUN: `apps/mobile/src/lib/first-run/**`, `gate.logic.ts`, first-run route tests
- G-SIGNIN: `apps/mobile/src/lib/auth/**`, sign-in sheet, session provider
- G-DELETE: account deletion and Erase paths, `lib/account-deletion`, purge tests
- G-SYNCDB: `supabase/migrations/**` (new file per change), `supabase/tests/**`, `grants.mjs`; hosted apply is one CI tag run in order (FOUNDER_QUEUE rows 14 to 16)
- G-ANALYTICS: `apps/mobile/src/lib/analytics/**`, `packages/analytics`, registry and catalogue (the ER chain is sequential by Depends on)
- G-RELEASE: `apps/mobile/eas.json`, `scripts/release/store-flags.mjs`, preflight scripts, `.github/**`, FOUNDER_QUEUE, RELEASE.md
- G-QADOCS: `docs/qa/DEVICE_TEST_PLAN.md` and run sheets (several rows edit this one file: BL-1861, BL-1928, BL-1935, BL-1975)
- G-REMIND: `lib/reminders/**`, notification catalogue and budget
- G-PHOTO: photo, Find, Moments, library code and specs (all dark in 1.0)
- G-DESIGN: design specs, tokens, AX5 and VoiceOver passes
- G-LETGO: `review.tsx`, let-go state, `ns09-let-go-*` tests
- Same-group pairs to hold back: BL-1974 with BL-1972, BL-1957, BL-1993 (all G-LEGAL); BL-1855 with BL-1853 and BL-1870 (G-STORE); BL-1861, BL-1928, BL-1935 (same device-plan file DEVICE_TEST_PLAN.md); BL-925 with BL-977 and BL-1446 (G-LETGO and strings).

## Rows that need a Karma ruling (D-168: not the founder)
- BL-925 word approval (D-168): its Done-when says "the founder has approved the exact words in chat", which D-168 item 2 forbids; CR-176 routes it to Karma and the exec team; no ruling on BL-925 is recorded in docs/agents/cto/RULINGS.md. Heads the cut chain (BL-926 done; BL-1446 waits on it).
- Analytics stack BL-1235 to BL-1268 and BL-1240: D-163 (20 Nov) says "implement analytics before production readiness app build", with the gate on the production flip; D-170 (23 Nov) keeps production analytics off behind BL-1886. Ranked T1 (loose reading: the stack must land for preview and testflight analytics and does not block a store build that ships analytics off). The strict reading puts BL-1235 (P5 to P8, partly done, L, 12 or more dependents) and BL-1240 (the adapter, M) in T0. Karma and the exec team choose; if strict, move BL-1235 and BL-1240 into T0 and keep the rest of the stack T1.
- BL-1886 deletion drill reading: D-170 item 4 lists "the D-163 production gate (BL-1886)" and "the BL-551 deletion path and the deletion drill" as missing before public sign-up. BL-1886's scope names "the staging deletion drill" (an analytics drill, BL-1060 / BL-1134), while the sole-parent account deletion drill is D-129, S1-35, S2-13. Which one item 4 means is not stated; also whether BL-1886 is a gate on public sign-up (T0 by that text, Mode human so it sits in the reassign list) or only on analytics (T1). One sentence in DECISIONS or a ruling settles both.
- Also flagged by the verifiers, not requested: BL-552 versus BL-551 (same "before any sign-in outside the family" When, one tier apart); BL-1544 to BL-1546 (four tabs against D-161 three tabs); BL-1968 (T0 in flight on #1861, excluded while taken); G7 line for BL-338 and BL-1884; BL-1805, BL-1830, BL-1838 (founder-owned needs-decision, exec ruling under D-168); the 27 Nov photo gate (default takes effect with no action; Karma records the lapse on BL-1830 and BL-1838 on 28 Nov).

## Known order exception
BL-1871 (rank 14) sits above BL-958 (T1), which its Depends on line still names. The T0 verifier says BL-958 is flipped and dropped from BL-1871's Depends on in step 0; until that edit merges the dispatcher will treat BL-1871 as waiting on BL-958. BL-1871 is blocked and Mode human, so no agent is affected.

## Date honesty (facts from the T0 verifier)
D-121 targets Tue 1 Dec 2026. FOUNDER_QUEUE on 24 Nov: G2 not met (16 migrations on develop, not on main, no release PR), G3 not met (no release/* branch, no ios-v* tag), G7 not met. The chain left is the release PR, the production apply, the policy publish, the RC build with an app-store Environment approval, screenshots, an L-size device sheet, then submit. No date is estimated here.
