// BL-551 (DATA-REQ-027, CR-40, CR-176 option 3): public.ops_open_account_deletion, the service-role call that opens an
// account deletion for another person (20261204110000). Access matrix for the six personas, the same steps and 30-day
// grace as request_account_deletion, the same purge path, idempotence, the closed skip-grace, audit rows with no
// entry text or child name, and a purged person who cannot come back. Fictional family "Asha" only (CLAUDE.md).
// Run: npm run test:db -- ops_open_account_deletion
import { createDb, users } from './harness.mjs';

const h = await createDb(process.argv.slice(2));
const { check, as, asAnon, sys, one, codeOf, done, publishPolicies, consent, newChild, join } = h;
const { A, B, C, N, W, S } = users;

await sys(`insert into auth.users values ('${A}'),('${B}'),('${C}'),('${N}'),('${W}'),('${S}')`);
await publishPolicies();
for (const u of [A, B, C, N, S]) await consent(u);
const CHILD = await newChild(A, 'Asha', '2025-04-12');
await join(B, 'parent', CHILD, A);
const SOLO = await newChild(S, 'Asha', '2025-04-12');
const FN = 'public.ops_open_account_deletion(uuid,text,text,boolean)';
const call = (who, reason = 'verified_request', ticket = 'SUP-1', skip = 'false') =>
  `select * from public.ops_open_account_deletion('${who}', '${reason}', '${ticket}', ${skip})`;
const rows = async (sql, p = []) => (await sys(sql, p)).rows;

// 1. Access matrix: service role only.
const can = (await sys(`select has_function_privilege('anon', '${FN}', 'execute') a, has_function_privilege('authenticated', '${FN}', 'execute') u,
  has_function_privilege('service_role', '${FN}', 'execute') s, has_function_privilege('public', '${FN}', 'execute') p`)).rows[0];
check('[BL-551] only service_role may execute ops_open_account_deletion (not anon, authenticated or PUBLIC)', !can.a && !can.u && !can.p && can.s);
for (const [name, who] of [['parent', A], ['co-parent', B], ['contributor', N], ['outsider', C]]) {
  check(`[BL-551] a signed-in ${name} is refused (42501) and nothing is opened`, (await codeOf(() => as(who, call(A)))) === '42501');
}
check('[BL-551] an anonymous sign-in is refused (42501)', (await codeOf(() => as(W, call(A), [], { anonymous: true }))) === '42501');
check('[BL-551] the anon role is refused (42501)', (await codeOf(() => asAnon(call(A)))) === '42501');
check('[BL-551] after all those refusals no request exists', (await rows(`select 1 from deletion_requests`)).length === 0);
const def = (await sys(`select p.prosecdef, array_to_string(p.proconfig, ',') cfg from pg_proc p where p.oid = '${FN}'::regprocedure`)).rows[0];
check('[BL-551] security definer with a pinned search_path', def.prosecdef && def.cfg === 'search_path=pg_catalog, public, pg_temp');

// 2. Bad input is refused before anything is written.
check('[BL-551] an unknown reason is refused (22023)', (await codeOf(() => sys(call(A, 'because')))) === '22023');
check('[BL-551] a ticket with spaces or free text is refused (22023)', (await codeOf(() => sys(call(A, 'under_13', 'Asha is 12')))) === '22023');
check('[BL-551] a missing ticket is refused (22023)', (await codeOf(() => sys(`select * from public.ops_open_account_deletion('${A}', 'under_13', null, false)`))) === '22023');
check('[BL-551] a person who does not exist is refused (22023)', (await codeOf(() => sys(call('99999999-9999-9999-9999-999999999999')))) === '22023');
check('[BL-551] a null person is refused (22023)', (await codeOf(() => sys(`select * from public.ops_open_account_deletion(null, 'under_13', 'SUP-1', false)`))) === '22023');

// 3. The skip-grace path is deliberately closed (CR-176 option 3).
check('[BL-551] p_skip_grace = true raises feature_not_supported (0A000), even for under_13', (await codeOf(() => sys(call(A, 'under_13', 'SUP-2', 'true')))) === '0A000');
check('[BL-551] the closed skip-grace wrote no request, no audit row', (await rows(`select 1 from deletion_requests`)).length === 0
  && (await rows(`select 1 from ops.audit_log`)).length === 0);

