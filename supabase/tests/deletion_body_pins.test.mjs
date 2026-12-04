// [BL-2396] Pins what decides whose account a deletion request belongs to: the bodies of the functions that pick the
// account, the functions the app can call that name deletion_requests, the grants and row policies on
// deletion_requests, and schema auth. A change to any of them fails this file until the pin is updated on purpose in
// the same PR.
//
// The rule (Karma, CTO): a claim the person can edit must never decide who a request belongs to. Supabase lets a
// signed-in person change their own user_metadata (raw_user_meta_data in auth.users), and it rides in their JWT, so
// user_metadata, and anything else in the JWT the person controls, is never read to pick the account. The account is
// the session's own user id: public.require_user() reads auth.uid(), which reads the sub claim.
//
// Why a pin (route H5, review of #2383): a support "act as" version of require_user() that returned
// user_metadata.act_as from the JWT would let one account cancel another's deletion request, because a person can
// write any id there. The same mistake can sit in a new function, in a grant plus a row policy on the table, or in
// schema auth, so each of those is read here too.
//
// What this file relies on #2383 for. #2383 is an open PR, not on develop: it adds deletion_rpc_signatures.test.mjs,
// which pins the deletion RPC signatures and sweeps for callers, wrappers, claim.sub rewrites and run-time names, and
// which names "a change to require_user()'s body" as something it does not see (this file covers that). This file
// runs without it. Until #2383 lands, these get through the suite on develop, this file included, because none of
// them changes a pinned body, names deletion_requests or names an editable claim: a wrapper anon or authenticated can
// execute that rewrites request.jwt.claim.sub and then calls a pinned function, or a PostgREST pre-request hook that
// rewrites claim.sub, either one taking the id from something check 4 does not read as an editable claim (a name
// built at run time, a request header, a row in a table); and a caller or writer that reaches deletion_requests by a
// name built at run time. A wrapper or hook that reads user_metadata or act_as by name fails check 4 here.
//
// Whose job the pin is: every PR that changes one of the pinned things updates the pin in this file in the same PR,
// and says so in its body. That PR touches supabase/**, so one of its two counted reviews is through the security
// lens (CR-70, as CR-73 words it); that reviewer reads the change and the pin update together. Updating a pin is that
// deliberate review step, never a way to make the suite green.
//
// What is pinned, by schema-qualified signature, and why:
//   public.require_user()                            who the caller is; every call below takes the account from it
//   public.request_account_deletion(text, boolean)   the two account deletion calls a person makes
//   public.cancel_account_deletion()
//   public.request_book_deletion(uuid, text)         the other functions authenticated can execute that name
//   public.cancel_book_deletion(uuid)                deletion_requests (read from the grants: anon can execute none)
//
// For each one, the file pins:
//   body        sha256 of the body. For a body in prosrc (plpgsql, and sql written as a string) that is the text
//               exactly as the migration wrote it, with \r\n and \r read as \n. A SQL-standard body (begin atomic,
//               Postgres 14 and later) leaves prosrc empty and keeps the body in prosqlbody, so for one of those the
//               hash is of 'begin atomic', a newline and pg_get_function_sqlbody(oid). Core sha256() (Postgres 11 and
//               later), so no extension is needed. Recompute it with BODY_SHA256 below.
//   arguments   pg_get_function_arguments: names, types and defaults
//   result      pg_get_function_result
//   language, security (definer or invoker), strict, volatility, config (proconfig, which holds search_path), owner
// The whole pg_get_functiondef text is not hashed: it is rendered by the server, so its layout can change with the
// Postgres version and not with the body, and it repeats what the attributes above pin one by one; pinning them one
// by one also makes a failure say what changed.
//
// Wherever a check reads a function's body, it reads prosrc and pg_get_function_sqlbody(oid) together (SRC below).
//
// Checks:
//   0. Planted changes, each made and rolled back in one transaction, show checks 1 to 7 find what they look for; a
//      control plant shows a policy that reads only sub is not a check 7 finding; and fed text shows the migration
//      scan in check 5 finds what it looks for and skips comments.
//   1. Every overload: every function in pg_proc, in any schema, whose name in lower case is one of the five is in the
//      pin, and every pinned function exists. A new overload or a copy in another schema fails by name.
//   2. Every pinned function's body hash and attributes equal the pin. A failure names the function, the field, the
//      pinned value and the new one.
//   3. The functions anon or authenticated can execute (directly or through PUBLIC) whose body names deletion_requests
//      are exactly the pinned ones marked reaches. That counts a function that only reads the table as well as one
//      that writes it: a new one, or a new grant on an old one, fails until it is read and pinned.
//   4. No pinned body, argument default or SET clause, and no function anon or authenticated can execute (directly
//      or through PUBLIC, in any schema outside pg_catalog and information_schema), names user_metadata,
//      raw_user_meta_data or act_as. That covers the functions of check 3, a wrapper or pre-request hook the app runs,
//      and a helper a row policy calls (a policy runs its functions as the signed-in role). No function in the
//      database names any of the three on develop (BL-2396, 4 Dec 2026). A function the app can execute that must
//      read one for another purpose (an export of the person's own profile) is named in READS_EDITABLE_CLAIM with
//      its reason, in the same PR, through the security lens; a pinned function or one of check 3 never is. A
//      spelling built at run time gets past this check, never past check 2.
//   5. Schema auth is Supabase's, so auth.uid() is not pinned with the five: in the catalog, the functions in schema
//      auth are exactly the harness's own stub of auth.uid() (harness.mjs), with its body, attributes and grants
//      unchanged, so a migration that drops, replaces, alters, re-grants or moves a function into schema auth fails;
//      and no migration's text, comments skipped, creates, alters, drops, moves into auth or grants on a function in
//      schema auth, which also catches a statement on a Supabase function the stub does not have, such as
//      drop function if exists auth.jwt(). A change to the stub in harness.mjs updates AUTH_PINS in the same PR.
//   6. No other door to deletion_requests: anon, authenticated and PUBLIC hold no INSERT, UPDATE, DELETE or TRUNCATE
//      on it, at table level or on any column (has_table_privilege and has_column_privilege, which count PUBLIC and
//      role membership); row level security stays on; and no view in any schema reads it.
//   7. No row policy and no view decides with a claim the person can edit: no policy on deletion_requests, and no
//      policy on any other table and no view in any schema (pg_catalog and information_schema aside), names
//      user_metadata, raw_user_meta_data or act_as, or reads a JWT claim other than sub (auth.jwt(),
//      request.jwt.claims, request.jwt.claim.<name>). It holds database wide because no policy or view on develop
//      reads any of those (BL-2396, 4 Dec 2026). A policy or view that must read another claim the person cannot edit
//      (app_metadata, is_anonymous, aal) changes this check in the same PR, through the security lens.
// What this file does not see: a change to a function a pinned body calls (public.is_anonymous(), public.audit()),
// which can refuse a call but not pick another account; the #2383 routes above; a function only service_role or
// postgres can execute (a worker), which is not read for editable claims; a migration statement on an auth
// function hidden in a string literal that holds "--", or built at run time (the catalog half of check 5 still sees
// its effect on the stub); and a look-alike name that is not one of the five in lower case.
// Open PRs that change a pin when they land: #2268 (cancel_account_deletion) and #2406 (request_account_deletion).
// Whichever of each pair lands later updates the pin in the same PR.
// Fictional family "Asha" only (CLAUDE.md); this file makes no rows.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createDb } from './harness.mjs';

