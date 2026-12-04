// [BL-362] Asking to delete an account needs a sign-in in the last 10 minutes, in a session that still exists
// (docs/emails/SECURITY.md 3.7, threat A1: an unlocked phone in another person's hands, or a stolen token).
// 20261204190000_account_deletion_step_up.sql puts public.backup_recent_sign_in() first in
// request_account_deletion: the newest amr timestamp in the JWT is at most 600 s old AND the token's session_id
// is a live auth.sessions row of this person. Otherwise SCSTP with detail step_up_required, and nothing is
// read or changed: no deletion_requests row, no letter or book marked deleted, no steps, no audit row.
// cancel_account_deletion is not gated: undo stays easy.
//
// Each case builds its own JWT claims (harness `as` has no amr and no session_id; `{ fresh: true }` is the
// harness's ready-made fresh sign-in, which the other test files use). Fictional family "Asha" only (CLAUDE.md).
// Run: npm run test:db -- deletion_step_up
import { createDb, users, uuid7 } from './harness.mjs';

const { check, as, sys, codeOf, done, publishPolicies, consent, newChild } = await createDb(process.argv.slice(2));
const { A, B, W } = users;
check(`${process.argv.length - 2} migrations apply cleanly`, true);
await sys(`insert into auth.users values ($1), ($2), ($3)`, [A, B, W]);
await publishPolicies();
for (const u of [A, B]) await consent(u);

// Asha's book, kept by A alone, with two of A's letters: what a deletion request marks deleted.
const CHILD = await newChild(A);
const letter = async (n) => {
  const id = `0192b000-0000-7000-8000-${String(n).padStart(12, '0')}`;
  await as(A, `insert into entries (id, child_id, author_id, kind, occurred_on, captured_at, capture_mode, engine_version, raw_transcript, final_text)
    values ($1, $2, $3, 'letter', '2026-09-29', now(), 'spoken', 1, 'she walked', 'She walked.')`, [id, CHILD, A]);
  return id;
};
await letter(1);
await letter(2);

// Live sessions: A's own, B's own, and one of A's that has passed its end (not_after).
const SESS_A = uuid7();
const SESS_B = uuid7();
const SESS_A_ENDED = uuid7();
await sys(`insert into auth.sessions (id, user_id, not_after) values ($1, $2, null), ($3, $4, null), ($5, $2, now() - interval '1 minute')`,
  [SESS_A, A, SESS_B, B, SESS_A_ENDED]);

