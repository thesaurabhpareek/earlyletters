// BL-551 (CR-40, DATA-REQ-027): public.ops_open_account_deletion(p_profile, p_reason, p_ticket, p_skip_grace)
// (20261204100000_ops_open_account_deletion.sql). Support opens an account deletion for another person.
// Every case below fails on the schema before that file: the function does not exist (42883), and
// request_account_deletion refuses source 'support' and works only for the signed-in person.
// Fictional family "Asha" only (CLAUDE.md). Run: npm run test:db -- ops_open_account_deletion
import { createDb, users } from './harness.mjs';

const { check, as, asAnon, sys, codeOf, done, publishPolicies, consent, newChild, join } = await createDb(process.argv.slice(2));
const { A, B, C, N, S, U } = users;
await sys(`insert into auth.users values ('${A}'),('${B}'),('${C}'),('${N}'),('${S}'),('${U}')`);
await publishPolicies();
for (const u of [A, B, C, N, S]) await consent(u);

const FN = 'public.ops_open_account_deletion(uuid,text,text,boolean)';
const open = async (p, reason = 'account_holder_email', ticket = 'DREQ-20261204-1', skip = false) =>
  (await sys(`select * from public.ops_open_account_deletion($1, $2, $3, $4)`, [p, reason, ticket, skip])).rows[0];
const one = async (sql, params = []) => (await sys(sql, params)).rows[0];
const n = async (sql, params = []) => (await one(sql, params)).n;

const SHARED = await newChild(A);              // A and B are both parents
await join(B, 'parent', SHARED, A);
await join(C, 'contributor', SHARED, A);       // C will leave
const SOLO = await newChild(S, 'Asha', '2025-06-01'); // S is the only parent; N contributes
await join(N, 'contributor', SOLO, S);

