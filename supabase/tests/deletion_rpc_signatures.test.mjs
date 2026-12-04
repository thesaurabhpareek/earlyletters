// [BL-1162] The two account deletion calls a person makes, cancel_account_deletion and request_account_deletion,
// cannot be steered to another account by an overload in any schema, by a wrapper, or by anything that rewrites the
// caller's identity (Review B 7415230240 on #2348, Should 1; Review B 7418326253 and Review A 7418363769 on #2383).
// Both functions read the account from the caller's session: public.require_user() reads auth.uid(), which reads
// the request.jwt.claim.sub and request.jwt.claims settings. Any role may rewrite those with set_config or SET, so
// a wrapper of either security kind, or a rule, that sets them and then reaches either function acts for another
// account; and a function that writes deletion_requests itself needs neither function at all.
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
//   clauses, rules and views, policies, column defaults, check constraints, triggers), in every schema but
//   SYSTEM_SCHEMAS, whatever its security kind and whoever may execute it: a definer function can reach a helper the
//   caller cannot execute, and a trigger or a rule runs without any EXECUTE grant, so neither filter would be sound.
//   Text is compared after sqlText(): comments removed, U& and E'' spellings decoded, identifiers unquoted, lower case.
//   3. No caller: nothing but the two functions themselves names either of them as a whole word. ALLOWED_CALLERS.
//   4. No identity rewrite: nothing writes a request.jwt setting: text that names request.jwt and set_config anywhere
//      (a call, or set_config passed to format() as a value), a SET (or function SET clause) of a request.jwt name, or
//      a set_config call whose setting name is not a plain string literal (a name built at run time).
//      ALLOWED_JWT_WRITERS.
//   5. No other writer: nothing but the two functions names deletion_requests as a whole word together with a write
//      verb (insert, update, delete, merge, truncate, copy) anywhere in its text, in or out of a string, so a statement
//      built by format() from 'deletion_requests' counts; trigger definitions are skipped (the function a trigger runs
//      is swept itself). ALLOWED_WRITERS, each with who may execute it; a service_role entry fails if authenticated or
//      anon can execute it.
//   6. No caller of a service_role writer: those entries take a request or profile id from their caller, so nothing
//      but those entries themselves names one of them. ALLOWED_WORKER_CALLERS.
//   7. Every dynamic SQL site is listed: text that, with its strings blanked, holds EXECUTE (other than a trigger's
//      EXECUTE FUNCTION or a GRANT's EXECUTE ON) or calls a function that runs query text (query_to_xml and the other
//      xml exports, ts_stat, crosstab, dblink, a pg_cron schedule). Dynamic SQL can hide a call, a write and an
//      identity rewrite at once, so each site is in DYNAMIC_SQL with why it cannot steer deletion and who may execute
//      it.
// Each allowlist entry fails once it is no longer found (stale), except an entry marked pending for an open PR.
// Planted objects, made and rolled back in one transaction before the real checks, show that each detector finds
// what it looks for, that a comment naming a function is not a call, that a string or a trigger definition holding
// EXECUTE is not dynamic SQL, and that an allowlist entry is accepted.
// Mutants this file was written to catch, each loaded as a scratch file after every real migration (PR body): X1 a
// steerable cancel_account_deletion(p_profile uuid) in a second schema, granted and on the search_path; X1b the
// same in a schema named authenticated (the catalog pin finds it in any schema; the resolution checks alone would
// not, because this harness's session path is public and a role-level search_path does not apply after set role);
// S1 public.cancel_account_deletion(p_profile uuid default null) that trusts the id; X2 and X2i a wrapper, SECURITY
// DEFINER or INVOKER, that sets the claim and calls cancel_account_deletion; M3 and W2 a wrapper that sets the claim
// and reaches it through a helper; M8 a trigger function; M2 a U& spelling of the name; M9 an INSTEAD rule on a
// view; M10 a function that cancels any request by id without calling either function; N1, N1b, O1 and N6 an update
// built by format() from the table name; N8b a wrapper that calls purge_due; N7 and N10 a claim rewrite and a call
// built at run time, through EXECUTE and through query_to_xml; O3 set_config passed to format() as a value.
// What this file does not see: what a listed DYNAMIC_SQL site does at run time (an entry is keyed by signature, so a
// later body change to it is seen only if its own text trips another sweep); a function outside the list in check 7
// that runs query text it is handed (for example one an extension added later); a write that reaches
// deletion_requests under another name (an updatable view, a table that inherits from it, a foreign key's ON DELETE
// action); a function SET clause whose value holds -- or /* (the clauses are read as one text, so it hides the clauses
// after it); a request.jwt setting made at role or database level (pg_db_role_setting is not read); a change to
// either function's own body that reads the account from somewhere other than the session (Review B X3, request
// headers); grants and policies on deletion_requests itself, or a writable view over it (access_matrix and grants.mjs
// pin those).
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
// is built at run time (EXECUTE, or a function that runs query text). Each one hides a call, a write and an identity
// change at once, so each is listed with why it cannot steer deletion; a new one fails until it is read and listed.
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
    why: 'fixed inserts into pg_temp.incident_hits; the one format() argument is a fixed created_at condition or nothing; values bound by USING' },
  { what: 'public.ops_replay_ledger(p_rows jsonb)', reach: 'service_role',
    why: 'fixed text: delete from public.audio_blobs by entry id, bound by USING; EXECUTE only because that table may not exist yet' },
  { what: 'public.ops_storage_owned_by(p_uid uuid, p_limit integer)', reach: 'service_role',
    why: 'read-only select on storage.objects; format() picks one of three fixed owner conditions by which column exists; values bound by USING' },
];