const { db, check, sys, done, files } = await createDb(process.argv.slice(2));

// A function's body as the checks read it: prosrc, and the SQL-standard body when there is one.
const SRC = `p.prosrc || coalesce(E'\\n' || pg_get_function_sqlbody(p.oid), '')`;
// The body hash. Run it as SQL to compute a new pin: select <BODY_SHA256> from pg_proc p where p.oid = '<fn>'::regprocedure.
const BODY_SHA256 = `encode(sha256(convert_to(coalesce('begin atomic' || E'\\n' || pg_get_function_sqlbody(p.oid),
  replace(replace(p.prosrc, E'\\r\\n', E'\\n'), E'\\r', E'\\n')), 'UTF8')), 'hex')`;
const SEARCH_PATH = 'search_path=pg_catalog, public, pg_temp';

// reaches: true means anon or authenticated can execute it and its body names deletion_requests (check 3).
const PINS = [
  { fn: 'public.require_user()', reaches: false,
    why: 'returns auth.uid() for a signed-in, non-anonymous session; every call below takes the account from it',
    body: 'f9517895f8474e3457f88940b61f8bdcaa4fbf166ce5c03a8211d0963cf74662', arguments: '', result: 'uuid',
    language: 'plpgsql', security: 'invoker', strict: false, volatility: 'volatile', config: SEARCH_PATH, owner: 'postgres' },
  { fn: 'public.request_account_deletion(p_source text, p_had_active_subscription boolean)', reaches: true,
    why: 'opens the caller\'s own account deletion; profile_id from require_user()',
    body: 'c8a79d649ce17242eec86ae264e238a16f28f8d2f0da41dca40433bda7c481de',
    arguments: 'p_source text, p_had_active_subscription boolean DEFAULT NULL::boolean',
    result: 'TABLE(request_id uuid, scheduled_for timestamp with time zone)',
    language: 'plpgsql', security: 'definer', strict: false, volatility: 'volatile', config: SEARCH_PATH, owner: 'postgres' },
  { fn: 'public.cancel_account_deletion()', reaches: true,
    why: 'cancels the caller\'s own open account deletion; profile_id from require_user()',
    body: 'dfd840e7402f37d0bc162d62b587f3be96eb95df64f959ceefef91f040487fc8', arguments: '', result: 'boolean',
    language: 'plpgsql', security: 'definer', strict: false, volatility: 'volatile', config: SEARCH_PATH, owner: 'postgres' },
  { fn: 'public.request_book_deletion(p_child uuid, p_source text)', reaches: true,
    why: 'a book deletion request for a book the caller is a parent of; profile_id from require_user()',
    body: 'a503dd33c003d8ed7fa7342e7d299b527a6efdc33599dac39603d83328a0ae54', arguments: 'p_child uuid, p_source text',
    result: 'text', language: 'plpgsql', security: 'definer', strict: false, volatility: 'volatile', config: SEARCH_PATH,
    owner: 'postgres' },
  { fn: 'public.cancel_book_deletion(p_child uuid)', reaches: true,
    why: 'restores a book the caller is a parent of; refuses a request of kind account',
    body: '556fbaa18ea6626c3ae174fed69f4a066ac9cae3c9bd7355d04a98a27fb0d161', arguments: 'p_child uuid', result: 'boolean',
    language: 'plpgsql', security: 'definer', strict: false, volatility: 'volatile', config: SEARCH_PATH, owner: 'postgres' },
];
const FIELDS = ['body', 'arguments', 'result', 'language', 'security', 'strict', 'volatility', 'config', 'owner'];
const NAMES = [...new Set(PINS.map((p) => p.fn.slice(p.fn.indexOf('.') + 1, p.fn.indexOf('('))))];

