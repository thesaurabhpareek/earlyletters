// [NS-09-R14], ruling D7: when the server acknowledges a let-go (held.discard) of a held draft, it holds no
// row and no words for it within the same request (docs/product/prd/08-keeping-and-trust.md). Today's server
// already does this: sync_private.held_discard deletes the row (20261016000000_sync_v1_server.sql), and the
// held_drafts_note_gone trigger leaves only an id-and-time marker and a purge_ledger row. No migration.
//
// What this file adds to sync_v1_server.test.mjs (BL-977, brief BL-959 PR 2):
// - a spoken held draft (raw transcript, final text, machine edits), not only typed words;
// - "no words" read across every table the database has, not only held_drafts: the words are found in
//   exactly one place before the let-go and in none after it, so the scan is shown to see them;
// - the brief's mutant run in this file: the purge turned into "keep the row and only blank its text"
//   must fail the same checks, then the real function is put back and purges again.
// The two kept cases (words changed after the phone's base, a legal hold) stay as they are tested in
// sync_v1_server.test.mjs; they get R14 titles only once K2 is ruled (08-keeping OQ-7).
// Fictional family "Asha" only (CLAUDE.md).
import { createDb, users, uuid7 } from './harness.mjs';

const files = process.argv.slice(2);
const h = await createDb(files);
const { check, sys, one, done, publishPolicies, consent, newChild, join } = h;
const { A, B } = users;

await sys(`insert into auth.users values ('${A}'),('${B}')`);
await publishPolicies();
for (const u of [A, B]) await consent(u);
const CHILD = await newChild(A, 'Asha', '2025-04-12');
await join(B, 'parent', CHILD, A);

let n = 0;
const id7 = () => uuid7(Date.now() - 5000 + ++n);
const op = (type, id, data = {}, extra = {}) => ({ op: id7(), type, id, data, ...extra });
const push = async (uid, ops) => {
  await sys(`delete from sync_rate_windows where profile_id = $1`, [uid]);
  return (await one(uid, `select public.sync_push($1::jsonb) r`, [JSON.stringify(ops)])).r;
};
const pull = async (uid, since = {}) => {
  await sys(`delete from sync_rate_windows where profile_id = $1`, [uid]);
  return (await one(uid, `select public.sync_pull($1::jsonb, 200) r`, [JSON.stringify(since)])).r;
};
const NOW = new Date().toISOString();
// A spoken held draft with every word layer set. Each draft below has its own words, so a scan for them
// can only find that draft.
const spoken = (id, words) => ({
  id, child_id: CHILD, kind: 'held_words', capture_mode: 'spoken', created_at: NOW, occurred_on: '2026-10-02',
  occurred_precision: 'day', base_direction: 'ltr', in_book_choice: true, typed_text: null,
  raw_transcript: `um ${words.toLowerCase()}`, final_text: words, edit_level: 'clean', machine_edits: [],
  engine_version: 5, audio_kept_on_device: true,
});
const heldRows = async (id) => (await sys(`select count(*)::int n from held_drafts where id = $1`, [id])).rows[0].n;
const textOf = async (id) => (await sys(`select text_xid::text t from held_drafts where id = $1`, [id])).rows[0]?.t;
const marker = async (id) => (await sys(`select gone from held_drafts_gone where id = $1`, [id])).rows[0]?.gone;

// Every ordinary table in every schema but the catalogs, read as JSON, for the words. Each table is read
// whole, so a copy in any column (a receipt, a marker, a ledger, a backup row, an audit row) is found.
const tables = (await sys(`select format('%I.%I', n.nspname, c.relname) t from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
  order by 1`)).rows.map((x) => x.t);
const placesWith = async (words) => {
  const found = [];
  for (const t of tables) {
    const hit = (await sys(`select exists (select 1 from ${t} x where strpos(to_jsonb(x)::text, $1) > 0) ok`, [words])).rows[0].ok;
    if (hit) found.push(t);
  }
  return found;
};
check('the word scan reads the held tables and the ledger (it covers every place R14 names)',
  ['public.held_drafts', 'public.held_drafts_gone', 'public.purge_ledger', 'public.sync_op_receipts'].every((t) => tables.includes(t)));

// One let-go, acknowledged, with the checks R14 makes. Returns what the checks saw, so the mutant below
// can show that the same checks fail on it.
const letGo = async (id, words) => {
  await push(A, [op('held.upsert', id, spoken(id, words))]);
  const before = await placesWith(words);
  const cursor = (await pull(A, { held: { cursor: null } })).held.cursor;
  const r = await push(A, [op('held.discard', id, {}, { base: await textOf(id) })]);
  return {
    before,
    acked: r.results[0].ok === true && !r.results[0].kept && !r.results[0].missing,
    answerClean: !JSON.stringify(r).includes(words),
    rows: await heldRows(id),
    after: await placesWith(words),
    rawAfter: await placesWith(`um ${words.toLowerCase()}`),
    marker: await marker(id),
    pullClean: !JSON.stringify(await pull(A, { held: { cursor } })).includes(words),
  };
};
const purged = (s) => s.acked && s.rows === 0 && s.after.length === 0 && s.rawAfter.length === 0;

// -- 1. The acknowledged let-go of a spoken held draft ---------------------
const H = id7();
const s = await letGo(H, 'Asha sang to the moon from the window.');
check('[NS-09-R14] before the let-go the scan finds the words in exactly one place, the held row (so it can see them)',
  s.before.length === 1 && s.before[0] === 'public.held_drafts');
check('[NS-09-R14] a let-go held draft is purged on the server: the discard is acknowledged and no held row remains',
  s.acked && s.rows === 0);
check('[NS-09-R14] after the acknowledgement no table holds the final words or the raw transcript',
  s.after.length === 0 && s.rawAfter.length === 0);
check('[NS-09-R14] what is left is the discarded marker (ids and times only); the answer and the author\'s next pull carry no words',
  s.marker === 'discarded' && s.answerClean && s.pullClean);
check('[NS-09-R14] the co-parent\'s pull carries no words of it either',
  !JSON.stringify(await pull(B, { held: { cursor: null } })).includes('Asha sang to the moon'));

// -- 2. Mutant: keep the row and only blank its text (brief BL-959) --------
// The purge statement is swapped for an update that blanks the words, the same let-go runs, and the R14
// checks above must not hold. Then the real function is put back and a let-go purges again.
const original = (await sys(`select pg_get_functiondef('sync_private.held_discard(uuid, xid8)'::regprocedure) d`)).rows[0].d;
const purge = 'delete from public.held_drafts h where h.id = p_id;';
check('mutant set-up: the purge statement is in held_discard as written', original.includes(purge));
await h.db.exec(original.replace(purge, 'update public.held_drafts h set typed_text = null, final_text = null where h.id = p_id;'));
const m = await letGo(id7(), 'Asha clapped at the tram bell.');
check('[NS-09-R14] mutant: with the row kept and only its text blanked, the let-go is still acknowledged but the row stays',
  m.acked && m.rows === 1);
check('[NS-09-R14] mutant: so the purge checks above fail on it (a row survives, and its raw transcript is still on the server)',
  !purged(m) && m.rawAfter.includes('public.held_drafts'));
await h.db.exec(original);
const u = await letGo(id7(), 'Asha waved at every dog on the street.');
check('[NS-09-R14] mutant undone: the real held_discard is back and the same let-go purges again',
  (await sys(`select pg_get_functiondef('sync_private.held_discard(uuid, xid8)'::regprocedure) d`)).rows[0].d === original
  && purged(u) && u.marker === 'discarded');

done();
