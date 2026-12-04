# Alpha data when production opens: move it or delete it (BL-587, DATA-09)

**Proposed, not approved.** Written 4 Dec 2026 by the platform and data-architect lane, from `develop` at `55508865` (`555088657eff6ac6079a398a92ad2a15d9e24dc3`). Nothing here was run against a hosted project. Every repo fact below was read from the file and line named. Where something is not built or not known, it says so.

Sources: `docs/BACKLOG.md:3068-3073` (BL-587), `docs/release/ENVIRONMENTS.md:70-77`, `docs/agents/cto/RULINGS.md:1250-1259` (CR-189), `docs/agents/exec/RULINGS.md:2069-2078` (CDO-27), `docs/agents/cto/RULINGS.md:1276` (CR-191). CR-246 (item 7, which set this row ready for this doc) is not on develop at `55508865`: the highest CR id in `docs/agents/cto/RULINGS.md` is CR-245 (line 1758). Its text is not quoted here.

## 1. The question, and who records the answer

- The question: when production opens, do the alpha accounts on `scribe-staging` move to `scribe-prod`, or are they deleted?
- `docs/release/ENVIRONMENTS.md:77` says the founder decides and the answer is recorded in `docs/DECISIONS.md`. The backlog row cites it as line 75 (`docs/BACKLOG.md:3069`); the sentence is on line 77 at this sha.
- CR-189 has already ruled on it under D-168: "BL-587: delete the alpha staging data, do not move it, and record it as a new D-entry decided under D-168 (CDO-27)" (`docs/agents/cto/RULINGS.md:1254`). Condition (5) adds: deletion through the account-deletion path or an audited runbook, counts before and after, content-free, and the hosted act is a FOUNDER_QUEUE row (`docs/agents/cto/RULINGS.md:1257`). CDO-27 gives the data reasoning (`docs/agents/exec/RULINGS.md:2072-2074`).
- The two texts are not the same. Under CR-189 and CDO-27 the choice is recorded by Karma and the exec team as a D-entry under D-168; the founder's part is the hosted act. ENVIRONMENTS.md:77 predates those rulings. This doc follows the rulings.
- No D-entry for this is in `docs/DECISIONS.md` at this sha (a search for BL-587 finds none). No FOUNDER_QUEUE row for it is in `docs/release/FOUNDER_QUEUE.md`.
- This doc lays out both options with their rehearsals, so whoever records the D-entry can see what each costs. Section 5 holds a recommendation. It is not a decision.

## 2. Facts that hold for both options

- **Whether any alpha data exists on hosted staging is not known.** `docs/release/ENVIRONMENTS.md:7` and `:60` (dated 15 Oct) still say `scribe-staging` is not created. CR-189 lists this as unverified (`docs/agents/cto/RULINGS.md:1258`). Step 0 of either option is a content-free count on staging, which only the founder can run (`docs/release/ENVIRONMENTS.md:73`: only the founder has dashboard and database access while real letters are there).
- **Who the alpha families are.** Build 2 (`preview`) signs the founder's family in on staging (`docs/release/ENVIRONMENTS.md:8`). It goes to the internal group "Family" (`docs/release/ENVIRONMENTS.md:63`).
- **The alpha app and the store app are two different apps on a phone.** The `preview` build has the bundle id `<id>.preview`; `production` has `<id>` (`docs/release/ENVIRONMENTS.md:22-23`; suffixes set in `apps/mobile/app.config.ts:86`). No shared app group is declared in `apps/mobile/app.config.ts` (a search for an app group finds none). So the store app starts with an empty local store on every phone, whatever happens to the server.
- **There is no import from an export.** `apps/mobile/src/lib/export/` builds exports. A search of `apps/mobile/src` finds no path that reads an export back in. An export is a copy for the family, not a way into the store app.
- **Recordings.** Build 2 has backup off (`docs/legal/TESTFLIGHT_TESTERS.md:117`), so the `entry-audio` bucket (`supabase/migrations/20261023000000_backup_server.sql:678`) is expected to hold nothing from the alpha. Not verified on the hosted project.
- **The consent pepper.** Account deletion pseudonymises consent rows as `sha256(profile id || app.consent_pepper)` (`supabase/migrations/20261015010000_v1_gate_peek_invite_consent_pepper.sql:53-64`; `supabase/migrations/20261016001000_subscription_status.sql:484-494`; `supabase/migrations/20261108010000_deletion_subject_hash.sql:19-24`). It fails closed when the pepper is under 32 characters (`20261015010000_v1_gate_peek_invite_consent_pepper.sql:58-61`). The pepper is a database setting, set once per project (`supabase/APPLY.md:172-178`), and is never rotated (`docs/ops/SECURITY.md:58`). A data copy does not carry a database setting. Under either option, consent hashes made with the staging pepper are kept for 3 years, so the staging pepper stays a founder-only secret for that time, even after staging returns to wider access (`docs/release/ENVIRONMENTS.md:72-74` ties founder-only access to real letters being there). If it is carried to production, it is production's secret too. The setting alone does not keep it secret: anyone with database owner access can read it (`supabase/APPLY.md:178`), and staging also keeps raw account ids for a while (`ops.audit_log`, `purge_ledger`). So for those 3 years, either staging owner access stays founder-only, or the consent rows and the pepper move somewhere that is kept that way.

