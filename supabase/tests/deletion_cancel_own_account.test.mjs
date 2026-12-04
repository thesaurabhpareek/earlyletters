// [BL-1162] Cancel acts only on the caller's own account (Review B 7413053754 on #2329, Should 1): with three accounts
// each holding an open account deletion request, closed letters and a closed book, one account's
// cancel_account_deletion() reopens only its own request, letters and book; the other two stay exactly as they were.
// The requests are made oldest to newest as Nani, Mama, Papa, and Mama cancels, so a cancel that picked "the newest
// open request of anyone" (Papa's) or "the oldest" (Nani's) fails here, as does a restore that reopens every account's
// letters or books.
// Mutants this file was written to catch, each loaded as a scratch migration after every real one and shown to fail
// (PR body): M1 cancel stops the newest open account request of anyone and restores that owner's letters; M2 cancel
// stops the caller's request but restores every account's account_deletion letters and every request's books; S1
// cancel takes an optional profile id and trusts it (Review B 7414791574 on #2348, Should 2); S1r the same for
// request_account_deletion.
// The co-parent case (one parent's request never closes a book that has a second parent) is held by
// data_governance.test.mjs ("the shared book is not scheduled for deletion", TC-07 and TC-11), not repeated here.
// Fictional family "Asha" only (CLAUDE.md).
import { createDb, users } from './harness.mjs';

const { check, as, sys, one, codeOf, done, publishPolicies, consent, newChild } = await createDb(process.argv.slice(2));
const { A: MAMA, S: PAPA, N: NANI } = users;
await sys(`insert into auth.users values ('${MAMA}'),('${PAPA}'),('${NANI}')`);
await publishPolicies();
for (const u of [MAMA, PAPA, NANI]) await consent(u);

