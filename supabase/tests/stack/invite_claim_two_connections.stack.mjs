// BL-1922 (part 1 of BL-1885): invite claims from two real connections at once, on a real Postgres
// server (the local Supabase stack), not the embedded single-connection PGlite of `npm run test:db`.
// Fictional family "Asha" only (CLAUDE.md).
//
// Run (local stack, after `supabase start` and `supabase db reset --local`):
//   SUPABASE_DB_CONTAINER=supabase_db_scribe npm run test:db:stack
// or against any local Postgres that has every migration applied, through psql on this machine:
//   STACK_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:db:stack
// With neither set it prints SKIP and exits 0, except under CI=true, where it fails (a wired CI step
// must never pass by skipping). It refuses a URL whose host is not 127.0.0.1, localhost or ::1: it
// writes fixture rows, and in mutant mode it replaces a function for a moment.
//
// How two callers are made to overlap (no sleeps, no timing luck). A third connection, the holder,
// takes the lock the callers will need first (advisory subject locks for cases 1 and 3, the book row
// for case 2) inside an open transaction. Both callers start and the test waits until pg_stat_activity
// shows both waiting on a lock; then the holder commits and both go at once. Each caller is its own
// psql process, so its own backend and its own transaction (one statement, autocommit).
//   1. Same subjects, same person, same code (a double tap): both are answered accepted for the same
//      book, and there is one member row and one member_joined audit row.
//   2. Two different people, no subject in common, one single-use code: one is accepted, the other is
//      answered unusable, and only the winner is a member.
//   3. Two subject lists that overlap, in opposite orders ([x, y] and [y, x]): no 40P01 deadlock.
//
// Mutants (each replaces public.invite_redeem_by_code in the target database, runs case 3 only, and
// puts the original definition back in a finally block; exit 1 means the mutant was caught):
//   BL1922_MUTANT=input-order    locks taken in the order the caller sent them (no distinct, no order by).
//                                Caught: one caller gets 40P01 and case 3 fails.
//   BL1922_MUTANT=no-order       the row's mutant: only `order by s` removed, `select distinct` kept.
//                                Not caught, and it cannot be by this case: the planner runs that distinct
//                                as Sort + Unique (EXPLAIN on Postgres 16), so the loop still sees the
//                                subjects sorted. It is an equivalent mutant on today's plan; `order by s`
//                                stays because a hash plan would give no order the code can rely on.
// Measured on 4 Dec 2026 against a local Postgres 16 with every migration applied (PR for BL-1922).
import { spawn } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { uuid7, TEST_CONSENT_PEPPER } from '../harness.mjs';

const URL_ = process.env.STACK_DB_URL;
const CONTAINER = process.env.SUPABASE_DB_CONTAINER;
const MUTANT = process.env.BL1922_MUTANT || '';
const MUTANTS = {
  'no-order': (body) => body.replace(/(select distinct s from unnest\([^)]*\) s) order by s loop/, '$1 loop'),
  'input-order': (body) => body.replace(/select distinct s from unnest\(([^)]*)\) s order by s loop/, 'select s from unnest($1) s loop'),
};

if (!URL_ && !CONTAINER) {
  if (process.env.CI) { console.log('FAIL  neither STACK_DB_URL nor SUPABASE_DB_CONTAINER is set under CI'); process.exit(1); }
  console.log('SKIP  BL-1922 two-connection invite claims: set SUPABASE_DB_CONTAINER (local Supabase stack) or STACK_DB_URL (local Postgres); see the header');
  process.exit(0);
}
if (URL_) {
  const host = new URL(URL_).hostname.replace(/^\[|\]$/g, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) { console.log(`FAIL  STACK_DB_URL must point at a local database, not ${host}`); process.exit(1); }
}
if (MUTANT && !MUTANTS[MUTANT]) { console.log(`FAIL  unknown BL1922_MUTANT ${MUTANT}; one of ${Object.keys(MUTANTS).join(', ')}`); process.exit(1); }

const RUN = randomBytes(4).toString('hex');
const APP = `bl1922-${RUN}`;
const PSQL_FLAGS = ['-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1'];