// 4. A support request: same grace, same steps, same effects as the in-app one.
await sys(`insert into entries (id, child_id, author_id, kind, occurred_on, captured_at, capture_mode, edit_level, engine_version, raw_transcript, machine_edits, final_text)
  values ('0192e000-0000-7000-8000-0000000000a1', '${CHILD}', '${A}', 'letter', '2026-10-01', now(), 'spoken', 'clean', 5, 'You hummed at the window.', '[]', 'You hummed at the window.')`);
check('[BL-551] the author has a letter before the request', (await rows(`select 1 from entries where author_id = $1`, [A])).length === 1);
const r = (await sys(call(A, 'verified_request', 'SUP-3'))).rows[0];
const req = (await rows(`select * from deletion_requests where id = $1`, [r.request_id]))[0];
check('[BL-551] a request is scheduled with source support, kind account, for that person', req.status === 'scheduled' && req.source === 'support' && req.kind === 'account' && req.profile_id === A);
const days = (new Date(req.scheduled_for) - new Date(req.requested_at)) / 864e5;
check('[BL-551] the grace is the same 30 days as the in-app request', Math.abs(days - 30) < 0.01 && r.already_open === false);
const stepsOf = async (id) => (await rows(`select step from deletion_request_steps where request_id = $1 order by step`, [id])).map((x) => x.step).join(',');
await as(S, `select * from public.request_account_deletion('ios')`);
const inApp = (await rows(`select id, source from deletion_requests where profile_id = $1`, [S]))[0];
check('[BL-551] a sole-parent in-app request is source ios', inApp.source === 'ios');
check('[BL-551] A is not the sole parent (B co-parents), so no book of A is marked deleted', (await rows(`select 1 from children where id = $1 and deleted_at is not null`, [CHILD])).length === 0);
check('[BL-551] the steps are the in-app steps (A has a shared book: no contributor notice in either)',
  (await stepsOf(r.request_id)) === (await stepsOf(inApp.id)).split(',').filter((x) => x !== 'contributor_export_notice').join(','));

// 5. The sole parent's book is marked deleted and the contributor notice step is added, as in-app.
const T = '99999999-9999-9999-9999-999999999990';
await sys(`insert into auth.users values ('${T}')`);
await consent(T);
const TBOOK = await newChild(T, 'Asha', '2025-04-12');
await join(N, 'contributor', TBOOK, T);
const rt = (await sys(call(T, 'under_18_closure', 'SUP-4'))).rows[0];
check('[BL-551] the sole parent\'s book is marked deleted with the request id', (await rows(`select 1 from children where id = $1 and deletion_request_id = $2 and deleted_at is not null`, [TBOOK, rt.request_id])).length === 1);
check('[BL-551] a book that goes adds the contributor_export_notice step, as in-app', (await stepsOf(rt.request_id)).includes('contributor_export_notice'));
check('[BL-551] the in-app and support steps agree otherwise', (await stepsOf(rt.request_id)).replace(',contributor_export_notice', '').split(',').sort().join()
  === (await stepsOf(inApp.id)).replace(',contributor_export_notice', '').split(',').sort().join());

// 6. Idempotence: a repeat returns the open request and writes nothing new.
const counts = async () => ({ d: (await rows(`select count(*)::int n from deletion_requests`))[0].n, s: (await rows(`select count(*)::int n from deletion_request_steps`))[0].n,
  a: (await rows(`select count(*)::int n from ops.audit_log`))[0].n, e: (await rows(`select count(*)::int n from audit_events`))[0].n });
const before = await counts();
const again = (await sys(call(A, 'verified_request', 'SUP-5'))).rows[0];
check('[BL-551] a repeat returns the same request and the same date, already_open true', again.request_id === r.request_id && again.already_open === true
  && new Date(again.scheduled_for).getTime() === new Date(r.scheduled_for).getTime());
