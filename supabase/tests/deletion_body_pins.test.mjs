// [BL-2396] Pins the bodies of the functions that decide whose account a deletion call acts on, so a change to any of
// them fails this file until the pin is updated on purpose in the same PR.
//
// The rule (Karma, CTO): a claim the person can edit must never decide who a request belongs to. Supabase lets a
// signed-in person change their own user_metadata (raw_user_meta_data in auth.users), and it rides in their JWT, so
// user_metadata, and anything else in the JWT the person controls, is never read to pick the account. The account is
// the session's own user id: public.require_user() reads auth.uid(), which reads the sub claim.
//
// Why a pin (route H5, review of #2383): a support "act as" version of require_user() that returned
// user_metadata.act_as from the JWT would let one account cancel another's deletion request, because a person can
// write any id there. deletion_rpc_signatures.test.mjs (#2383) pins the signatures and sweeps for callers, wrappers
// and writers, and names "a change to require_user()'s body" as something it does not see. This file closes that:
// any change to these bodies, or to how they run, fails here.
//
// Whose job the pin is: every PR that changes one of these bodies, or one of the pinned attributes, updates the pin in
// this file in the same PR, and says so in its body. That PR touches supabase/**, so one of its two counted reviews is
// through the security lens (CR-70, as CR-73 words it); that reviewer reads the body change and the pin update
// together. Updating a pin is that deliberate review step, never a way to make the suite green.
//
// What is pinned, by schema-qualified signature, and why:
//   public.require_user()                            who the caller is; every call below takes the account from it
//   public.request_account_deletion(text, boolean)   the two account deletion calls a person makes
//   public.cancel_account_deletion()
//   public.request_book_deletion(uuid, text)         the other deletion_requests writers authenticated can execute
//   public.cancel_book_deletion(uuid)                (read from the grants: anon can execute none of the four)
// auth.uid() is not pinned: no migration in this repo defines it (check 5). It is Supabase's own (in this harness, the
// stub harness.mjs makes), so its body is not this repo's to pin.
//
// For each one, the file pins:
//   body        sha256 of prosrc, the body text exactly as the migration wrote it, with \r\n and \r read as \n. Core
//               sha256() (Postgres 11 and later), so no extension is needed. Recompute it with BODY_SHA256 below.
//   arguments   pg_get_function_arguments: names, types and defaults
//   result      pg_get_function_result
//   language, security (definer or invoker), strict, volatility, config (proconfig, which holds search_path), owner
// The whole pg_get_functiondef text is not hashed: it is rendered by the server, so its layout can change with the
// Postgres version and not with the body, and it repeats what the attributes above pin one by one; pinning them one
// by one also makes a failure say what changed.
//
// Checks:
//   0. Planted changes, each made and rolled back in one transaction, show checks 1 to 4 find what they look for: H5
//      (require_user returns user_metadata.act_as), a require_user() in another schema, a changed search_path,
//      SECURITY INVOKER on a definer, and a new deletion_requests writer granted to authenticated.
//   1. Every overload: every function in pg_proc, in any schema, whose name in lower case is one of the five is in the
//      pin, and every pinned function exists. A new overload or a copy in another schema fails by name.
//   2. Every pinned function's body hash and attributes equal the pin. A failure names the function, the field, the
//      pinned value and the new one.
//   3. The deletion_requests writers the app can reach are exactly the pinned ones: every function in any schema that
//      anon or authenticated can execute (directly or through PUBLIC) and whose body names deletion_requests is
//      pinned as a writer. A new one, or a new grant on an old one, fails until it is read and pinned.
//   4. No pinned body, argument default or SET clause names user_metadata or raw_user_meta_data, and no app-reachable
//      deletion_requests writer does. A spelling built at run time gets past this check, never past check 2.
//   5. No migration creates, alters or drops a function in schema auth.
// What this file does not see: a change to a function a pinned body calls (public.is_anonymous(), public.audit()),
// which can refuse a call but not pick another account; auth.uid() itself (above); a caller, wrapper or writer that
// reaches deletion_requests by a name built at run time or under another name (deletion_rpc_signatures.test.mjs
// sweeps for those); and a look-alike name that is not one of the five in lower case.
// Open PRs that change a pin when they land: #2268 (cancel_account_deletion) and #2406 (request_account_deletion).
// Whichever of each pair lands later updates the pin in the same PR.
// Fictional family "Asha" only (CLAUDE.md); this file makes no rows.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createDb } from './harness.mjs';

