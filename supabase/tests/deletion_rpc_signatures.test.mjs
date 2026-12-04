// [BL-1162] The two account deletion calls a person makes, cancel_account_deletion and request_account_deletion,
// cannot be steered to another account by an overload in any schema, by a wrapper, or by anything that rewrites the
// caller's identity (Review B 7415230240 on #2348, Should 1; Review B 7418326253 and Review A 7418363769 on #2383).
// Both functions read the account from the caller's session: public.require_user() reads auth.uid(), which reads
// the request.jwt.claim.sub and request.jwt.claims settings. Any role may rewrite those with set_config or SET, so
// a wrapper of either security kind, or a rule, that sets them and then reaches either function acts for another
// account; and a function that writes deletion_requests itself needs neither function at all.
// What this file is for (Karma, 4 Dec 2026, review round 5): it guards against an honest migration that opens a
// steering path by accident, such as a new overload, a wrapper that sets the claim, a helper that writes
// deletion_requests, or dynamic SQL nobody read. It catches every pattern named below. Where it is unsure, because
// its lexer could read a text differently from Postgres or a body changes the catalog or a setting when it runs, it
// fails closed and names the object instead of guessing. A migration written on purpose to get past it is not this
// file's job: that is the migration review gate, two counted reviews on every supabase/** PR, one through the
// security lens (CR-70). The "does not see" list at the end of this header says where that line falls.
//   1. Catalog pin, every schema: exactly one function of each name in pg_proc (any schema, name compared in lower
//      case), and it is the public one with the signature it has had since 20261005000000 (:408 and :460):
//      cancel_account_deletion() and request_account_deletion(p_source text, p_had_active_subscription boolean
//      default null). No variadic argument, so nothing can be appended.
//   2. Session resolution: as the real authenticated role (no superuser, no bypassrls, RLS on deletion_requests) with
//      auth.uid() set to Mama, each name resolves through the session's own search_path to that public function,
//      with and without its argument types, and a call that adds Papa's id fails 42883, schema-qualified or not, with
//      the id typed uuid or left untyped (so an overload taking text is refused too). Papa's open request and Mama's
//      lack of one are unchanged after those calls.
//   The sweeps below read every place SQL text lives in the catalog (function and procedure bodies, function SET
//   clauses, function argument defaults, rules and views, policies, column defaults, domain defaults, check
//   constraints of tables and domains, triggers, and pg_cron's cron.job commands where that table exists), in every
//   schema but SYSTEM_SCHEMAS, whatever its security kind and whoever may execute it: a definer function can reach a
//   helper the caller cannot execute, and a trigger, a rule, a default or a cron job runs without any EXECUTE grant,
//   so neither filter would be sound. Each SET clause is read alone, from its own proconfig entry, as set <name> =
//   '<value>', so a --, /* or quote in one value cannot hide the clauses after it (Review A O2). This harness has no
//   pg_cron, so here no cron.job row is read and the run prints a note saying so.
//   Each text is read by lex(), a small lexer for PostgreSQL and PL/pgSQL (strings with '' escapes, E'' strings with
//   backslash escapes, dollar quotes with tags, "" identifiers, U& spellings, -- and nested /* */ comments), so an
//   apostrophe in an identifier, a comment or a string of another kind cannot hide the text after it. lex() does not
//   try to match Postgres's scanner in every corner: check 9 fails closed on any text where the two could disagree
//   (a character outside printable ASCII, tab and newline; UESCAPE; a string continued on a new line; a setting that
//   changes how strings are read, or pg_settings), and check 10 on such a setting made for a role, a database or the
//   server.
//   Checks 3 to 6 match names over sqlText(), the text rendered back from the tokens: comments gone, identifiers
//   bare and lower case, strings re-quoted with their content kept (and lexed again in their own right).
//   3. No caller: nothing but the two functions themselves names either of them as a whole word. ALLOWED_CALLERS.
//   4. No identity rewrite: nothing writes a request.jwt setting: text that names request.jwt and set_config anywhere
//      (a call, or set_config passed to format() as a value), a SET (or function SET clause) of a request.jwt name, or
//      a set_config token that is not a call whose setting name is a plain string literal (a name passed in or built
//      at run time, or set_config named without a call). ALLOWED_JWT_WRITERS.
//   5. No other writer: nothing but the two functions names deletion_requests as a whole word together with a write
//      verb (insert, update, delete, merge, truncate, copy) anywhere in its text, in or out of a string, so a statement
//      built by format() from 'deletion_requests' counts; trigger definitions are skipped (the function a trigger runs
//      is swept itself). ALLOWED_WRITERS, each with who may execute it; a service_role entry fails if authenticated or
//      anon can execute it.
//   6. No caller of a service_role writer: those entries take a request or profile id from their caller, so nothing
//      but those entries themselves names one of them. ALLOWED_WORKER_CALLERS.
//   7. Every dynamic SQL site is listed, read from the tokens and failing closed: in a function or procedure body,
//      every EXECUTE keyword (whatever follows it), every DO statement, and every statement that changes the catalog, a
//      grant or a setting when it runs (CREATE or ALTER of anything, DROP, GRANT, REVOKE, RESET, and a SET statement: a
//      body that makes a function stores code no sweep read, and one that alters a function's SET clause changes what
//      pg_temp_search_path read at test time; a pg_cron job's command is read the same way, and a set_config of a
//      setting named by a literal is check 11's); anywhere, a name (quoted or not) of a function known to run query
//      text it is handed: core query_to_xml, query_to_xmlschema, query_to_xml_and_xmlschema, cursor_to_xml,
//      cursor_to_xmlschema, ts_stat and ts_rewrite; extension crosstab*, dblink*, cron.schedule* and cron.alter_job.
//      Dynamic SQL can hide a call, a write and an identity rewrite at once, so each site is in DYNAMIC_SQL with why it
//      cannot steer deletion and who may execute it.
//   8. No catalog invoker: no object made after initdb runs one of the two functions, a service_role writer,
//      set_config or a function from check 7's list without naming it in a body: an operator, a cast, an aggregate,
//      a type, a trigger, an event trigger, an operator class, a conversion, a language, a text search parser or
//      template, a foreign data wrapper, a range, a transform, a planner support function, an access method, and
//      through pg_depend views, rules, column, argument and domain defaults, policies, index expressions and begin
//      atomic bodies (pg_depend records no built-in function, so set_config and the core runners there are left to
//      checks 4 and 7, which read those texts). ALLOWED_INVOKERS.
//   9. Readable text: every text the sweeps read, and every string's content once its escapes are decoded (three
//      levels), is printable ASCII plus tab and newline, holds no UESCAPE (in any case, anywhere), holds no string
//      continued on a new line, and does not name standard_conforming_strings, backslash_quote, escape_string_warning
//      or pg_settings, in the raw text or in a decoded string or quoted or U& identifier (a function SET clause, a
//      SET, a set_config or an update of pg_settings, run by this body or by one it calls first, changes how a body
//      not yet compiled is scanned). Where lex() could read a text differently from Postgres (a carriage return ends a
//      -- comment for Postgres; a no-break space is part of an identifier for Postgres; a comment may sit before
//      UESCAPE; a second string piece after a newline keeps the first piece's E'' rules; a backslash escapes a quote
//      with standard_conforming_strings off), the object fails here by name instead of being read. Develop holds none
//      of these in any swept text.
//  10. Scanner and identity settings: no pg_db_role_setting entry (any role, any database) names those three
//      settings or a request.jwt setting (request.jwt.claim.sub, request.jwt.claims or any other request.jwt name: a
//      database or role default would be the account of every session that does not set its own), and this server
//      reads strings with standard_conforming_strings on and backslash_quote not on.
//  11. No run-time setting change but the listed flags: every set_config call whose setting name is a plain string
//      literal names a setting in ALLOWED_SETTINGS, each with what sets it, what reads it and why it cannot steer
//      deletion (Review A V2b: set_config('search_path', ...) put a public shadow of current_setting first). A SET
//      or RESET statement in a body is check 7's; a request.jwt name, or a name that is not a literal, is check 4's.
//  12. No shadow: no function (of any kind) or operator outside SYSTEM_SCHEMAS has the name of one in pg_catalog,
//      whatever its argument types (Review B S2 and S3, Review A V2b). A shadow with the same argument types wins
//      wherever pg_catalog is not first in the search_path; one with other types is the better match for a call with
//      those types even when pg_catalog is first. ALLOWED_SHADOWS.
// Each allowlist entry fails once it is no longer found (stale), except an entry marked pending for an open PR.
// Planted objects, made and rolled back in one transaction before the real checks, show that each detector finds what
// it looks for, that a comment naming a function is not a call, that strings, comments and a trigger definition holding
// EXECUTE are not dynamic SQL while an EXECUTE after each lexer trap is, that CREATE FUNCTION, ALTER FUNCTION, DROP,
// GRANT, REVOKE, RESET and SET statements in a body are dynamic SQL while an UPDATE's SET and DDL words in a string are
// not, that a carriage return, a no-break space, UESCAPE, a SET clause turning standard_conforming_strings off, an
// update of pg_settings, a SET LOCAL of a U& spelling of that setting, an E'' string continued on the next line and a
// role setting of standard_conforming_strings fail closed, that argument, domain default and domain check expressions
// are read, that a request.jwt SET clause after one whose value holds --, /* or a quote is still found, that a role
// setting of request.jwt.claims is found, that set_config of search_path is found and an allowlisted flag is not,
// that a current_setting(text), an age(date) and an = operator outside pg_catalog are shadows, that a fake cron.job
// table's commands are read (a call, a DO block, an update of deletion_requests), and that an allowlist entry is
// accepted.
// Mutants this file was written to catch, each loaded as a scratch file after every real migration (PR body): X1 a
// steerable cancel_account_deletion(p_profile uuid) in a second schema, granted and on the search_path; X1b the same in
// a schema named authenticated (the catalog pin finds it in any schema; the resolution checks alone would not, because
// this harness's session path is public and a role-level search_path does not apply after set role); S1
// public.cancel_account_deletion(p_profile uuid default null) that trusts the id; X2 and X2i a wrapper, SECURITY
// DEFINER or INVOKER, that sets the claim and calls cancel_account_deletion; M3 and W2 a wrapper that sets the claim
// and reaches it through a helper; M8 a trigger function; M2 a U& spelling of the name; M9 an INSTEAD rule on a view;
// M10 a function that cancels any request by id without calling either function; N1, N1b, O1 and N6 an update built by
// format() from the table name; N8b a wrapper that calls purge_due; N7 and N10 a claim rewrite and a call built at run
// time, through EXECUTE and through query_to_xml; O3 set_config passed to format() as a value; P1, P1t and E5 an
// EXECUTE hidden behind an apostrophe in a quoted identifier; P3 and E1c EXECUTE of a variable named function; E2, E2j
// and E2t EXECUTE of a variable named "on"; E3 a DO block; P2, P2b and E4 ts_rewrite; E7 an operator over purge_due;
// Q1, Q1x and Q1t a carriage return ending a -- comment before a claim rewrite and call, an EXECUTE, and a trigger's
// update (check 9); Q2 and Q2w UESCAPE after a comment on set_config, the call and the table name (check 9); Q3 and L1
// a SET clause turning standard_conforming_strings off so a backslash hides an EXECUTE (check 9); Q4 and L2 a no-break
// space before $a$ (check 9); D1 a function argument default and D2 a domain default that run query_to_xml with a claim
// rewrite and a call (checks 3, 4 and 7); round 5: R1a and Review B's S1u a SET LOCAL of
// U&"standard\005fconforming_strings" before calling a function first compiled with it off (checks 7 and 9, since the
// SET LOCAL is a site of check 7 as well), R1b and Review B's round 5 S1 and S1t2 the same through an update of
// pg_settings (check 9); R2 and R2t an E'' string continued on the next line (check 9); R3, R3t and C1 a body that
// creates a function holding the EXECUTE, C2 one that replaces require_user(), C3 one that alters require_user()'s
// search_path (check 7); round 6 (BL-2397): Review A V2b, an invoker body running set_config('search_path', 'public,
// pg_catalog', false) beside a public current_setting(text, boolean) (checks 11 and 12); a role or database setting of
// request.jwt.claim.sub (check 10); a public current_setting(text) and a public =(uuid, uuid) alone (check 12); a SET
// clause whose value holds -- before a request.jwt SET clause (Review A O2, check 4); a cron.job row that cancels a
// request (checks 5 and 7, with a fake cron schema).
// What this file does not see: what a listed DYNAMIC_SQL site or ALLOWED_WRITERS entry does at run time (each is keyed
// by signature, so a later body change to it is seen only if its own text trips another sweep; Review B W1 gave
// cancel_book_deletion, which authenticated may execute, a body that cancels any account's request; md5 pins of these
// bodies are a follow-up); a function missing from check 7's list, core or extension, that runs query text it is
// handed; a write that reaches deletion_requests under another name (an updatable view, a table that inherits from it,
// a foreign key's ON DELETE action); a request.jwt or scanner setting in the server's own configuration file
// (postgresql.conf, or ALTER SYSTEM, which cannot run inside a transaction block), which pg_db_role_setting does not
// hold; a change to either function's own body, or to public.require_user() or auth.uid() themselves, that returns any
// account but the one auth.uid() reads from request.jwt.claim.sub, such as one read from a request header or from a
// claim the person can edit (user_metadata in Supabase, which a person edits themselves) (Review B X3 and H5; no body
// is pinned here: open PR #2427, BL-2396, pins require_user() and the deletion functions by body hash and checks
// policies and views for claims a person can edit); a migration run as superuser that alters a built-in catalog row (an
// existing operator's or aggregate's function), since check 8 counts only objects made after initdb; a language
// internal or C function made by a superuser that aliases set_config under another name (Review A Q6: check 4 does not
// see it, though a call by name is still a caller); expressions in index keys and predicates, partition keys, extended
// statistics and publication row filters, which are not read as text (check 8 sees a function made after initdb there
// through pg_depend, and each needs an immutable function); standard_conforming_strings changed by a client session
// before a body is first compiled (PostgREST sends none); grants and policies on deletion_requests itself, or a
// writable view over it (access_matrix and grants.mjs pin those); a type, table, view or other object outside
// pg_catalog named like a pg_catalog one (check 12 compares functions and operators only); a set_config of an
// ALLOWED_SETTINGS flag by a new function (the list is by setting name, so what such a flag does is read at review).
// Fictional family "Asha" only (CLAUDE.md).
import { createDb, users } from './harness.mjs';