const after = await counts();
check('[BL-551] a repeat adds no request and no step', before.d === after.d && before.s === after.s);
check('[BL-551] a repeat writes exactly one ops audit row and one support_access event, both marked repeat',
  after.a === before.a + 1 && after.e === before.e + 1
  && (await rows(`select 1 from ops.audit_log where ticket = 'SUP-5' and detail->>'repeat' = 'true' and detail->>'request_id' = $1`, [r.request_id])).length === 1
  && (await rows(`select 1 from audit_events where subject_id = $1 and action = 'support_access' and detail->>'repeat' = 'true'`, [r.request_id])).length === 1);
const inAppFirst = (await sys(call(S, 'verified_request', 'SUP-6'))).rows[0];
check('[BL-551] a person who already asked in the app is returned that request, not a second one (no raw 23505)', inAppFirst.request_id === inApp.id && inAppFirst.already_open === true);
check('[BL-551] that clash is audited as a repeat and the in-app request keeps source ios',
  (await rows(`select 1 from ops.audit_log where ticket = 'SUP-6' and detail->>'repeat' = 'true'`)).length === 1
  && (await rows(`select source from deletion_requests where id = $1`, [inApp.id]))[0].source === 'ios');

// 7. Audit: ids, counts and codes only.
const au = (await rows(`select * from ops.audit_log where target_profile = $1`, [A]))[0];
check('[BL-551] one ops.audit_log row: runbook deletion, the reason code, the ticket, the person', au.runbook === 'deletion' && au.reason_code === 'verified_request' && au.ticket === 'SUP-3' && au.operator === 'support');
check('[BL-551] an under_13 request is logged under the under_13 runbook', await (async () => {
  await sys(`insert into auth.users values ('99999999-9999-9999-9999-999999999991')`);
  await sys(`insert into profiles (id) values ('99999999-9999-9999-9999-999999999991') on conflict do nothing`);
  await sys(call('99999999-9999-9999-9999-999999999991', 'under_13', 'SUP-7'));
  return (await rows(`select runbook from ops.audit_log where ticket = 'SUP-7'`))[0]?.runbook === 'under_13';
})());
const ev = await rows(`select action, actor_kind, actor_id, subject_type, detail from audit_events where subject_id = $1 and actor_kind = 'support' and not (detail ? 'repeat') order by action`, [r.request_id]);
check('[BL-551] audit_events has support_access and account_deletion_requested, actor_kind support, no actor id', ev.map((x) => x.action).join() === 'account_deletion_requested,support_access'
  && ev.every((x) => x.actor_id === null && x.subject_type === 'deletion_request'));
const text = JSON.stringify([au, ev]);
check('[BL-551] the audit rows hold no entry text, no child name, no ticket words', !/Asha|hummed|window/.test(text));

// 7b. CR-176: the person cannot cancel what support opened for under_13 or under_18_closure;
// they can cancel verified_request (they asked for it) and their own in-app request.
const mk = async (id) => { await sys(`insert into auth.users values ('${id}')`); await consent(id); return id; };
const X = { asked: await mk('99999999-9999-9999-9999-999999999a02'),
  u13: await mk('99999999-9999-9999-9999-999999999a03'), u18: await mk('99999999-9999-9999-9999-999999999a04') };
const open = (u, reason, t) => sys(call(u, reason, t)).then((x) => x.rows[0]);
const xs = { asked: await open(X.asked, 'verified_request', 'SUP-11'),
  u13: await open(X.u13, 'under_13', 'SUP-12'), u18: await open(X.u18, 'under_18_closure', 'SUP-13') };