// Check 5: the functions in schema auth, which in this harness is the stub harness.mjs makes before any migration.
// acl is pinned here too (empty is Postgres's default: EXECUTE for PUBLIC), so a migration's grant or revoke shows.
const AUTH_PINS = [
  { fn: 'auth.uid()', body: 'db2832cf51e717dde98b3b979b1465df5f81019d9800623e289b3224d0f54d57', arguments: '', result: 'uuid',
    language: 'sql', security: 'invoker', strict: false, volatility: 'stable', config: '', owner: 'postgres', acl: '' },
];
const AUTH_FIELDS = [...FIELDS, 'acl'];

// Check 6: the INSERT, UPDATE, DELETE and TRUNCATE privileges anon, authenticated and PUBLIC hold on deletion_requests,
// as "<role> <privilege>" or "<role> <privilege> (<column>)". None, in both grant modes: every write goes through the
// pinned functions.
const DELETION_REQUESTS_WRITE_GRANTS = [];

// Check 4: functions anon or authenticated can execute that may name an editable claim, each with its reason. None.
const READS_EDITABLE_CLAIM = [];

// Claims the person can edit, by name. act_as is the route H5 name, wherever in the JWT it sits.
const EDITABLE_CLAIM = /user_metadata|raw_user_meta_data|\bact_as\b/i;
// What a policy or view expression reads that the rule forbids (check 7): an editable claim by name, or any JWT claim
// other than sub. The text is pg_get_expr or pg_get_viewdef output; casts, spaces and parentheses are dropped first so
// every spelling of a sub read (auth.uid()'s own, auth.jwt() ->> 'sub', the claims JSON ->> 'sub') reads the same.
const claimReads = (text) => {
  const out = [];
  const name = text.match(EDITABLE_CLAIM);
  if (name) out.push(`names ${name[0]}`);
  const rest = text.toLowerCase().replace(/::(?:text|jsonb|json)\b/g, '').replace(/[\s()]/g, '')
    .replace(/auth\.jwt->>?'sub'/g, '')
    .replace(/current_setting'request\.jwt\.claims'(?:,(?:true|false))?->>?'sub'/g, '')
    .replace(/current_setting'request\.jwt\.claim\.sub'(?:,(?:true|false))?/g, '');
  const claim = rest.match(/auth\.jwt|request\.jwt\.claims|request\.jwt\.claim\.[a-z_]+/);
  if (claim) out.push(`reads a JWT claim other than sub (${claim[0]})`);
  return out;
};