let seq = 0;
const newLetter = async (author, child) => {
  const id = `0192b162-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
  await as(author, `insert into entries (id, child_id, author_id, kind, occurred_on, captured_at, capture_mode, engine_version, raw_transcript, final_text, in_book, machine_edits, stt_meta)
    values ($1, $2, $3, 'letter', '2026-11-30', now(), 'typed', 1, 'Asha waved at the bus', 'Asha waved at the bus', true, '[]', '{"engine":"test"}')`, [id, child, author]);
  return id;
};

// Each account keeps its own book of Asha with two letters, so each request closes one book and two letters.
const family = {};
for (const [name, uid] of [['nani', NANI], ['mama', MAMA], ['papa', PAPA]]) {
  const book = await newChild(uid);
  family[name] = { uid, book, letters: [await newLetter(uid, book), await newLetter(uid, book)] };
}

const requestOf = async (uid) => (await sys(`select id, status from deletion_requests where kind = 'account' and profile_id = $1 order by requested_at desc limit 1`, [uid])).rows[0];
const lettersOf = async (who) => (await sys(`select deleted_at is null as live, deleted_reason as why from entries where id = any($1::uuid[]) order by id`, [who.letters])).rows;
const bookOf = async (who) => (await sys(`select deleted_at is null as live, deletion_request_id::text as req from children where id = $1`, [who.book])).rows[0];
const stepsOf = async (req) => (await sys(`select count(*)::int as n from deletion_request_steps where request_id = $1`, [req])).rows[0].n;

/** Everything one account's open request closed: the request open, both letters closed for account deletion, the book closed by that request. */
const stillClosed = async (who, req) => {
  const r = await requestOf(who.uid);
  const letters = await lettersOf(who);
  const book = await bookOf(who);
  return r.id === req && r.status === 'scheduled'
    && letters.length === 2 && letters.every((l) => !l.live && l.why === 'account_deletion')
    && !book.live && book.req === req && (await stepsOf(req)) > 0;
};

// Oldest to newest: Nani, Mama, Papa (a clock tick apart, so "newest" and "oldest" are each one account).
const req = {};
for (const name of ['nani', 'mama', 'papa']) {
  req[name] = (await one(family[name].uid, `select request_id from public.request_account_deletion('ios', false)`)).request_id;
  await sys(`update deletion_requests set requested_at = requested_at - $1::interval where id = $2`, [`${{ nani: 3, mama: 2, papa: 1 }[name]} minutes`, req[name]]);
}
for (const name of ['nani', 'mama', 'papa']) {
  check(`given ${name}'s account deletion request, then ${name}'s request is open and their letters and book are closed`, await stillClosed(family[name], req[name]));
}

// Neither call can be steered to another account (Review B 7414791574 on #2348, Should 2): cancel takes no argument at
// all and request takes only the source and the subscription flag, so the account each acts on can only come from the
// caller's session. A call that names Papa's id does not resolve, and changes nothing.
const signatures = async (name) => (await sys(`select p.pronargs::int as n, pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = $1`, [name])).rows;
const cancelSigs = await signatures('cancel_account_deletion');
check('[BL-1162] cancel_account_deletion takes no argument: one public function, zero arguments',
  cancelSigs.length === 1 && cancelSigs[0].n === 0);
check('[BL-1162] when Mama calls cancel_account_deletion with Papa\'s id, then the call does not resolve (42883)',
  (await codeOf(() => as(MAMA, `select public.cancel_account_deletion($1::uuid) as ok`, [PAPA]))) === '42883');
const requestSigs = await signatures('request_account_deletion');
check('[BL-1162] request_account_deletion takes only the source and the subscription flag: one public function, no account id',
  requestSigs.length === 1 && requestSigs[0].n === 2 && requestSigs[0].args === 'p_source text, p_had_active_subscription boolean');
check('[BL-1162] when Mama calls request_account_deletion with Papa\'s id added, then the call does not resolve (42883)',
  (await codeOf(() => as(MAMA, `select * from public.request_account_deletion('ios', false, $1::uuid)`, [PAPA]))) === '42883');
check('[BL-1162] then those calls changed nothing: all three requests stay open with their letters and books closed',
  await stillClosed(family.nani, req.nani) && await stillClosed(family.mama, req.mama) && await stillClosed(family.papa, req.papa));

// Mama cancels.
check('[BL-1162] when Mama cancels her account deletion, then cancel answers true', (await one(MAMA, `select public.cancel_account_deletion() as ok`)).ok === true);
const mamaReq = await requestOf(MAMA);
const mamaLetters = await lettersOf(family.mama);
const mamaBook = await bookOf(family.mama);
check('[BL-1162] then Mama\'s own request is cancelled, her letters are open again and her book is back',
  mamaReq.id === req.mama && mamaReq.status === 'cancelled'
  && mamaLetters.every((l) => l.live) && mamaBook.live && mamaBook.req === null && (await stepsOf(req.mama)) === 0);
check('[BL-1162] then Papa\'s request (the newest open one) stays open, and his letters and book stay closed', await stillClosed(family.papa, req.papa));
check('[BL-1162] then Nani\'s request (the oldest open one) stays open, and her letters and book stay closed', await stillClosed(family.nani, req.nani));
check('[BL-1162] then Papa and Nani cannot see Mama\'s cancel in their own requests: each still reads one open request of their own',
  (await as(PAPA, `select status from deletion_requests where kind = 'account'`)).rows.map((r) => r.status).join() === 'scheduled'
  && (await as(NANI, `select status from deletion_requests where kind = 'account'`)).rows.map((r) => r.status).join() === 'scheduled');

// Cancelling again finds nothing of Mama's to cancel, and still touches no one else.
check('[BL-1162] when Mama cancels again, then nothing is open for her (false) and the others are unchanged',
  (await one(MAMA, `select public.cancel_account_deletion() as ok`)).ok === false
  && await stillClosed(family.papa, req.papa) && await stillClosed(family.nani, req.nani));

// Control: Papa's own cancel still works, and reopens only his.
check('[BL-1162] control: when Papa cancels, then his own request, letters and book reopen, and Nani\'s stay closed',
  (await one(PAPA, `select public.cancel_account_deletion() as ok`)).ok === true
  && (await requestOf(PAPA)).status === 'cancelled' && (await lettersOf(family.papa)).every((l) => l.live) && (await bookOf(family.papa)).live
  && await stillClosed(family.nani, req.nani));

done();