const { db, check, sys, done, files } = await createDb(process.argv.slice(2));

// The body hash. Run it as SQL to compute a new pin: select <BODY_SHA256> from pg_proc p where p.oid = '<fn>'::regprocedure.
const BODY_SHA256 = `encode(sha256(convert_to(replace(replace(p.prosrc, E'\\r\\n', E'\\n'), E'\\r', E'\\n'), 'UTF8')), 'hex')`;
const SEARCH_PATH = 'search_path=pg_catalog, public, pg_temp';

// writer: true means a deletion_requests writer anon or authenticated can execute (check 3).
const PINS = [
  { fn: 'public.require_user()', writer: false,
    why: 'returns auth.uid() for a signed-in, non-anonymous session; every call below takes the account from it',
    body: 'f9517895f8474e3457f88940b61f8bdcaa4fbf166ce5c03a8211d0963cf74662', arguments: '', result: 'uuid',
    language: 'plpgsql', security: 'invoker', strict: false, volatility: 'volatile', config: SEARCH_PATH, owner: 'postgres' },
  { fn: 'public.request_account_deletion(p_source text, p_had_active_subscription boolean)', writer: true,
    why: 'opens the caller\'s own account deletion; profile_id from require_user()',
    body: 'c8a79d649ce17242eec86ae264e238a16f28f8d2f0da41dca40433bda7c481de',
    arguments: 'p_source text, p_had_active_subscription boolean DEFAULT NULL::boolean',
    result: 'TABLE(request_id uuid, scheduled_for timestamp with time zone)',
    language: 'plpgsql', security: 'definer', strict: false, volatility: 'volatile', config: SEARCH_PATH, owner: 'postgres' },
  { fn: 'public.cancel_account_deletion()', writer: true,
    why: 'cancels the caller\'s own open account deletion; profile_id from require_user()',
    body: 'dfd840e7402f37d0bc162d62b587f3be96eb95df64f959ceefef91f040487fc8', arguments: '', result: 'boolean',
    language: 'plpgsql', security: 'definer', strict: false, volatility: 'volatile', config: SEARCH_PATH, owner: 'postgres' },
  { fn: 'public.request_book_deletion(p_child uuid, p_source text)', writer: true,
    why: 'a book deletion request for a book the caller is a parent of; profile_id from require_user()',
    body: 'a503dd33c003d8ed7fa7342e7d299b527a6efdc33599dac39603d83328a0ae54', arguments: 'p_child uuid, p_source text',
    result: 'text', language: 'plpgsql', security: 'definer', strict: false, volatility: 'volatile', config: SEARCH_PATH,
    owner: 'postgres' },
  { fn: 'public.cancel_book_deletion(p_child uuid)', writer: true,
    why: 'restores a book the caller is a parent of; refuses a request of kind account',
    body: '556fbaa18ea6626c3ae174fed69f4a066ac9cae3c9bd7355d04a98a27fb0d161', arguments: 'p_child uuid', result: 'boolean',
    language: 'plpgsql', security: 'definer', strict: false, volatility: 'volatile', config: SEARCH_PATH, owner: 'postgres' },
];
const FIELDS = ['body', 'arguments', 'result', 'language', 'security', 'strict', 'volatility', 'config', 'owner'];
const NAMES = [...new Set(PINS.map((p) => p.fn.slice(p.fn.indexOf('.') + 1, p.fn.indexOf('('))))];
const EDITABLE_CLAIM = /user_metadata|raw_user_meta_data/i;

