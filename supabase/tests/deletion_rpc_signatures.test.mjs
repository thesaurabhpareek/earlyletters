// [BL-1162] The two account deletion calls a person makes, cancel_account_deletion and request_account_deletion,
// cannot be steered to another account by an overload in any schema (Review B 7415230240 on #2348, Should 1: a
// steerable cancel_account_deletion(p_profile uuid) in a second schema, granted to authenticated and on the
// search_path, passed every check that only looked at public). Both functions read the account from the caller's
// session (public.require_user()); the risk is a second function with the same name, or a wrapper, that takes an
// account id and is reachable by a signed-in person.
//   1. Catalog pin, every schema: exactly one function of each name in pg_proc (any schema, name compared in lower
//      case), and it is the public one with the signature the latest migration gives it (20261005000000:408 and :460):
//      cancel_account_deletion() and request_account_deletion(p_source text, p_had_active_subscription boolean
//      default null). No variadic argument, so nothing can be appended.
//   2. Session resolution: as the real authenticated role (no superuser, no bypassrls, RLS on deletion_requests) with
//      auth.uid() set to Mama, each name resolves through the session's own search_path to that public function,
//      with and without its argument types, and a call that adds Papa's id fails 42883, schema-qualified or not, with
//      the id typed uuid or left untyped (so an overload taking text is refused too). Papa's open request and Mama's
//      lack of one are unchanged after those calls.
//   3. No wrapper: no other SECURITY DEFINER function or procedure, in any schema, that authenticated or anon can
//      execute (directly or through PUBLIC) names either function in its body. ALLOWED_CALLERS lists any that may;
//      it is empty on develop, and each entry fails once its function is gone.
// A planted overload and wrapper, made and rolled back in one transaction before the real checks, show the catalog
// pin and the wrapper sweep each find what they look for.
// Mutants this file was written to catch, each loaded as a scratch migration after every real one (PR body): X1 a
// steerable cancel_account_deletion(p_profile uuid) in a second schema granted to authenticated and on the
// search_path (and X1b the same in a schema named authenticated, which the default "$user", public path reaches);
// S1 public.cancel_account_deletion(p_profile uuid default null) that trusts the id; X2 a public SECURITY DEFINER
// wrapper under another name that sets the caller to any profile and calls cancel_account_deletion.
// What this file does not see: a body that builds either name at run time (dynamic SQL from pieces), a SECURITY
// DEFINER trigger function (not called directly, so its EXECUTE grant does not matter), and a zero-argument function
// that reads the account from somewhere other than the session (Review B X3, request headers).
// Fictional family "Asha" only (CLAUDE.md).
import { createDb, users } from './harness.mjs';

const { db, check, as, sys, codeOf, done, publishPolicies, consent } = await createDb(process.argv.slice(2));
const { A: MAMA, S: PAPA } = users;
await sys(`insert into auth.users values ('${MAMA}'),('${PAPA}')`);
await publishPolicies();
for (const u of [MAMA, PAPA]) await consent(u);

// The signatures the latest migration on develop gives the two functions (20261005000000).
const PINS = [
  { name: 'cancel_account_deletion', identity: '', full: '', types: '', nargs: 0, defaults: 0 },
  { name: 'request_account_deletion', identity: 'p_source text, p_had_active_subscription boolean',
    full: 'p_source text, p_had_active_subscription boolean DEFAULT NULL::boolean', types: 'text, boolean', nargs: 2, defaults: 1 },
];

// SECURITY DEFINER functions that may name either deletion function in their body while authenticated or anon can
// execute them: { schema, name, args, why }. Empty on develop.
const ALLOWED_CALLERS = [];

// ── Detectors ────────────────────────────────────────────────────────────
// Every function of this name in every schema (pg_catalog and information_schema included; neither has one).
const everyFunctionNamed = async (name) => (await sys(`select n.nspname::text as schema, p.prokind::text as kind,
    p.pronargs::int as nargs, p.pronargdefaults::int as defaults, p.provariadic::int as variadic,
    pg_get_function_identity_arguments(p.oid) as identity, pg_get_function_arguments(p.oid) as full
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where lower(p.proname) = $1 order by 1, 6`, [name])).rows;

// SECURITY DEFINER functions and procedures that authenticated or anon can execute and whose body names either
// deletion function as a whole word (so cancel_account_deletion_for in a body does not count as a call of it), other
// than the two functions themselves in public. Plain bodies are in prosrc, SQL-standard bodies in prosqlbody.
const definerCallers = async () => (await sys(`select n.nspname::text as schema, p.proname::text as name,
    pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and p.prokind in ('f', 'p')
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
    and lower(coalesce(p.prosrc, '') || ' ' || coalesce(pg_get_function_sqlbody(p.oid), '')) ~ '\\m(cancel|request)_account_deletion\\M'
    and not (n.nspname = 'public' and p.proname in ('cancel_account_deletion', 'request_account_deletion'))
  order by 1, 2, 3`)).rows;
const key = (r) => `${r.schema}.${r.name}(${r.args})`;

// ── 0. The detectors find a planted overload and wrapper (rolled back) ──────
// Counted against what is there before the plant, so this check reads the detector alone and stays green when the
// real checks below find a second function.
const unplanted = (await everyFunctionNamed('cancel_account_deletion')).length;
await db.exec('begin');
try {
  await db.exec(`create schema harness_steer; grant usage on schema harness_steer to authenticated;
    create function harness_steer.cancel_account_deletion(p_profile uuid) returns boolean language sql security definer
      set search_path = pg_catalog, public, pg_temp as $$ select public.cancel_account_deletion() $$;
    create function public.harness_cancel_for(p_profile uuid) returns boolean language plpgsql security definer
      set search_path = pg_catalog, public, pg_temp as $$ begin return public.cancel_account_deletion(); end $$;
    create function public.harness_cancel_atomic(p_profile uuid) returns boolean language sql security definer
      set search_path = pg_catalog, public, pg_temp begin atomic select public.cancel_account_deletion(); end;
    grant execute on function harness_steer.cancel_account_deletion(uuid), public.harness_cancel_for(uuid),
      public.harness_cancel_atomic(uuid) to authenticated;`);
  const planted = await everyFunctionNamed('cancel_account_deletion');
  check('detector: a planted cancel_account_deletion(uuid) in a second schema is counted beside the public one',
    planted.length === unplanted + 1 && planted.some((r) => r.schema === 'harness_steer' && r.identity === 'p_profile uuid'));
  const callers = (await definerCallers()).map(key);
  check('detector: a planted SECURITY DEFINER wrapper is found, with a plpgsql body and with a SQL-standard body',
    callers.includes('public.harness_cancel_for(p_profile uuid)') && callers.includes('public.harness_cancel_atomic(p_profile uuid)'));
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

// ── 3. No SECURITY DEFINER wrapper a signed-in or anonymous caller can run ──────
const callers = (await definerCallers()).map(key);
const allowed = new Set(ALLOWED_CALLERS.map(key));
const unlisted = callers.filter((k) => !allowed.has(k));
check(`[BL-1162] no SECURITY DEFINER function that authenticated or anon can execute calls cancel_account_deletion or request_account_deletion (found ${unlisted.join(', ') || 'none'})`,
  unlisted.length === 0);
const stale = [...allowed].filter((k) => !callers.includes(k));
check(`allowlist: every ALLOWED_CALLERS entry is still such a caller (stale: ${stale.join(', ') || 'none'})`, stale.length === 0);

done();