// ── SQL text ────────────────────────────────────────────────────────────
// Comments removed (line and nested block), U&"..." and U&'...' (with UESCAPE) and E'...' decoded, identifiers
// unquoted, every string written back as a plain single-quoted literal (dollar-quoted ones too, content kept, so
// dynamic SQL in a string still counts), all lower case.
const isIdent = (c) => c !== undefined && /[A-Za-z0-9_$\u0080-\uffff]/.test(c);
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
const sqlText = (src) => {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i], d = src[i + 1], free = !isIdent(src[i - 1]);
    if (c === '-' && d === '-') { const j = src.indexOf('\n', i); i = j < 0 ? src.length : j; out += ' '; continue; }
    if (c === '/' && d === '*') {
      let depth = 1;
      for (i += 2; i < src.length && depth;) {
        if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; } else if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; } else i++;
      }
      out += ' ';
      continue;
    }
    if (free && (c === 'u' || c === 'U') && d === '&' && (src[i + 2] === '"' || src[i + 2] === "'")) {
      const q = src[i + 2];
      let raw;
      [raw, i] = readQuoted(src, i + 3, q);
      const esc = /^\s*uescape\s*'(.)'/i.exec(src.slice(i));
      if (esc) i += esc[0].length;
      const value = unicodeEscapes(raw, esc ? esc[1] : '\\');
      out += q === '"' ? value : quoted(value);
      continue;
    }
    if (free && (c === 'e' || c === 'E') && d === "'") {
      let s = '';
      for (i += 2; i < src.length;) {
        const x = src[i];
        if (x === "'" && src[i + 1] === "'") { s += "'"; i += 2; continue; }
        if (x === "'") { i++; break; }
        if (x !== '\\') { s += x; i++; continue; }
        const rest = src.slice(i + 1);
        const m = /^(?:x([0-9a-fA-F]{1,2})|([0-7]{1,3})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8}))/.exec(rest);
        if (m) { s += String.fromCodePoint(parseInt(m[1] ?? m[2] ?? m[3] ?? m[4], m[2] ? 8 : 16)); i += 1 + m[0].length; continue; }
        s += E_ESCAPES[rest[0]] ?? rest[0] ?? '';
        i += 2;
      }
      out += quoted(s);
      continue;
    }
    if (c === "'") { let s; [s, i] = readQuoted(src, i + 1, "'"); out += quoted(s); continue; }
    if (c === '"') { let s; [s, i] = readQuoted(src, i + 1, '"'); out += s; continue; }
    if (c === '$' && free) {
      const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(src.slice(i));
      if (tag) {
        const end = src.indexOf(tag[0], i + tag[0].length);
        out += quoted(src.slice(i + tag[0].length, end < 0 ? src.length : end));
        i = end < 0 ? src.length : end + tag[0].length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out.toLowerCase();
};

// ── Detectors ────────────────────────────────────────────────────────────
// Every function of this name in every schema (pg_catalog and information_schema included; neither has one).
const everyFunctionNamed = async (name) => (await sys(`select n.nspname::text as schema, p.prokind::text as kind,
    p.pronargs::int as nargs, p.pronargdefaults::int as defaults, p.provariadic::int as variadic,
    pg_get_function_identity_arguments(p.oid) as identity, pg_get_function_arguments(p.oid) as full
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where lower(p.proname) = $1 order by 1, 6`, [name])).rows;

// Every place SQL text lives outside SYSTEM_SCHEMAS: { what, text, auth, anon }, where auth and anon say whether that
// role may execute it (functions only). Plain bodies are in prosrc, SQL-standard bodies in prosqlbody.
const corpus = async () => (await sys(`
  select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as what,
      coalesce(p.prosrc, '') || ' ' || coalesce(pg_get_function_sqlbody(p.oid), '') as text,
      has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('anon', p.oid, 'execute') as anon
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname <> all($1)
  union all
  select 'SET clause of ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
      'set ' || array_to_string(p.proconfig, '; set '), null, null
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname <> all($1) and p.proconfig is not null
  union all
  select 'rule ' || r.rulename || ' on ' || n.nspname || '.' || c.relname, pg_get_ruledef(r.oid), null, null
    from pg_rewrite r join pg_class c on c.oid = r.ev_class join pg_namespace n on n.oid = c.relnamespace where n.nspname <> all($1)
  union all
  select 'policy ' || pol.polname || ' on ' || n.nspname || '.' || c.relname,
      coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') || ' ' || coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), ''), null, null
    from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname <> all($1)
  union all
  select 'default of ' || n.nspname || '.' || c.relname || '.' || a.attname, pg_get_expr(d.adbin, d.adrelid), null, null
    from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where n.nspname <> all($1)
  union all
  select 'check ' || con.conname || ' in ' || n.nspname, pg_get_constraintdef(con.oid), null, null
    from pg_constraint con join pg_namespace n on n.oid = con.connamespace where con.contype = 'c' and n.nspname <> all($1)
  union all
  select 'trigger ' || t.tgname || ' on ' || n.nspname || '.' || c.relname, pg_get_triggerdef(t.oid), null, null
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where not t.tgisinternal and n.nspname <> all($1)
  order by 1`, [SYSTEM_SCHEMAS])).rows.map((r) => ({ ...r, text: sqlText(r.text ?? '') }));

const NAMES = /\b(cancel|request)_account_deletion\b/;
const JWT = /\brequest\s*\.\s*jwt/;
const SET_JWT = /\bset\s+(?:local\s+|session\s+)?request\s*\.\s*jwt/;
const SET_CONFIG_WORD = /\bset_config\b/;
const SET_CONFIG = /\bset_config\s*\(\s*/g;
const LITERAL_FIRST = /^'(?:[^']|'')*'(?:\s*::\s*[a-z_]+)?\s*,/;
// A write is any text that names the table as a whole word and holds a write verb anywhere, in or out of a string,
// so a statement assembled by format() ('update %I.%I ...', 'public', 'deletion_requests') counts too. A FOR UPDATE
// row lock or an ON DELETE clause counts as well; nothing on develop that is not a writer has either beside the name.
const DELETION_REQUESTS = /\bdeletion_requests\b/;
const WRITE_VERB = /\b(?:insert|update|delete|merge|truncate|copy)\b/;
// Dynamic SQL, read with every string blanked (a message or a literal holding these words is not a site): EXECUTE
// other than a trigger's EXECUTE FUNCTION f(...) or a GRANT's EXECUTE ON, and every function that runs query text it
// is handed (the xml exports, ts_stat, crosstab, dblink, a pg_cron schedule).
const DYNAMIC = new RegExp('\\bexecute\\b(?!\\s+(?:on\\b|(?:function|procedure)\\s+[^\\s(]+\\s*\\())'
  + '|\\b(?:query_to_xml(?:schema|_and_xmlschema)?|cursor_to_xml(?:schema)?|ts_stat|crosstab\\w*|dblink\\w*)\\s*\\('
  + '|\\bcron\\s*\\.\\s*schedule\\w*\\s*\\(');