// One psql process: its own connection. vars become psql variables, read in SQL as :'name' (quoted).
function psql(app, vars = {}) {
  const v = Object.entries(vars).flatMap(([k, val]) => ['-v', `${k}=${val}`]);
  const [cmd, args, env] = CONTAINER
    ? ['docker', ['exec', '-i', '-e', `PGAPPNAME=${app}`, CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', ...PSQL_FLAGS, ...v], process.env]
    : ['psql', [URL_, ...PSQL_FLAGS, ...v], { ...process.env, PGAPPNAME: app }];
  return spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
}
function collect(child) {
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  return new Promise((res) => child.on('close', (code) => res({ code, out: out.trim(), err: err.trim() })));
}
// Run a script to the end on a fresh connection.
async function run(sql, vars = {}, app = `${APP}-setup`) {
  const child = psql(app, vars);
  const done = collect(child);
  child.stdin.end(`\\set VERBOSITY verbose\nset statement_timeout = '30s';\n${sql}\n`);
  const r = await done;
  if (r.code !== 0) throw new Error(`psql failed (${r.code}): ${r.err}`);
  return r.out;
}
const scalar = async (sql, vars) => (await run(sql, vars)).split('\n').pop();

let failures = 0, passes = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !extra ? '' : `\n      ${extra}`}`);
  if (ok) passes++; else failures++;
};

async function waitFor(what, sql, vars, want, ms = 15000) {
  const until = Date.now() + ms;
  for (;;) {
    const got = Number(await scalar(sql, vars));
    if (got === want) return true;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what} (saw ${got}, want ${want})`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

// The holder: an open transaction that holds what `hold` takes until release() commits it.
async function holder(name, hold, vars) {
  const app = `${APP}-${name}-holder`;
  const child = psql(app, vars);
  const done = collect(child);
  child.stdin.write(`set statement_timeout = '30s';\nbegin;\n${hold}\n`);
  await waitFor(`${name} holder`, `select count(*) from pg_stat_activity where application_name = :'app' and state = 'idle in transaction'`, { app }, 1);
  return { release: async () => { child.stdin.end('commit;\n'); const r = await done; if (r.code !== 0) throw new Error(`holder ${name}: ${r.err}`); } };
}

// One caller: invite_redeem_by_code as service_role, on its own connection. Returns the answer or the SQLSTATE.
function caller(name, user, mode, hash, u, d, ip) {
  const app = `${APP}-${name}`;
  const child = psql(app, { usr: user, mode, hash, u: `{${u.join(',')}}`, d: `{${d.join(',')}}`, ip: `{${ip.join(',')}}` });
  const done = collect(child);
  child.stdin.end(`\\set VERBOSITY verbose
set statement_timeout = '30s';
select set_config('app.consent_pepper', '${TEST_CONSENT_PEPPER}', false),
       set_config('app.contributors_enabled', 'on', false) \\g /dev/null
set role service_role;
select public.invite_redeem_by_code(:'usr'::uuid, :'mode', decode(:'hash', 'hex'), :'u'::text[], :'d'::text[], :'ip'::text[]);
`);
  return {
    app,
    result: done.then((r) => {
      if (r.code === 0) return { answer: JSON.parse(r.out.split('\n').pop()) };
      return { sqlstate: (r.err.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1] || 'error', err: r.err };
    }),
  };
}
const bothWaiting = (name, a, b) => waitFor(`${name} callers to wait on a lock`,
  `select count(*) from pg_stat_activity where application_name in (:'a', :'b') and wait_event_type = 'Lock'`, { a: a.app, b: b.app }, 2);
const lockKey = (s) => `pg_advisory_xact_lock(hashtextextended('invite_redeem:' || ${s}, 0))`;
const hex = (code) => createHash('sha256').update(code, 'utf8').digest('hex');

// ── Fixtures: an inviter (parent of Asha's book) and three people who will claim, each with consent ──
const A = uuid7(), V = uuid7(), W = uuid7(), X = uuid7();
const signIn = (who) => `select set_config('request.jwt.claim.sub', :'${who}', false),
  set_config('request.jwt.claims', json_build_object('sub', :'${who}', 'role', 'authenticated')::text, false) \\g /dev/null
set role authenticated;`;
const consentAs = (who) => `${signIn(who)}
select public.record_policy_act('terms', '1.0.0', 'accept', 'signin_sheet', 'auth.sheet', '1.0.0', 'ios', 'en-US', null, null,
  '{"age_attested": true, "age_signal": "none"}'::jsonb) \\g /dev/null
select public.record_policy_act('sensitive-data', '1.0.0', 'accept', 'consent_sheet', 'consent.sensitive', '1.0.0', 'ios') \\g /dev/null
reset role;`;
async function book(code) {
  const id = uuid7();
  const token = (code + 'x'.repeat(64)).slice(0, 64);
  await run(`select set_config('app.consent_pepper', '${TEST_CONSENT_PEPPER}', false),
  set_config('app.contributors_enabled', 'on', false) \\g /dev/null
${signIn('a')}
select public.create_child(:'book'::uuid, 'Asha', '2025-04-12'::date, null::date) \\g /dev/null
select public.create_child_invite(:'inv'::uuid, :'book'::uuid, 'parent', sha256(convert_to(:'token', 'UTF8')), sha256(convert_to(:'code', 'UTF8')), null) \\g /dev/null
reset role;`, { a: A, book: id, inv: uuid7(), token, code });
  return id;
}

await run(`select set_config('app.consent_pepper', '${TEST_CONSENT_PEPPER}', false),
  set_config('app.contributors_enabled', 'on', false) \\g /dev/null
insert into auth.users (id) values (:'a'), (:'v'), (:'w'), (:'x');
insert into public.policy_versions (document, version, change_class, requires_reconsent, published_at, new_users_from,
       effective_at, content_sha256, url, summary)
select doc, '1.0.0', 'initial', false, now() - interval '2 days', now() - interval '2 days', now() - interval '2 days',
       sha256(convert_to(doc, 'UTF8')), 'https://example.invalid/' || doc || '/1.0.0', 'First version'
  from unnest(array['terms', 'sensitive-data', 'contributor-notice', 'privacy']) doc
on conflict do nothing;
${consentAs('a')}
${consentAs('v')}
${consentAs('w')}
${consentAs('x')}`, { a: A, v: V, w: W, x: X });
const members = (bk, who) => scalar(`select count(*) from child_members where child_id = :'bk' and profile_id = :'who'`, { bk, who }).then(Number);
const joinedEvents = (bk) => scalar(`select count(*) from audit_events where action = 'member_joined' and child_id = :'bk'`, { bk }).then(Number);

const fnSig = `'public.invite_redeem_by_code(uuid,text,bytea,text[],text[],text[])'::regprocedure`;
const original = MUTANT ? await run(`select pg_get_functiondef(${fnSig})`) : null;

try {
  if (!MUTANT) {
    // 1. Same subjects from both callers.
    const code1 = `ASHA${RUN.slice(0, 4).toUpperCase()}1`;
    const bk1 = await book(code1);
    const su = `u-${RUN}-1`, sd = `d-${RUN}-1`, sip = `ip-${RUN}-1`;
    const ev1 = await joinedEvents(bk1);
    const h1 = await holder('case1', `select ${lockKey(":'s'")};`, { s: [su, sd, sip].sort()[0] });
    const c1a = caller('case1-a', V, 'accept', hex(code1), [su], [sd], [sip]);
    const c1b = caller('case1-b', V, 'accept', hex(code1), [su], [sd], [sip]);
    await bothWaiting('case 1', c1a, c1b);
    check('[BL-1922] case 1: both callers were waiting on the same subject lock at the same time (two connections)', true);
    await h1.release();
    const [r1a, r1b] = await Promise.all([c1a.result, c1b.result]);
    check('[BL-1922] case 1: same person, same subjects, same code from two connections: both answered accepted for the book',
      r1a.answer?.outcome === 'accepted' && r1b.answer?.outcome === 'accepted' && r1a.answer.child_id === bk1 && r1b.answer.child_id === bk1,
      JSON.stringify([r1a, r1b]));
    check('[BL-1922] case 1: one member row for that person in that book', (await members(bk1, V)) === 1);
    check('[BL-1922] case 1: one new member_joined audit row for that book', (await joinedEvents(bk1)) === ev1 + 1);

    // 2. Two different people, no subject in common, one single-use code.
    const code2 = `ASHA${RUN.slice(0, 4).toUpperCase()}2`;
    const bk2 = await book(code2);
    const ev2 = await joinedEvents(bk2);
    const h2 = await holder('case2', `select 1 from children where id = :'bk' for update;`, { bk: bk2 });
    const c2w = caller('case2-w', W, 'accept', hex(code2), [`u-${RUN}-2w`], [`d-${RUN}-2w`], [`ip-${RUN}-2w`]);
    const c2x = caller('case2-x', X, 'accept', hex(code2), [`u-${RUN}-2x`], [`d-${RUN}-2x`], [`ip-${RUN}-2x`]);
    await bothWaiting('case 2', c2w, c2x);
    check('[BL-1922] case 2: both claims were waiting on the book row at the same time (two connections)', true);
    await h2.release();
    const [r2w, r2x] = await Promise.all([c2w.result, c2x.result]);
    const outs = [r2w.answer?.outcome, r2x.answer?.outcome].sort();
    check('[BL-1922] case 2: two people, one single-use code: one answered accepted, the other unusable',
      outs[0] === 'accepted' && outs[1] === 'unusable', JSON.stringify([r2w, r2x]));
    const winner = r2w.answer?.outcome === 'accepted' ? W : X, loser = winner === W ? X : W;
    check('[BL-1922] case 2: the accepted person is a member and the other is not',
      (await members(bk2, winner)) === 1 && (await members(bk2, loser)) === 0);
    check('[BL-1922] case 2: the invite records the accepted person, once',
      (await scalar(`select string_agg(accepted_by::text, ',') from child_invites where child_id = :'bk' and code_hash = decode(:'h', 'hex')`, { bk: bk2, h: hex(code2) })) === winner
      && (await joinedEvents(bk2)) === ev2 + 1);
  } else {
    const body = MUTANTS[MUTANT](original);
    if (body === original) throw new Error(`mutant ${MUTANT} did not change the function body`);
    await run(`${body};`);
    console.log(`MUTANT  ${MUTANT} applied; case 3 should now fail`);
  }

  // 3. Overlapping subject lists in opposite orders: [x, y] and [y, x]. The holder takes both keys, so
  // each caller blocks on the first key its own loop asks for.
  const x = `s-${RUN}-x`, y = `s-${RUN}-y`;
  const unknown = hex(`NOSUCH-${RUN}`);
  const h3 = await holder('case3', `select ${lockKey(":'x'")}, ${lockKey(":'y'")};`, { x, y });
  const c3a = caller('case3-a', V, 'peek', unknown, [x], [y], []);
  const c3b = caller('case3-b', W, 'peek', unknown, [y], [x], []);
  await bothWaiting('case 3', c3a, c3b);
  check('[BL-1922] case 3: both callers were waiting on a subject lock at the same time (two connections)', true);
  await h3.release();
  const [r3a, r3b] = await Promise.all([c3a.result, c3b.result]);
  check('[BL-1922] case 3: opposite subject orders from two connections: no 40P01 deadlock, both answered (unusable, counted)',
    r3a.answer?.outcome === 'unusable' && r3b.answer?.outcome === 'unusable', JSON.stringify([r3a.sqlstate ?? r3a.answer, r3b.sqlstate ?? r3b.answer]));
} finally {
  if (original) { await run(`${original};`); console.log(`MUTANT  ${MUTANT} removed; the original function is back`); }
}

console.log(failures ? `\n${failures} FAILED (${passes} passed)` : `\nALL PASSED (${passes} checks)`);
process.exit(failures ? 1 : 0);
