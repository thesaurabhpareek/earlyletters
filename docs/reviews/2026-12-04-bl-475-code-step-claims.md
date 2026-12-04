# BL-475: the sign-in code step's five claims, with evidence (read by the council, 4 Dec 2026)

Status: read by the council on 4 Dec 2026 (exec read on PR #2398, CCO and CDesO: approve with changes); section 6 says what it decided. This file changes no words in the app, the website or the legal drafts. It records, for each of BL-475's five claims, the words as they stand, what the code and the settings show, and a verdict. Where a verdict needs new words or a code change, it is written here as a proposal; none is merged by this file. The claims inventory (`docs/reviews/2026-10-claims-inventory.md`) is not edited here; section 7 holds the row text proposed for A2 and A3.

Snapshot: `develop` at b08af487, read on 4 Dec 2026. Line numbers are for that commit. The ruling this follows is CCO-16 (`docs/agents/exec/RULINGS.md:813`, 22 Nov 2026), which ruled points 1 to 4 and left point 5 to counsel (packet Q48). This is an engineering reading of code against copy. It is not legal advice.

"Unverified" means it could not be checked from the repository. Every unverified item here is a hosted setting or a build secret.

## Summary

| Point | Words today | Verdict | What is left |
|---|---|---|---|
| 1 | "Your letters are still on this phone." | No path removes the person's own letters (CCO-16). Two cases where the line is shown and is not true for the reader: point 4, and a second account on a phone another account owns (not true for a different person; true but hidden for the same person under another address) | Set claims row A2 (section 7); the council accepted the second-account case for 1.0 as a known limit |
| 2 | "The link in the newest email still works, and so do the other ways to sign in." | Not true for a pause that runs past the email's 15 minutes unless a new email was sent; accepted as the locked card's words (CCO-16, NS-41-R9) | Confirm the hosted Email OTP expiration is 900 |
| 3 | The same line's "the other ways to sign in" | True where the hosted project enables Apple; names no provider since SIGN-01 | Confirm the hosted Apple and Google provider switches |
| 4 | "Your letters are still on this phone." drawn when a book exists | Not true as written for a book with no letters yet | A code follow-up (gate on a letter), approved by the council as a follow-up (BL-2372) |
| 5 | `sensitiveConsent.declineHelp` | Counsel's registered text; not ruled | Counsel (Q48 via CCO-16); the out-of-date source comment, proposed below |

## 1. "Your letters are still on this phone." (claims row A2)

Words. `lettersSafe = 'Your letters are still on this phone.'` (`packages/content/src/features/auth.en.ts:11`), the key `code.lettersSafe` (`:106`). Build 12 changed it from "Your letters are safe on this phone." because the build makes no promise of safety (the comment at `auth.en.ts:4-10`). The inventory's row A2 still quotes the old words and cites lines from e7d96d58.

Where it shows. Only under the code field while the email is on its way, and only when this phone holds a book: `const { active } = useChildren();` (`apps/mobile/src/app/(auth)/sign-in/code.tsx:81`) and the `active ? ... k.lettersSafe ...` branch (`code.tsx:333-339`). It is in no error line any more, because an error can be read on a fresh install (`auth.en.ts:4-10`). Tests pin both: `packages/content/test/build12-untrue-copy.test.ts:162-168` and `packages/content/test/server-surfaces-auth.test.ts:194`.

Evidence that the path removes none of the person's letters.
- A failed sign-in touches no letter: `verifyEmailCode` (`apps/mobile/src/lib/auth/session-provider.tsx:498-520`) verifies the code, keeps the wrong-code count and dispatches the result. A sign-in removes no letter either. The first claim writes the owner and sets `author_id` on the phone's unclaimed letters, then queues them to upload (`takeOwnership`, `apps/mobile/src/lib/sync/ownership.ts:55-62`, queued at `:94`). A released sign-in deletes the device-only days and moments files nobody kept (`apps/mobile/src/lib/auth/local-claim.ts:1-6`); those are not letters.
- Sign-out waits for unsent letters first: `shouldFinishSignOut` (`apps/mobile/src/lib/auth/machine.logic.ts:351`), tested in `apps/mobile/test/auth-machine.test.ts:265-288` ("signing out never loses a letter", A-REQ-033) and `apps/mobile/test/auth-sign-out-wait.test.ts`.
- When sign-out finishes, it calls `sb.auth.signOut({ scope: 'local' })` and `forgetSignOutLeftovers()` (`apps/mobile/src/lib/auth/session-provider.tsx:367-381`). That function (`apps/mobile/src/lib/auth/sign-out-leftovers.ts:17-24`) clears the first-run draft (the child's name and date typed before the book is made, `apps/mobile/src/lib/first-run/draft.ts:1-4`), the consent copy, the remembered From names, the Apple user id, a pending Apple name and the pending email request. None of these is a letter.
- The under-18 answer signs out the same way, through `forgetSignOutLeftovers()` (`session-provider.tsx:383-397`), and the age gate then covers the app (`apps/mobile/src/app/_layout.tsx:218-219`). The letters are hidden while the gate is closed, not removed. Unlike a normal sign-out it does not wait for uploads. Letters queued to go up stay in the outbox on this phone (queued at `apps/mobile/src/lib/sync/outbox.ts:286-290`), and nothing on this path touches the outbox or the letters (`answerAgeGate`, `apps/mobile/src/lib/age-gate.ts:28-40`).
- After sign-in, sync removes only other people's letters: someone else's letter that is private, set aside or deleted now (`apps/mobile/src/lib/sync/merge.ts:816-818`), the letters of others in a book this person left or that was deleted (`closeBook`, `merge.ts:891-894`), and others' held letters 30 days after a restore (`dropStaleHeld`, `merge.ts:981-985`). The person's own letter is never deleted by sync. It is only marked gone (`markGone`, `merge.ts:800-806`) when the server no longer lists it and nothing on this phone waits to upload it (`merge.ts:812-815`), which means it was deleted elsewhere by the person.

A second account on a phone another account owns. The phone's owner is the account that first claimed its letters (`apps/mobile/src/lib/auth/account-scope.logic.ts:6-11`). On the code step there is no session yet, so the book counts as visible (`account-scope.logic.ts:14`, `bookVisibleTo` at `:34-38`) and the line is drawn. If the person typing the code is a different account, sync then stops with `AccountMismatchError` (`ownership.ts:59`) and the owner's book is covered by the other-account screen (`apps/mobile/src/components/account/account-layer.tsx:41-48`). Nothing is deleted. The app tells owners apart by account, not by person. For someone signing in with a different account, the letters the line spoke of are not that account's, or not all of them (a co-parent may have letters of their own in a shared book), and that account's letters do not come down to this phone. For the same person signing in under a second address, the line is true but the cover hides their own letters until they sign out (`account-layer.tsx:5-6`, `:11-12`; `account-scope.logic.ts:22-23`). The app cannot tell the two accounts apart before the code is checked, so a letter gate (point 4) does not fix this case.

Verdict: no path on sign-in, failed sign-in, sign-out or the under-18 answer removes one of the person's own letters, as CCO-16 ruled. It is a statement about where the letters are, not a promise about a phone that is reset or replaced. The line is shown and is not true for its reader in two cases: a book with no letters yet (point 4), and a second account on a phone another account owns (not true for a different person; true but hidden for the same person under another address). The council accepted the second case for 1.0 with no new words (exec read on PR #2398, 4 Dec 2026): nothing is lost, the other-account cover explains it, and no gate on this screen can tell the accounts apart. It stays a known limit on row A2. That the case is rare is an assumption, not a measurement; the council will look again at the first tester or support report of this confusion.

## 2. "The link in the newest email still works" (`code.pausedOtherWays`)

Words. `pausedOtherWays: 'The link in the newest email still works, and so do the other ways to sign in.'` (`auth.en.ts:113`), said after `errors.code_paused` in one line while the pause holds (`code.tsx:215`). `code_paused` is "Nothing has changed. You can try a code again in 15 minutes." (`auth.en.ts:231`). Both are pinned word for word (`packages/content/test/server-surfaces-auth.test.ts:34` for `code_paused`, `:122` and `:197-200` for `pausedOtherWays`, which also forbid a digit or "minute" in it).

Evidence.
- The pause: five wrong codes within 15 minutes pause code entry for 15 minutes (`CODE_ATTEMPT_LIMIT = 5`, `CODE_WINDOW_MS = 15 * 60 * 1000`, `apps/mobile/src/lib/auth/errors.logic.ts:105-106`). It lives in memory, so a restart clears it (CISO-4).
- The link: the link and the code share one expiry. The repository sets `otp_expiry = 900` (`supabase/config.toml:75`), pinned by `supabase/tests/auth_config.test.mjs:75`, documented at `supabase/auth-email.md:70` and `:146`. The hosted value is unverified: it is the Supabase dashboard's Email OTP expiration, which this repository cannot read.
- The window where the line is not true: an email sent at minute 0 has a link that ends at minute 15. Five wrong codes at minute 14 pause entry until minute 29. From minute 15 to 29 the line says a link works that does not. An expired code also counts toward the pause, because a typed code's `otp_expired` reads as `wrong_code` (`apps/mobile/src/lib/auth/errors.logic.ts:62-64`, counted at `session-provider.tsx:514-515`). So a pause can start after the email has already expired, and then the line is not true at any point of it.
- Where it is true: right after Send a new email. Send a new email neither clears nor shortens the pause (NS-41-R9), and the screen still says "A new email is on its way." while paused (set at `code.tsx:207`, drawn at `:340-341`), so the newest email's link does work then. A longer hosted expiry (3600) shrinks the window but does not close it: five wrong codes at minute 55 pause entry until minute 70, and a one-hour link ends at minute 60.

Verdict: not true as written for any part of a pause that runs past the email's 15 minutes, unless the person sends a new email. CCO-16 accepted it: the locked card NS-41-R9 says "the newest link and Apple still work" (`docs/product/prd/19-from-download-to-first-letter.md:730`), and a count of minutes is ruled out. Left: confirm the hosted Email OTP expiration is 900 (a hosted setting, the founder's to read).

The council did not reopen these words (exec read on PR #2398, 4 Dec 2026): they stay the locked NS-41-R9 card words, as CCO-16 accepted them. Kept for the record, not proposed: point at the button instead of the link, for example "Send a new email and use its link, or sign in another way." This is a proposal, not merged words; it would move the pins at `server-surfaces-auth.test.ts:122` and `:197`.

## 3. "and so do the other ways to sign in"

Words. The same line. Since SIGN-01 it names no provider ("Names no provider: a build may offer neither Apple nor Google", `auth.en.ts:112`; pinned by `server-surfaces-auth.test.ts:199`).

Evidence.
- Apple is shown when `appleSignInAvailable()` says so (`apps/mobile/src/app/(auth)/sign-in/index.tsx:64` sets it, `:130` draws the button). That check is on the device only; it does not ask the server.
- On the code step, Apple joins the recovery set only after the first minute (`code.tsx:111-118`). A passkey is a way in only where the build enables passkeys (`passkey.ts:29`; `index.tsx:100`, `:135`), and no profile in `apps/mobile/eas.json` sets `EXPO_PUBLIC_PASSKEYS`.
- Google is offered only on iOS with both client ids set (`apps/mobile/src/lib/auth/google.ts:22-23`, `:39`). No profile in `apps/mobile/eas.json` sets `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` or `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`; whether an EAS secret does is unverified.
- The repository's Supabase config has both providers off: `[auth.external.apple] enabled = false` (`supabase/config.toml:144-145`) and `[auth.external.google] enabled = false` (`:149-150`). That file is the local stack's. The hosted switches are unverified.

Verdict: true where the hosted project enables Apple, which the iPhone build shows. If the hosted project has Apple off, the only way left is the email link (or a passkey, where the build enables one), which point 2 already covers, and the line names a way that is not there. CCO-16 ruled it built as shipped. Left: confirm the hosted Apple switch (and Google, if a build sets the client ids).

## 4. A book is not a letter

Words. "Your letters are still on this phone." (point 1).

Evidence. The line is drawn when `useChildren().active` is set (`code.tsx:81`, `:335`). A book is made in first run before any letter, so a newborn's empty book, or any book with no letters yet, draws the line. `listChildren()` also leaves hidden books out, so a phone whose only books are hidden draws nothing (BL-489 point 3, `docs/BACKLOG.md:2270`; open PR #2273 counts hidden books).

Verdict: not true as written for a phone whose book has no letters. CCO-16 says points 3 and 4 are "built as shipped", and the build 12 reword (from "safe" to "still on this phone") did not change the signal. This is one of the two shown cases where point 1 is not true for its reader; the other is a second account on a phone another account owns (not true for a different person; true but hidden for the same person under another address), in point 1.

Proposal: a code change with no new words. Draw the line only when a book on this phone holds at least one letter (`countBookLetters` in `apps/mobile/src/lib/store.ts`), on top of #2273's hidden-book signal. The council approved it as a follow-up (exec read on PR #2398, 4 Dec 2026); it is row BL-2372, not part of this file.

## 5. `sensitiveConsent.declineHelp` (counsel)

Words. "If you keep it on this phone, syncing stays off." (`packages/content/src/strings.en.ts:1150`). It matches the registered draft (`docs/legal/drafts/store-1.0/sensitive-data-1.0.0.md:29`) and is pinned (`packages/content/test/build12-untrue-copy.test.ts:131`, `packages/content/test/experience-pass.test.ts:205`). BL-475 quoted an older line, "...syncing and sharing stay off.", at `:872`; the words and the line have moved since.

Evidence on the source comment. The comment above it says "v1.0 has no backup (D-059); counsel to re-approve this line with the HN-4 text." (`strings.en.ts:1149`). D-059's effects said "no audio upload in v1.0" (`docs/DECISIONS.md:378`). D-073 superseded that part and put recordings backup in v1.0 (`DECISIONS.md:446`, `:453`). D-085 then amended D-073 for an on-device v1.0 (`DECISIONS.md:561-563`), and D-100 took that amendment back: "its 'amends D-073 for v1.0' clause no longer applies; backup ships" (`DECISIONS.md:683`). Backup is off today by the launch staging and its flag: D-121 ships the first store build with backup off and owner backup in a later 1.0.x (`DECISIONS.md:906-907`), and D-170 leaves `EXPO_PUBLIC_BACKUP` off in all three profiles and its launch to its own row (`DECISIONS.md:1362`). So the comment's fact holds for this build, but its cite is out of date.

Verdict: the words are counsel's (packet Q48, `docs/legal/COUNSEL_PACKET.md:94`, linked to this line by CCO-16); nothing changes before counsel answers. The comment's fact holds for this build; its cite is out of date, and the proposed comment also says why backup is off.

Proposal: change the comment to "Backup is off in this build (D-121, D-170; `EXPO_PUBLIC_BACKUP`); counsel to re-approve this line with the HN-4 text." Once backup ships, the line itself goes back to counsel. This is a comment, not shown words. `strings.en.ts` is held by nine open PRs (#683, #721, #1086, #2060, #2270, #2278, #2299, #2314, #2331), so it is a follow-up for the next PR that already holds that file.

## 6. Where this goes further than CCO-16

CCO-16 ruled row A2 "verified" and points 3 and 4 "built as shipped". This file keeps those verdicts. It adds two things, and changes nothing on its own: the second-account case in point 1, and point 4's own verdict ("not true as written for a phone whose book has no letters") with the letter gate proposed beside it. The council read both on 4 Dec 2026 (exec read on PR #2398), before row A2 is applied: it accepted the second-account case for 1.0 as a known limit and approved the letter gate as a follow-up. Neither is merged here.

## 7. Proposed claims inventory rows

Proposed text for rows A2 and A3 of `docs/reviews/2026-10-claims-inventory.md`, for the content owner and the claims-test owner to read before they are applied:

| ID | Claim | Decision | Evidence | Verdict |
|---|---|---|---|---|
| A2 | "Your letters are still on this phone." (`features/auth.en.ts:11`, key `code.lettersSafe` `:106`; drawn at `code.tsx:333-339` only when a book exists; in no error line) | CCO-16 (RULINGS.md:813) | Sign-out waits for uploads (`machine.logic.ts:351`) and deletes no letter (`session-provider.tsx:367-381`, `sign-out-leftovers.ts:17-24`); sync deletes only others' letters (`merge.ts:816-818`, `:891-894`, `:981-985`) | true (CCO-16): no path removes the person's own letters. Known limits, for the claims-test owner: a book with no letters (BL-475 point 4) and a second account on a phone another account owns (not true for a different person; true but hidden for the same person under another address) |
| A3 | "A link and a code arrive by email. No password to remember." (`features/auth.en.ts:87`; also `sentToEmail` `:94`) | none | The repository's sign-in template holds both the code and the link (`supabase/templates/magic_link.html`, loaded at `supabase/config.toml:99-101`); no password sign-in is offered (`config.toml:61-62`). Whether the hosted project uses these templates is a hosted setting | unverified (hosted template and expiry) |

## Sources read

`packages/content/src/features/auth.en.ts`, `packages/content/src/strings.en.ts`, `apps/mobile/src/app/(auth)/sign-in/code.tsx`, `apps/mobile/src/app/(auth)/sign-in/index.tsx`, `apps/mobile/src/lib/auth/{account-scope.logic,errors.logic,google,local-claim,machine.logic,session-provider,sign-out-leftovers}.ts(x)`, `apps/mobile/src/components/account/account-layer.tsx`, `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/lib/first-run/draft.ts`, `apps/mobile/src/lib/auth/passkey.ts`, `apps/mobile/src/lib/store.ts`, `apps/mobile/src/lib/sync/{merge,outbox,ownership}.ts`, `apps/mobile/eas.json`, `supabase/config.toml`, `supabase/auth-email.md`, `supabase/templates/magic_link.html`, `docs/DECISIONS.md`, `docs/BACKLOG.md`, `docs/reviews/2026-10-claims-inventory.md`, `docs/agents/exec/RULINGS.md` (CCO-16, CISO-4), `docs/product/prd/19-from-download-to-first-letter.md`, `docs/legal/drafts/store-1.0/sensitive-data-1.0.0.md`, `docs/legal/COUNSEL_PACKET.md`, and the tests named above.