const blankStrings = (text) => text.replace(/'(?:[^']|'')*'/g, "''");
const workerName = (w) => /\.([^.(]+)\(/.exec(w.what)[1];
const WORKER_NAMES = new RegExp(`\\b(?:${WORKERS.map(workerName).join('|')})\\b`);

const callsEither = (r) => !SELF.includes(r.what) && NAMES.test(r.text);
const writesJwt = (r) => {
  if (SET_JWT.test(r.text)) return true;
  if (SET_CONFIG_WORD.test(r.text) && JWT.test(r.text)) return true;
  return [...r.text.matchAll(SET_CONFIG)].some((m) => !LITERAL_FIRST.test(r.text.slice(m.index + m[0].length)));
};
// Trigger definitions are skipped: one on deletion_requests names the table and its event (AFTER UPDATE), and it
// runs a function, which is swept itself.
const writesDeletionRequests = (r) => !SELF.includes(r.what) && !r.what.startsWith('trigger ')
  && DELETION_REQUESTS.test(r.text) && WRITE_VERB.test(r.text);
const callsWorker = (r) => !WORKERS.some((w) => w.what === r.what) && WORKER_NAMES.test(r.text);
const runsDynamicSql = (r) => DYNAMIC.test(blankStrings(r.text));
const sweep = async () => {
  const rows = await corpus();
  return { callers: rows.filter(callsEither), jwt: rows.filter(writesJwt), writers: rows.filter(writesDeletionRequests),
    workerCallers: rows.filter(callsWorker), dynamic: rows.filter(runsDynamicSql) };
};
// What a sweep found that no entry lists, and the entries (pending ones aside) it no longer finds.
const against = (found, allowed) => {
  const listed = new Set(allowed.map((a) => a.what));
  const seen = new Set(found.map((r) => r.what));
  return { unlisted: found.filter((r) => !listed.has(r.what)).map((r) => r.what),
    stale: allowed.filter((a) => !a.pending && !seen.has(a.what)).map((a) => a.what) };
};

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
      public.harness_purge_for(), public.harness_xml() to authenticated;`);
  const planted = await everyFunctionNamed('cancel_account_deletion');
  check('detector: a planted cancel_account_deletion(uuid) in a second schema is counted beside the public one',
    planted.length === unplanted + 1 && planted.some((r) => r.schema === 'harness_steer' && r.identity === 'p_profile uuid'));
  const now = await sweep();
  const want = (list, ws) => ws.every((w) => list.includes(w));
  const callers = added(now.callers, base.callers);
  check(`detector: planted callers are found: definer and invoker, one authenticated cannot execute, plpgsql and SQL-standard bodies, a U& name, a call after a string holding --, a rule (found ${callers.join(', ')})`,
    want(callers, ['harness_steer.cancel_account_deletion(p_profile uuid)', 'public.harness_cancel_for(p_profile uuid)',
      'public.harness_cancel_atomic(p_profile uuid)', 'public.harness_cancel_invoker(p_profile uuid)', 'public.harness_cancel_unicode()',
      'public.harness_cancel_after_dash()', 'rule harness_steer_insert on public.harness_steer_view']));
  check('detector: a body that names either function only in comments is not a caller',
    !callers.includes('public.harness_comment_only()'));
  const jwt = added(now.jwt, base.jwt);
  check(`detector: planted request.jwt writers are found: set_config with a literal name and with a name passed in, set_config named only as a format() argument, a SET with quoted parts, a function SET clause, a rule (found ${jwt.join(', ')})`,
    want(jwt, ['public.harness_cancel_invoker(p_profile uuid)', 'public.harness_set_name(p_name text, p_value text)',
      'public.harness_set_format(p_profile uuid)', 'public.harness_set_statement()', 'SET clause of public.harness_set_clause()',
      'rule harness_steer_insert on public.harness_steer_view']));
  const writers = added(now.writers, base.writers);
  check(`detector: planted deletion_requests writers are found: an update by id, a delete from only a quoted name in a CTE, an update built by format('%I.%I'); a trigger on the table is not one (found ${writers.join(', ')})`,
    want(writers, ['public.harness_undo(p_request uuid)', 'public.harness_undo_cte(p_request uuid)', 'public.harness_undo_format(p_request uuid)'])
    && writers.length === 3);
  const workerCallers = added(now.workerCallers, base.workerCallers);
  check(`detector: a planted function that calls purge_due is found as a caller of a service_role writer (found ${workerCallers.join(', ')})`,
    JSON.stringify(workerCallers) === JSON.stringify(['public.harness_purge_for()']));
  const dynamic = added(now.dynamic, base.dynamic);
  check(`detector: planted dynamic SQL sites are found: EXECUTE format(), query_to_xml; a string holding those words and a trigger's EXECUTE FUNCTION are not (found ${dynamic.join(', ')})`,
    want(dynamic, ['public.harness_undo_format(p_request uuid)', 'public.harness_xml()', 'public.harness_set_format(p_profile uuid)'])
    && dynamic.length === 3);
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

// ── 3, 4, 5. The sweeps ─────────────────────────────────────────────────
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
check(`[BL-1162] every dynamic SQL site ${outside} (EXECUTE, query_to_xml and the other functions that run query text) is listed in DYNAMIC_SQL with why it cannot steer deletion (found ${dynamic.unlisted.join(', ') || 'none'})`,
  dynamic.unlisted.length === 0);
check(`allowlist: every DYNAMIC_SQL entry is still found (stale: ${dynamic.stale.join(', ') || 'none'})`, dynamic.stale.length === 0);
const dynamicReach = DYNAMIC_SQL.flatMap((a) => found.dynamic.filter((r) => r.what === a.what)
  .filter((r) => r.anon || (a.reach !== 'authenticated' && r.auth)).map((r) => `${r.what} (${[r.auth && 'authenticated', r.anon && 'anon'].filter(Boolean).join(', ')})`));
check(`[BL-1162] each DYNAMIC_SQL entry is executable only by whom it says: none by anon, only 'authenticated' entries by authenticated (found ${dynamicReach.join(', ') || 'none'})`,
  dynamicReach.length === 0);

done();