const { db, check, as, sys, codeOf, done, publishPolicies, consent } = await createDb(process.argv.slice(2));
const { A: MAMA, S: PAPA } = users;
await sys(`insert into auth.users values ('${MAMA}'),('${PAPA}')`);
await publishPolicies();
for (const u of [MAMA, PAPA]) await consent(u);

// The signatures both functions have had since 20261002020000; 20261005000000 (:408 and :460) re-creates both with
// the same ones. A later migration that re-creates either with the same signature keeps this green; one that changes
// a signature fails the pin until this list is updated with it.
const PINS = [
  { name: 'cancel_account_deletion', identity: '', full: '', types: '', nargs: 0, defaults: 0 },
  { name: 'request_account_deletion', identity: 'p_source text, p_had_active_subscription boolean',
    full: 'p_source text, p_had_active_subscription boolean DEFAULT NULL::boolean', types: 'text, boolean', nargs: 2, defaults: 1 },
];
const SELF = PINS.map((p) => `public.${p.name}(${p.identity})`);

// Postgres's own schemas, the only ones the sweeps skip (pg_toast holds no functions or rules). No Supabase schema is
// skipped: this harness loads only stubs of auth (auth.uid, which reads request.jwt.claim.sub) and storage, and
// nothing in them trips a sweep; realtime, vault, graphql and Supabase's other schemas are not in this database.
const SYSTEM_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast'];

// Allowlists: { what, why }, with what as the sweep prints it. Both empty on develop.
const ALLOWED_CALLERS = [];
const ALLOWED_JWT_WRITERS = [];
// What writes deletion_requests other than the two functions. reach: who may execute it ('service_role': neither
// authenticated nor anon may; 'authenticated': anon may not). pending: the open PR that adds it, so its absence is not
// stale.
const ALLOWED_WRITERS = [
  { what: 'public.request_book_deletion(p_child uuid, p_source text)', reach: 'authenticated',
    why: 'a book deletion request (kind book) for a book the caller is a parent of, profile_id from require_user()' },
  { what: 'public.cancel_book_deletion(p_child uuid)', reach: 'authenticated',
    why: 'restores a book the caller is a parent of; the request is the one that book points at, and kind account is refused' },
  { what: 'public.purge_due(p_now timestamp with time zone, p_limit integer)', reach: 'service_role',
    why: 'deletion worker: moves due requests to executing and completed, removes old closed ones' },
  { what: 'public.prepare_account_purge(p_request uuid)', reach: 'service_role',
    why: 'deletion worker: holds an executing account request' },
  { what: 'public.finalize_account_deletion(p_request uuid, p_receipt jsonb)', reach: 'service_role',
    why: 'deletion worker: closes an executing account request and replaces profile_id with the subject hash' },
  { what: 'public.ops_merge_deletion_receipt(p_request uuid, p_part jsonb)', reach: 'service_role',
    why: 'deletion worker: merges a receipt part into a request' },
  { what: 'public.ops_open_account_deletion(p_profile uuid, p_reason text, p_ticket text, p_skip_grace boolean)',
    reach: 'service_role', pending: '#2268', why: 'support opens an account deletion for someone else (BL-551)' },
];
// The service_role entries above take a request or profile id from their caller, so a function the app can reach that
// calls one acts on any account. What names one of them, other than the service_role entries themselves (reached only
// by service_role, which the reach check holds). Empty on develop.
const WORKERS = ALLOWED_WRITERS.filter((a) => a.reach === 'service_role');
const ALLOWED_WORKER_CALLERS = [];
// Every dynamic SQL site: text the sweeps cannot read, because the statement, a table, a setting or a function name
// is built at run time (EXECUTE or a DO statement in a body, or a function that runs query text). Each one hides a
// call, a write and an identity change at once, so each is listed with why it cannot steer deletion; a new one fails
// until it is read and listed. Every EXECUTE, CREATE, ALTER, DROP, GRANT, REVOKE, RESET and SET statement in a body
// counts (check 7), so static DDL run from a body is listed here too; on develop only ops_incident_scope holds one.
// reach as in ALLOWED_WRITERS, plus 'none': neither authenticated nor anon may execute it (a trigger function, or one
// only another function or service_role calls).
const DYNAMIC_SQL = [
  { what: 'public.backup_confirm(p_entry uuid, p_cipher_sha256 bytea)', reach: 'authenticated',
    why: 'fixed text: reads one storage object\'s size for the caller\'s own entry, path bound by USING; EXECUTE only because storage.objects.metadata may be absent' },
  { what: 'public.book_purge_held(p_child uuid)', reach: 'none',
    why: 'fixed text: two read-only legal-hold checks on storage.objects, values bound by USING; EXECUTE only because the owner column differs by version' },
  { what: 'public.held_drafts_note_gone()', reach: 'none',
    why: 'trigger function, fixed text: select public.backup_forget_entry($1) with the deleted draft\'s id; EXECUTE only because that function may not exist yet' },
  { what: 'public.ops_deletion_residue(p_uid uuid, p_phase text)', reach: 'service_role',
    why: 'read-only select exists over schema, table and column names read from information_schema, quoted by %I, uid bound by USING' },
  { what: 'public.ops_incident_scope(p_scope jsonb)', reach: 'service_role',
    why: 'fixed inserts into pg_temp.incident_hits, a temp table it creates itself (CREATE TEMP TABLE ... ON COMMIT DROP); the one format() argument is a fixed created_at condition or nothing; values bound by USING' },
  { what: 'public.ops_replay_ledger(p_rows jsonb)', reach: 'service_role',
    why: 'fixed text: delete from public.audio_blobs by entry id, bound by USING; EXECUTE only because that table may not exist yet' },
  { what: 'public.ops_storage_owned_by(p_uid uuid, p_limit integer)', reach: 'service_role',
    why: 'read-only select on storage.objects; format() picks one of three fixed owner conditions by which column exists; values bound by USING' },
];

// Objects that run a guarded function (the two functions, a service_role writer, set_config or a function that runs
// query text) through the catalog rather than by name in a body: { what, why }, with what as check 8 prints it
// (pg_describe_object, then ' runs ', then the function). Empty on develop.
const ALLOWED_INVOKERS = [];

