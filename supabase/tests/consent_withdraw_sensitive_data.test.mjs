// BL-1044 (DA-3, 20261204100000_withdraw_sensitive_data.sql): withdraw_sensitive_data() records the withdrawal
// of sensitive-data consent as one policy act, closes the consent gate for that parent, and deletes nothing.
// Rows proved: D-128 (the function exists before any outside sign-in), CL-081 (writes stop, nothing is deleted
// by the withdrawal itself), FR-PRV-20 (the closed pull), T7-23 (export and account deletion stay open).
// Red on the old code: without the migration the function does not exist, so the first call fails (42883).
// Fictional family "Asha" only (CLAUDE.md).
import { createDb, users, uuid7 } from './harness.mjs';

const h = await createDb(process.argv.slice(2));
const { check, as, sys, one, codeOf, done, publishPolicies, consent, newChild, join } = h;
const { A, B, S } = users;
const D = '99999999-9999-9999-9999-999999999999'; // declined sensitive-data at the consent sheet
const ARGS = `'2.0.0', 'ios', 'en-US'`;

await sys(`insert into auth.users values ('${A}'),('${B}'),('${S}'),('${D}')`);
await publishPolicies();
for (const u of [A, B]) await consent(u);
await consent(S, { sensitive: false });
await consent(D, { sensitive: false });
await as(D, `select public.record_policy_act('sensitive-data', '1.0.0', 'decline', 'consent_sheet', 'consent.sensitive', '1.0.0', 'ios')`);
const CHILD = await newChild(A, 'Asha', '2025-04-12');
await join(B, 'parent', CHILD, A);

const L = { A: uuid7(), B: uuid7() };
for (const [u, id, t] of [[A, L.A, 'Asha waved at the dog.'], [B, L.B, 'Asha hummed in the car.']]) {
  await sys(`insert into entries (id, child_id, author_id, kind, occurred_on, captured_at, capture_mode, engine_version, raw_transcript, final_text, in_book)
    values ($1, $2, $3, 'letter', '2026-10-01', now(), 'spoken', 1, $4, $4, true)`, [id, CHILD, u, t]);
}

const pull = async (uid, since = {}) => {
  await sys(`delete from sync_rate_windows where profile_id = $1`, [uid]);
  return (await one(uid, `select public.sync_pull($1::jsonb, 200) r`, [JSON.stringify(since)])).r;
};
const books = async (uid) => { await sys(`delete from sync_rate_windows where profile_id = $1`, [uid]); return (await one(uid, `select public.sync_books() r`)).r; };
const gate = (u) => one(u, `select * from public.my_sync_gate()`);
const withdraw = (u) => one(u, `select * from public.withdraw_sensitive_data(${ARGS})`);
const acts = async (u, action) => (await sys(`select id, version, method, surface, app_version, platform, locale, context
  from policy_acceptances where profile_id = $1 and document = 'sensitive-data' and action = $2 order by accepted_at, id`, [u, action])).rows;
const counts = async () => (await sys(`select
    (select count(*) from entries where deleted_at is null)::int entries_live, (select count(*) from entries)::int entries_all,
    (select count(*) from held_drafts)::int held, (select count(*) from children where deleted_at is null)::int books,
    (select count(*) from child_members)::int members, (select count(*) from deletion_requests)::int deletions,
    (select count(*) from storage_purge_queue)::int purge_queue`)).rows[0];
const ids = (r) => (r.books ?? []).flatMap((b) => b.rows.map((x) => x.id));

// ── before: consent given, everything is served ──────────────────────────
const r0 = ids(await pull(A));
check('[D-128] before the withdrawal the gate is open and the parent pulls both letters',
  (await gate(A)).content_allowed === true && [L.A, L.B].every((i) => r0.includes(i)));
const before = await counts();

// ── the withdrawal ───────────────────────────────────────────────────────
const w = await withdraw(A);
check('[D-128] withdraw_sensitive_data answers withdrawn = true and the id of the act it recorded', w.withdrawn === true && typeof w.act_id === 'string');
const rows = await acts(A, 'withdraw');
check('[D-128] it is recorded as a policy act: exactly one sensitive-data withdraw row, with the id it answered', rows.length === 1 && rows[0].id === w.act_id);
check('[D-128] the act carries the fixed method and surface, the version the person accepted, and the client facts it was given',
  rows[0].method === 'settings_toggle' && rows[0].surface === 'settings.privacy.sensitive' && rows[0].version === '1.0.0'
  && rows[0].app_version === '2.0.0' && rows[0].platform === 'ios' && rows[0].locale === 'en-US');
check('[D-128] the act holds no free text: its context is empty', JSON.stringify(rows[0].context) === '{}');
check('[D-128] the earlier accept is untouched (append-only): the accept row is still there', (await acts(A, 'accept')).length === 1);