const SELECT = `
  select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as fn,
         ${BODY_SHA256} as body, pg_get_function_arguments(p.oid) as arguments, pg_get_function_result(p.oid) as result,
         l.lanname as language, case when p.prosecdef then 'definer' else 'invoker' end as security, p.proisstrict as strict,
         case p.provolatile when 'i' then 'immutable' when 's' then 'stable' else 'volatile' end as volatility,
         coalesce(array_to_string(p.proconfig, '; '), '') as config, pg_get_userbyid(p.proowner) as owner,
         coalesce(p.proacl::text, '') as acl, ${SRC} as src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang`;
const USER_SCHEMAS = `n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_toast'`;

// Everything the checks read, in one pass, so a plant and the real run read the same things.
const readAll = async () => ({
  // 1, 2, 4. Every function named like a pinned one, in any schema, pg_catalog and temp schemas included.
  named: (await sys(`${SELECT} where lower(p.proname) = any($1::text[]) order by 1`, [NAMES])).rows,
  // 3, 4. Every function anon or authenticated can execute whose body names deletion_requests as a whole word.
  reaching: (await sys(`${SELECT}
     where (${SRC}) ~* '\\mdeletion_requests\\M'
       and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
     order by 1`)).rows,
  // 4. Every function outside the system schemas that anon or authenticated can execute.
  executable: (await sys(`${SELECT}
     where ${USER_SCHEMAS}
       and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
     order by 1`)).rows,
  // 5. Every function in schema auth.
  auth: (await sys(`${SELECT} where n.nspname = 'auth' order by 1`)).rows,
  // 6. Write privileges on deletion_requests, at table level, then on columns where the table-level one is not held.
  writeGrants: (await sys(`
    select r || ' ' || pr as grant from unnest(array['anon', 'authenticated', 'public']) r,
           unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) pr
     where has_table_privilege(r, 'public.deletion_requests', pr)
    union all
    select r || ' ' || pr || ' (' || a.attname || ')' from unnest(array['anon', 'authenticated', 'public']) r,
           unnest(array['INSERT', 'UPDATE']) pr, pg_attribute a
     where a.attrelid = 'public.deletion_requests'::regclass and a.attnum > 0 and not a.attisdropped
       and has_column_privilege(r, 'public.deletion_requests', a.attnum, pr)
       and not has_table_privilege(r, 'public.deletion_requests', pr)
    order by 1`)).rows.map((r) => r.grant),
  rls: (await sys(`select relrowsecurity as on from pg_class where oid = 'public.deletion_requests'::regclass`)).rows[0].on,
  // 7. Every row policy, and every view and materialized view outside the system schemas (6 reads the views too).
  policies: (await sys(`
    select c.oid = 'public.deletion_requests'::regclass as on_deletion_requests,
           n.nspname || '.' || c.relname || ' policy ' || pol.polname as at,
           coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') || E'\\n' || coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') as text
      from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace
     order by 2`)).rows,
  views: (await sys(`
    select n.nspname || '.' || c.relname as at, pg_get_viewdef(c.oid) as text
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('v', 'm') and ${USER_SCHEMAS}
     order by 1`)).rows,
});