## 3. Option A: move

The alpha project's data goes to the production project, before production opens to anyone else.

### 3.1 What moves

Read from the `create table` statements in `supabase/migrations` at this sha. A rehearsal diffs this list against the live schema before trusting it.

- **Auth users.** `public.profiles.id` references `auth.users(id)` (`supabase/migrations/20260930000000_scribe_core.sql:18-19`), so each alpha user must exist in production with the same id. How to export `auth.users` and its identities between Supabase projects with ids kept is not described anywhere in the repo. Not verified.
- **Family and letters.** `profiles`, `children`, `child_members` (`20260930000000_scribe_core.sql:18`, `:39`, `:48`), `entries`, `entry_versions`, `dictionary_terms` (`:120`, `:155`, `:165`), `child_member_prefs` (`20261002020000_data_governance.sql:248`), `held_drafts` and `held_drafts_gone` (`20261016000000_sync_v1_server.sql:300`, `:353`), `sync_private.entry_erasures` (same file, `create table` at line 379).
- **Consent and governance records.** `policy_acceptances` (`20261002020000_data_governance.sql:624`), `subscription_salts`, `subscription_status`, `subscription_consents` (`20261016001000_subscription_status.sql:83`, `:96`, `:133`), `deletion_requests` and `deletion_request_steps` (`20261002020000_data_governance.sql:385`, `:412`), `purge_ledger` (`:817`), `audit_events` (`:310`), `legal_holds` (`:280`).
- **Other tables linked to a person.** `idempotency_keys` (`20261005000000_family_cap_language_idempotency.sql:119`), accepted `child_invites` (the pull reads members' `signs_as` from them; pending ones are in 3.2), `subscription_report_rates`, `invite_redeem_failures`, `storage_purge_queue`, and the backup tables (`child_keys`, `audio_blobs`, `backup_devices`, `escrow_unwraps`, `backup_usage`, `restore_requests`, `restore_approvals`, `escrow_rotation_notices` in `20261023000000_backup_server.sql`), which should be empty while backup is off. `safety_events`, `app_account_tokens`, `store_subscriptions` and `store_notifications` were created and later dropped (`20261002020000_data_governance.sql:277`; `20261004000000_plus_on_device_only.sql:123-125`), so they are not on the list. Each needs a move-or-leave call in the rehearsal. This list is not complete until it is diffed against the live schema.
- **Storage objects.** `entry-photos`, paths `{child_id}/{author_id}/{entry_id}.jpg` (`20260930000000_scribe_core.sql:289-291`), and `entry-audio` if it holds anything. A row copy of `storage.objects` does not carry the bytes; objects go through the Storage API. Not built.

### 3.2 What does not move

- `sync_epochs`: production keeps its own and gets a new epoch (3.5).
- `sync_op_receipts` (`20261004100000_sync_engine.sql:161-165`), keyed by `(profile_id, op_id)` since `20261015000000_v1_gate_membership_sync_hardening.sql:489` (`docs/adr/0025-sync-protocol-v1.md:56`): kept 30 days by design; a retried op after the move is judged by the letter id and its version, not by the receipt (3.5).
- Sessions and refresh tokens: every phone signs in again on the store app.
- Pending `child_invites`: the invite code is an HMAC keyed by `INVITE_CODE_PEPPER`, an Edge Function secret (`supabase/functions/invite-redeem/handler.ts:107-111`). A code made on staging does not redeem on production unless the same secret is set there. Re-invite instead.
- `sync_rate_windows` (`20261004100000_sync_engine.sql:179`): per-person rate state, unlogged; production starts empty.
- Most of the `ops` schema (alerts, cron state) is operational state of the staging project. At least these tables are not, because they hold data linked to a person. `ops.audit_log` and `ops.security_events` are named because they record people (by an id with no foreign key, and by a hash); the rest come from a search of the migrations for `ops` tables that reference `public.profiles`. The rehearsal diffs the list against the live schema:
  - `ops.apple_tokens`. If it stays behind and the store app does not store a new token at sign-in, a later deletion on production finds no token and skips the Sign in with Apple revoke with `apple_no_token` (`supabase/functions/purge-worker/account.ts:179-189`). The token would then sit on staging until removed there. Whether sign-in in the store app stores a new token is not verified.
  - `ops.audit_log` and `ops.security_events`. They stay on staging as staging's record, and go when staging's own retention removes them.
  - `ops.forget_quota` and `ops.forget_quota_retired` (`20261004200000_ops_deletion_worker.sql:68`; `20261124000000_forget_quota_retired.sql:17`). Proposed: stay on staging; production counts from zero.
  - `ops.account_sessions_seen`, `ops.new_device_pending` and `ops.new_device_tokens` (`20261121000000_new_device_sign_in.sql:39`, `:59`, `:76`), which hold device and session hashes. Proposed: stay on staging. With no row for the profile on production, the first store-app sign-in is recorded as `first` and sends no new-device email (`20261121010000_new_device_sender_functions.sql:21-27`; `supabase/functions/new-device-email/handler.ts:102-105` sends only for `new`). If the table moved, that sign-in would read as a new device beside the alpha app's row and send the email.
  - `ops.apple_tokens` and the five tables above reference the profile and go with it on staging when the staging copies are removed (section 7). `ops.audit_log` (its `target_profile` has no foreign key, `20261004200000_ops_deletion_worker.sql:33-46`) and `ops.security_events` (a `subject_hash` only, `20261111010000_audit_writers_security_events.sql`) stay on staging under their own retention.

### 3.3 Order

1. Freeze: tell the alpha families to stop writing in the alpha app and let it sync. Anything written after the snapshot stays on staging only.
2. Content-free counts on staging (3.6).
3. Pepper step (3.4), before any row is written to production.
4. Auth users, keeping ids.
5. Rows in foreign-key order: `profiles`, `children`, `child_members`, `child_member_prefs`, `entries`, `entry_versions`, `dictionary_terms`, `held_drafts`, `held_drafts_gone`, `sync_private.entry_erasures`, then the consent and governance tables (`policy_acceptances` needs its `policy_versions` rows first: `20261002020000_data_governance.sql:643`), then `purge_ledger` and `audit_events`. The other tables 3.1 moves (accepted `child_invites`, `idempotency_keys`, `subscription_salts`, `subscription_status`, `deletion_request_steps`) go after the rows they reference; the rehearsal fixes the full order from the foreign keys.
6. Storage objects.
7. New sync epoch on production (3.5), with a number different from staging's last one: the pull resets a phone only when the epoch it sends differs (`20261123100000_sync_pull_consent_gate.sql:83-85`). `sync_begin_epoch` always takes the highest epoch plus one (`20261004100000_sync_engine.sql:151`), so if staging's last epoch is at or above production's next, it is called until the number passes staging's. This matters only for an alpha-id build pointed at production.
8. Re-stamp every `xid8` column of the moved rows with production transaction ids (3.5), and check it (3.6).
9. The same counts on production; compare.
10. Families install the store app and sign in.
11. After every check passes, the staging copies go (section 7).

How rows are loaded is open. A load that fires the triggers recomputes `raw_sha256` from `raw_transcript` (`20261002020000_data_governance.sql:113`), refuses an id that `purge_ledger` or `entry_erasures` names (live body `20261016000000_sync_v1_server.sql:417-427`), may drop or rewrite held drafts and gone markers (`entries_drop_held`, `:605-606`, and the marker triggers on `held_drafts`, `:572-575`) and refuses updates to consent rows (`subscription_consents_guard`, `20261016001000_subscription_status.sql:442-471`). A load with triggers off copies stored values as they are. Neither has been tried against these migrations. `service_role` has no insert on `policy_acceptances` or `subscription_consents` (`20261023010000_s02_purge_and_consent_guards.sql:87-88`), and `policy_acceptances_sheet_fields` runs before each insert (`20261108000000_consent_record_fields.sql:84`), so the load runs as the database owner with triggers off for those two tables. Either way:

- The retention clocks keep their stored values: `policy_acceptances.pseudonymised_at` (`20261002020000_data_governance.sql:628`), `subscription_consents.pseudonymised_at`, and `deletion_requests.completed_at` and `cancelled_at` (`:397`, `:395`). If a load resets them to the load time, the 3-year clocks start again on production (live `purge_due` body: `20261108020000_audit_append_only.sql:209-213`; `20261016001000_subscription_status.sql:512` for subscription consents).
- The `xid8` columns (3.5). A triggers-off load copies all of them as staging's numbers. A triggers-on insert overwrites most of them: `entries.sync_xid` and `text_xid` and `held_drafts.sync_xid` and `text_xid` get the loading transaction (`20261016000000_sync_v1_server.sql:145-154`, `:510-513`, the latest bodies of both triggers), and `entries.left_parents_xid` and `left_family_xid` become null (`20261015000000_v1_gate_membership_sync_hardening.sql:183-186`), which loses the record that a letter left a book. Only `held_drafts_gone.sync_xid` and the `sync_private.entry_erasures` columns keep the values the load gives them. So the departure stamps need the triggers-off load, and every column then needs the re-stamp of 3.5.

### 3.4 The pepper

Two ways. The rehearsal proves one of them.

- **Carry it over (the documented step).** Set production's `app.consent_pepper` to the staging value with `alter database postgres set app.consent_pepper = ...` (`supabase/APPLY.md:176`), read from the password manager, before any account is deleted on production. This only works while production has pseudonymised nothing yet: after that, a change breaks every earlier hash (`supabase/APPLY.md:178`). Check: `select public.consent_pepper_ready();` is true (`20261015010000_v1_gate_peek_invite_consent_pepper.sql:73-75`). The value is a secret: it is typed by the founder and never written in a doc, a chat or a log.
- **Keep production's own pepper.** Pseudonymised rows still resolve, because the lookup compares stored hash to stored hash: `ops_deletion_consent_records` matches `deletion_requests.subject_hash` against `policy_acceptances.subject_hash` and `subscription_consents.subject_hash` (`supabase/migrations/20261108010000_deletion_subject_hash.sql:96-116`, matches on lines 110 and 115). This holds only if the `deletion_requests` rows move with the consent rows. Nothing in `scripts/` or `supabase/functions/` recomputes a hash from an old account id (searched for `subject_hash` and `consent_pepper`). What is lost: anyone holding a staging-era account id could no longer find its rows by recomputing the hash with production's pepper. No code does that today.

Not covered by either: `escrow_unwraps` (`20261023000000_backup_server.sql:345`) uses the same pepper (`:580-594`). Backup is off in build 2, so it should be empty. Not verified.

### 3.5 How each phone resyncs without duplicates

- **Letter identity is the client id.** The app makes each letter id on the phone as a UUIDv7 (`apps/mobile/src/lib/store.ts:348`). The id is carried in every op and stays the same on both projects.
- **Op idempotency.** A receipt keyed by `(profile_id, op_id)` is written before the op runs; a retry sees a duplicate (`supabase/migrations/20261004100000_sync_engine.sql:156-165`; `docs/adr/0025-sync-protocol-v1.md:56`).
- **Content check.** `raw_sha256` is computed by the server from `raw_transcript` on insert (`20261002020000_data_governance.sql:113`) and is immutable after (`:139-140`).
- **Cursors do not travel.** The pull cursor is the writing transaction's `xid8` (`docs/adr/0025-sync-protocol-v1.md:50`). Production's transaction ids have nothing to do with staging's. A phone that brings a staging cursor or epoch to production must be reset.
- **Server rows carry transaction ids too.** These columns hold `xid8` values from the transaction that last wrote the row:
  - `entries.sync_xid` (`20261004100000_sync_engine.sql:95`), `entries.left_parents_xid` and `entries.left_family_xid` (`20261015000000_v1_gate_membership_sync_hardening.sql:177-178`), `entries.text_xid` (`20261016000000_sync_v1_server.sql:138`);
  - `held_drafts.sync_xid` and `held_drafts.text_xid` (`20261016000000_sync_v1_server.sql:323-324`), `held_drafts_gone.sync_xid` (`:359`);
  - `sync_private.entry_erasures.left_parents_xid`, `left_family_xid` and `sync_xid` (`:383-386`).

  The pull serves only rows with `sync_xid` below the snapshot's `xmin`, and answers `cursor_ahead` to a cursor above `xmax` (live definition in `20261123100000_sync_pull_consent_gate.sql`: lines 235 and 102). The cursor it returns is the last row served or `xmin`, so it never passes `xmax` (lines 243-244, 345). Copied as they are, staging's numbers mean nothing on production:
  - Numbers above production's counter hide the moved rows until the counter passes them. A fresh pull still counts them in the book's digest, which reads `entries` without the `xmin` filter, so the phone sees a mismatch on its first pull and on the ids round that follows (`20261123100000_sync_pull_consent_gate.sql:259-295`), and again whenever the counter passes some of the hidden rows.
  - A `text_xid` above the counter makes every words edit to that letter look older than the server copy and be refused (`20261016000000_sync_v1_server.sql:713`, `:1069`) until the counter passes it.
  - Numbers below the counter are served to a fresh phone, but a phone whose cursor is already past them never gets them.
- **The re-stamp.** After the rows load, and before any phone pulls, one production transaction records its own id R (`pg_current_xact_id()`) and sets every non-null `xid8` column above to R, so the moved rows sit in one cursor step and no `text_xid` is above `sync_xid` (a letter whose `text_xid` is null stays null; the compare reads it as `sync_xid`, which is now R: `20261016000000_sync_v1_server.sql:74-75`, `:1039`). It must run with triggers off on `entries` and `held_drafts`, as the restore test does with `set session_replication_role = replica` (`apps/mobile/test/sync-two-phone.test.ts:951`). With triggers on, the update moves only `sync_xid`: `entries.text_xid` keeps its old value, or takes the old staging `sync_xid` where it was null (`20261016000000_sync_v1_server.sql:162-165`), `left_parents_xid` and `left_family_xid` are copied back from the old row (`20261015000000_v1_gate_membership_sync_hardening.sql:188-189`), `held_drafts.text_xid` is kept (`20261016000000_sync_v1_server.sql:519-520`), `entries_touch` and `held_drafts_stamp` reset `updated_at` (`20260930000000_scribe_core.sql:220`; `20261016000000_sync_v1_server.sql:511`), and the other triggers run, after-update ones included (`entries_audit`, `entries_version`). Whether the hosted database owner may set `session_replication_role` is not verified. At alpha size one transaction is fine; a larger set would follow the rule that server jobs commit in batches under a second (`docs/adr/0025-sync-protocol-v1.md:50`).
- **The consent gate.** The live pull returns nothing, marked `withheld`, until the person's consent is current on production (`20261123100000_sync_pull_consent_gate.sql:135-141`). Under CR-191 (3.8) that means accepting the 1.0.0 texts first, so the moved books come down only after that.
- **The reset exists, built for restores.** After `sync_begin_epoch` (`20261004100000_sync_engine.sql:143-155`), a pull with an older epoch or a cursor ahead of the server answers `reset` (`docs/adr/0025-sync-protocol-v1.md:55`; `20261004100000_sync_engine.sql:58-71`). The phone deletes nothing, re-uploads its own letters as `entry.reupload` and pulls every book from the start (`apps/mobile/src/lib/sync/merge.ts:930-976`, the re-upload on line 955). A re-upload of an id the server already holds is judged by `known_at` against the server copy, so it does not make a second letter (`20261004100000_sync_engine.sql:62-67`).
- **The epoch reasons are fixed.** `sync_epochs.reason` allows `initial`, `database_restore` and `drill` only (`20261004100000_sync_engine.sql:133`), and `sync_begin_epoch` accepts only `database_restore` and `drill` (`:147`). A move either reuses `drill` or needs a new migration. Not decided.
- **In practice the store app has nothing to re-upload.** It is a separate app (section 2), so after sign-in its local store is empty and, once the re-stamp is done, it pulls the moved books. Duplicates could only come from a letter written in the store app before sign-in, which the claim step uploads with its own new id: the id is the UUIDv7 made on the phone (`apps/mobile/src/lib/store.ts:348`), and the claim takes only local rows with UUIDv7 ids (`apps/mobile/src/lib/sync/ownership.ts:7-8`, `:43`). That is a new letter, not a copy. The reset matters only if an alpha-id build is ever pointed at production.
- **A second book.** A family that starts a book in the store app before signing in gets it added to the account as a second book (Build 12 behaviour, `apps/mobile/src/lib/first-run/merge-back.logic.ts`, header). After a move they would see two books for the same child. No letter is doubled, but the family sees two books. The rehearsal includes this case.
- **The epoch is global.** A new epoch resets every phone on the project. After real families are on production, a move would make every one of their phones re-upload. So a move happens before production opens, or not at all.

### 3.6 Checks

- **Counts.** `public.ops_row_counts()` (`supabase/migrations/20261004200000_ops_deletion_worker.sql:565-580`) gives profiles, children, child_members, entries, entry_versions, dictionary_terms, deletion_requests, policy_acceptances, audit_events and purge_ledger. It does not count `subscription_consents`, `held_drafts` or storage objects. Those need added counts. Not built. Its counts are table totals, not per account, which works only while staging holds nothing but the alpha accounts.
- **raw_sha256.** The pairs stay on the founder's machine and only match counts leave it, as `restore-drill.ts` prints, because the hash of a short letter can be guessed. `public.ops_raw_sha(p_ids, p_limit, p_before)` (`20261004200000_ops_deletion_worker.sql:582-591`) returns id and hash pairs. For the alpha's size every letter is compared, not a sample. `scripts/ops/restore-drill.ts:102-104` already compares two projects this way, but it accepts only `https://<ref>.supabase.co` targets (`scripts/ops/lib/target.ts:14-16`) and is built for a restore, not a move.
- **Consent rows.** Per account, the count and the `(document, version, action, accepted_at)` tuples of `policy_acceptances`, and the `sub_ref` set of `subscription_consents`, match on both sides. Pass means equal, with no content printed.
- **Transaction ids.** On production, after the re-stamp and before any phone signs in: for each `xid8` column of 3.5 separately, the count of moved rows where the column is not null and differs from R. Pass is zero for every column. No recorded R is a fail, and so is an R that is not below `pg_snapshot_xmin(pg_current_snapshot())`. For a batched re-stamp, the rule per row is: every non-null `xid8` column equals the row's `sync_xid`, and that `sync_xid` is one of the recorded Rs. Also, for each of those columns, the count of non-null values matches staging, which catches departure stamps lost to a triggers-on load. A triggers-off load does not enforce foreign keys, so the check also counts orphan rows (a reference with no row behind it, such as a consent row whose `policy_versions` row was not loaded). Not built.
- **Retention clocks.** For each clock column of 3.3, the count of non-null values and their minimum and maximum match on both sides.
- **Phones.** After sign-in and the 1.0.0 acceptance on the store app, each book shows the same letter count as the staging count, and a second pull adds nothing.

### 3.7 Rehearsal (agents run it locally; never on a hosted project)

- **Fixture.** No server seed exists: `supabase/config.toml:26-28` disables seeding and says the Asha test data lives in `supabase/tests`. The server-side Asha family is built in the PGlite harness: `createDb` (`supabase/tests/harness.mjs:59`), a test pepper (`:13`), `newChild` with Asha's name and date of birth (`:147-149`) and the parents A and B (`users`, line 173). The phone-side Asha book is `scripts/qa/asha-book/plan.mjs` (lines 1-3), written into a phone store by `apps/mobile/test/helpers/asha-book-db.ts` (lines 1-5).
- **Two projects.** Two PGlite servers from `apps/mobile/test/helpers/sync-server.ts` (every migration loaded; header lines 1-16), each with a different test pepper. These servers set no pepper (only `supabase/tests/harness.mjs:13` does, for the harness), so each server needs its own `set_config('app.consent_pepper', ...)`, or the account deletion on server 1 fails closed. The existing restore test is the model: `apps/mobile/test/sync-two-phone.test.ts:946-954` restores a server and calls `sync_begin_epoch('drill', ...)`.
- **Steps.** Build the Asha family on server 1 with two phones (two parents), some letters, one edit, one held draft, one erased letter, one completed account deletion. Copy the tables of 3.1 to server 2. Run the checks of 3.6. Then the cases: server 2's transaction counter below server 1's (so copied ids are ahead of it), and above it, each passing the transaction-id check only after the re-stamp, and a re-stamp run with triggers on, which must fail the check; a pull before consent, which returns `withheld`; pepper carried, and pepper different (the stored-hash lookup still resolves; a recomputed hash does not). Then a fresh phone signs in on server 2 and pulls; a second pull adds nothing; an old phone with server 1's epoch and cursor gets `reset` and makes no duplicate; a phone that started a book before sign-in ends with two books and no doubled letter.
- **Status.** None of this test is written. A scratch-project run with the founder's hands, after the local one passes, is optional and his.

### 3.8 Blockers found in the repo

- **CR-191.** "No 0.9.0 row goes to production" (`docs/agents/cto/RULINGS.md:1276`). Alpha consent rows point at 0.9.0 `policy_versions` rows through a foreign key (`20261002020000_data_governance.sql:643`). Moving them as they are breaks CR-191; dropping them breaks "consent rows match". Either way the families accept the 1.0.0 texts again on production.
- **CR-189 and CDO-27** rule against a move (section 1). A move needs those rulings reopened first.
- Auth export with ids kept, the storage copy, the load method, the transaction-id re-stamp and an epoch reason for a move are not built.

## 4. Option B: delete

Alpha data is not carried. Production starts clean (D-157, as CDO-27 reads it: `docs/agents/exec/RULINGS.md:2072`).

### 4.1 What testers are told

- Existing words, not new ones: the build 2 tester text leaves "what happens to letters on the test server when the test ends" as a founder fact, and its draft default is that testers are told before the test server is closed and that Export keeps a copy (`docs/legal/TESTFLIGHT_TESTERS.md:117`, `:124`). The same row says not to promise that letters carry over to the App Store version unless that is decided (`:117`, last column).
- CDO-27 adds that the tester notice (CR-185) says the server copies are removed and the phone keeps the letters (`docs/agents/exec/RULINGS.md:2074`). The notice under review is `docs/ops/proposed/bl-1887-tester-notice-analytics-servers.md` (CR-185, `docs/agents/cto/RULINGS.md:1205-1208`).
- A caution for whoever writes that line: "the phone keeps the letters" is true of the alpha app only. The store app is a different app and cannot read them, and there is no import from an export (section 2). This doc writes no new promise; the wording is the legal lane's.

### 4.2 What is erased, and what is kept

- Erased by the account-deletion path: letters and books at day 30, after a 30-day window in which Cancel restores everything (`docs/ops/README.md:33-37`), then storage objects, the Apple token, the Resend contact and the auth user, in the worker's order (`docs/ops/README.md:38-44`).
- Kept on purpose: consent rows, pseudonymised under the staging pepper and deleted 3 years after pseudonymisation (`20261002020000_data_governance.sql:627-628`), and the completed `deletion_requests` row with its `subject_hash` for the same 3 years (`20261108010000_deletion_subject_hash.sql:1-3`, `:24-25`).
- Also kept on staging for a while, each under its own retention: `audit_events` (24 months, `20261108020000_audit_append_only.sql:212`), `ops.audit_log` (raw account ids), `ops.security_events` (a hash), `purge_ledger` (raw ids) and, if backup was ever on, `escrow_unwraps`. The D-entry should list them.
- Another parent's letters are not deleted with a shared book (CR-190, `docs/agents/cto/RULINGS.md:1265`, where this wording is still marked PROPOSED). In a family where both parents tested, both delete.
- So deleting the staging project outright would also destroy consent records that are meant to be kept. That route is not an "account-deletion path or audited runbook" in CR-189's words and is not proposed here.

### 4.3 How

- **Route 1, the app.** Each alpha account uses Settings, Delete account in the alpha app. The row shows only when the `preview` build has `EXPO_PUBLIC_ACCOUNT_DELETION` on (`docs/release/ENVIRONMENTS.md:22`, `:38`). BL-1867 plans that switch in `apps/mobile/eas.json`. An `EXPO_PUBLIC_` value is fixed when the app is built, so unless the EAS `preview` environment already has it on (where `docs/release/ENVIRONMENTS.md:38` puts it), the families need a new `preview` build with it on; and that needs the staging purge worker and its secrets first (`docs/release/TESTFLIGHT.md:178`). The staging pepper must be set or the deletion stops (`docs/ops/runbooks/stuck-deletion.md:99`).
- **Route 2, a runbook.** Not available: `request_account_deletion` refuses the source `support` and the ops function for it (BL-551) is in no migration (`docs/legal/TESTFLIGHT_TESTERS.md:122`).
- Before either: each family exports each book (Settings, Your data). `docs/release/TESTFLIGHT.md:228` gives the same advice, as an incident step; that step also allows deleting the staging project, which 4.2 rules out.

### 4.4 How it is confirmed

- Before: `ops_row_counts()` on staging, recorded as counts only (its `newest_entry_at` field, the time of the last letter, is left out). Its counts are table totals, so they read as the alpha's only while staging holds no other account, which is why the G2 fixture account of 4.5 comes after.
- After day 30 and the worker's run: `node scripts/ops/verify-deletion.ts --project-ref <ref> --ticket <ticket> --profile <former profile id> --request <request id>` per account (`docs/ops/runbooks/stuck-deletion.md:91`; script header `scripts/ops/verify-deletion.ts:1-13`). Exit 0 for every account.
- Then `ops_row_counts()` again: entries, children and profiles of the alpha accounts are gone; `policy_acceptances` is unchanged in count (rows pseudonymised, not removed).
- The counts go into the D-entry. Nothing that names a person or a letter.

### 4.5 Rehearsal

- Locally, already covered in part: `supabase/tests/ops_deletion_worker.test.mjs` and `apps/mobile/test/account-deletion-two-phone.test.ts` run the deletion on the Asha family in PGlite. A short added test could assert the before and after counts of 4.4 on one fixture family. Not written.
- On staging itself, the G2 gate step already asks for one fixture account deleted end to end with `verify-deletion.ts` (`docs/ops/README.md:70`). That is the founder's, and `docs/release/ENVIRONMENTS.md:74` forbids fixture seeding on staging while real letters are there, so the order matters: run it after the alpha accounts are gone, or on a second staging.

## 5. Recommendation (not a decision)

Recommended: **delete**, as CR-189 and CDO-27 already rule. This doc adds one step that neither ruling requires: each alpha book is exported first (`docs/legal/TESTFLIGHT_TESTERS.md:124`).

- It needs nothing that is not built. The founder-side prerequisites stand: the Delete account row in a new `preview` build (BL-1867), the staging purge worker running and a passed sole-parent drill (`docs/release/ENVIRONMENTS.md:38`, D-129).
- A move needs six things that are not built (auth export, load method, storage copy, added counts, an epoch reason, the transaction-id re-stamp) and collides with CR-191 on the consent rows.
- The alpha accounts are the founder's family only (`docs/release/ENVIRONMENTS.md:8`), so the number of letters at stake is small and their owners can export. If BL-1867 turns servers on for the `testflight` profile before the delete, staging may also hold Friends accounts, and the table-total counts of 4.4 no longer read as the alpha's.
- One part of CDO-27's reasoning does not hold as written: it says deletion is lossless because the phone resyncs through the claim step (`docs/agents/exec/RULINGS.md:2073`). The claim step runs inside one app; the store app is another (section 2). After a delete, alpha letters live in the alpha app and in exports, not in the store app. If the family needs them in the store app, that is an import feature or a move, and the ruling should be re-read with that fact in front of it.

## 6. What each option needs from the founder

Physical acts only (CLAUDE.md, "Agents"; `docs/release/FOUNDER_QUEUE.md` header).

Both:
- Run the content-free counts on staging in the SQL editor and pass back the counts only, leaving out the `newest_entry_at` field of `ops_row_counts()`.
- Send the tester notice to the family once its wording is approved.

Move:
- The staging pepper from the password manager, typed into production (3.4). No one else sees it.
- The service-role keys or database URLs for the copy, used on his machine only. Not in CI, where the keys would sit in Actions secrets and dump files on runners.
- The auth export and import, the row copy, the storage copy, on hosted projects.
- On production: `sync_begin_epoch`, the re-stamp, the counts and the checks of 3.6, passing back numbers only.
- Any migration a move needs (an epoch reason), applied to production by the tag route.
- Optionally, two scratch projects for a hosted rehearsal.

Delete:
- A new `preview` build with `EXPO_PUBLIC_ACCOUNT_DELETION` on (BL-1867), sent to the family after the staging purge worker secrets exist (`docs/release/TESTFLIGHT.md:178`).
- Confirm the staging pepper is set (`select public.consent_pepper_ready();`).
- Run `verify-deletion.ts` with the staging service key after day 30, and pass back the exit codes.

## 7. Risks

Move:
- Real family letters cross projects. A copy leaves extra copies (dump files) that must be deleted too.
- After a verified move, the staging rows are a second copy of real letters and must go. Deleting them through the account-deletion path makes a second set of pseudonymised consent rows on staging, beside the ones moved to production. How the staging copies are removed is not decided.
- A wrong pepper step breaks the link between deletion requests and consent rows for 3 years.
- The tables of 3.1 include the linked records of alpha testers who already deleted their accounts (`purge_ledger`, `audit_events`, completed `deletion_requests`). A move would put those records into a second project.
- Removing the staging copies through the account-deletion path also runs the Apple revoke and the Resend contact delete on staging. Whether either reaches the identity or contact production uses is not verified.
- A move after production opens resets every phone on production (3.5).
- Alpha consent was for a test (CDO-27, `docs/agents/exec/RULINGS.md:2072`); production use of the same letters rests on new consent anyway.
- Letters written in the alpha app after the freeze stay behind.

Delete:
- One-way for the server copies (CDO-27 "Door", `docs/agents/exec/RULINGS.md:2076`).
- A family that skips the export keeps the letters only in the alpha app, which stops opening when its TestFlight build expires (an Apple rule, not checked here).
- The 30-day window: if production opens first, the alpha accounts sit on staging for up to 30 days more.
- Consent records stay on staging for 3 years, so staging cannot be deleted or reset in that time without moving them somewhere kept.

## 8. Not verified

- Whether `scribe-staging` exists and holds alpha data, and how many accounts, books and letters.
- Whether the staging pepper is set.
- How to export Supabase auth users and identities with ids kept, and whether Sign in with Apple identities survive it.
- Whether a data load keeps or recomputes `raw_sha256`, and which triggers must be off.
- Whether `entry-audio` and the backup tables on staging are empty.
- Whether the store app stores a new Sign in with Apple token at sign-in (3.2).
- Whether the hosted database owner may set `session_replication_role` for the load and the re-stamp.
- Whether production's statement logging would record the `alter database ... set app.consent_pepper` statement, and the pepper with it (staging's is off: `docs/release/ENVIRONMENTS.md:76`), or the dashboard SQL editor keeps it in its history.
- Whether `20261108010000_deletion_subject_hash.sql` is applied on staging; its header says "PENDING: not yet applied". Without it a completed deletion keeps no `subject_hash`, and the stored-hash lookup of 3.4 has nothing to match.
- What happens to a TestFlight app's data after its build expires.
- The CR-246 text (not on develop).
- `docs/ops/SECURITY.md:59` names a database setting `app.sync_epoch`; the migrations keep epochs in the `sync_epochs` table (`20261004100000_sync_engine.sql:129`). This doc follows the migrations.

## 9. Against the acceptance of BL-587

- "Given the Asha fixture on one project, when moved to another, then letter counts, `raw_sha256` and consent rows match, and each phone resyncs with no duplicates": the move rehearsal of 3.7 is the test for this. It is designed here, not written.
- "Given the pepper differs between projects, then pseudonymised rows still resolve, or the pepper is carried over as a documented step": 3.4 gives both. Stored-hash lookups resolve with a different pepper when the deletion requests move too; the carry-over is one documented SQL step, done before production pseudonymises anything.
- If delete is recorded, both Givens are moot for the alpha, and section 4 is the plan that CR-189 condition (5) asks for.