// ── the server stops answering ───────────────────────────────────────────
const g = await gate(A);
check('[FR-PRV-20] after the withdrawal sensitive_data is false and content_allowed is false', g.sensitive_data === false && g.content_allowed === false);
const rp = await pull(A, { held: { cursor: null } });
check('[FR-PRV-20] sync_pull answers an empty page marked withheld = consent: no books, no letters, no held drafts',
  rp.withheld === 'consent' && (rp.books ?? []).length === 0 && ids(rp).length === 0 && rp.held.rows.length === 0 && rp.more === false);
check('[FR-PRV-20] neither the child name nor any letter words are in the pull answer', !/Asha|waved|hummed/.test(JSON.stringify(rp)));
const rb = await books(A);
check('[FR-PRV-20] sync_books answers the closed shape: no date of birth, no due date', rb.withheld === 'consent' && !JSON.stringify(rb).includes('2025-04-12'));
check('[CL-081] a content write is refused with SCCON, so the phone pauses its outbox and keeps its copy',
  (await codeOf(() => as(A, `select public.require_content_consent()`))) === 'SCCON');

// ── nothing is deleted, nothing is queued for deletion ───────────────────
check('[CL-081] the withdrawal deletes nothing: letters, held drafts, books, members, deletion requests and purge queue are unchanged',
  JSON.stringify(await counts()) === JSON.stringify(before));
check('[CL-081] the withdrawn parent\'s own letter is still on the server, not tombstoned',
  (await sys(`select deleted_at, deleted_reason from entries where id = $1`, [L.A])).rows[0].deleted_at === null);
check('[CL-081] no deletion request exists for the parent', (await sys(`select count(*)::int c from deletion_requests where profile_id = $1`, [A])).rows[0].c === 0);

// ── only the caller ──────────────────────────────────────────────────────
const rB = await pull(B);
check('[D-128] the other parent is untouched: consent intact, still reads both letters', (await gate(B)).content_allowed === true && ids(rB).includes(L.A) && ids(rB).includes(L.B));
check('[D-128] no other person\'s act was written', (await acts(B, 'withdraw')).length === 0);

// ── export and deletion stay open (T7-23) ────────────────────────────────
check('[T7-23] the person still reads their own consent history, withdraw included',
  (await as(A, `select action from public.my_policy_state where document = 'sensitive-data'`)).rows.some((s) => s.action === 'withdraw'));

// ── a second call and a retry write nothing more ─────────────────────────
const w2 = await withdraw(A);
check('[D-128] a second call is quiet: withdrawn = false, the id of the existing withdrawal, no new row', w2.withdrawn === false && w2.act_id === w.act_id && (await acts(A, 'withdraw')).length === 1);

// ── nothing to withdraw ──────────────────────────────────────────────────
const before2 = (await sys(`select count(*)::int c from policy_acceptances`)).rows[0].c;
const wS = await withdraw(S);
check('[D-128] a person who never answered sensitive-data: withdrawn = false, act_id null, no row', wS.withdrawn === false && wS.act_id === null);
const wD = await withdraw(D);
check('[D-128] a person who declined: withdrawn = false, the decline\'s id, no withdraw row written',
  wD.withdrawn === false && wD.act_id === (await acts(D, 'decline'))[0].id && (await acts(D, 'withdraw')).length === 0);
check('[D-128] neither call wrote a policy row', (await sys(`select count(*)::int c from policy_acceptances`)).rows[0].c === before2);

// ── consent can come back, and be withdrawn again ────────────────────────
await as(A, `select public.record_policy_act('sensitive-data', '1.0.0', 'accept', 'consent_sheet', 'consent.sensitive', '1.0.0', 'ios')`);
check('[D-128] after a new accept the gate is open and the parent is served again', (await gate(A)).content_allowed === true && ids(await pull(A)).includes(L.A));
const w3 = await withdraw(A);
check('[D-128] a second withdrawal after a re-accept is recorded: withdrawn = true and two withdraw rows', w3.withdrawn === true && w3.act_id !== w.act_id && (await acts(A, 'withdraw')).length === 2);

// ── who may call it ──────────────────────────────────────────────────────
check('[D-128] an anonymous session is refused (SCANO)',
  (await codeOf(() => as(B, `select * from public.withdraw_sensitive_data(${ARGS})`, [], { anonymous: true }))) === 'SCANO');
const priv = (await sys(`select r, has_function_privilege(r, 'public.withdraw_sensitive_data(text,text,text,timestamptz,bytea,text,integer)', 'execute') p
  from unnest(array['anon', 'authenticated', 'service_role']) r`)).rows;
check('[D-128] execute: authenticated only; anon and service_role hold none',
  priv.find((x) => x.r === 'authenticated').p === true && priv.filter((x) => x.r !== 'authenticated').every((x) => x.p === false));
check('[D-128] PUBLIC holds no execute', (await sys(`select not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
  where p.proname = 'withdraw_sensitive_data' and a.grantee = 0) ok`)).rows[0].ok);

done();