// What differs between the pins and the catalog: one line per finding, each naming what it is about (key).
const findings = (s) => {
  const out = [];
  const add = (n, key, line, field) => out.push({ check: n, key, field, line });
  const byFn = new Map(s.named.map((r) => [r.fn, r]));
  for (const r of s.named) {
    if (!PINS.some((p) => p.fn === r.fn)) {
      add(1, r.fn, `${r.fn}: not in the pin (a new overload, or a copy in another schema); its values now: ${
        JSON.stringify(Object.fromEntries(FIELDS.map((f) => [f, r[f]])))}`);
    }
  }
  for (const p of PINS) {
    const r = byFn.get(p.fn);
    if (!r) { add(1, p.fn, `${p.fn}: pinned but not found`); continue; }
    for (const f of FIELDS) {
      if (r[f] !== p[f]) {
        add(2, p.fn, f === 'body' ? `${p.fn}: body sha256 changed, pinned ${p.body}, now ${r.body}`
          : `${p.fn}: ${f} changed, pinned ${JSON.stringify(p[f])}, now ${JSON.stringify(r[f])}`, f);
      }
    }
    const hit = [r.src, r.arguments, r.config].join('\n').match(EDITABLE_CLAIM);
    if (hit) add(4, p.fn, `${p.fn}: names ${hit[0]}, a claim the person can edit`);
  }
  const pinnedReaching = PINS.filter((p) => p.reaches).map((p) => p.fn);
  for (const w of s.reaching) {
    if (!pinnedReaching.includes(w.fn)) {
      add(3, w.fn, `${w.fn}: anon or authenticated can execute it and its body names deletion_requests (to read or write it), but it is not pinned`);
    }
  }
  const reachingFns = new Set(s.reaching.map((w) => w.fn));
  for (const w of [...s.reaching, ...s.executable.filter((e) => !reachingFns.has(e.fn))]) {
    if (PINS.some((p) => p.fn === w.fn)) continue;
    if (!reachingFns.has(w.fn) && READS_EDITABLE_CLAIM.some((r) => r.fn === w.fn)) continue;
    const hit = [w.src, w.arguments, w.config].join('\n').match(EDITABLE_CLAIM);
    if (hit) add(4, w.fn, `${w.fn}: anon or authenticated can execute it and it names ${hit[0]}, a claim the person can edit`);
  }
  for (const fn of pinnedReaching) {
    if (!s.reaching.some((w) => w.fn === fn)) {
      add(3, fn, `${fn}: pinned as reachable by the app and naming deletion_requests, but no longer is (a grant was revoked or the body stopped naming deletion_requests)`);
    }
  }
  const byAuth = new Map(s.auth.map((r) => [r.fn, r]));
  for (const r of s.auth) {
    if (!AUTH_PINS.some((p) => p.fn === r.fn)) {
      add(5, r.fn, `${r.fn}: a function in schema auth that is not the harness's stub (a migration created it or moved it there)`);
    }
  }
  for (const p of AUTH_PINS) {
    const r = byAuth.get(p.fn);
    if (!r) { add(5, p.fn, `${p.fn}: the harness's stub is gone (a migration dropped or renamed it)`); continue; }
    for (const f of AUTH_FIELDS) {
      if (r[f] !== p[f]) add(5, p.fn, `${p.fn}: ${f} changed, pinned ${JSON.stringify(p[f])}, now ${JSON.stringify(r[f])}`, f);
    }
  }
  for (const g of s.writeGrants) {
    if (!DELETION_REQUESTS_WRITE_GRANTS.includes(g)) add(6, 'grant', `deletion_requests: ${g} is held, and is not in the pin`);
  }
  for (const g of DELETION_REQUESTS_WRITE_GRANTS) {
    if (!s.writeGrants.includes(g)) add(6, 'grant', `deletion_requests: pinned ${g} is no longer held`);
  }
  if (s.rls !== true) add(6, 'rls', 'deletion_requests: row level security is off');
  for (const v of s.views) {
    if (/\bdeletion_requests\b/i.test(v.text)) add(6, v.at, `${v.at}: a view that reads deletion_requests`);
  }
  for (const pol of s.policies) {
    for (const why of claimReads(pol.text)) add(7, pol.at, `${pol.at}: ${why}`, pol.on_deletion_requests ? 'deletion_requests' : undefined);
  }
  for (const v of s.views) {
    for (const why of claimReads(v.text)) add(7, v.at, `view ${v.at}: ${why}`);
  }
  return out;
};