const SELECT = `
  select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as fn,
         ${BODY_SHA256} as body, pg_get_function_arguments(p.oid) as arguments, pg_get_function_result(p.oid) as result,
         l.lanname as language, case when p.prosecdef then 'definer' else 'invoker' end as security, p.proisstrict as strict,
         case p.provolatile when 'i' then 'immutable' when 's' then 'stable' else 'volatile' end as volatility,
         coalesce(array_to_string(p.proconfig, '; '), '') as config, pg_get_userbyid(p.proowner) as owner, p.prosrc as src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang`;
// Every function named like a pinned one, in any schema, pg_catalog and temp schemas included.
const readNamed = async () => (await sys(`${SELECT} where lower(p.proname) = any($1::text[]) order by 1`, [NAMES])).rows;
// Every function anon or authenticated can execute whose body names deletion_requests as a whole word.
const readWriters = async () => (await sys(`${SELECT}
   where p.prosrc ~* '\\mdeletion_requests\\M'
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
   order by 1`)).rows;

// What differs between the pins and the catalog: one line per finding, each naming the function.
const findings = (named, writers) => {
  const out = [];
  const byFn = new Map(named.map((r) => [r.fn, r]));
  for (const r of named) {
    if (!PINS.some((p) => p.fn === r.fn)) {
      out.push({ check: 1, fn: r.fn, line: `${r.fn}: not in the pin (a new overload, or a copy in another schema); its values now: ${
        JSON.stringify(Object.fromEntries(FIELDS.map((f) => [f, r[f]])))}` });
    }
  }
  for (const p of PINS) {
    const r = byFn.get(p.fn);
    if (!r) { out.push({ check: 1, fn: p.fn, line: `${p.fn}: pinned but not found` }); continue; }
    for (const f of FIELDS) {
      if (r[f] !== p[f]) {
        out.push({ check: 2, fn: p.fn, field: f, line: f === 'body'
          ? `${p.fn}: body sha256 changed, pinned ${p.body}, now ${r.body}`
          : `${p.fn}: ${f} changed, pinned ${JSON.stringify(p[f])}, now ${JSON.stringify(r[f])}` });
      }
    }
    const hit = [r.src, r.arguments, r.config].join('\n').match(EDITABLE_CLAIM);
    if (hit) out.push({ check: 4, fn: p.fn, line: `${p.fn}: names ${hit[0]}, a claim the person can edit` });
  }
  const pinnedWriters = PINS.filter((p) => p.writer).map((p) => p.fn);
  for (const w of writers) {
    if (!pinnedWriters.includes(w.fn)) {
      out.push({ check: 3, fn: w.fn, line: `${w.fn}: anon or authenticated can execute it and its body names deletion_requests, but it is not pinned as a writer` });
    }
    if (EDITABLE_CLAIM.test([w.src, w.arguments, w.config].join('\n')) && !PINS.some((p) => p.fn === w.fn)) {
      out.push({ check: 4, fn: w.fn, line: `${w.fn}: names user_metadata or raw_user_meta_data` });
    }
  }
  for (const fn of pinnedWriters) {
    if (!writers.some((w) => w.fn === fn)) {
      out.push({ check: 3, fn, line: `${fn}: pinned as a writer the app can reach, but no longer one (a grant was revoked or the body stopped naming deletion_requests)` });
    }
  }
  return out;
};