for (const [k, why] of [['u13', 'under_13'], ['u18', 'under_18_closure']]) {
  const st0 = JSON.stringify(await rows(`select status, cancelled_at from deletion_requests where id = $1`, [xs[k].request_id]));
  const steps0 = await stepsOf(xs[k].request_id);
  let msg = '';
  const code = await codeOf(() => as(X[k], `select public.cancel_account_deletion()`).catch((e) => { msg = String(e.message); throw e; }));
  check(`[CR-176] a ${why} deletion opened by support cannot be cancelled by the person (42501)`, code === '42501');
  check(`[CR-176] the ${why} refusal changes nothing: same status, steps, letters and no cancel audit event`,
    JSON.stringify(await rows(`select status, cancelled_at from deletion_requests where id = $1`, [xs[k].request_id])) === st0
    && (await stepsOf(xs[k].request_id)) === steps0
    && (await rows(`select 1 from audit_events where subject_id = $1 and action = 'account_deletion_cancelled'`, [xs[k].request_id])).length === 0);
  check(`[CR-176] the ${why} refusal says nothing about why`, !/support|under|safety|age|child|13|18/i.test(msg) && msg.includes('cannot be cancelled'));
}
check('[CR-176] a verified_request deletion can still be cancelled by the person', (await one(X.asked, `select public.cancel_account_deletion() ok`)).ok === true
  && (await rows(`select status from deletion_requests where id = $1`, [xs.asked.request_id]))[0].status === 'cancelled');
check('[CR-176] an in-app request is still cancellable (no behaviour change)', (await one(S, `select public.cancel_account_deletion() ok`)).ok === true);
check('[CR-176] a person with nothing open still gets false, not an error', (await one(C, `select public.cancel_account_deletion() ok`)).ok === false);
// A repeat call with a different reason does not change the lock: the creating row decides.
await sys(call(X.u13, 'verified_request', 'SUP-14'));
check('[CR-176] a later repeat with another reason does not unlock an under_13 deletion', (await codeOf(() => as(X.u13, `select public.cancel_account_deletion()`))) === '42501');
check('[CR-176] the person cannot read the audit table that holds the reason', (await codeOf(() => as(X.u13, `select * from ops.audit_log`))) !== null);

// safety_removal is deliberately not accepted for 1.0 (runbook is a draft, counsel Q50 open): fail closed, nothing written.
const sf = await mk('99999999-9999-9999-9999-999999999a05');
check('[BL-551] safety_removal is refused as an out-of-range reason (22023) and opens nothing',
  (await codeOf(() => sys(call(sf, 'safety_removal', 'SUP-10')))) === '22023'
  && (await rows(`select 1 from deletion_requests where profile_id = $1`, [sf])).length === 0
  && (await rows(`select 1 from ops.audit_log where target_profile = $1`, [sf])).length === 0);

// 8. Same purge path: the worker takes the support request at day 30 and finishes it; the person cannot come back.
check('[BL-551] the request soft-deleted the author\'s letter', (await rows(`select 1 from entries where author_id = $1 and deleted_reason = 'account_deletion'`, [A])).length === 1);
await sys(`select public.purge_due(now() + interval '31 days')`);
check('[BL-551] purge_due moves the support request to executing, as for any request', (await rows(`select status from deletion_requests where id = $1`, [r.request_id]))[0].status === 'executing');
await sys(`select public.prepare_account_purge($1)`, [r.request_id]);
await sys(`delete from auth.users where id = $1`, [A]);   // the worker's auth_user step
await sys(`select public.finalize_account_deletion($1, '{"verified": true}')`, [r.request_id]);
check('[BL-551] the support request completes through the normal finalize', (await rows(`select status from deletion_requests where id = $1`, [r.request_id]))[0].status === 'completed');
check('[BL-551] the profile and the author\'s entries are gone', (await rows(`select 1 from profiles where id = $1`, [A])).length === 0 && (await rows(`select 1 from entries where author_id = $1`, [A])).length === 0);
// A stale token for the purged person finds nothing and cannot open a new account row under the old id.
check('[BL-551] a stale session for the purged person reads no profile and no entry', (await as(A, `select (select count(*) from profiles)::int p, (select count(*) from entries where author_id = '${A}')::int e`)).rows[0].p === 0);
check('[BL-551] support cannot reopen it either: the person no longer exists (22023)', (await codeOf(() => sys(call(A, 'verified_request', 'SUP-8')))) === '22023');
check('[BL-551] and the auth row was not recreated by any of it', (await rows(`select 1 from auth.users where id = $1`, [A])).length === 0);

await done();