// Check 5, migration text: a statement that creates, alters, drops, moves into auth or grants on a function in
// schema auth. Comments are dropped first, so a migration that only mentions such a statement passes.
const stripComments = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
const AUTH = String.raw`"?auth"?\s*\.`;
const ROUTINE = String.raw`(?:function|procedure|routine|aggregate)`;
const AUTH_STATEMENTS = [
  new RegExp(String.raw`\b(?:create(?:\s+or\s+replace)?|alter)\s+${ROUTINE}\s+${AUTH}`, 'i'),
  // drop takes a list: drop function [if exists] public.f(int, text), auth.g()
  new RegExp(String.raw`\bdrop\s+${ROUTINE}\s+(?:if\s+exists\s+)?(?:[^;]*?,\s*)?${AUTH}`, 'i'),
  new RegExp(String.raw`\balter\s+${ROUTINE}\s[^;]*?\bset\s+schema\s+"?auth"?\s*(?:;|$)`, 'i'),
  new RegExp(String.raw`\b(?:grant|revoke)\s[^;]*?\bon\s+${ROUTINE}s?\s+(?:[^;]*?,\s*)?${AUTH}`, 'i'),
  new RegExp(String.raw`\b(?:grant|revoke)\s[^;]*?\bon\s+all\s+(?:functions|procedures|routines)\s+in\s+schema\s+(?:[^;]*?,\s*)?"?auth"?\b`, 'i'),
  new RegExp(String.raw`\balter\s+default\s+privileges\s[^;]*?\bin\s+schema\s+(?:[^;]*?,\s*)?"?auth"?\b[^;]*?\b(?:functions|routines)\b`, 'i'),
];
const changesAuthFunction = (sql) => {
  const text = stripComments(sql);
  return AUTH_STATEMENTS.some((re) => re.test(text));
};

