/// <reference types="node" />
/**
 * BL-559 and BL-2261: a letter or a held draft of a book in Recently deleted on this phone is not backed up. Such a
 * book never reached the server, and its recordings stay on the phone until it is restored or erased. The backup
 * source (backup/local-store.ts backupSource) leaves them out of `list` and `has` through the one "book not deleted"
 * check (db/repos/book-deleted.ts), on the real store (node:sqlite with the app's migrations) and the real
 * Recently deleted marks (wipe.ts markDeleted and unmarkDeleted).
 *
 * Mutants this was checked against (each turned a test here red): local-store.ts LETTER_WHERE without its
 * `bookNotDeletedSql('entries.child_id')` clause; DRAFT_WHERE without its `bookNotDeletedSql('drafts.child_id')` clause.
 * Fictional family "Asha" only.
 */
import { describe, expect, it } from 'vitest';
import { backupSource } from '../src/lib/backup/local-store';
import { migrate } from '../src/lib/db/migrations';
import { markDeleted, unmarkDeleted } from '../src/lib/db/repos/wipe';
import type { SqlDb } from '../src/lib/db/sql';
import { nodeDb } from './helpers/node-db';
import { insertBook } from './helpers/store-fixture';

const NOW = '2026-12-04T09:00:00.000Z';
const MAMA = '0199a000-0000-7000-8000-0000000000aa';
const LIVE = '0199a000-0000-7000-8000-000000000001';
const BINNED = '0199a000-0000-7000-8000-000000000002';
const LIVE_LETTER = '0199a000-0000-7000-8000-000000000011';
const BINNED_LETTER = '0199a000-0000-7000-8000-000000000012';
const LIVE_DRAFT = '0199a000-0000-7000-8000-000000000021';
const BINNED_DRAFT = '0199a000-0000-7000-8000-000000000022';

let n = 100;
const ctx = (db: SqlDb) => ({ db, now: () => NOW, newId: () => `0199a000-0000-7000-8000-${String(++n).padStart(12, '0')}` });

/** A spoken letter of Mama's with its recording on this phone. */
function insertLetter(db: SqlDb, id: string, childId: string): void {
  db.run(
    `INSERT INTO entries (id, kind, occurred_on, captured_at, capture_mode, edit_level, engine_version, raw_transcript, machine_edits,
       final_text, in_book, updated_at, child_id, author_id, author_signs_as, audio_uri, audio_sha256, audio_bytes)
     VALUES (?, 'letter', '2026-12-04', ?, 'spoken', 'light', 1, ?, '[]', ?, 1, ?, ?, ?, 'Mama', ?, ?, 2048)`,
    id, NOW, 'Asha laughed at the rain today.', 'Asha laughed at the rain today.', NOW, childId, MAMA,
    `file:///documents/recording-${id}.m4a`, 'a'.repeat(64),
  );
}

/** A take held at the Keep gate (a ready draft) with its recording on this phone. */
function insertHeldDraft(db: SqlDb, id: string, childId: string): void {
  db.run(
    `INSERT INTO drafts (id, child_id, capture_mode, prompt_key, created_at, audio_uri, audio_duration_ms, raw_transcript, typed_text, state,
       audio_sha256, audio_bytes)
     VALUES (?, ?, 'spoken', NULL, ?, ?, 60000, NULL, NULL, 'ready', ?, 2048)`,
    id, childId, NOW, `file:///documents/recording-${id}.m4a`, 'b'.repeat(64),
  );
}

/** Two Asha books, each with a letter and a held draft; the second book is in Recently deleted. */
function ashaPhone(): SqlDb {
  const { db } = nodeDb();
  migrate(db, { now: NOW, newId: ctx(db).newId });
  insertBook(db, { id: LIVE, name: 'Asha', at: NOW });
  insertBook(db, { id: BINNED, name: 'Asha', at: NOW });
  insertLetter(db, LIVE_LETTER, LIVE);
  insertLetter(db, BINNED_LETTER, BINNED);
  insertHeldDraft(db, LIVE_DRAFT, LIVE);
  insertHeldDraft(db, BINNED_DRAFT, BINNED);
  expect(markDeleted(ctx(db), BINNED)).toBe(true);
  return db;
}

/** The backup source as runtime.ts will build it once held drafts are listed (heldOnServer given). */
const source = (db: SqlDb) => backupSource({ db: () => db, profileId: MAMA, heldOnServer: () => true });
const listed = (db: SqlDb) => source(db).list().map((i) => `${i.source}:${i.entryId}`).sort();

describe('BL-559: a book in Recently deleted is not backed up (backup source on a real store)', () => {
  it('the letter and the held draft of the deleted book stay out of the list; the live book\'s are in it', () => {
    const db = ashaPhone();
    expect(listed(db)).toEqual([`held:${LIVE_DRAFT}`, `letter:${LIVE_LETTER}`].sort());
  });

  it('the per-id check the queue reads between parts agrees: the deleted book\'s letter and draft are not there', () => {
    const db = ashaPhone();
    const src = source(db);
    expect([LIVE_LETTER, BINNED_LETTER, LIVE_DRAFT, BINNED_DRAFT].map((id) => src.has(id))).toEqual([true, false, true, false]);
  });

  it('a restore from Recently deleted brings the book\'s letter and draft back into the backup', () => {
    const db = ashaPhone();
    expect(unmarkDeleted(ctx(db), BINNED)).toBe(true);
    expect(listed(db)).toEqual([`held:${BINNED_DRAFT}`, `held:${LIVE_DRAFT}`, `letter:${BINNED_LETTER}`, `letter:${LIVE_LETTER}`].sort());
    expect([BINNED_LETTER, BINNED_DRAFT].map((id) => source(db).has(id))).toEqual([true, true]);
  });
});