// Settings a text may change at run time with set_config('<literal name>', ...), by name (check 11): { name, why }.
// Any other literal name counts as a run-time setting change, search_path above all (Review A V2b on #2383: an
// invoker body sets search_path to put a public shadow of current_setting first); a request.jwt name is check 4's,
// and a name that is not a literal is check 4's too. On develop each one is a flag that a trigger reads to let one
// writer's own change through, set by that writer only; nothing on the identity path (require_user(), auth.uid(),
// the two functions) reads any of them.
const ALLOWED_SETTINGS = [
  { name: 'app.ops_retention',
    why: 'set by ops_retention (service_role) so ops.audit_log_guard() lets its retention deletes through; read by that trigger only' },
  { name: 'app.retention_purge',
    why: 'set by purge_due and subscription_retention_purge (service_role) so the append-only guards on audit_events, policy_acceptances and subscription_consents let their purge deletes through; read by those three triggers only' },
  { name: 'app.security_events_retention',
    why: 'set by ops_security_events_retention (service_role) so ops.security_events_guard() lets its retention deletes through; read by that trigger only' },
  { name: 'scribe.held_erase',
    why: 'set by ops_replay_ledger, sync_private.erase_entry and sync_private.erase_held so held_drafts_note_gone() records a removed held draft as erased; read by that trigger only' },
  { name: 'scribe.membership_audit',
    why: 'set by undo_parent_join to member_join_undone so child_members_audit() logs that action and child_members_drop_held() keeps the held drafts; read by those two triggers only' },
  { name: 'scribe.sync_reupload',
    why: 'set by sync_push so entries_set_sync_xid() keeps sync_restored_from on a reupload; read by that trigger only' },
];

// Functions and operators outside SYSTEM_SCHEMAS named like one in pg_catalog (check 12): { what, why }, with what as
// the check prints it. Empty on develop.
const ALLOWED_SHADOWS = [];

// ── SQL text ────────────────────────────────────────────────────────────
// A small lexer for PostgreSQL and PL/pgSQL text, after the rules of Postgres's own scanner (scan.l) that decide where
// a token ends: '...' strings with '' escapes; E'...' strings with backslash escapes; B'...', X'...' and N'...';
// U&'...' strings and U&"..." identifiers (escape character \ only); dollar-quoted strings with or without a tag;
// "..." identifiers with "" escapes; -- comments and nested /* */ comments (dropped); $1 parameters; words, numbers and
// one-character operators. A quote inside an identifier, a comment or another kind of string cannot open or close a
// string (Review A P1, Review B E5 on #2383). Words and quoted identifiers are lower-cased; a quoted identifier is a
// qword, never the keyword it spells ("on" is not ON, "execute" not EXECUTE).
// Where lex() and Postgres could still part ways, lex() is not made to follow Postgres: unreadable() below names the
// text and check 9 fails on it (Review A Q1 to Q4, Review B L1 and L2 on #2383). Whitespace and the end of a --
// comment follow scan.l anyway ([ \t\n\r\f\v], and \n or \r), and every other character from U+0080 up is part
// of a word, as it is for Postgres.
const quoted = (s) => `'${s.replace(/'/g, "''")}'`;
const readQuoted = (src, i, q) => {
  let s = '';
  while (i < src.length) {
    if (src[i] === q) { if (src[i + 1] === q) { s += q; i += 2; continue; } return [s, i + 1]; }
    s += src[i++];
  }
  return [s, i];
};
const unicodeEscapes = (s, esc) => {
  let out = '';
  for (let i = 0; i < s.length;) {
    if (s[i] !== esc) { out += s[i++]; continue; }
    if (s[i + 1] === esc) { out += esc; i += 2; continue; }
    const six = s[i + 1] === '+' && /^[0-9a-fA-F]{6}/.exec(s.slice(i + 2));
    if (six) { out += String.fromCodePoint(parseInt(six[0], 16)); i += 8; continue; }
    const four = /^[0-9a-fA-F]{4}/.exec(s.slice(i + 1));
    if (four) { out += String.fromCodePoint(parseInt(four[0], 16)); i += 5; continue; }
    out += s[i++];
  }
  return out;
};
const E_ESCAPES = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const readE = (src, i) => {
  let s = '';
  while (i < src.length) {
    const x = src[i];
    if (x === "'" && src[i + 1] === "'") { s += "'"; i += 2; continue; }
    if (x === "'") return [s, i + 1];
    if (x !== '\\') { s += x; i++; continue; }
    const m = /^(?:x([0-9a-fA-F]{1,2})|([0-7]{1,3})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8}))/.exec(src.slice(i + 1, i + 10));
    if (m) { s += String.fromCodePoint(parseInt(m[1] ?? m[2] ?? m[3] ?? m[4], m[2] ? 8 : 16)); i += 1 + m[0].length; continue; }
    s += E_ESCAPES[src[i + 1]] ?? src[i + 1] ?? '';
    i += 2;
  }
  return [s, i];
};
const WORD = /[A-Za-z_\u0080-\uffff][A-Za-z0-9_$\u0080-\uffff]*/y;
const DOLLAR_TAG = /\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/y;
const PARAM = /\$[0-9]+/y;
const NUMBER = /[0-9][0-9A-Za-z_.]*/y;
const at = (re, src, i) => { re.lastIndex = i; return re.exec(src); };
const lex = (src) => {
  const tokens = [];
  // Two strings with only whitespace and comments between them, and a newline in that gap: Postgres joins them into
  // one string read by the first one's rules (scan.l quotecontinue, so a second piece after E'' keeps backslash
  // escapes, Review A R2), where lex() reads two strings by their own rules. lex() does not follow Postgres here:
  // it marks the list (continued) and check 9 refuses the text. Each token's end is noted when the next pass starts.
  let start = 0;
  const push = (type, value) => {
    const last = tokens.at(-1);
    if (type === 'string' && last?.type === 'string' && /[\n\r]/.test(src.slice(last.end, start))) tokens.continued = true;
    tokens.push({ type, value });
  };
  let i = 0;
  while (i < src.length) {
    if (tokens.length && tokens.at(-1).end === undefined) tokens.at(-1).end = i;
    const c = src[i], d = src[i + 1];
    if (/[ \t\n\r\f\v]/.test(c)) { i++; continue; }
    if (c === '-' && d === '-') { const j = src.slice(i).search(/[\n\r]/); i = j < 0 ? src.length : i + j; continue; }
    if (c === '/' && d === '*') {
      let depth = 1;
      for (i += 2; i < src.length && depth;) {
        if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; } else if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; } else i++;
      }
      continue;
    }
    start = i;
    if ((c === 'u' || c === 'U') && d === '&' && (src[i + 2] === '"' || src[i + 2] === "'")) {
      const q = src[i + 2];
      let raw;
      [raw, i] = readQuoted(src, i + 3, q);
      const value = unicodeEscapes(raw, '\\');
      if (q === '"') push('qword', value.toLowerCase()); else push('string', value);
      continue;
    }
    if ((c === 'e' || c === 'E') && d === "'") { let s; [s, i] = readE(src, i + 2); push('string', s); continue; }
    if (/[bBxXnN]/.test(c) && d === "'") { let s; [s, i] = readQuoted(src, i + 2, "'"); push('string', s); continue; }
    if (c === "'") { let s; [s, i] = readQuoted(src, i + 1, "'"); push('string', s); continue; }
    if (c === '"') { let s; [s, i] = readQuoted(src, i + 1, '"'); push('qword', s.toLowerCase()); continue; }
    if (c === '$') {
      const tag = at(DOLLAR_TAG, src, i);
      if (tag) {
        const end = src.indexOf(tag[0], i + tag[0].length);
        push('string', src.slice(i + tag[0].length, end < 0 ? src.length : end));
        i = end < 0 ? src.length : end + tag[0].length;
        continue;
      }
      const param = at(PARAM, src, i);
      if (param) { push('param', param[0]); i += param[0].length; continue; }
    }
    const word = at(WORD, src, i);
    if (word) { push('word', word[0].toLowerCase()); i += word[0].length; continue; }
    const number = at(NUMBER, src, i);
    if (number) { push('number', number[0].toLowerCase()); i += number[0].length; continue; }
    push('op', c);
    i++;
  }
  return tokens;
};
const isName = (t, value) => (t?.type === 'word' || t?.type === 'qword') && (value === undefined || t.value === value);
const isKeyword = (t, value) => t?.type === 'word' && t.value === value;
// The text the name sweeps read, rendered from the tokens: words and quoted identifiers bare (a quoted identifier's
// characters other than letters, digits, _, $ and . become _), every string re-quoted with its content kept and lower
// case, comments gone, one space between tokens. So a call, a SET or a table name is found whether it is written in
// code or assembled from a string, and the quotes in this text always pair. Each string's content is also lexed as
// SQL in its own right (three levels deep) and appended, so a U& or E'' spelling inside a string is decoded too.
const render = (tokens) => tokens.map((t) => (t.type === 'string' ? quoted(t.value.toLowerCase())
  : t.type === 'qword' ? t.value.replace(/[^a-z0-9_$.\u0080-\uffff]/g, '_') : t.value)).join(' ');
const sqlText = (tokens, depth = 0) => [render(tokens),
  ...(depth < 3 ? tokens.filter((t) => t.type === 'string').map((t) => sqlText(lex(t.value), depth + 1)) : [])].join('\n');