const nowSec = () => Math.floor(Date.now() / 1000);
// The claims PostgREST passes for A. amrAge: seconds since the sign-in (null: no amr at all). iat: when this
// access token was issued (a refresh issues a new token with a new iat and the SAME amr).
const claimsA = ({ amrAge = null, session = SESS_A, iat = nowSec() } = {}) => ({
  sub: A, role: 'authenticated', is_anonymous: false, aal: 'aal1', iat, exp: iat + 3600,
  ...(session ? { session_id: session } : {}),
  ...(amrAge === null ? {} : { amr: [{ method: 'otp', timestamp: nowSec() - amrAge }] }),
});
const withClaims = async (claims, sql, params = []) => {
  await sys('reset role');
  await sys(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [claims.sub, JSON.stringify(claims)]);
  await sys('set role authenticated');
  try { return await sys(sql, params); } finally {
    await sys('reset role');
    await sys(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)`);
  }
};
// 'ok' or "<code> <detail>".
const outcome = async (fn) => { try { await fn(); return 'ok'; } catch (e) { return `${e.code} ${e.detail ?? ''}`.trim(); } };
// The first row of a call that should succeed, or undefined (the error is printed), so a refusal is a FAIL line.
const firstRow = async (fn) => { try { return (await fn()).rows[0]; } catch (e) { console.log(`      got ${e.code} ${e.detail ?? ''}`); return undefined; } };
const REQ = `select * from public.request_account_deletion('ios', false)`;
const ask = (claims, sql = REQ) => outcome(() => withClaims(claims, sql));
const STEP_UP = 'SCSTP step_up_required';

// Everything a request writes, for A. Read as the owner, so the snapshot sees every row.
const state = async () => (await sys(`select
    (select count(*)::int from deletion_requests where profile_id = $1) as requests,
    (select count(*)::int from deletion_requests where profile_id = $1 and status = 'scheduled') as open,
    (select count(*)::int from deletion_request_steps s join deletion_requests d on d.id = s.request_id where d.profile_id = $1) as steps,
    (select count(*)::int from entries where author_id = $1 and deleted_at is not null) as letters_deleted,
    (select count(*)::int from children where id = $2 and deleted_at is not null) as books_deleted,
    (select count(*)::int from audit_events where action = 'account_deletion_requested') as audit`, [A, CHILD])).rows[0];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const before = await state();
check('arrange: nothing is requested or deleted yet, and A has two live letters in a book only A keeps',
  same(before, { requests: 0, open: 0, steps: 0, letters_deleted: 0, books_deleted: 0, audit: 0 })
  && (await sys(`select count(*)::int n from entries where author_id = $1 and deleted_at is null`, [A])).rows[0].n === 2);

// ── Refused: SCSTP step_up_required, and nothing changes ──────────────────
const refused = [
  ['a token with no amr and no session_id (the harness default)', () => outcome(() => as(A, REQ))],
  ['a token with no amr, in a live session', () => ask(claimsA({ amrAge: null }))],
  ['a sign-in 601 seconds ago, in a live session', () => ask(claimsA({ amrAge: 601 }))],
  ['a sign-in an hour ago, in a live session', () => ask(claimsA({ amrAge: 3600 }))],
  ['a fresh sign-in (60 s) with no session_id', () => ask(claimsA({ amrAge: 60, session: null }))],
  ['a fresh sign-in whose session was signed out (no auth.sessions row)', () => ask(claimsA({ amrAge: 60, session: uuid7() }))],
  ['a fresh sign-in whose session has passed its end (not_after in the past)', () => ask(claimsA({ amrAge: 60, session: SESS_A_ENDED }))],
  ['a fresh sign-in naming another person\'s live session', () => ask(claimsA({ amrAge: 60, session: SESS_B }))],
  // A refresh gives a new access token (new iat and exp) that carries the amr of the sign-in that made the
  // session, so refreshing an old session does not make it fresh (backup_recent_sign_in's comment, 20261023000000).
  ['a refreshed token: issued now (new iat), its amr still from the sign-in an hour ago', () => ask(claimsA({ amrAge: 3600, iat: nowSec() }))],
  ['a token whose amr is not a list', () => outcome(() => withClaims({ ...claimsA({ amrAge: null }), amr: { method: 'otp', timestamp: nowSec() } }, REQ))],
  ['a token whose amr timestamp is a string, not a number', () => outcome(() => withClaims({ ...claimsA({ amrAge: null }), amr: [{ method: 'otp', timestamp: String(nowSec()) }] }, REQ))],
  // The check comes before the source check (and before any read): a stale session is told only to sign in again.
  ['a stale session that also names a source clients may not use (support)', () => ask(claimsA({ amrAge: 3600 }), `select * from public.request_account_deletion('support')`)],
];
for (const [label, run] of refused) {
  const got = await run();
  if (got !== STEP_UP) console.log(`      got ${got}`);
  check(`[BL-362] refused (${STEP_UP}): ${label}`, got === STEP_UP);
  check(`[BL-362] ...and nothing changed (no request, no step, no letter or book marked deleted, no audit row): ${label}`, same(await state(), before));
}

// require_user() still answers first: an anonymous session is SCANO even with a fresh sign-in in a live session.
const SESS_W = uuid7();
await sys(`insert into auth.sessions (id, user_id) values ($1, $2)`, [SESS_W, W]);
const anonFresh = await ask({ sub: W, role: 'authenticated', is_anonymous: true, session_id: SESS_W, amr: [{ method: 'anonymous', timestamp: nowSec() - 5 }] });
check('[BL-362] an anonymous session is refused by require_user (SCANO) before the step-up', anonFresh.startsWith('SCANO'));
check('[BL-362] ...and nothing changed', same(await state(), before));

// ── Allowed: a sign-in in the last 10 minutes, in A's live session ────────
// 540 s (9 minutes) sits inside the window, so a narrower window than 600 s also goes red here.
const req = await firstRow(() => withClaims(claimsA({ amrAge: 540 }), REQ));
const after = await state();
check('[BL-362] allowed: a sign-in 9 minutes ago in a live session schedules the deletion 30 days out',
  !!req?.request_id && (await sys(`select scheduled_for > now() + interval '29 days' ok from deletion_requests where id = $1`, [req.request_id])).rows[0]?.ok === true);
check('[BL-362] ...and does everything a request does: one request, its steps, both letters and the book marked deleted, one audit row',
  after.requests === 1 && after.open === 1 && after.steps >= 7 && after.letters_deleted === 2 && after.books_deleted === 1 && after.audit === 1);

// ── A repeat while the request is open (placement: the check comes first) ──
// A stale session's repeat is refused like any other call and learns nothing from it; a fresh repeat returns the
// open request and writes nothing (the 20261005000000 behaviour, unchanged).
const staleRepeat = await ask(claimsA({ amrAge: 3600 }));
check('[BL-362] a repeat from a stale session while the request is open is refused (SCSTP step_up_required)', staleRepeat === STEP_UP);
check('[BL-362] ...and writes nothing', same(await state(), after));
const freshRepeat = await firstRow(() => withClaims(claimsA({ amrAge: 30 }), REQ));
check('[BL-362] a repeat from a fresh sign-in returns the same open request', !!req && freshRepeat?.request_id === req.request_id
  && String(freshRepeat?.scheduled_for) === String(req.scheduled_for));
check('[BL-362] ...and writes nothing', same(await state(), after));

// ── Undo stays easy: cancel_account_deletion needs no fresh sign-in ───────
check('[BL-362] cancel_account_deletion works from a session whose sign-in is an hour old',
  (await firstRow(() => withClaims(claimsA({ amrAge: 3600 }), `select public.cancel_account_deletion() ok`)))?.ok === true);
const cancelled = await state();
check('[BL-362] ...and puts the letters and the book back',
  cancelled.open === 0 && cancelled.letters_deleted === 0 && cancelled.books_deleted === 0
  && (await sys(`select status from deletion_requests where id = $1`, [req?.request_id ?? null])).rows[0]?.status === 'cancelled');
check('[BL-362] cancel_account_deletion works from a token with no amr and no session_id at all (harness default)',
  (await codeOf(() => as(A, `select public.cancel_account_deletion()`))) === 'ok');

// ── The function keeps its shape: definer, pinned search_path, grants ─────
const fn = (await sys(`select p.prosecdef, array_to_string(p.proconfig, ';') cfg,
    has_function_privilege('authenticated', p.oid, 'execute') auth_x, has_function_privilege('anon', p.oid, 'execute') anon_x,
    has_function_privilege('service_role', p.oid, 'execute') svc_x, p.prosrc ~ 'backup_recent_sign_in' calls_rule
  from pg_proc p where p.oid = 'public.request_account_deletion(text, boolean)'::regprocedure`)).rows[0];
check('[BL-362] request_account_deletion stays security definer with search_path pg_catalog, public, pg_temp',
  fn.prosecdef === true && fn.cfg === 'search_path=pg_catalog, public, pg_temp');
check('[BL-362] grants unchanged: authenticated may execute it; anon and service_role may not', fn.auth_x && !fn.anon_x && !fn.svc_x);
check('[BL-362] it calls the one shared rule (backup_recent_sign_in), not a copy',
  fn.calls_rule && (await sys(`select count(*)::int n from pg_proc where prosrc ~ 'extract\\(epoch from now\\(\\)\\) - 600'`)).rows[0].n === 1);
check('[BL-362] cancel_account_deletion does not call the step-up rule',
  !(await sys(`select prosrc from pg_proc where oid = 'public.cancel_account_deletion()'::regprocedure`)).rows[0].prosrc.includes('backup_recent_sign_in'));

done();
