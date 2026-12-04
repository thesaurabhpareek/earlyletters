/// <reference types="node" />
/**
 * BL-2261 (FU-10d remainder): one definition of "this book is not in Recently deleted". The key `book.deletedAt.<id>` and
 * its NOT EXISTS test live in db/repos/book-deleted.ts only; wipe.ts, children.ts, sync (ownership, outbox, merge),
 * backup and Find read them from there. Before, the SQL was written out in five files and the key in six, so one edit
 * could leave a path that sends or backs up a deleted book. The behaviour of each path is tested where it lives
 * (sync-deleted-stays-deleted, backup and Find tests); here the helper runs over node:sqlite and the source is read for
 * copies. Fictional family "Asha" only.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOOK_DELETED_PREFIX, bookNotDeletedSql } from '../src/lib/db/repos/book-deleted';
import { BOOK_DELETED_PREFIX as FROM_WIPE, BOOK_NOT_DELETED_SQL } from '../src/lib/db/repos/wipe';
import { nodeDb } from './helpers/node-db';

const SRC = join(__dirname, '..', 'src');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
}
/** Source with comments out, so a mention in a comment neither counts nor hides a copy. */
const code = (p: string) => readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const all = files(SRC).map((p) => ({ path: relative(SRC, p), src: code(p) }));
const HOME = 'lib/db/repos/book-deleted.ts';

describe('[BL-2261] one "book not deleted" helper', () => {
  it('the helper keeps a live book and a bookless row, and drops a book in Recently deleted', () => {
    const { db } = nodeDb();
    db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE t (id TEXT, child_id TEXT)');
    db.run('INSERT INTO t VALUES (?, ?), (?, ?), (?, ?)', 'e1', 'asha', 'e2', 'dev', 'e3', null);
    db.run('INSERT INTO settings VALUES (?, ?)', BOOK_DELETED_PREFIX + 'dev', '2026-12-04T09:00:00.000Z');
    const kept = db.all<{ id: string }>(`SELECT id FROM t WHERE ${bookNotDeletedSql('t.child_id')} ORDER BY id`).map((r) => r.id);
    expect(kept).toEqual(['e1', 'e3']);
    // A bound id works too (outbox.ts bookTakesUploads).
    expect(db.get(`SELECT 1 AS n WHERE ${bookNotDeletedSql('?')}`, 'dev')).toBeNull();
    expect(db.get(`SELECT 1 AS n WHERE ${bookNotDeletedSql('?')}`, 'asha')).not.toBeNull();
  });

  it('wipe.ts keeps its names, read from the one helper', () => {
    expect(FROM_WIPE).toBe(BOOK_DELETED_PREFIX);
    expect(BOOK_NOT_DELETED_SQL).toBe(bookNotDeletedSql('c.id'));
  });

  it('no other file spells the key or writes the NOT EXISTS test itself', () => {
    const spellsKey = all.filter((f) => f.path !== HOME && /['"`]book\.deletedAt\.['"`]/.test(f.src)).map((f) => f.path);
    expect(spellsKey).toEqual([]);
    const writesTest = all
      .filter((f) => f.path !== HOME && /NOT EXISTS\s*\(\s*SELECT 1 FROM settings\b[^)]*BOOK_DELETED_PREFIX/.test(f.src))
      .map((f) => f.path);
    expect(writesTest).toEqual([]);
    // And no local alias stands in for it: each user calls bookNotDeletedSql by name.
    const aliases = all.filter((f) => /=\s*bookNotDeletedSql\s*;/.test(f.src)).map((f) => f.path);
    expect(aliases).toEqual([]);
  });

  it('the files that ask about a deleted book all take the helper', () => {
    const users = [
      'lib/db/repos/wipe.ts',
      'lib/sync/ownership.ts',
      'lib/sync/outbox.ts',
      'lib/sync/merge.ts',
      'lib/backup/local-store.ts',
      'lib/find/sources.ts',
      'lib/db/repos/entries.ts',
    ];
    for (const u of users) {
      const f = all.find((x) => x.path === u);
      expect(f?.src, u).toMatch(/import \{[^}]*\bbookNotDeletedSql\b[^}]*\} from '[./]*(db\/repos\/)?book-deleted';/);
      expect(f?.src, u).toMatch(/\bbookNotDeletedSql\(/);
    }
  });
});
