/// <reference types="node" />
/**
 * BL-2307 (FU-10e): a book waiting in Recently deleted on this phone (`book.deletedAt.<id>` in settings, db/repos/wipe.ts)
 * is never sent again by the three sync paths that queued uploads without asking about the book:
 *  - the epoch reset (merge.ts enterRestoreMode): no book.create for the book and no entry.reupload for its letters;
 *  - a letter restore (outbox.ts enqueueEntryRestore): no entry.restore and no words for a letter of such a book;
 *  - a refused-book retry (ownership.ts retryRefusedBook): the book stays 'refused' and nothing of it is queued.
 * Each test keeps a live book beside the deleted one, so a guard that refuses everything fails too. The last test shows
 * that restoring the book from Recently deleted still sends it: nothing is stranded.
 *
 * Mutants each test was checked against (each one turned a test here red when it was made):
 *  M1 merge.ts enterRestoreMode: the Recently deleted clause taken out of the books query (book.create goes up);
 *  M2 merge.ts enterRestoreMode: the clause taken out of the letters query (entry.reupload goes up);
 *  M3 outbox.ts enqueueEntryRestore: the bookTakesUploads guard removed (entry.restore goes up);
 *  M4 ownership.ts retryRefusedBook: the clause taken out of its book query (the book turns 'pending', book.create goes up).
 * Real sync code over node:sqlite with the app's migrations. Fictional family "Asha" only.
 */
import { describe, expect, it } from 'vitest';
import { migrate } from '../src/lib/db/migrations';
import { BOOK_DELETED_PREFIX } from '../src/lib/db/repos/wipe';
import type { SqlDb } from '../src/lib/db/sql';
import { enterRestoreMode } from '../src/lib/sync/merge';
import { enqueueEntryDelete, enqueueEntryRestore, writeSetting } from '../src/lib/sync/outbox';
import { claimRestoredBook, retryRefusedBook, takeOwnership } from '../src/lib/sync/ownership';
import { nodeDb } from './helpers/node-db';
import { insertBook } from './helpers/store-fixture';

const ME = '11111111-1111-1111-1111-111111111111';
let n = 0;
const id7 = () => `0199a000-0000-7000-8000-${String(++n).padStart(12, '0')}`;
const NOW = '2026-12-04T09:00:00.000Z';
const ctx = { now: NOW, newId: id7 };

/** A phone that has signed in as ME (an empty phone, so the claim queues nothing). */
function signedInPhone(): SqlDb {
  const { db } = nodeDb();
  migrate(db, ctx);
  takeOwnership(db, ME, ctx);
  return db;
}
function book(db: SqlDb, name: string, serverState: string): string {
  const id = id7();
  insertBook(db, { id, name, birthday: '2025-04-12', at: NOW, serverState });
  db.run("UPDATE children SET role = 'parent', created_by_me = 1, created_by = ? WHERE id = ?", ME, id);
  return id;
}
function letter(db: SqlDb, child: string, text: string): string {
  const id = id7();
  db.run(
    `INSERT INTO entries (id, kind, occurred_on, captured_at, capture_mode, edit_level, engine_version, raw_transcript, machine_edits,
       final_text, in_book, updated_at, child_id, author_id) VALUES (?, 'letter', '2026-11-29', ?, 'typed', 'verbatim', 2, ?, '[]', ?, 1, ?, ?, ?)`,
    id, NOW, text, text, NOW, child, ME,
  );
  return id;
}
/** A letter the server holds, confirmed in epoch 1. */
function syncedLetter(db: SqlDb, child: string, text: string): string {
  const id = letter(db, child, text);
  db.run("UPDATE entries SET server_version = '7', server_updated_at = ?, server_epoch = 1, sync_state = 'synced' WHERE id = ?", NOW, id);
  return id;
}
/** Puts the book in Recently deleted, as wipe.markDeleted does. */
function deleteBookHere(db: SqlDb, child: string): void {
  db.run('INSERT INTO settings (key, value) VALUES (?, ?)', BOOK_DELETED_PREFIX + child, NOW);
}
/** Brings it back, as wipe.unmarkDeleted does (store.restoreBook then calls claimRestoredBook). */
function restoreBookHere(db: SqlDb, child: string): void {
  db.run('DELETE FROM settings WHERE key = ?', BOOK_DELETED_PREFIX + child);
}
const opsOf = (db: SqlDb, id: string) =>
  db.all<{ type: string }>('SELECT type FROM sync_outbox WHERE entity_id = ? ORDER BY lane, seq', id).map((r) => r.type);
const stateOf = (db: SqlDb, table: 'children' | 'entries', id: string) =>
  db.get<{ s: string }>(`SELECT ${table === 'children' ? 'server_state' : 'sync_state'} AS s FROM ${table} WHERE id = ?`, id)?.s;

