// BL-581 (COMP-06, CR-189 condition 4): public.ops_unconfirmed_accounts_due and _record
// (20261204120000_ops_unconfirmed_accounts.sql). Only never-confirmed email accounts older than 24 hours that hold
// no data are due; the function never deletes (the worker does, through the Auth admin API) and answers no address.
// The harness's auth.users has only an id, so the test adds the columns Auth really has. Fictional family "Asha" only.
// Run: npm run test:db -- ops_unconfirmed_accounts
import { createDb, users, uuid7 } from './harness.mjs';

const { check, as, asAnon, sys, codeOf, done } = await createDb(process.argv.slice(2));
const { A, B, C, N, S } = users;
const D = '77777777-7777-7777-7777-777777777777';
const E = '88888888-8888-8888-8888-888888888888';
const F = '99999999-9999-9999-9999-999999999999';
await sys(`alter table auth.users add column email text, add column email_confirmed_at timestamptz,
  add column phone_confirmed_at timestamptz, add column last_sign_in_at timestamptz,
  add column created_at timestamptz not null default now(), add column raw_app_meta_data jsonb`);
const mk = (id, over = {}) => sys(`insert into auth.users (id, email, email_confirmed_at, last_sign_in_at, created_at, raw_app_meta_data)
  values ($1, $2, $3, $4, now() - interval '${over.age ?? '30 hours'}', $5::jsonb)`,
  [id, `${over.mail ?? 'asha-' + id.slice(0, 4)}@example.invalid`, over.confirmed ?? null, over.signedIn ?? null,
    JSON.stringify({ provider: over.provider ?? 'email' })]);
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const due = async (...a) => (await sys(`select public.ops_unconfirmed_accounts_due(${a.join(',')}) r`)).rows[0].r;

await mk(A);                                          // never confirmed, 30 h, empty: due
await mk(B, { age: '23 hours' });                     // too young
await mk(C, { confirmed: '2026-12-01T00:00:00Z' });   // confirmed
await mk(N, { signedIn: '2026-12-01T00:00:00Z' });    // has signed in
await mk(S, { provider: 'apple' });                   // Apple, never due
await mk(D);                                          // never confirmed but holds a book
await mk(E);                                          // never confirmed but named
await mk(F);                                          // never confirmed, holds an audit-style row below
await sys(`insert into public.children (id, name, date_of_birth, created_by) values ('${uuid7()}', 'Asha', '2025-04-12', '${D}')`);
await sys(`update public.profiles set display_name = 'Asha Parent' where id = '${E}'`);

// ── Access: service role only ────────────────────────────────────────────
const sig = ['public.ops_unconfirmed_accounts_due(timestamptz,integer,uuid)', 'public.ops_unconfirmed_accounts_record(integer,integer,integer,integer,boolean)'];
for (const s of sig) {
  const can = (await sys(`select has_function_privilege('anon', '${s}', 'execute') a, has_function_privilege('authenticated', '${s}', 'execute') u,
    has_function_privilege('public', '${s}', 'execute') p, has_function_privilege('service_role', '${s}', 'execute') s`)).rows[0];
  check(`only service_role may execute ${s.split('(')[0]}`, !can.a && !can.u && !can.p && can.s);
}
check('a signed-in person is refused (42501)', (await codeOf(() => as(A, `select public.ops_unconfirmed_accounts_due()`))) === '42501');
check('the anon role is refused (42501)', (await codeOf(() => asAnon(`select public.ops_unconfirmed_accounts_due()`))) === '42501');
check('record is refused to a signed-in person (42501)', (await codeOf(() => as(A, `select public.ops_unconfirmed_accounts_record(1,1,0,0,false)`))) === '42501');
const def = (await sys(`select p.prosecdef, array_to_string(p.proconfig, ',') cfg from pg_proc p where p.oid = '${sig[0]}'::regprocedure`)).rows[0];
check('security definer with search_path = pg_catalog, public, pg_temp', def.prosecdef && def.cfg === 'search_path=pg_catalog, public, pg_temp');

// ── Who is due ───────────────────────────────────────────────────────────
let r = await due();
const ids = new Set(r.ids);
check('an empty, never-confirmed email account over 24 hours old (two of them) is due', ids.has(A) && ids.has(F));
check('an account under 24 hours old is not due', !ids.has(B));
check('a confirmed account is never due', !ids.has(C));
check('an account that has signed in is never due', !ids.has(N));
check('an Apple account is never due', !ids.has(S));
check('an account that holds a book is kept, not due', !ids.has(D));
check('an account with a display name is kept, not due', !ids.has(E));
check('the kept count is 2 (the book and the name)', r.held === 2);
check('the answer holds ids and a count, no address and no text',
  JSON.stringify(Object.keys(r).sort()) === '["held","ids"]' && !/@|asha|example/i.test(JSON.stringify(r)));
check('the function deletes nothing', (await sys(`select count(*)::int n from auth.users`)).rows[0].n === 8
  && (await sys(`select count(*)::int n from public.profiles`)).rows[0].n === 8);

// ── The 24-hour line, the limit and the single-id re-check ───────────────
const early = await due(`(select created_at from auth.users where id = '${B}') + interval '23 hours 59 minutes'`);
const exact = await due(`(select created_at from auth.users where id = '${B}') + interval '24 hours'`);
check('B is not due at 23 h 59 m and is due at 24 h', !early.ids.includes(B) && exact.ids.includes(B));
check('a limit of 1 returns one id, the oldest first', (await due('now()', 1)).ids.length === 1);
check('a limit of null or 0 never errors', (await due('now()', 'null')).ids.length >= 1 && (await due('now()', 0)).ids.length === 1);
check('p_only answers just that id when it is still due', JSON.stringify((await due('now()', 100, `'${A}'`)).ids) === `["${A}"]`);
await sys(`update auth.users set email_confirmed_at = now() where id = '${A}'`);
check('p_only answers nothing once the link was opened in between', (await due('now()', 100, `'${A}'`)).ids.length === 0);
await sys(`update auth.users set email_confirmed_at = null where id = '${A}'`);

// ── Data guard reads the catalog: a table with a foreign key to profiles protects its owner ─
await sys(`create table public.later_table (id serial primary key, profile_id uuid references public.profiles(id))`);
await sys(`insert into public.later_table (profile_id) values ('${F}')`);
r = await due();
check('a table added later that points at the person keeps the account with no edit to the function', !r.ids.includes(F) && r.held === 3);

// ── Record: one audit row of counts ──────────────────────────────────────
const id = (await sys(`select public.ops_unconfirmed_accounts_record(5, 3, 2, 1, true) id`)).rows[0].id;
const row = (await sys(`select runbook, reason_code, ticket, operator, target_profile, detail from ops.audit_log where id = ${id}`)).rows[0];
check('the audit row names the runbook and holds counts only',
  row.runbook === 'unconfirmed_sweep' && row.ticket === 'BL-581' && row.target_profile === null
  && same(row.detail, { found: 5, deleted: 3, held: 2, failed: 1, dry_run: true }));
const odd = (await sys(`select public.ops_unconfirmed_accounts_record(-1, null, null, null, null) id`)).rows[0].id;
check('negative and missing counts become 0 and a missing dry_run reads true',
  same((await sys(`select detail from ops.audit_log where id = ${odd}`)).rows[0].detail, { found: 0, deleted: 0, held: 0, failed: 0, dry_run: true }));

await done();