// 0. Planted changes, made and rolled back, show each check is live.
// H5 is built from require_user()'s own definition, so the planted body differs from the real one only where the
// account is read.
const H5 = `(nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'user_metadata' ->> 'act_as')::uuid`;
// Supabase's auth.jwt(), for the plants that read it.
const AUTH_JWT = `create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb $$;`;
const PLANTS = [
  { name: 'H5: require_user() returns user_metadata.act_as from the JWT',
    expect: [[2, 'public.require_user()', 'body'], [4, 'public.require_user()']],
    sql: async () => {
      const def = (await sys(`select pg_get_functiondef('public.require_user()'::regprocedure) as d`)).rows[0].d;
      if (!def.includes('auth.uid()')) throw new Error('require_user() no longer reads auth.uid() (see check 2); rewrite the H5 plant');
      return def.replace('auth.uid()', H5);
    } },
  { name: 'H5 with a SQL-standard body: require_user() as begin atomic, reading user_metadata.act_as',
    expect: [[2, 'public.require_user()', 'body'], [4, 'public.require_user()']],
    sql: async () => `create or replace function public.require_user() returns uuid language sql security invoker
      set search_path = pg_catalog, public, pg_temp begin atomic select ${H5}; end;` },
  { name: 'a require_user() in another schema', expect: [[1, 'bl2396_plant.require_user()']],
    sql: async () => `create schema bl2396_plant;
      create function bl2396_plant.require_user() returns uuid language sql as $$ select null::uuid $$;` },
  { name: 'search_path changed on cancel_book_deletion', expect: [[2, 'public.cancel_book_deletion(p_child uuid)', 'config']],
    sql: async () => `alter function public.cancel_book_deletion(uuid) set search_path = public, pg_temp;` },
  { name: 'cancel_account_deletion made SECURITY INVOKER', expect: [[2, 'public.cancel_account_deletion()', 'security']],
    sql: async () => `alter function public.cancel_account_deletion() security invoker;` },
  { name: 'a new function authenticated can execute that writes deletion_requests', expect: [[3, 'public.bl2396_plant_writer(p uuid)']],
    sql: async () => `create function public.bl2396_plant_writer(p uuid) returns void language sql security definer
      set search_path = pg_catalog, public, pg_temp as $$ update deletion_requests set status = 'cancelled' where id = p $$;
      grant execute on function public.bl2396_plant_writer(uuid) to authenticated;` },
  { name: 'a begin atomic writer granted to authenticated that cancels the request of user_metadata.act_as (B1)',
    expect: [[3, 'public.bl2396_plant_atomic()'], [4, 'public.bl2396_plant_atomic()']],
    sql: async () => `create function public.bl2396_plant_atomic() returns void language sql security definer
      set search_path = pg_catalog, public, pg_temp begin atomic
        update public.deletion_requests set status = 'cancelled', cancelled_at = now() where profile_id = ${H5};
      end;
      grant execute on function public.bl2396_plant_atomic() to authenticated;` },
  { name: 'W2: a wrapper authenticated can execute that sets claim.sub from user_metadata.act_as, then cancels',
    expect: [[4, 'public.bl2396_plant_act_as()']],
    sql: async () => `create function public.bl2396_plant_act_as() returns boolean language plpgsql security invoker
      set search_path = pg_catalog, public, pg_temp as $$ begin
        perform set_config('request.jwt.claim.sub', ${H5}::text, true);
        return public.cancel_account_deletion();
      end $$;
      grant execute on function public.bl2396_plant_act_as() to authenticated;` },
  { name: 'auth.uid() dropped', expect: [[5, 'auth.uid()']],
    sql: async () => `drop function auth.uid() cascade;` },
  { name: 'auth.uid() replaced to read user_metadata.act_as', expect: [[5, 'auth.uid()', 'body']],
    sql: async () => `create or replace function auth.uid() returns uuid language sql stable as $$ select ${H5} $$;` },
  { name: 'a function moved into schema auth', expect: [[5, 'auth.bl2396_plant()']],
    sql: async () => `create function public.bl2396_plant() returns uuid language sql as $$ select null::uuid $$;
      alter function public.bl2396_plant() set schema auth;` },
  { name: 'G1: column UPDATE granted to authenticated on deletion_requests, with an update policy on user_metadata.act_as',
    expect: [[6, 'grant'], [7, 'public.deletion_requests policy bl2396_plant_cancel']],
    sql: async () => `grant update (status, cancelled_at) on public.deletion_requests to authenticated;
      create policy bl2396_plant_cancel on public.deletion_requests for update to authenticated
        using (profile_id = ${H5}) with check (profile_id = ${H5});` },
  { name: 'DELETE on deletion_requests granted to PUBLIC', expect: [[6, 'grant']],
    sql: async () => `grant delete on public.deletion_requests to public;` },
  { name: 'row level security turned off on deletion_requests', expect: [[6, 'rls']],
    sql: async () => `alter table public.deletion_requests disable row level security;` },
  { name: 'a view over deletion_requests', expect: [[6, 'public.bl2396_plant_view']],
    sql: async () => `create view public.bl2396_plant_view as select id, profile_id, status from public.deletion_requests;` },
  // The harness has no auth.jwt(); the next two plants make Supabase's, so check 5 also fires on them.
  { name: 'P1: a select policy on deletion_requests reading act_as from the JWT',
    expect: [[7, 'public.deletion_requests policy bl2396_plant_read']],
    sql: async () => `${AUTH_JWT}
      create policy bl2396_plant_read on public.deletion_requests for select to authenticated
      using (profile_id = (auth.jwt() ->> 'act_as')::uuid);` },
  { name: 'a policy reading sub three ways (auth.jwt(), the claims JSON, claim.sub)',
    expect: [], clean: [[7, 'public.deletion_requests policy bl2396_plant_sub']],
    sql: async () => `${AUTH_JWT}
      create policy bl2396_plant_sub on public.deletion_requests for select to authenticated
      using (profile_id = (auth.jwt() ->> 'sub')::uuid
        and profile_id = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')::uuid
        and profile_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);` },
  { name: 'a policy on another table reading a JWT claim other than sub', expect: [[7, 'public.children policy bl2396_plant_email']],
    sql: async () => `create policy bl2396_plant_email on public.children for select to authenticated
      using (current_setting('request.jwt.claim.email', true) is not null);` },
  { name: 'a view reading user_metadata from the JWT', expect: [[7, 'public.bl2396_plant_claims']],
    sql: async () => `create view public.bl2396_plant_claims as
      select current_setting('request.jwt.claims', true)::jsonb -> 'user_metadata' as m;` },
];
// A plant that cannot be made (the catalog it builds on has changed) fails its own check and the run goes on, so the
// real checks below still say what changed.
for (const plant of PLANTS) {
  const what = `planted, rolled back: ${plant.name} ${plant.clean ? '(control, not a finding)' : 'is found'}`;
  let got;
  try {
    const sql = await plant.sql();
    await db.exec('begin');
    try {
      await db.exec(sql);
      got = findings(await readAll());
    } finally {
      await db.exec('rollback');
    }
  } catch (e) {
    check(`${what} (the plant could not be made: ${e.message})`, false);
    continue;
  }
  const found = plant.expect.every(([n, key, field]) => got.some((g) => g.check === n && g.key === key && (!field || g.field === field)))
    && (plant.clean || []).every(([n, key]) => !got.some((g) => g.check === n && g.key === key));
  check(`${what} (${got.map((g) => g.line).join(' | ') || 'nothing found'})`, found);
}
// The migration scan, fed text: each statement is found, and comments and a grant on a public function are not.
const TEXT_PLANTS = [
  ['drop function if exists auth.jwt();', true],
  ['DROP FUNCTION IF EXISTS public.f(int, text), "auth" . role() CASCADE;', true],
  ['alter function public.f() set schema auth;', true],
  ['revoke execute on function auth.uid() from anon;', true],
  ['create or replace function auth.email() returns text language sql as $$ select null $$;', true],
  ['-- create or replace function auth.uid()\n/* drop function if exists auth.uid();\n */ select 1;', false],
  ['grant execute on function public.f(uuid) to authenticated, anon;', false],
];
for (const [text, want] of TEXT_PLANTS) {
  check(`planted text: the migration scan ${want ? 'finds' : 'passes'} ${JSON.stringify(text)}`, changesAuthFunction(text) === want);
}