describe('BL-2307: a book in Recently deleted is never sent again', () => {
  it.each([
    ['a new epoch', { reset: true, epoch: 2, epoch_started_at: NOW }],
    ['a cursor ahead of the server', { reset: true, reason: 'cursor_ahead', epoch: 1, epoch_started_at: NOW }],
  ] as const)('[TDD 06 P-1] the epoch reset (%s) re-sends the live book and its letters, never the deleted one', (_, res) => {
    const db = signedInPhone();
    const live = book(db, 'Asha', 'synced');
    const gone = book(db, 'Dev', 'synced');
    const liveLetter = syncedLetter(db, live, 'Asha, you laughed at the rain today.');
    const goneLetter = syncedLetter(db, gone, 'Dev, you clapped for the bath.');
    deleteBookHere(db, gone);
    writeSetting(db, 'sync.epoch', '1');

    let queued = 0;
    db.transaction(() => {
      queued = enterRestoreMode(db, res as Parameters<typeof enterRestoreMode>[1], ctx);
    });

    expect(opsOf(db, live)).toEqual(['book.create']);
    expect(opsOf(db, liveLetter)).toEqual(['entry.reupload']);
    expect(opsOf(db, gone)).toEqual([]); // M1
    expect(opsOf(db, goneLetter)).toEqual([]); // M2
    expect(queued).toBe(1);
    expect(stateOf(db, 'entries', goneLetter)).toBe('synced'); // untouched, not 'pending' for an op that does not exist
  });

  it('restoring a letter of a book in Recently deleted queues no entry.restore and no words; a live book still does', () => {
    const db = signedInPhone();
    const live = book(db, 'Asha', 'synced');
    const gone = book(db, 'Dev', 'synced');
    // Both letters were deleted and the server took the delete (no op left, server version kept).
    const liveLetter = syncedLetter(db, live, 'Asha, you laughed at the rain today.');
    const goneLetter = syncedLetter(db, gone, 'Dev, you clapped for the bath.');
    db.run('UPDATE entries SET deleted_at = ? WHERE id IN (?, ?)', NOW, liveLetter, goneLetter);
    deleteBookHere(db, gone);

    db.transaction(() => {
      // As store.undeleteEntry does: the row comes back, then the restore is queued in the same transaction.
      db.run('UPDATE entries SET deleted_at = NULL WHERE id IN (?, ?)', liveLetter, goneLetter);
      enqueueEntryRestore(db, liveLetter, ctx);
      enqueueEntryRestore(db, goneLetter, ctx);
    });

    expect(opsOf(db, liveLetter)).toEqual(['entry.restore', 'entry.upsert']);
    expect(opsOf(db, goneLetter)).toEqual([]); // M3
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox WHERE book_id = ?', gone)!.n).toBe(0);
  });

  it('[BL-2261] a letter deleted before its book, then restored: the unsent delete is dropped first, and nothing goes up', () => {
    const db = signedInPhone();
    const gone = book(db, 'Dev', 'synced');
    const goneLetter = syncedLetter(db, gone, 'Dev, you clapped for the bath.');
    // The letter is deleted while its book is live: an entry.delete waits, never sent.
    db.transaction(() => {
      db.run('UPDATE entries SET deleted_at = ? WHERE id = ?', NOW, goneLetter);
      enqueueEntryDelete(db, goneLetter, ctx);
    });
    expect(opsOf(db, goneLetter)).toEqual(['entry.delete']);
    // Then the whole book goes to Recently deleted, and the letter is brought back.
    deleteBookHere(db, gone);
    db.transaction(() => {
      db.run('UPDATE entries SET deleted_at = NULL WHERE id = ?', goneLetter);
      enqueueEntryRestore(db, goneLetter, ctx);
    });
    // The delete the server never saw is gone (the book guard sits after that drop, outbox.ts), and nothing else is queued.
    expect(opsOf(db, goneLetter)).toEqual([]);
  });

  it('a refused book in Recently deleted stays refused when its retry is asked for; a live refused book is sent', () => {
    const db = signedInPhone();
    const live = book(db, 'Asha', 'refused');
    const gone = book(db, 'Dev', 'refused');
    const liveLetter = letter(db, live, 'Asha, you laughed at the rain today.');
    const goneLetter = letter(db, gone, 'Dev, you clapped for the bath.');
    deleteBookHere(db, gone);

    retryRefusedBook(db, live, ctx);
    retryRefusedBook(db, gone, ctx);

    expect(stateOf(db, 'children', live)).toBe('pending');
    expect(opsOf(db, live)).toEqual(['book.create']);
    expect(opsOf(db, liveLetter)).toEqual(['entry.upsert']);
    expect(stateOf(db, 'children', gone)).toBe('refused'); // M4
    expect(opsOf(db, gone)).toEqual([]); // M4
    expect(opsOf(db, goneLetter)).toEqual([]);
  });

  it('restoring the book from Recently deleted afterwards still sends it: nothing is stranded', () => {
    const db = signedInPhone();
    // The book Recently deleted can hold on a signed-in phone today: deleted before the first sign-in, so left 'local'
    // (BL-559). The epoch reset sends nothing of it; restoring it claims it whole.
    const local = book(db, 'Dev', 'local');
    const localLetter = letter(db, local, 'Dev, you clapped for the bath.');
    const refused = book(db, 'Asha', 'refused');
    const refusedLetter = letter(db, refused, 'Asha, you laughed at the rain today.');
    deleteBookHere(db, local);
    deleteBookHere(db, refused);
    writeSetting(db, 'sync.epoch', '1');
    db.transaction(() => {
      enterRestoreMode(db, { reset: true, epoch: 2, epoch_started_at: NOW }, ctx);
    });
    retryRefusedBook(db, refused, ctx);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox')!.n).toBe(0);

    db.transaction(() => {
      restoreBookHere(db, local);
      claimRestoredBook(db, local, ctx);
      restoreBookHere(db, refused);
      claimRestoredBook(db, refused, ctx); // claims only a 'local' book: the refused one waits for its retry, as before
    });
    expect(opsOf(db, local)).toEqual(['book.create', 'prefs.upsert']);
    expect(opsOf(db, localLetter)).toEqual(['entry.upsert']);
    expect(stateOf(db, 'children', refused)).toBe('refused');

    retryRefusedBook(db, refused, ctx);
    expect(stateOf(db, 'children', refused)).toBe('pending');
    expect(opsOf(db, refused)).toEqual(['book.create']);
    expect(opsOf(db, refusedLetter)).toEqual(['entry.upsert']);
  });
});