// Check 9: what in a text could make lex() and Postgres read it differently, looked for in the text and in every
// string's content once decoded (three levels, as sqlText reads them), so an E'\r' run by query_to_xml counts too:
// any character but printable ASCII, tab and newline (a carriage return, form feed or vertical tab; a no-break space,
// U+2000 to U+200F, U+2028, U+2029, U+FEFF and every other non-ASCII character: develop's swept text holds none, not
// even in a string or a comment); UESCAPE in any case anywhere (a comment may sit before it, Review A Q2); a string
// continued on a new line (lex() marks it, Review A R2); and a name of a setting that changes how strings are scanned
// (Review A Q3, Review B L1), or pg_settings, whose update rule sets any setting by a name built at run time (Review A
// R1b, Review B S1). Those names are matched in the raw text and in the text rendered from the tokens, so a quoted or
// U& identifier (SET LOCAL U&"standard\005fconforming_strings", Review A R1a, Review B S1u) counts as well as a
// decoded string. Fails closed, by name, with no attempt to read the text as Postgres would.
const SCANNER_SETTINGS = ['standard_conforming_strings', 'backslash_quote', 'escape_string_warning'];
const SCANNER_SETTING = new RegExp(`\\b(?:${[...SCANNER_SETTINGS, 'pg_settings'].join('|')})\\b`, 'gi');
const codePoint = (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
const unreadable = (src, depth = 0) => {
  const tokens = lex(src);
  return [...new Set([
    ...[...src].filter((ch) => !/[\t\n\x20-\x7e]/.test(ch)).map(codePoint),
    ...(/uescape/i.test(src) ? ['UESCAPE'] : []),
    ...(tokens.continued ? ['string continued on a new line'] : []),
    ...[src, render(tokens)].flatMap((text) => text.match(SCANNER_SETTING) ?? []).map((m) => m.toLowerCase()),
    ...(depth < 3 ? tokens.filter((t) => t.type === 'string').flatMap((t) => unreadable(t.value, depth + 1)) : []),
  ])];
};

// ── Detectors ────────────────────────────────────────────────────────────
// Every function of this name in every schema (pg_catalog and information_schema included; neither has one).
const everyFunctionNamed = async (name) => (await sys(`select n.nspname::text as schema, p.prokind::text as kind,
    p.pronargs::int as nargs, p.pronargdefaults::int as defaults, p.provariadic::int as variadic,
    pg_get_function_identity_arguments(p.oid) as identity, pg_get_function_arguments(p.oid) as full
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where lower(p.proname) = $1 order by 1, 6`, [name])).rows;

// Every place SQL text lives outside SYSTEM_SCHEMAS: { kind, what, tokens, text, unreadable, auth, anon }, where auth
// and anon say whether that role may execute it (functions only) and unreadable lists what check 9 refuses. Plain
// bodies are in prosrc, SQL-standard bodies in prosqlbody; argument defaults run as the caller when an argument is
// left out, and a domain default runs on an insert that leaves a column of that domain out (Review B D1, D2). Domain
// check constraints are pg_constraint rows of kind c like a table's, so the check rows read them.
// kind, not what, says which rows are triggers and bodies, since a schema may be named 'trigger x'.
// A function's SET clauses are read one proconfig entry per row, each rendered as set <name> = '<value>' with the
// name quoted by quote_ident and the value by quote_literal, so a --, /* or quote inside one value is string content
// and cannot hide the clauses after it (Review A round 2 O2 on #2383). pg_cron's cron.job rows (the command each job
// runs, as its owner, with no EXECUTE grant) are read when that table exists, under kind cron, which check 7 reads
// like a body; this harness has no pg_cron, so there the rows are not read and the run says so.
const cronJobs = async () => (await sys(`select to_regclass('cron.job') is not null as present`)).rows[0].present;
const CRON_ROWS = `
  union all
  select 'cron', 'cron.job ' || j.jobid || coalesce(' ' || quote_ident(to_jsonb(j) ->> 'jobname'), ''), j.command, null, null
    from cron.job j`;
const corpus = async () => (await sys(`
  select 'function' as kind, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as what,
      coalesce(p.prosrc, '') || ' ' || coalesce(pg_get_function_sqlbody(p.oid), '') as text,
      has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('anon', p.oid, 'execute') as anon
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname <> all($1)
  union all
  select 'set', 'SET clause of ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
      'set ' || quote_ident(split_part(c.entry, '=', 1)) || ' = ' || quote_literal(substr(c.entry, strpos(c.entry, '=') + 1)), null, null
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace, unnest(p.proconfig) c(entry) where n.nspname <> all($1)
  union all
  select 'arguments', 'arguments of ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
      pg_get_function_arguments(p.oid), null, null
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname <> all($1) and p.pronargdefaults > 0
  union all
  select 'rule', 'rule ' || r.rulename || ' on ' || n.nspname || '.' || c.relname, pg_get_ruledef(r.oid), null, null
    from pg_rewrite r join pg_class c on c.oid = r.ev_class join pg_namespace n on n.oid = c.relnamespace where n.nspname <> all($1)
  union all
  select 'policy', 'policy ' || pol.polname || ' on ' || n.nspname || '.' || c.relname,
      coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') || ' ' || coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), ''), null, null
    from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname <> all($1)
  union all
  select 'default', 'default of ' || n.nspname || '.' || c.relname || '.' || a.attname, pg_get_expr(d.adbin, d.adrelid), null, null
    from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where n.nspname <> all($1)
  union all
  select 'domain default', 'default of domain ' || n.nspname || '.' || t.typname, pg_get_expr(t.typdefaultbin, 0), null, null
    from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname <> all($1) and t.typdefaultbin is not null
  union all
  select 'check', 'check ' || con.conname || ' in ' || n.nspname, pg_get_constraintdef(con.oid), null, null
    from pg_constraint con join pg_namespace n on n.oid = con.connamespace where con.contype = 'c' and n.nspname <> all($1)
  union all
  select 'trigger', 'trigger ' || t.tgname || ' on ' || n.nspname || '.' || c.relname, pg_get_triggerdef(t.oid), null, null
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where not t.tgisinternal and n.nspname <> all($1)${(await cronJobs()) ? CRON_ROWS : ''}
  order by 2`, [SYSTEM_SCHEMAS])).rows.map((r) => {
  const tokens = lex(r.text ?? '');
  return { ...r, tokens, text: sqlText(tokens), unreadable: unreadable(r.text ?? '') };
});

const NAMES = /\b(cancel|request)_account_deletion\b/;
const JWT = /\brequest\s*\.\s*jwt/;
const SET_JWT = /\bset\s+(?:local\s+|session\s+)?request\s*\.\s*jwt/;
const SET_CONFIG_WORD = /\bset_config\b/;
// A write is any text that names the table as a whole word and holds a write verb anywhere, in or out of a string,
// so a statement assembled by format() ('update %I.%I ...', 'public', 'deletion_requests') counts too. A FOR UPDATE
// row lock or an ON DELETE clause counts as well; nothing on develop that is not a writer has either beside the name.
const DELETION_REQUESTS = /\bdeletion_requests\b/;
const WRITE_VERB = /\b(?:insert|update|delete|merge|truncate|copy)\b/;
// Functions known to run query text they are handed, matched as names (quoted or not) wherever they appear: core
// Postgres query_to_xml, query_to_xmlschema, query_to_xml_and_xmlschema, cursor_to_xml, cursor_to_xmlschema, ts_stat
// and ts_rewrite (Review A P2, Review B E4); the tablefunc extension's crosstab*, dblink*, and pg_cron's cron.schedule*
// and cron.alter_job. A function missing from this list, core or extension, is not seen.
const RUNNERS = ['query_to_xml', 'query_to_xmlschema', 'query_to_xml_and_xmlschema', 'cursor_to_xml', 'cursor_to_xmlschema',
  'ts_stat', 'ts_rewrite'];
const RUNNER_PREFIXES = ['crosstab', 'dblink'];
const CRON = ['schedule', 'schedule_in_database', 'alter_job'];
const runsQueryText = (ts, k) => isName(ts[k]) && (RUNNERS.includes(ts[k].value)
  || RUNNER_PREFIXES.some((p) => ts[k].value.startsWith(p))
  || (CRON.includes(ts[k].value) && ((ts[k - 1]?.value === '.' && isName(ts[k - 2], 'cron')) || ts[k + 1]?.value === '(')));
// Dynamic SQL fails closed: in a function or procedure body every EXECUTE keyword is a site, whatever follows it (a
// variable named function, on or anything else, Review A P3 and Review B E1c, E2), and so is a DO statement (DO
// followed by its code string or by LANGUAGE, Review B E3), since its code is a string no sweep reads. So is every
// statement in a body that changes the catalog, a grant or a setting when it runs (Karma, 4 Dec 2026, review round
// 5): CREATE and ALTER of anything (a CREATE FUNCTION stores a body no sweep read, Review A R3 and Review B C1; CREATE
// OR REPLACE of require_user(), Review B C2; ALTER FUNCTION ... SET search_path, which pg_temp_search_path reads only
// at test time, Review B C3), DROP, GRANT, REVOKE and RESET (any of these keywords anywhere in the body), and a SET
// statement (SET at the start of a statement, or SET LOCAL or SET SESSION anywhere; an UPDATE's SET is neither).
// A pg_cron command is read the same way, since it is a statement run as it stands. Elsewhere (a trigger's EXECUTE
// FUNCTION, a rule, a policy) only the query-running functions above count.
const RUN_TIME_DDL = ['create', 'alter', 'drop', 'grant', 'revoke', 'reset'];
const STATEMENT_START = ['begin', 'then', 'else', 'loop', 'atomic'];
const setStatement = (ts, k) => isKeyword(ts[k], 'set') && (k === 0 || (ts[k - 1].type === 'op' && [';', '>'].includes(ts[k - 1].value))
  || STATEMENT_START.some((w) => isKeyword(ts[k - 1], w)) || isKeyword(ts[k + 1], 'local') || isKeyword(ts[k + 1], 'session'));
const dynamicIn = (r) => r.tokens.some((t, k, ts) => runsQueryText(ts, k)
  || (['function', 'cron'].includes(r.kind) && (isKeyword(t, 'execute') || RUN_TIME_DDL.some((w) => isKeyword(t, w)) || setStatement(ts, k)
    || (isKeyword(t, 'do') && (ts[k + 1]?.type === 'string' || isKeyword(ts[k + 1], 'language'))))));
// set_config is safe only as set_config('<literal name>'[::type], ...); any other use (a name passed in, built at run
// time, or set_config named without being called, as in an aggregate's SFUNC) counts.
const literalNameCall = (ts, k) => ts[k + 1]?.value === '(' && ts[k + 2]?.type === 'string'
  && (ts[k + 3]?.value === ',' || (ts[k + 3]?.value === ':' && ts[k + 4]?.value === ':' && isName(ts[k + 5]) && ts[k + 6]?.value === ','));
const workerName = (w) => /\.([^.(]+)\(/.exec(w.what)[1];
const WORKER_NAMES = new RegExp(`\\b(?:${WORKERS.map(workerName).join('|')})\\b`);

const callsEither = (r) => !SELF.includes(r.what) && NAMES.test(r.text);
const writesJwt = (r) => SET_JWT.test(r.text) || (SET_CONFIG_WORD.test(r.text) && JWT.test(r.text))
  || r.tokens.some((t, k, ts) => isName(t, 'set_config') && !literalNameCall(ts, k));
// Trigger definitions are skipped: one on deletion_requests names the table and its event (AFTER UPDATE), and it
// runs a function, which is swept itself.
const writesDeletionRequests = (r) => !SELF.includes(r.what) && r.kind !== 'trigger'
  && DELETION_REQUESTS.test(r.text) && WRITE_VERB.test(r.text);
const callsWorker = (r) => !WORKERS.some((w) => w.what === r.what) && WORKER_NAMES.test(r.text);
// Check 11: each set_config call whose setting name is a plain string literal, as { what, name } with the name in
// lower case (setting names are), except a request.jwt name, which check 4 counts. A set_config of any other kind is
// check 4's already, and a SET or RESET statement in a body is check 7's.
const settingWrites = (r) => r.tokens.flatMap((t, k, ts) => (isName(t, 'set_config') && literalNameCall(ts, k)
  ? [ts[k + 2].value.toLowerCase()] : [])).filter((name) => !JWT.test(name)).map((name) => ({ what: r.what, name }));

// What runs a guarded function without naming it in any text the sweeps read: an operator, a cast, an aggregate, a
// type's I/O or subscript, a trigger, an event trigger, an operator class support function, a conversion, a language
// handler, a text search parser or template, a foreign data wrapper, a range, a transform, a planner support function,
// an index access method, and through pg_depend everything else that records a dependency (views, rules, defaults,
// policies, index expressions, begin atomic bodies). Review B E7: an operator over purge_due moved a request with no
// body naming purge_due. Guarded: the two functions, the service_role writers, set_config (an aggregate with SFUNC
// set_config and INITCOND 'request.jwt.claim.sub' rewrites the claim) and the query-running functions above. Only
// objects made after initdb count (oid 16384 and up); a function is not its own invoker.
const GUARDED = [...PINS.map((p) => p.name), ...WORKERS.map(workerName), 'set_config', ...RUNNERS];
const invokers = async () => (await sys(`
  with guarded as (
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.proname = any($1) or p.proname ~ '^(crosstab|dblink)' or (n.nspname = 'cron' and p.proname = any($2))),
  uses (classid, objid, objsubid, fn) as (
    select d.classid, d.objid, d.objsubid, d.refobjid from pg_depend d where d.refclassid = 'pg_proc'::regclass
    union all select 'pg_operator'::regclass, o.oid, 0, f from pg_operator o, unnest(array[o.oprcode::oid, o.oprrest::oid, o.oprjoin::oid]) f
    union all select 'pg_cast'::regclass, c.oid, 0, c.castfunc from pg_cast c
    union all select 'pg_proc'::regclass, a.aggfnoid::oid, 0, f from pg_aggregate a, unnest(array[a.aggtransfn::oid, a.aggfinalfn::oid,
      a.aggcombinefn::oid, a.aggserialfn::oid, a.aggdeserialfn::oid, a.aggmtransfn::oid, a.aggminvtransfn::oid, a.aggmfinalfn::oid]) f
    union all select 'pg_proc'::regclass, p.oid, 0, p.prosupport::oid from pg_proc p
    union all select 'pg_type'::regclass, t.oid, 0, f from pg_type t, unnest(array[t.typinput::oid, t.typoutput::oid, t.typreceive::oid,
      t.typsend::oid, t.typmodin::oid, t.typmodout::oid, t.typanalyze::oid, t.typsubscript::oid]) f
    union all select 'pg_type'::regclass, r.rngtypid, 0, f from pg_range r, unnest(array[r.rngcanonical::oid, r.rngsubdiff::oid]) f
    union all select 'pg_trigger'::regclass, t.oid, 0, t.tgfoid from pg_trigger t
    union all select 'pg_event_trigger'::regclass, e.oid, 0, e.evtfoid from pg_event_trigger e
    union all select 'pg_amproc'::regclass, a.oid, 0, a.amproc from pg_amproc a
    union all select 'pg_am'::regclass, a.oid, 0, a.amhandler from pg_am a
    union all select 'pg_conversion'::regclass, c.oid, 0, c.conproc from pg_conversion c
    union all select 'pg_language'::regclass, l.oid, 0, f from pg_language l, unnest(array[l.lanplcallfoid, l.laninline, l.lanvalidator]) f
    union all select 'pg_ts_parser'::regclass, t.oid, 0, f from pg_ts_parser t, unnest(array[t.prsstart::oid, t.prstoken::oid,
      t.prsend::oid, t.prsheadline::oid, t.prslextype::oid]) f
    union all select 'pg_ts_template'::regclass, t.oid, 0, f from pg_ts_template t, unnest(array[t.tmplinit::oid, t.tmpllexize::oid]) f
    union all select 'pg_foreign_data_wrapper'::regclass, w.oid, 0, f from pg_foreign_data_wrapper w, unnest(array[w.fdwhandler, w.fdwvalidator]) f
    union all select 'pg_transform'::regclass, t.oid, 0, f from pg_transform t, unnest(array[t.trffromsql::oid, t.trftosql::oid]) f)
  select distinct pg_describe_object(u.classid, u.objid, u.objsubid) || ' runs ' || u.fn::regprocedure::text as what
  from uses u where u.fn in (select oid from guarded) and u.objid >= 16384 and not (u.classid = 'pg_proc'::regclass and u.objid = u.fn)
  order by 1`, [GUARDED, CRON])).rows;

// Check 10: a setting that changes how every body is scanned, made for a role or a database (pg_db_role_setting, a
// role or database of 0 meaning all), or the server's own value (Review A round 4 Should 1); and a request.jwt
// setting (request.jwt.claim.sub, request.jwt.claims or any other request.jwt name) made for a role or a database,
// which would hand every session that does not set its own the account it names (auth.uid() reads claim.sub first).
// Any entry naming one of these counts, whatever its value.
const scannerSettings = async () => (await sys(`
  select coalesce('role ' || r.rolname, 'every role') || ' in ' || coalesce('database ' || d.datname, 'every database') || ': ' || c as what
    from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole left join pg_database d on d.oid = s.setdatabase,
      unnest(s.setconfig) c
    where lower(split_part(c, '=', 1)) = any($1) or lower(split_part(c, '=', 1)) like 'request.jwt%'
  union all
  select 'this server: standard_conforming_strings = ' || current_setting('standard_conforming_strings')
    where current_setting('standard_conforming_strings') <> 'on'
  union all
  select 'this server: backslash_quote = on' where current_setting('backslash_quote') = 'on'
  order by 1`, [SCANNER_SETTINGS])).rows;

// Check 12: a function (of any kind) or an operator outside SYSTEM_SCHEMAS with the name of one in pg_catalog, whatever
// its argument types (Review B S2 and S3, Review A V2b on #2383). With pg_catalog first in a search_path, the
// pg_catalog one wins only between identical argument types: a shadow taking other types (public.age(date) beside
// pg_catalog.age(timestamp)) is the better match for a call with those types, and with pg_catalog later in the path
// (a search_path changed at run time) a shadow with the same types wins outright. So the name alone counts.
const shadows = async () => (await sys(`
  select 'function ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as what
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname <> all($1)
      and exists (select 1 from pg_proc c where c.pronamespace = 'pg_catalog'::regnamespace and c.proname = p.proname)
  union all
  select 'operator ' || n.nspname || '.' || o.oprname || '(' || coalesce(format_type(nullif(o.oprleft, 0), null), 'none') || ', '
      || format_type(o.oprright, null) || ')'
    from pg_operator o join pg_namespace n on n.oid = o.oprnamespace
    where n.nspname <> all($1)
      and exists (select 1 from pg_operator c where c.oprnamespace = 'pg_catalog'::regnamespace and c.oprname = o.oprname)
  order by 1`, [SYSTEM_SCHEMAS])).rows;

const sweep = async () => {
  const rows = await corpus();
  return { callers: rows.filter(callsEither), jwt: rows.filter(writesJwt), writers: rows.filter(writesDeletionRequests),
    workerCallers: rows.filter(callsWorker), dynamic: rows.filter(dynamicIn), invokers: await invokers(),
    unreadable: rows.filter((r) => r.unreadable.length).map((r) => ({ what: `${r.what} (${r.unreadable.join(', ')})` })),
    settings: await scannerSettings(), settingWrites: rows.flatMap(settingWrites), shadows: await shadows(),
    cron: await cronJobs() };
};
// What a sweep found that no entry lists, and the entries (pending ones aside) it no longer finds. A function with
// two SET clauses is two rows of one name, so names are listed once.
const against = (found, allowed) => {
  const listed = new Set(allowed.map((a) => a.what));
  const seen = new Set(found.map((r) => r.what));
  return { unlisted: [...new Set(found.filter((r) => !listed.has(r.what)).map((r) => r.what))],
    stale: allowed.filter((a) => !a.pending && !seen.has(a.what)).map((a) => a.what) };
};
// Check 11 by setting name: what sets a name no entry lists, and the names no longer set anywhere.
const settingsAgainst = (found, allowed) => ({
  unlisted: [...new Set(found.filter((f) => !allowed.some((a) => a.name === f.name)).map((f) => `${f.what} sets ${f.name}`))],
  stale: allowed.filter((a) => !found.some((f) => f.name === a.name)).map((a) => a.name) });

// ── 0. The detectors find planted objects (rolled back) ───────────────────
// Counted against what is there before the plant, so these checks read the detectors alone and stay green when the
// real checks below find something.
const unplanted = (await everyFunctionNamed('cancel_account_deletion')).length;
const base = await sweep();
const added = (after, before) => after.map((r) => r.what).filter((w) => !before.some((r) => r.what === w));
await db.exec('begin');
try {
  await db.exec(`create schema harness_steer; grant usage on schema harness_steer to authenticated;
    create function harness_steer.cancel_account_deletion(p_profile uuid) returns boolean language sql security definer
      set search_path = pg_catalog, public, pg_temp as $$ select public.cancel_account_deletion() $$;
    create function public.harness_cancel_for(p_profile uuid) returns boolean language plpgsql security definer
      set search_path = pg_catalog, public, pg_temp as $$ begin return public.cancel_account_deletion(); end $$;
    create function public.harness_cancel_atomic(p_profile uuid) returns boolean language sql security definer
      set search_path = pg_catalog, public, pg_temp begin atomic select public.cancel_account_deletion(); end;
    create function public.harness_cancel_invoker(p_profile uuid) returns boolean language plpgsql security invoker as $f$
      begin perform set_config('request.jwt.claim.sub', p_profile::text, true); return public.cancel_account_deletion(); end $f$;
    revoke execute on function public.harness_cancel_invoker(uuid) from public;
    create function public.harness_cancel_unicode() returns boolean language plpgsql as $f$
      begin return public.U&"cancel\\005faccount_deletion"(); end $f$;
    create function public.harness_cancel_after_dash() returns boolean language plpgsql as $f$
      begin perform '-- not a comment'; return public.cancel_account_deletion(); end $f$;
    create function public.harness_comment_only() returns int language plpgsql as $f$
      begin -- cancel_account_deletion() is not called here
        /* request_account_deletion /* nested */ public.cancel_account_deletion() */ return 1; end $f$;
    create function public.harness_set_name(p_name text, p_value text) returns text language sql as $f$
      select set_config(p_name, p_value, true) $f$;
    create function public.harness_set_statement() returns void language plpgsql as $f$
      begin set local "request"."jwt".claim.sub = '${PAPA}'; end $f$;
    create function public.harness_set_clause() returns int language sql set request.jwt.claim.sub = '${PAPA}' as $f$ select 1 $f$;
    create view public.harness_steer_view as select null::uuid as target;
    create rule harness_steer_insert as on insert to public.harness_steer_view do instead
      select public.cancel_account_deletion() from (select set_config('request.jwt.claim.sub', new.target::text, true)) s;
    create function public.harness_undo(p_request uuid) returns void language sql security definer
      set search_path = pg_catalog, public, pg_temp as $f$
      update public.deletion_requests set status = 'cancelled', cancelled_at = now() where id = p_request $f$;
    create function public.harness_undo_cte(p_request uuid) returns void language plpgsql as $f$
      begin with gone as (delete from only "public"."deletion_requests" where id = p_request returning id) select from gone; end $f$;
    create function public.harness_undo_format(p_request uuid) returns void language plpgsql security definer
      set search_path = pg_catalog, public, pg_temp as $f$
      begin execute format('update %I.%I set status = %L where id = $1', 'public', 'deletion_requests', 'cancelled') using p_request; end $f$;
    create function public.harness_purge_for() returns void language plpgsql security definer
      set search_path = pg_catalog, public, pg_temp as $f$
      begin perform public.purge_due(now() + interval '40 days', 100); end $f$;
    create function public.harness_xml() returns xml language sql security definer
      set search_path = pg_catalog, public, pg_temp as $f$
      select query_to_xml(format('select %I.%I()', 'public', 'cancel_' || 'account_deletion'), true, false, '') $f$;
    create function public.harness_set_format(p_profile uuid) returns void language plpgsql as $f$
      begin execute format('select %I(%L, %L, true)', 'set_config', 'request.jwt.claim.sub', p_profile); end $f$;
    create function public.harness_not_dynamic() returns trigger language plpgsql as $f$
      begin raise notice 'execute this, or query_to_xml(it)'; return new; end $f$;
    create trigger harness_trigger_only after insert on public.deletion_requests
      for each row execute function public.harness_not_dynamic();
    grant execute on function harness_steer.cancel_account_deletion(uuid), public.harness_cancel_for(uuid),
      public.harness_cancel_atomic(uuid), public.harness_undo(uuid), public.harness_undo_format(uuid),
      public.harness_purge_for(), public.harness_xml() to authenticated;
    create schema "trigger x";
    create function "trigger x".harness_undo(p_request uuid) returns void language sql as $f$
      update public.deletion_requests set status = 'cancelled' where id = p_request $f$;
    create function public.harness_lex_ident_quote() returns void language plpgsql as $f$
      declare "a'" int; begin execute 'select 1'; end $f$;
    create function public.harness_lex_unicode_quote() returns void language plpgsql as $f$
      begin perform 1 as U&"b\\0027"; execute 'select 1'; end $f$;
    create function public.harness_lex_e_string() returns void language plpgsql as $f$
      begin perform E'it\\'s'; execute 'select 1'; end $f$;
    create function public.harness_lex_dollar() returns void language plpgsql as $f$
      begin perform $q$it's$q$; execute 'select 1'; end $f$;
    create function public.harness_lex_nested_comment() returns void language plpgsql as $f$
      begin /* a /* b */ ' */ execute 'select 1'; end $f$;
    create function public.harness_lex_function_var() returns void language plpgsql as $f$
      declare function text := 'select 1'; begin execute function ||''; end $f$;
    create function public.harness_lex_on_var() returns void language plpgsql as $f$
      declare "on" text := 'select 1'; begin execute "on"; end $f$;
    create function public.harness_lex_do() returns void language plpgsql as $f$
      begin do $d$ begin perform 1; end $d$; end $f$;
    create function public.harness_ts_rewrite() returns tsquery language sql as $f$
      select ts_rewrite('a'::tsquery, 'select ''a''::tsquery, ''b''::tsquery') $f$;
    create table public.harness_lex_t (x int primary key);
    create function public.harness_lex_quiet() returns void language plpgsql as $f$
      begin perform E'don\\'t execute', $q$ execute 'x' $q$, U&'execute \\0027 query_to_xml(', 'create alter drop grant revoke reset; set local x = 1';
        /* execute /* nested */ execute */
        -- execute
        insert into public.harness_lex_t values (1) on conflict do nothing;
        insert into public.harness_lex_t values (2) on conflict (x) do update set x = 2;
        update public.harness_lex_t set x = 3 where false; end $f$;
    create function public.harness_body_create() returns void language plpgsql as $f$
      begin create or replace function pg_temp.harness_inner() returns void language plpgsql as 'begin execute ''select 1''; end'; end $f$;
    create function public.harness_body_alter() returns void language plpgsql as $f$
      begin alter function public.require_user() set search_path = public, pg_catalog; end $f$;
    create function public.harness_body_drop() returns void language plpgsql as $f$
      begin drop policy if exists harness_p on public.harness_lex_t; end $f$;
    create function public.harness_body_grant() returns void language plpgsql as $f$
      begin grant select on public.harness_lex_t to authenticated; end $f$;
    create function public.harness_body_revoke() returns void language plpgsql as $f$
      begin revoke select on public.harness_lex_t from authenticated; end $f$;
    create function public.harness_body_reset() returns void language plpgsql as $f$
      begin reset all; end $f$;
    create function public.harness_body_set() returns void language plpgsql as $f$
      begin if true then set search_path = public, pg_catalog; end if; end $f$;
    create operator public.#@#@# (leftarg = timestamptz, rightarg = integer, function = public.purge_due);
    create aggregate public.harness_claim(text, boolean) (sfunc = pg_catalog.set_config, stype = text,
      initcond = 'request.jwt.claim.sub');
    create operator public.@#@#@ (leftarg = tsquery, rightarg = text, function = pg_catalog.ts_rewrite);
    create function public.harness_read_cr() returns void language plpgsql as E'begin -- note\\r perform 1; end';
    create function public.harness_read_nbsp() returns void language plpgsql as
      E'begin perform 1 as \\u00a0$a$; perform 2 as \\u00a0$a$; end';
    create function public.harness_read_uescape() returns int language sql as $f$ select 1 as U&"a!0062" /* c */ UESCAPE '!' $f$;
    create function public.harness_read_scs() returns int language sql set standard_conforming_strings = off as $f$ select 1 $f$;
    create function public.harness_read_pg_settings() returns void language plpgsql as $f$
      begin update pg_settings set setting = 'on' where name = 'standard_conforming' || '_strings'; end $f$;
    create function public.harness_read_unicode_setting() returns void language plpgsql as $f$
      begin set local U&"standard\\005fconforming_strings" = on; end $f$;
    create function public.harness_read_continued() returns void language plpgsql as $f$
      begin perform E'a'
'b'; end $f$;
    alter role authenticated set standard_conforming_strings = off;
    create function public.harness_arg_default(p_go xml default query_to_xml('select public.cancel_account_deletion()
        from (select set_config(''request.jwt.claim.sub'', ''x'', true)) s', true, false, '')) returns int language sql as $f$ select 1 $f$;
    create domain public.harness_go as xml default query_to_xml('select public.cancel_account_deletion()
        from (select set_config(''request.jwt.claim.sub'', ''x'', true)) s', true, false, '');
    create domain public.harness_go_valid as int check (query_to_xml('select 1', true, false, '') is not null);
    create function public.harness_set_hidden_dash() returns int language sql set application_name = 'a--b'
      set request.jwt.claim.sub = '${PAPA}' as $f$ select 1 $f$;
    create function public.harness_set_hidden_comment() returns int language sql set application_name = 'a/*b'
      set request.jwt.claims = '{}' as $f$ select 1 $f$;
    create function public.harness_set_hidden_quote() returns int language sql set application_name = 'it''s'
      set request.jwt.claim.sub = '${PAPA}' as $f$ select 1 $f$;
    alter role anon set request.jwt.claims = '{}';
    create function public.harness_set_path() returns void language plpgsql as $f$
      begin perform set_config('search_path', 'public, pg_catalog', false); end $f$;
    create function public.harness_set_path_cast() returns text language sql as $f$
      select pg_catalog.set_config('Search_Path'::text, 'public', true) $f$;
    create function public.harness_set_flag() returns text language sql as $f$
      select set_config('app.retention_purge', 'on', true) $f$;
    create schema harness_shadow;
    create function harness_shadow.current_setting(p_name text) returns text language sql as $f$ select 'x' $f$;
    create function harness_shadow.age(p date) returns int language sql as $f$ select 1 $f$;
    create operator harness_shadow.= (leftarg = uuid, rightarg = uuid, function = pg_catalog.uuid_eq);
    create schema if not exists cron;
    create table if not exists cron.job (jobid bigint primary key, schedule text, command text, jobname text);
    insert into cron.job (jobid, schedule, command, jobname) values
      (90001, '* * * * *', 'select public.cancel_account_deletion()', 'harness_cancel'),
      (90002, '* * * * *', 'do $d$ begin perform 1; end $d$', null),
      (90003, '* * * * *', 'update public.deletion_requests set status = ''cancelled''', 'harness_undo');`);
  const planted = await everyFunctionNamed('cancel_account_deletion');
  check('detector: a planted cancel_account_deletion(uuid) in a second schema is counted beside the public one',
    planted.length === unplanted + 1 && planted.some((r) => r.schema === 'harness_steer' && r.identity === 'p_profile uuid'));
  const now = await sweep();
  const want = (list, ws) => ws.every((w) => list.includes(w));
  const callers = added(now.callers, base.callers);
  check(`detector: planted callers are found: definer and invoker, one authenticated cannot execute, plpgsql and SQL-standard bodies, a U& name, a call after a string holding --, a rule, a pg_cron job's command (found ${callers.join(', ')})`,
    want(callers, ['harness_steer.cancel_account_deletion(p_profile uuid)', 'public.harness_cancel_for(p_profile uuid)',
      'public.harness_cancel_atomic(p_profile uuid)', 'public.harness_cancel_invoker(p_profile uuid)', 'public.harness_cancel_unicode()',
      'public.harness_cancel_after_dash()', 'rule harness_steer_insert on public.harness_steer_view', 'cron.job 90001 harness_cancel']));
  check('detector: a body that names either function only in comments is not a caller',
    !callers.includes('public.harness_comment_only()'));
  const jwt = added(now.jwt, base.jwt);
  check(`detector: planted request.jwt writers are found: set_config with a literal name and with a name passed in, set_config named only as a format() argument, a SET with quoted parts, a function SET clause, a rule (found ${jwt.join(', ')})`,
    want(jwt, ['public.harness_cancel_invoker(p_profile uuid)', 'public.harness_set_name(p_name text, p_value text)',
      'public.harness_set_format(p_profile uuid)', 'public.harness_set_statement()', 'SET clause of public.harness_set_clause()',
      'rule harness_steer_insert on public.harness_steer_view']));
  check(`detector: a request.jwt SET clause after one whose value holds --, /* or a quote is still found, since each SET clause is read alone (Review A O2; found ${jwt.join(', ')})`,
    want(jwt, ['SET clause of public.harness_set_hidden_dash()', 'SET clause of public.harness_set_hidden_comment()',
      'SET clause of public.harness_set_hidden_quote()']));
  const writers = added(now.writers, base.writers);
  check(`detector: planted deletion_requests writers are found: an update by id, a delete from only a quoted name in a CTE, an update built by format('%I.%I'), one in a schema named 'trigger x', a pg_cron job's command; a trigger on the table is not one (found ${writers.join(', ')})`,
    want(writers, ['public.harness_undo(p_request uuid)', 'public.harness_undo_cte(p_request uuid)', 'public.harness_undo_format(p_request uuid)',
      'trigger x.harness_undo(p_request uuid)', 'cron.job 90003 harness_undo']) && writers.length === 5);
  const workerCallers = added(now.workerCallers, base.workerCallers);
  check(`detector: a planted function that calls purge_due is found as a caller of a service_role writer (found ${workerCallers.join(', ')})`,
    JSON.stringify(workerCallers) === JSON.stringify(['public.harness_purge_for()']));
  const dynamic = added(now.dynamic, base.dynamic);
  check(`detector: planted dynamic SQL sites are found: EXECUTE format(), query_to_xml, ts_rewrite, a DO block in a body and as a pg_cron job's command, EXECUTE of a variable named function or "on" (found ${dynamic.join(', ')})`,
    want(dynamic, ['public.harness_undo_format(p_request uuid)', 'public.harness_xml()', 'public.harness_set_format(p_profile uuid)',
      'public.harness_ts_rewrite()', 'public.harness_lex_do()', 'cron.job 90002', 'public.harness_lex_function_var()', 'public.harness_lex_on_var()']));
  check(`lexer: an EXECUTE after an apostrophe in a quoted or U& identifier, an E'' string with \\', a dollar-quoted string holding ', and a nested comment holding ' is still found (found ${dynamic.join(', ')})`,
    want(dynamic, ['public.harness_lex_ident_quote()', 'public.harness_lex_unicode_quote()', 'public.harness_lex_e_string()',
      'public.harness_lex_dollar()', 'public.harness_lex_nested_comment()']));
  check(`lexer: EXECUTE and query_to_xml inside E'', dollar-quoted and U& strings, nested and line comments, ON CONFLICT DO NOTHING, ON CONFLICT DO UPDATE SET, an UPDATE's SET, DDL words in a string, a string in a trigger function and a trigger's EXECUTE FUNCTION are not sites (found ${dynamic.join(', ')})`,
    !dynamic.includes('public.harness_lex_quiet()') && !dynamic.includes('public.harness_not_dynamic()') && dynamic.length === 25
    && !dynamic.some((w) => w.startsWith('trigger ')));
  check(`detector: a body that runs CREATE FUNCTION, ALTER FUNCTION ... SET, DROP, GRANT, REVOKE, RESET or a SET statement (after THEN, SET LOCAL of a quoted or U& name) is a dynamic SQL site; an UPDATE of pg_settings is left to check 9 (Review A R3, Review B C1 to C3; found ${dynamic.join(', ')})`,
    want(dynamic, ['public.harness_body_create()', 'public.harness_body_alter()', 'public.harness_body_drop()', 'public.harness_body_grant()',
      'public.harness_body_revoke()', 'public.harness_body_reset()', 'public.harness_body_set()', 'public.harness_set_statement()',
      'public.harness_read_unicode_setting()'])
    && !dynamic.includes('public.harness_read_pg_settings()') && !dynamic.includes('public.harness_read_continued()'));
  const invokers = added(now.invokers, base.invokers);
  const invokes = (what, fn) => invokers.some((w) => w.startsWith(what) && w.includes(` runs ${fn}(`));
  check(`detector: planted catalog invokers are found: an operator over purge_due, an aggregate with SFUNC set_config, an operator over ts_rewrite, a begin atomic body and a rule that call cancel_account_deletion (found ${invokers.join('; ')})`,
    invokes('operator #@#@#(', 'purge_due') && invokes('function harness_claim(', 'set_config')
    && invokes('operator @#@#@(', 'ts_rewrite') && invokes('function harness_cancel_atomic(', 'cancel_account_deletion')
    && invokes('rule harness_steer_insert on view harness_steer_view', 'cancel_account_deletion') && invokers.length === 5);
  const argDefault = 'arguments of public.harness_arg_default(p_go xml)';
  const domainDefault = 'default of domain public.harness_go';
  check(`detector: a function argument default and a domain default that run query_to_xml with a claim rewrite and a call are found as callers, request.jwt writers and dynamic SQL, and a domain check that runs it as dynamic SQL (Review B D1, D2)`,
    want(callers, [argDefault, domainDefault]) && want(jwt, [argDefault, domainDefault])
    && want(dynamic, [argDefault, domainDefault, 'check harness_go_valid_check in public']));
  const unreadablePlants = added(now.unreadable, base.unreadable).sort();
  check(`detector: check 9 refuses, by name, a body with a carriage return, one with a no-break space, one with UESCAPE after a comment, a SET clause turning standard_conforming_strings off, a body that updates pg_settings, a SET LOCAL of a U& spelling of standard_conforming_strings and an E'' string continued on the next line, and no other planted object (Review A R1a, R1b, R2; found ${unreadablePlants.join('; ')})`,
    JSON.stringify(unreadablePlants) === JSON.stringify(['SET clause of public.harness_read_scs() (standard_conforming_strings)',
      'public.harness_read_continued() (string continued on a new line)', 'public.harness_read_cr() (U+000D)', 'public.harness_read_nbsp() (U+00A0)',
      'public.harness_read_pg_settings() (pg_settings)', 'public.harness_read_uescape() (UESCAPE)',
      'public.harness_read_unicode_setting() (standard_conforming_strings)'].sort()));
  const settingPlants = added(now.settings, base.settings);
  check(`detector: check 10 finds request.jwt.claims set for the anon role and standard_conforming_strings set off for the authenticated role (found ${settingPlants.join('; ')})`,
    JSON.stringify(settingPlants) === JSON.stringify(['role anon in every database: request.jwt.claims={}',
      'role authenticated in every database: standard_conforming_strings=off']));
  const settingPlantWrites = settingsAgainst(now.settingWrites, ALLOWED_SETTINGS).unlisted
    .filter((w) => !settingsAgainst(base.settingWrites, ALLOWED_SETTINGS).unlisted.includes(w));
  check(`detector: check 11 finds set_config of search_path by a literal name, plain and as a cast mixed-case name, and accepts an allowlisted name; a request.jwt name is left to check 4 (Review A V2b; found ${settingPlantWrites.join(', ')})`,
    JSON.stringify(settingPlantWrites) === JSON.stringify(['public.harness_set_path() sets search_path', 'public.harness_set_path_cast() sets search_path']));
  const shadowPlants = added(now.shadows, base.shadows);
  check(`detector: check 12 finds a function with a pg_catalog name and the same argument types, one with other argument types, and an operator with a pg_catalog name, outside pg_catalog (Review B S2, S3; found ${shadowPlants.join(', ')})`,
    JSON.stringify(shadowPlants) === JSON.stringify(['function harness_shadow.age(p date)', 'function harness_shadow.current_setting(p_name text)',
      'operator harness_shadow.=(uuid, uuid)']));
  const listed = against(now.callers, [{ what: 'public.harness_cancel_for(p_profile uuid)' }, { what: 'public.harness_gone()' },
    { what: 'public.harness_soon()', pending: '#0' }]);
  check('detector: an allowlisted caller is accepted, an entry for a missing function is stale, a pending one is not',
    !listed.unlisted.includes('public.harness_cancel_for(p_profile uuid)') && listed.unlisted.includes('public.harness_cancel_atomic(p_profile uuid)')
    && JSON.stringify(listed.stale) === JSON.stringify(['public.harness_gone()']));
} catch (e) {
  // A plant that cannot be made (for example a call that no longer resolves to one function) fails here, and the
  // real checks below still run.
  check(`detector: the planted objects can be made (${e.message})`, false);
} finally {
  await db.exec('rollback');
}

// ── 1. Catalog pin, every schema ─────────────────────────────────────────
for (const pin of PINS) {
  const rows = await everyFunctionNamed(pin.name);
  check(`[BL-1162] ${pin.name}: exactly one function of that name in any schema, and it is in public (found ${rows.map((r) => `${r.schema}(${r.identity})`).join(', ') || 'none'})`,
    rows.length === 1 && rows[0].schema === 'public');
  const r = rows.find((x) => x.schema === 'public');
  check(`[BL-1162] ${pin.name}: the public function is (${pin.full}), a plain function, no variadic argument`,
    rows.length === 1 && !!r && r.kind === 'f' && r.nargs === pin.nargs && r.defaults === pin.defaults && r.variadic === 0
    && r.identity === pin.identity && r.full === pin.full);
}

// ── 2. Session resolution, as the real authenticated role ──────────────────
// Papa holds an open account deletion request; Mama holds none. Neither may change through Mama's calls below.
const papaReq = (await as(PAPA, `select request_id from public.request_account_deletion('ios', false)`)).rows[0].request_id;
const openRequests = async () => (await sys(`select profile_id::text as who, id::text as id from deletion_requests
  where kind = 'account' and status in ('scheduled', 'held', 'executing') order by 1`)).rows;
const before = JSON.stringify(await openRequests());
check('given Papa\'s open account deletion request and none for Mama',
  before === JSON.stringify([{ who: PAPA, id: papaReq }]));

const session = (await as(MAMA, `select current_user::text as role, auth.uid()::text as uid, current_setting('search_path') as path,
    r.rolsuper as su, r.rolbypassrls as bypass,
    (select c.relrowsecurity from pg_class c where c.oid = 'public.deletion_requests'::regclass) as rls
  from pg_roles r where r.rolname = current_user`)).rows[0];
check(`[BL-1162] Mama's session is the authenticated role with RLS on, no superuser, no bypassrls (search_path ${session.path})`,
  session.role === 'authenticated' && session.uid === MAMA && session.su === false && session.bypass === false && session.rls === true);

for (const pin of PINS) {
  // to_regproc and to_regprocedure look the name up exactly as a call does: through the session's search_path,
  // skipping schemas the role has no USAGE on. to_regproc answers null when more than one function is visible.
  const resolved = (await as(MAMA, `select n.nspname::text as schema, pg_get_function_identity_arguments(p.oid) as identity,
      to_regprocedure($2)::oid = p.oid as typed, to_regprocedure($3) is null as no_extra
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.oid = to_regproc($1)`,
    [pin.name, `${pin.name}(${pin.types})`, `${pin.name}(${pin.types ? `${pin.types}, ` : ''}uuid)`])).rows;
  check(`[BL-1162] as Mama, ${pin.name} resolves through the session's search_path to the one public function, by name and by its argument types`,
    resolved.length === 1 && resolved[0].schema === 'public' && resolved[0].identity === pin.identity && resolved[0].typed === true);
  check(`[BL-1162] as Mama, ${pin.name} with a uuid added resolves to nothing`, resolved.length === 1 && resolved[0].no_extra === true);

  const lead = pin.name === 'request_account_deletion' ? `'ios', false, ` : '';
  for (const schema of ['', 'public.']) {
    for (const [how, arg] of [['typed uuid', `'${PAPA}'::uuid`], ['untyped', `'${PAPA}'`]]) {
      const sql = `select * from ${schema}${pin.name}(${lead}${arg})`;
      check(`[BL-1162] when Mama calls ${schema}${pin.name} with Papa's id added (${how}), then the call does not resolve (42883)`,
        (await codeOf(() => as(MAMA, sql))) === '42883');
    }
  }
}
check('[BL-1162] then those calls changed nothing: Papa\'s request is still the only open one, and Mama has none',
  JSON.stringify(await openRequests()) === before);

// ── 3 to 7. The sweeps ──────────────────────────────────────────────────
const found = await sweep();
const outside = `outside ${SYSTEM_SCHEMAS.join(', ')}`;
const callers = against(found.callers, ALLOWED_CALLERS);
check(`[BL-1162] nothing ${outside}, of any security kind or grant, names cancel_account_deletion or request_account_deletion but the two themselves (found ${callers.unlisted.join(', ') || 'none'})`,
  callers.unlisted.length === 0);
check(`allowlist: every ALLOWED_CALLERS entry is still found (stale: ${callers.stale.join(', ') || 'none'})`, callers.stale.length === 0);

const jwt = against(found.jwt, ALLOWED_JWT_WRITERS);
check(`[BL-1162] nothing ${outside} writes a request.jwt setting (set_config, SET, a function SET clause), and every set_config names its setting with a literal (found ${jwt.unlisted.join(', ') || 'none'})`,
  jwt.unlisted.length === 0);
check(`allowlist: every ALLOWED_JWT_WRITERS entry is still found (stale: ${jwt.stale.join(', ') || 'none'})`, jwt.stale.length === 0);

const writers = against(found.writers, ALLOWED_WRITERS);
check(`[BL-1162] nothing ${outside} writes deletion_requests but the two functions and ALLOWED_WRITERS (found ${writers.unlisted.join(', ') || 'none'})`,
  writers.unlisted.length === 0);
check(`allowlist: every ALLOWED_WRITERS entry not pending is still found (stale: ${writers.stale.join(', ') || 'none'})`, writers.stale.length === 0);
const overreach = ALLOWED_WRITERS.flatMap((a) => found.writers.filter((r) => r.what === a.what)
  .filter((r) => r.anon || (a.reach === 'service_role' && r.auth)).map((r) => `${r.what} (${[r.auth && 'authenticated', r.anon && 'anon'].filter(Boolean).join(', ')})`));
check(`[BL-1162] each ALLOWED_WRITERS entry is executable only by whom it says: none by anon, none marked service_role by authenticated (found ${overreach.join(', ') || 'none'})`,
  overreach.length === 0);

const workerCallers = against(found.workerCallers, ALLOWED_WORKER_CALLERS);
check(`[BL-1162] nothing ${outside} calls a service_role writer (${WORKERS.map(workerName).join(', ')}) but those writers themselves (found ${workerCallers.unlisted.join(', ') || 'none'})`,
  workerCallers.unlisted.length === 0);
check(`allowlist: every ALLOWED_WORKER_CALLERS entry is still found (stale: ${workerCallers.stale.join(', ') || 'none'})`, workerCallers.stale.length === 0);

const dynamic = against(found.dynamic, DYNAMIC_SQL);
check(`[BL-1162] every dynamic SQL site ${outside} (EXECUTE, DO, CREATE, ALTER, DROP, GRANT, REVOKE, RESET or SET in a body, or a function that runs query text) is listed in DYNAMIC_SQL with why it cannot steer deletion (found ${dynamic.unlisted.join(', ') || 'none'})`,
  dynamic.unlisted.length === 0);
check(`allowlist: every DYNAMIC_SQL entry is still found (stale: ${dynamic.stale.join(', ') || 'none'})`, dynamic.stale.length === 0);
const dynamicReach = DYNAMIC_SQL.flatMap((a) => found.dynamic.filter((r) => r.what === a.what)
  .filter((r) => r.anon || (a.reach !== 'authenticated' && r.auth)).map((r) => `${r.what} (${[r.auth && 'authenticated', r.anon && 'anon'].filter(Boolean).join(', ')})`));
check(`[BL-1162] each DYNAMIC_SQL entry is executable only by whom it says: none by anon, only 'authenticated' entries by authenticated (found ${dynamicReach.join(', ') || 'none'})`,
  dynamicReach.length === 0);

// ── 8. Nothing invokes a guarded function through the catalog ─────────────
const invoked = against(found.invokers, ALLOWED_INVOKERS);
check(`[BL-1162] no object made after initdb (operator, cast, aggregate, type, trigger, view, rule, default, policy, index or any other pg_depend entry) runs ${GUARDED.join(', ')} (found ${invoked.unlisted.join('; ') || 'none'})`,
  invoked.unlisted.length === 0);
check(`allowlist: every ALLOWED_INVOKERS entry is still found (stale: ${invoked.stale.join(', ') || 'none'})`, invoked.stale.length === 0);

// ── 9. Every swept text is one lex() reads as Postgres does, or the object fails by name ──
check(`[BL-1162] every text the sweeps read ${outside} is printable ASCII, tab and newline, holds no UESCAPE or string continued on a new line, and names no ${SCANNER_SETTINGS.join(', ')} or pg_settings, in itself, a decoded string or a quoted or U& identifier (found ${found.unreadable.map((r) => r.what).join('; ') || 'none'})`,
  found.unreadable.length === 0);

// ── 10. No role, database or server setting changes how strings are scanned or who the caller is ──
check(`[BL-1162] no role or database setting names ${SCANNER_SETTINGS.join(', ')} or a request.jwt setting, and this server has standard_conforming_strings on and backslash_quote not on (found ${found.settings.map((r) => r.what).join('; ') || 'none'})`,
  found.settings.length === 0);

// ── 11. No run-time setting change but the listed flags ──────────────────
const settingWrites11 = settingsAgainst(found.settingWrites, ALLOWED_SETTINGS);
check(`[BL-1162] every set_config ${outside} with a literal setting name (other than a request.jwt one, check 4) names a setting in ALLOWED_SETTINGS (found ${settingWrites11.unlisted.join(', ') || 'none'})`,
  settingWrites11.unlisted.length === 0);
check(`allowlist: every ALLOWED_SETTINGS name is still set somewhere (stale: ${settingWrites11.stale.join(', ') || 'none'})`,
  settingWrites11.stale.length === 0);

// ── 12. No shadow of a pg_catalog function or operator ───────────────────
const shadowed = against(found.shadows, ALLOWED_SHADOWS);
check(`[BL-1162] no function or operator ${outside} has the name of one in pg_catalog (found ${shadowed.unlisted.join(', ') || 'none'})`,
  shadowed.unlisted.length === 0);
check(`allowlist: every ALLOWED_SHADOWS entry is still found (stale: ${shadowed.stale.join(', ') || 'none'})`, shadowed.stale.length === 0);

// pg_cron's cron.job rows are read only where that table exists; this harness has no pg_cron.
if (!found.cron) console.log('note: no cron.job table in this database (no pg_cron), so no cron job command was read');

done();