// 0. Planted changes, made and rolled back, show each check is live.
// H5 is built from require_user()'s own definition, so the planted body differs from the real one only where the
// account is read.
const H5 = `(nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'user_metadata' ->> 'act_as')::uuid`;
const PLANTS = [
  { name: 'H5: require_user() returns user_metadata.act_as from the JWT', expect: [[2, 'public.require_user()', 'body'], [4, 'public.require_user()']],
    sql: async () => {
      const def = (await sys(`select pg_get_functiondef('public.require_user()'::regprocedure) as d`)).rows[0].d;
      if (!def.includes('auth.uid()')) throw new Error('require_user() no longer reads auth.uid(); rewrite the H5 plant');
      return def.replace('auth.uid()', H5);
    } },
  { name: 'a require_user() in another schema', expect: [[1, 'bl2396_plant.require_user()']],
    sql: async () => `create schema bl2396_plant;
      create function bl2396_plant.require_user() returns uuid language sql as $$ select null::uuid $$;` },
  { name: 'search_path changed on cancel_book_deletion', expect: [[2, 'public.cancel_book_deletion(p_child uuid)', 'config']],
    sql: async () => `alter function public.cancel_book_deletion(uuid) set search_path = public, pg_temp;` },
  { name: 'cancel_account_deletion made SECURITY INVOKER', expect: [[2, 'public.cancel_account_deletion()', 'security']],
    sql: async () => `alter function public.cancel_account_deletion() security invoker;` },
  { name: 'a new deletion_requests writer authenticated can execute', expect: [[3, 'public.bl2396_plant_writer(p uuid)']],
    sql: async () => `create function public.bl2396_plant_writer(p uuid) returns void language sql security definer
      set search_path = pg_catalog, public, pg_temp as $$ update deletion_requests set status = 'cancelled' where id = p $$;
      grant execute on function public.bl2396_plant_writer(uuid) to authenticated;` },
];
for (const plant of PLANTS) {
  const sql = await plant.sql();
  await db.exec('begin');
  let got;
  try {
    await db.exec(sql);
    got = findings(await readNamed(), await readWriters());
  } finally {
    await db.exec('rollback');
  }
  const found = plant.expect.every(([n, fn, field]) => got.some((g) => g.check === n && g.fn === fn && (!field || g.field === field)));
  check(`planted, rolled back: ${plant.name} is found (${got.map((g) => g.line).join(' | ') || 'nothing found'})`, found);
}

// 1 to 4. The real catalog.
const named = await readNamed();
const writers = await readWriters();
const all = findings(named, writers);
const lines = (n) => all.filter((f) => f.check === n);
const explain = (n) => {
  for (const f of lines(n)) console.log(`      ${f.line}`);
  if (lines(n).length) {
    console.log('      Updating a pin is a deliberate security review step (CR-70 security lens): change PINS in this file in'
      + ' the same PR as the function, say so in the PR body, and the security-lens review reads the change with it.');
  }
};

explain(1);
check(`1. every function named ${NAMES.join(', ')}, in any schema, is pinned, and every pin exists (${named.length} found)`,
  named.length === PINS.length && lines(1).length === 0);
explain(2);
for (const p of PINS) {
  check(`2. ${p.fn}: body sha256 and ${FIELDS.slice(1).join(', ')} equal the pin (${p.why})`,
    !all.some((f) => f.check === 2 && f.fn === p.fn));
}
explain(3);
check(`3. the deletion_requests writers anon or authenticated can execute are exactly the pinned ones (${writers.map((w) => w.fn).join('; ')})`,
  writers.length === PINS.filter((p) => p.writer).length && lines(3).length === 0);
explain(4);
check('4. no pinned body, argument default or SET clause names user_metadata or raw_user_meta_data, and no app-reachable deletion_requests writer does',
  lines(4).length === 0);
// auth.uid() stays Supabase's own only while no migration defines a function in schema auth; one that did would make
// it this repo's, and it would join the pin.
const AUTH_FUNCTION = /\b(?:create|alter|drop)\s+(?:or\s+replace\s+)?function\s+"?auth"?\s*\./i;
const authDefiners = files.filter((f) => AUTH_FUNCTION.test(readFileSync(f, 'utf8'))).map((f) => basename(f));
for (const f of authDefiners) console.log(`      ${f} creates, alters or drops a function in schema auth`);
check(`5. no migration creates, alters or drops a function in schema auth, so auth.uid() is Supabase's and not pinned here (${files.length} files read)`,
  files.length > 0 && authDefiners.length === 0);

done();