// 1 to 7. The real catalog and migrations.
const state = await readAll();
const all = findings(state);
const lines = (n) => all.filter((f) => f.check === n);
const explain = (n) => {
  for (const f of lines(n)) console.log(`      ${f.line}`);
  if (lines(n).length) {
    console.log('      Updating a pin is a deliberate security review step (CR-70 security lens): change this file in'
      + ' the same PR as the change, say so in the PR body, and the security-lens review reads the two together.');
  }
};

explain(1);
check(`1. every function named ${NAMES.join(', ')}, in any schema, is pinned, and every pin exists (${state.named.length} found)`,
  state.named.length === PINS.length && lines(1).length === 0);
explain(2);
for (const p of PINS) {
  check(`2. ${p.fn}: body sha256 and ${FIELDS.slice(1).join(', ')} equal the pin (${p.why})`,
    !all.some((f) => f.check === 2 && f.key === p.fn));
}
explain(3);
check(`3. the functions anon or authenticated can execute whose body names deletion_requests are exactly the pinned ones (${
  state.reaching.map((w) => w.fn).join('; ')})`,
  state.reaching.length === PINS.filter((p) => p.reaches).length && lines(3).length === 0);
explain(4);
check(`4. no pinned body, argument default or SET clause, and no function anon or authenticated can execute, names user_metadata, raw_user_meta_data or act_as (${
  state.executable.length} executable functions read)`, lines(4).length === 0);
explain(5);
check(`5. the functions in schema auth are exactly the harness's stub, unchanged (${state.auth.map((r) => r.fn).join('; ')})`,
  lines(5).length === 0);
const authChangers = files.filter((f) => changesAuthFunction(readFileSync(f, 'utf8'))).map((f) => basename(f));
for (const f of authChangers) console.log(`      ${f} creates, alters, drops, moves into auth or grants on a function in schema auth`);
check(`5. no migration creates, alters, drops, moves into auth or grants on a function in schema auth, comments skipped (${files.length} files read)`,
  files.length > 0 && authChangers.length === 0);
explain(6);
check(`6. anon, authenticated and PUBLIC hold no INSERT, UPDATE, DELETE or TRUNCATE on deletion_requests or its columns, row level security is on, and no view reads it (${
  state.writeGrants.length} write privileges held)`, lines(6).length === 0);
explain(7);
const onDeletionRequests = state.policies.filter((p) => p.on_deletion_requests).length;
check(`7. no policy on deletion_requests names user_metadata, raw_user_meta_data or act_as, or reads a JWT claim other than sub (${onDeletionRequests} policies read)`,
  onDeletionRequests > 0 && !all.some((f) => f.check === 7 && f.field === 'deletion_requests'));
check(`7. no other policy and no view, in any schema, does either (${state.policies.length - onDeletionRequests} policies and ${state.views.length} views read)`,
  !all.some((f) => f.check === 7 && f.field !== 'deletion_requests'));

done();