let seq = 0;
const letter = async (author, child) => {
  const id = `0192e500-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
  await sys(`insert into entries (id, child_id, author_id, kind, occurred_on, captured_at, capture_mode, engine_version, raw_transcript, final_text, in_book)
    values ($1, $2, $3, 'letter', '2026-09-29', now(), 'spoken', 1, 'um Asha laughed', 'Asha laughed.', true)`, [id, child, author]);
  return id;
};
const tomb = async (id) => (await one(`select deleted_at, deleted_reason, raw_transcript from entries where id = $1`, [id]));
const sLetter = await letter(S, SOLO), nLetter = await letter(N, SOLO);
const aLetter = await letter(A, SHARED), bLetter = await letter(B, SHARED), cLetter = await letter(C, SHARED);

// ── Access: service role only, own grant ─────────────────────────────────
const can = await one(`select has_function_privilege('anon', '${FN}', 'execute') a, has_function_privilege('authenticated', '${FN}', 'execute') u,
  has_function_privilege('service_role', '${FN}', 'execute') s, has_function_privilege('public', '${FN}', 'execute') p`);
check('only service_role may execute ops_open_account_deletion (not anon, authenticated or PUBLIC)', !can.a && !can.u && !can.p && can.s);
const call = `select * from public.ops_open_account_deletion('${S}', 'account_holder_email', 'DREQ-20261204-9', false)`;
check('a signed-in person cannot open a deletion for themselves through it (42501)', (await codeOf(() => as(S, call))) === '42501');
check('a signed-in person cannot open a deletion for someone else (42501)', (await codeOf(() => as(C, call))) === '42501');
check('an anonymous sign-in is refused (42501)', (await codeOf(() => as(U, call, [], { anonymous: true }))) === '42501');
check('the anon role is refused (42501)', (await codeOf(() => asAnon(call))) === '42501');
const def = await one(`select p.prosecdef, array_to_string(p.proconfig, ',') cfg from pg_proc p where p.oid = '${FN}'::regprocedure`);
check('security definer with search_path = pg_catalog, public, pg_temp', def.prosecdef && def.cfg === 'search_path=pg_catalog, public, pg_temp');
check('the person-facing function still refuses source support', (await codeOf(() => as(S, `select public.request_account_deletion('support')`))) === '22023');
check('nothing was written by the refused calls', (await n(`select count(*)::int n from deletion_requests`)) === 0
  && (await n(`select count(*)::int n from ops.audit_log`)) === 0);

// ── Arguments ────────────────────────────────────────────────────────────
const bad = async (label, args, code) => check(label, (await codeOf(() => sys(`select * from public.ops_open_account_deletion($1, $2, $3, $4)`, args))) === code);
await bad('a null person is refused (22023)', [null, 'account_holder_email', 'T-1', false], '22023');
await bad('a reason outside the list is refused (22023)', [S, 'because i said so', 'T-1', false], '22023');
await bad('a null reason is refused (22023)', [S, null, 'T-1', false], '22023');
await bad('a ticket with a space or an email in it is refused (22023)', [S, 'under_13', 'asha@example.invalid', false], '22023');
await bad('a null ticket is refused (22023)', [S, 'under_13', null, false], '22023');
await bad('a null skip-grace flag is refused (22023)', [S, 'under_13', 'T-1', null], '22023');
await bad('skipping the 30-day wait is refused for an email request (22023)', [S, 'account_holder_email', 'T-1', true], '22023');
await bad('skipping the 30-day wait is refused for an under-18 closure (22023)', [S, 'under_18_closure', 'T-1', true], '22023');
const NOBODY = '88888888-8888-8888-8888-888888888888';
await bad('a person with no account is refused (P0002)', [NOBODY, 'account_holder_email', 'T-1', false], 'P0002');
await bad('an under-13 id with no account is refused too (P0002)', [NOBODY, 'under_13', 'T-1', true], 'P0002');
check('refused calls wrote no request, no step and no audit row', (await n(`select count(*)::int n from deletion_requests`)) === 0
  && (await n(`select count(*)::int n from ops.audit_log`)) === 0 && (await n(`select count(*)::int n from audit_events where actor_kind = 'support'`)) === 0);

// ── Sole parent: the request, the tombstones, the steps, the audit ───────
const r1 = await open(S);
const row1 = await one(`select kind, status, source, profile_id, had_active_subscription, extract(epoch from scheduled_for - requested_at)::int gap from deletion_requests where id = $1`, [r1.request_id]);
check('a new request is returned, not already open', r1.already_open === false && !!r1.request_id);
check('source is support, kind account, status scheduled, for that person', row1.kind === 'account' && row1.status === 'scheduled' && row1.source === 'support' && row1.profile_id === S);
check('the wait is 30 days', row1.gap === 30 * 86400);
const t = await tomb(sLetter);
check('the person\'s own letter is tombstoned as an account deletion, and its raw words are untouched',
  t.deleted_at !== null && t.deleted_reason === 'account_deletion' && t.raw_transcript === 'um Asha laughed');
check('the sole-parent book is tombstoned and tied to the request',
  (await one(`select deleted_at is not null d, deletion_request_id r from children where id = $1`, [SOLO])).r === r1.request_id);
check('another author\'s letter in that book is not touched by the request', (await tomb(nLetter)).deleted_at === null);
const steps = (await sys(`select step from deletion_request_steps where request_id = $1 order by step`, [r1.request_id])).rows.map((r) => r.step);
check('the same steps as request_account_deletion, plus the family notice for the book',
  JSON.stringify(steps) === JSON.stringify(['apple_token_revoke', 'auth_user', 'contributor_export_notice', 'email_provider', 'posthog',
    'powersync_verify', 'receipt_email', 'storage_objects']));
const log1 = await one(`select operator, runbook, reason_code, ticket, target_profile, detail from ops.audit_log`);
check('one ops.audit_log row: runbook deletion, reason, ticket, the person, counts only',
  log1.runbook === 'deletion' && log1.reason_code === 'account_holder_email' && log1.ticket === 'DREQ-20261204-1' && log1.target_profile === S
  && log1.detail.entries === 1 && log1.detail.books === 1 && log1.detail.repeat === false);
const ev = (await sys(`select action, actor_id, actor_kind, subject_type, subject_id, detail from audit_events where actor_kind = 'support' order by id`)).rows;
check('a support_access event and an account_deletion_requested event, both support with no actor id',
  ev.map((e) => e.action).sort().join() === 'account_deletion_requested,support_access' && ev.every((e) => e.actor_id === null && e.subject_id === r1.request_id));
check('the person sees the request in the app and the app\'s worker list picks it up',
  (await as(S, `select status, source from deletion_requests`)).rows[0].source === 'support'
  && (await one(`select public.ops_deletion_work(10) v`)).v.request_emails.some((w) => w.id === r1.request_id));
check('the family notice goes to the contributor, never to the person',
  JSON.stringify((await one(`select public.ops_deletion_contributors($1) v`, [r1.request_id])).v) === JSON.stringify([N]));

// ── Repeat call: nothing new ─────────────────────────────────────────────
const before = await one(`select deleted_at from entries where id = $1`, [sLetter]);
const r2 = await open(S, 'account_holder_email', 'DREQ-20261204-2');
check('a repeat returns the same request, marked already open, same date', r2.request_id === r1.request_id && r2.already_open === true
  && +new Date(r2.scheduled_for) === +new Date(r1.scheduled_for));
check('a repeat writes no second request or steps and does not re-tombstone',
  (await n(`select count(*)::int n from deletion_requests where profile_id = $1`, [S])) === 1
  && (await n(`select count(*)::int n from deletion_request_steps where request_id = $1`, [r1.request_id])) === 8
  && +(await one(`select deleted_at from entries where id = $1`, [sLetter])).deleted_at === +before.deleted_at);
check('a repeat is itself recorded (support access is always logged), marked repeat, without a second request event',
  (await n(`select count(*)::int n from ops.audit_log where target_profile = $1`, [S])) === 2
  && (await n(`select count(*)::int n from ops.audit_log where detail @> '{"repeat": true}'`)) === 1
  && (await n(`select count(*)::int n from audit_events where action = 'account_deletion_requested' and actor_kind = 'support'`)) === 1);
check('a repeat with skip-grace for a non-under-13 reason is still refused', (await codeOf(() => open(S, 'safety_removal', 'T-3', true))) === '22023');
check('a repeat on the person\'s own app request (source ios) returns it too',
  (await as(N, `select request_id from public.request_account_deletion('ios')`)).rows.length === 1
  && (await open(N)).already_open === true);

// ── Cancelled request does not block a new one ───────────────────────────
check('the person can still cancel a support request in the app, and the letters and book come back',
  (await as(S, `select public.cancel_account_deletion() v`)).rows[0].v === true
  && (await tomb(sLetter)).deleted_at === null && (await one(`select deleted_at from children where id = $1`, [SOLO])).deleted_at === null);
const r3 = await open(S, 'under_18_closure', 'DREQ-20261204-3');
check('after a cancel, support opens a new request (a different id)', r3.already_open === false && r3.request_id !== r1.request_id);
check('a 13 to 17 closure is a deletion row with reason under_18_closure (CR-40), not a new runbook value',
  (await one(`select runbook, reason_code from ops.audit_log where ticket = 'DREQ-20261204-3'`)).runbook === 'deletion');

// ── Co-parent: only their own letters; the shared book stays ─────────────
const rA = await open(A);
check('a co-parent\'s own letter is tombstoned', (await tomb(aLetter)).deleted_at !== null);
check('the other parent\'s letter is not touched', (await tomb(bLetter)).deleted_at === null);
check('the shared book is not tombstoned and gets no notice step',
  (await one(`select deleted_at from children where id = $1`, [SHARED])).deleted_at === null
  && (await n(`select count(*)::int n from deletion_request_steps where request_id = $1`, [rA.request_id])) === 7);
check('the other parent can still read the shared book', (await as(B, `select count(*)::int n from children where id = $1`, [SHARED])).rows[0].n === 1);

// ── Former member: their letters are theirs; no book is touched ─────────
await sys(`delete from child_members where child_id = $1 and profile_id = $2`, [SHARED, C]);
const rC = await open(C, 'under_18_closure', 'DREQ-20261204-4');
check('a former member\'s own letter is tombstoned', (await tomb(cLetter)).deleted_at !== null && rC.already_open === false);
check('the book they left is untouched', (await one(`select deleted_at from children where id = $1`, [SHARED])).deleted_at === null
  && (await tomb(bLetter)).deleted_at === null);

// ── Under 13: skip the wait ──────────────────────────────────────────────
const rB = await open(B, 'under_13', 'DREQ-20261204-5', true);
check('a fresh under-13 request is due now', new Date(rB.scheduled_for) <= new Date());
const logB = await one(`select runbook, reason_code from ops.audit_log where ticket = 'DREQ-20261204-5'`);
check('it is logged under the under_13 runbook', logB.runbook === 'under_13' && logB.reason_code === 'under_13');
// N asked for deletion in the app earlier (30 days); support brings it forward for an under-13.
const nBefore = await one(`select id, scheduled_for from deletion_requests where profile_id = $1 and kind = 'account'`, [N]);
const rN = await open(N, 'under_13', 'DREQ-20261204-6', true);
check('an under-13 whose own request is still waiting: the same request, brought forward to now',
  rN.request_id === nBefore.id && rN.already_open === true && new Date(rN.scheduled_for) <= new Date() && new Date(nBefore.scheduled_for) > new Date());
const rN2 = await open(N, 'under_13', 'DREQ-20261204-7', false);
check('a repeat without skip-grace never moves the date later', new Date(rN2.scheduled_for) <= new Date());
await sys(`select public.purge_due(now())`);
check('the purge worker hands both due requests on (executing)',
  (await n(`select count(*)::int n from deletion_requests where id in ($1, $2) and status = 'executing'`, [rB.request_id, rN.request_id])) === 2);
const rExec = await open(N, 'under_13', 'DREQ-20261204-8', true);
check('an executing request is returned as it is, never changed', rExec.already_open === true
  && (await one(`select status from deletion_requests where id = $1`, [rN.request_id])).status === 'executing');

// ── Already closed ───────────────────────────────────────────────────────
// What the worker leaves behind: a completed request, and no profile.
await sys(`insert into deletion_requests (kind, profile_id, status, source, scheduled_for, completed_at) values ('account', $1, 'completed', 'ios', now(), now())`, [NOBODY]);
const countBefore = await n(`select count(*)::int n from deletion_requests`);
check('a closed (completed) account is refused and nothing new is opened (P0002)',
  (await codeOf(() => open(NOBODY, 'account_holder_email', 'DREQ-20261204-9'))) === 'P0002'
  && (await n(`select count(*)::int n from deletion_requests`)) === countBefore);

// ── Nothing in any log or ledger row holds words, names or addresses ─────
const rows = JSON.stringify([(await sys(`select * from ops.audit_log`)).rows, (await sys(`select * from audit_events where actor_kind = 'support'`)).rows,
  (await sys(`select * from deletion_requests`)).rows, (await sys(`select * from deletion_request_steps`)).rows]);
check('no letter text, child name or address in the audit log, audit events, requests or steps', !/laughed|Asha|@/.test(rows));
const keys = new Set((await sys(`select jsonb_object_keys(detail) k from ops.audit_log union select jsonb_object_keys(detail) from audit_events where actor_kind = 'support'`)).rows.map((r) => r.k));
check('details use only the allowed keys (enums, booleans, counts)',
  [...keys].every((k) => ['action', 'repeat', 'skip_grace', 'entries', 'books', 'reason_code', 'source'].includes(k)) || console.log(`      ${[...keys]}`));

await done();
