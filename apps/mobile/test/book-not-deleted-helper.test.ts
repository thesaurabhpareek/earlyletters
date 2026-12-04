/// <reference types="node" />
/**
 * BL-2261: one "book not deleted" check. Whether a book is in Recently deleted on this phone (D-085; a
 * `book.deletedAt.<id>` row in settings) is asked in SQL by one module, db/repos/book-deleted.ts, and every path that
 * leaves such a book out uses it: Erase this phone's count and the book lists (wipe.ts), the first sign-in claim and the
 * refused-book retry (sync/ownership.ts), the backup source (backup/local-store.ts), the upload guard
 * (sync/outbox.ts bookTakesUploads) and the Find view (find/sources.ts). A hand-written copy that drifts (another prefix,
 * a lost NOT) sends a deleted book up, backs it up or finds its letters, or hides a live book.
 *
 * Four kinds of check:
 *  - source: each path imports a builder from book-deleted.ts, calls it, and holds no hand-written copy of the
 *    condition (in upper or lower case SQL); across apps/mobile/src no other file holds one either, except the ones
 *    listed in LEFT_FOR_LATER, and no file but wipe.ts (which writes and lists the keys) names BOOK_DELETED_PREFIX at
 *    all; wipe.ts isDeleted asks the helper; every call of a builder under apps/mobile/src, however the builder is
 *    imported, passes a plain single-quoted literal from SRC_BOOK_IDS (a cast gets round a type, not this);
 *  - type: the builders take only the book id SQL in BookIdSql, never a string read from data, and never `NULL`
 *    (tsc checks this file);
 *  - behaviour: the builders' SQL picks the right books on a real store (node:sqlite with the app's migrations), a
 *    letter with no book is kept, and the paths that answer a yes or no (wipe.isDeleted, outbox.bookTakesUploads)
 *    answer from it (test/backup-skips-deleted-book.test.ts does the same for the backup source);
 *  - text: the builders write exactly the SQL the copies held, so the Find view and every query are unchanged.
 *
 * Mutants this was checked against (each turned a test here red): a hand-written copy put back in each path in turn,
 * and the builder's condition changed (another prefix; NOT dropped). After the reviews of #2368: each copy shape that
 * COPY_SHAPES lists, put into wipe.ts isDeleted and into children.ts (a file outside the five paths), and the builders'
 * parameter widened back to `string` (tsc). After the reviews of #2380: a correct copy in lower case SQL in wipe.ts
 * onlyOnThisPhone; five ways round the type, each in a file under src (`x as BookIdSql`, a template cast, a
 * `(s: string): BookIdSql` function, an `any` parameter, a `Record<string, BookIdSql>` lookup), which tsc accepts;
 * local-store.ts passing `NULL` (tsc). Fictional family "Asha" only.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrate } from '../src/lib/db/migrations';
import { BOOK_DELETED_PREFIX, bookDeletedSql, bookNotDeletedSql, type BookIdSql } from '../src/lib/db/repos/book-deleted';
import { BOOK_NOT_DELETED_SQL, isDeleted, markDeleted, unmarkDeleted } from '../src/lib/db/repos/wipe';
import type { SqlDb } from '../src/lib/db/sql';
import { bookTakesUploads } from '../src/lib/sync/outbox';
import { nodeDb } from './helpers/node-db';
import { insertBook } from './helpers/store-fixture';
import { stripComments } from './helpers/strip-comments';

const SRC = join(__dirname, '..', 'src');
const HELPER = 'lib/db/repos/book-deleted.ts';

/** The paths BL-2261 moved onto the helper. `ownsKey`: the module that writes and lists the keys may name the prefix. */
const PATHS: { file: string; ownsKey?: boolean }[] = [
  { file: 'lib/db/repos/wipe.ts', ownsKey: true },
  { file: 'lib/sync/ownership.ts' },
  { file: 'lib/backup/local-store.ts' },
  { file: 'lib/sync/outbox.ts' },
  { file: 'lib/find/sources.ts' },
];

/**
 * Copies of the condition not yet moved onto the helper, each with why. Shrink-only: an entry whose file no longer
 * holds a copy fails the test, so the list is cut when the copy goes.
 */
const LEFT_FOR_LATER: Record<string, string> = {
  // BL-2307's notInRecentlyDeleted (enterRestoreMode). The file is also changed by another open PR, so BL-2261 left it.
  'lib/sync/merge.ts': 'enterRestoreMode notInRecentlyDeleted',
};

const WIPE = 'lib/db/repos/wipe.ts';

/*
 * A hand-written copy is a read of `settings` (a SELECT, any select list; a DELETE or INSERT is not a test) whose key is
 * compared, with `=` or `IN`, to a key built from the prefix. The prefix reaches the key in one of three ways, and each
 * is matched however it is spelled (template `${...}`, string `+`, the literal):
 *  - in the SQL text: `key = '${BOOK_DELETED_PREFIX}' || c.id`, `key = 'book.deletedAt.${id}'`,
 *    `key = '` + BOOK_DELETED_PREFIX + `' || c.id`, `key IN ('${BOOK_DELETED_PREFIX}' || c.id)`, or the other way round,
 *    `'${BOOK_DELETED_PREFIX}' || c.id = s.key` and `... NOT IN (SELECT key FROM settings)`;
 *  - as the bound value of `key = ?` or `key IN (?)` in the same call: `BOOK_DELETED_PREFIX + id`,
 *    `${BOOK_DELETED_PREFIX}${id}`, `'book.deletedAt.' + id`;
 *  - as a local built in the statement just before that call (`const key = BOOK_DELETED_PREFIX + id;`).
 * The read of settings (SETTINGS_READ) never crosses a backtick or a `;`, so it stays inside one template. The rest of
 * a shape may cross a backtick (to reach the bound values after the template ends, or a `' + BOOK_DELETED_PREFIX + '`
 * join) but not a `;`, so it stays in one statement; the local shape alone crosses the one `;` that ends the local.
 * Every shape ignores case, so lower case SQL (`select 1 from settings s where s.key = ...`) is a copy too.
 */
const P = String.raw`(?:\\?'(?:\$\{\s*BOOK_DELETED_PREFIX\b|book\.deletedAt\.|['"${'`'}]\s*\+\s*BOOK_DELETED_PREFIX\b))`;
const SETTINGS_READ = String.raw`\bSELECT\b[^${'`'};]*?\bFROM\s+settings\b[^${'`'};]*?\bWHERE\b[^${'`'};]*?`;
const KEY_IS_PARAM = String.raw`\bkey\s*(?:==?\s*\?|IN\s*\(\s*\?[\s?,]*\))`;
const NAMES_PREFIX = String.raw`(?:BOOK_DELETED_PREFIX|book\.deletedAt\.)`;
const COPY_SHAPES: { shape: string; re: RegExp }[] = [
  { shape: 'key compared to the prefix in the SQL text', re: new RegExp(String.raw`${SETTINGS_READ}\bkey\s*(?:==?|IN\s*\()\s*${P}`, 'i') },
  { shape: 'prefix || id compared to key in the SQL text', re: new RegExp(String.raw`${SETTINGS_READ}${P}[^;]*?'\s*\|\|\s*[\w.?]+\)?\s*==?\s*(?:\w+\.)?key\b`, 'i') },
  { shape: 'prefix || id [NOT] IN (SELECT key FROM settings)', re: new RegExp(String.raw`${P}[^;]*?'\s*\|\|\s*[\w.?]+\)?\s+(?:NOT\s+)?IN\s*\(\s*SELECT\s+(?:\w+\.)?key\s+FROM\s+settings\b`, 'i') },
  { shape: 'key = ? bound to a key built from the prefix', re: new RegExp(String.raw`${SETTINGS_READ}${KEY_IS_PARAM}[^;]{0,300}?${NAMES_PREFIX}`, 'i') },
  { shape: 'key = ? bound to a local built from the prefix', re: new RegExp(String.raw`${NAMES_PREFIX}[^;]*;[^;]*?${SETTINGS_READ}${KEY_IS_PARAM}`, 'i') },
];

const code = (file: string) => stripComments(readFileSync(join(SRC, file), 'utf8'));
/** The shapes of hand-written copy `src` holds, empty when none. */
const copyShapes = (src: string) => COPY_SHAPES.filter(({ re }) => re.test(src)).map(({ shape }) => shape);
const handWrittenCopy = (src: string) => copyShapes(src).length > 0;

/** The local names a file gives `bookNotDeletedSql` and `bookDeletedSql` when it imports them from book-deleted.ts. */
function importedBuilders(src: string): string[] {
  const names: string[] = [];
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'(?:\.\/|(?:\.\.\/)+(?:db\/)?(?:repos\/)?)book-deleted'/g)) {
    for (const part of m[1].split(',')) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if (orig === 'bookNotDeletedSql' || orig === 'bookDeletedSql') names.push((alias ?? orig).trim());
    }
  }
  return names;
}

/** The local name a file gives one builder when it imports it from book-deleted.ts, or null. */
function builderName(src: string, builder: 'bookNotDeletedSql' | 'bookDeletedSql'): string | null {
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'(?:\.\/|(?:\.\.\/)+(?:db\/)?(?:repos\/)?)book-deleted'/g)) {
    for (const part of m[1].split(',')) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if (orig === builder) return (alias ?? orig).trim();
    }
  }
  return null;
}

/**
 * The book id SQL a file under apps/mobile/src may pass to a builder, each as a plain single-quoted literal. It is
 * exactly BookIdSql (tsc checks both ways), so a new column is added to the type and here together.
 */
const SRC_BOOK_IDS = ['?', 'c.id', 'children.id', 'entries.child_id', 'drafts.child_id'] as const satisfies readonly BookIdSql[];
const everyBookIdListed: [Exclude<BookIdSql, (typeof SRC_BOOK_IDS)[number]>] extends [never] ? true : false = true;

const BUILDERS = ['bookNotDeletedSql', 'bookDeletedSql'];
/** A module specifier that names book-deleted.ts, however the path to it is written. */
const BOOK_DELETED_MODULE = String.raw`['"](?:[^'"\n]*\/)?book-deleted(?:\.tsx?)?['"]`;
const escapeRe = (name: string) => name.replace(/\$/g, '\\$');

/**
 * Every use of a builder in `src` that is not a call with a plain literal from SRC_BOOK_IDS, empty when none. A builder
 * reaches a file through `import { ... } from` (renamed or not) or `import * as ns from` book-deleted.ts; any other
 * form (a default import, `export ... from`, `require`, `import()`) is refused, since the check could not follow it.
 * Each reference to a builder's local name must be `name('<literal>')`: an identifier, a cast, a template, a call, a
 * lookup or the builder passed as a value is refused, since each lets SQL that is not on the list reach the text.
 */
function builderMisuses(src: string): string[] {
  const named: string[] = [];
  const spaces: string[] = [];
  let rest = src.replace(new RegExp(String.raw`\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*${BOOK_DELETED_MODULE}`, 'g'), (_m, list: string) => {
    for (const part of list.split(',')) {
      const [orig, alias] = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      if (BUILDERS.includes(orig)) named.push((alias ?? orig).trim());
    }
    return '';
  });
  rest = rest.replace(new RegExp(String.raw`\bimport\s+(?:type\s+)?\*\s*as\s+([\w$]+)\s+from\s*${BOOK_DELETED_MODULE}`, 'g'), (_m, ns: string) => {
    spaces.push(ns);
    return '';
  });
  const out: string[] = [];
  if (new RegExp(BOOK_DELETED_MODULE).test(rest)) out.push('reaches book-deleted.ts by a form other than import { } or import * as');
  const literalCall = String.raw`\s*\(\s*'([^'\\\n]*)'\s*\)`;
  const checkCall = (at: number, label: string) => {
    const m = new RegExp(`^${literalCall}`).exec(rest.slice(at));
    if (!m) out.push(`${label} is used other than as a call with one plain literal: ${rest.slice(at - label.length, at + 50).trim()}`);
    else if (!(SRC_BOOK_IDS as readonly string[]).includes(m[1])) out.push(`${label}('${m[1]}'): not in SRC_BOOK_IDS`);
  };
  for (const name of named) {
    for (const m of rest.matchAll(new RegExp(String.raw`(?<![\w$.])${escapeRe(name)}(?![\w$])`, 'g'))) checkCall(m.index + name.length, name);
  }
  for (const ns of spaces) {
    for (const m of rest.matchAll(new RegExp(String.raw`(?<![\w$.])${escapeRe(ns)}(?![\w$])(\s*\.\s*([\w$]+))?`, 'g'))) {
      if (!m[2]) out.push(`${ns} (import * as) is used other than as ${ns}.<member>`);
      else if (BUILDERS.includes(m[2])) checkCall(m.index + m[0].length, `${ns}.${m[2]}`);
    }
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) ? [relative(SRC, p).split('\\').join('/')] : [];
  });
}

describe('BL-2261: every Recently deleted path uses the one helper (source)', () => {
  it.each(PATHS)('$file imports a builder from book-deleted.ts and calls it', ({ file }) => {
    const src = code(file);
    const names = importedBuilders(src);
    expect(names.length, `${file} imports nothing from book-deleted.ts`).toBeGreaterThan(0);
    const calls = names.filter((n) => new RegExp(`\\b${n}\\(`).test(src));
    expect(calls.length, `${file} imports ${names.join(', ')} but never calls it`).toBeGreaterThan(0);
  });

  it.each(PATHS)('$file holds no hand-written copy of the condition', ({ file, ownsKey }) => {
    const src = code(file);
    expect(handWrittenCopy(src), `${file} writes the Recently deleted test by hand`).toBe(false);
    if (!ownsKey) {
      // Only wipe.ts writes and lists the keys; a path that names the prefix is building the test itself.
      expect(src).not.toMatch(/BOOK_DELETED_PREFIX/);
      expect(src).not.toMatch(/book\.deletedAt\./);
    }
  });

  it('no other file under apps/mobile/src writes the condition by hand, or names the key prefix as a literal', () => {
    const offenders = sourceFiles(SRC)
      .filter((f) => f !== HELPER && !(f in LEFT_FOR_LATER))
      .flatMap((f) => {
        const src = code(f);
        return [...copyShapes(src), ...(/book\.deletedAt\./.test(src) ? ['the key prefix as a literal'] : [])].map((why) => `${f}: ${why}`);
      });
    expect(offenders).toEqual([]);
  });

  it('no file under apps/mobile/src but wipe.ts names BOOK_DELETED_PREFIX, and none renames it', () => {
    // Only wipe.ts writes, lists and removes the keys. Anywhere else, the prefix is only ever needed to build the
    // Recently deleted test by hand, in whatever shape, so naming it at all is the copy.
    const offenders = sourceFiles(SRC)
      .filter((f) => f !== HELPER && !(f in LEFT_FOR_LATER))
      .filter((f) => {
        const src = code(f);
        return (f !== WIPE && /\bBOOK_DELETED_PREFIX\b/.test(src)) || /\bBOOK_DELETED_PREFIX\s+as\b/.test(src);
      });
    expect(offenders).toEqual([]);
  });

  it('wipe.ts isDeleted asks the helper and builds no key of its own', () => {
    // wipe.ts may name the prefix (it writes the keys), so the scan above cannot tell its yes-or-no read from a copy.
    const src = code(WIPE);
    const start = src.search(/export\s+function\s+isDeleted\s*\(/);
    expect(start, 'wipe.ts has no isDeleted').toBeGreaterThanOrEqual(0);
    const end = src.indexOf('\n}', start);
    const body = src.slice(start, end === -1 ? undefined : end);
    const name = builderName(src, 'bookDeletedSql');
    expect(name, 'wipe.ts does not import bookDeletedSql').not.toBeNull();
    expect(body).toMatch(new RegExp(`\\b${name}\\('\\?'\\)`));
    expect(body).not.toMatch(/BOOK_DELETED_PREFIX|book\.deletedAt\.|\bFROM\s+settings\b/);
  });

  it('every call of a builder under apps/mobile/src passes a plain literal from SRC_BOOK_IDS (a cast gets round the type)', () => {
    expect(everyBookIdListed).toBe(true);
    const offenders = sourceFiles(SRC)
      .filter((f) => f !== HELPER)
      .flatMap((f) => builderMisuses(code(f)).map((why) => `${f}: ${why}`));
    expect(offenders).toEqual([]);
    // The scan sees the calls it is guarding: 11 in the five paths today (ownership.ts through a renamed import).
    const calls = PATHS.map(({ file }) => {
      const src = code(file);
      return importedBuilders(src).reduce((n, name) => n + [...src.matchAll(new RegExp(`(?<![\\w$.])${escapeRe(name)}\\s*\\(`, 'g'))].length, 0);
    });
    expect(calls.reduce((a, b) => a + b, 0)).toBe(11);
  });

  it('book-deleted.ts exports only the prefix, the id type and the two builders, and calls a builder only as bookDeletedSql(bookIdSql)', () => {
    // A wrapper added to the helper that takes a string would get round the literal check above.
    const src = code(HELPER);
    expect([...src.matchAll(/\bexport\s+(?:declare\s+)?(?:const|let|var|function|class|enum|interface|type)\s+([\w$]+)/g)].map((m) => m[1]).sort()).toEqual(
      ['BOOK_DELETED_PREFIX', 'BookIdSql', 'bookDeletedSql', 'bookNotDeletedSql'].sort(),
    );
    expect(src).not.toMatch(/\bexport\s*(?:\{|\*|default\b)/);
    expect([...src.matchAll(/(?<!function\s)\b(bookNotDeletedSql|bookDeletedSql)\s*\(([^)]*)\)/g)].map((m) => `${m[1]}(${m[2]})`)).toEqual([
      'bookDeletedSql(bookIdSql)',
    ]);
    expect(src).not.toMatch(/\sas\s/);
  });

  it.each(Object.keys(LEFT_FOR_LATER))('%s is still listed in LEFT_FOR_LATER only while it holds a copy (shrink-only)', (file) => {
    expect(handWrittenCopy(code(file)), `${file} no longer holds a copy: take it out of LEFT_FOR_LATER`).toBe(true);
  });

  it('book-deleted.ts imports nothing, so find/sources.ts can use it without an import cycle', () => {
    expect(code(HELPER)).not.toMatch(/^\s*import\b/m);
  });
});

describe('BL-2261: the helper picks the right books on a real store (behaviour)', () => {
  const NOW = '2026-12-04T09:00:00.000Z';
  const LIVE = '0199a000-0000-7000-8000-000000000001';
  const BINNED = '0199a000-0000-7000-8000-000000000002';
  const ERASING_ONLY = '0199a000-0000-7000-8000-000000000003';
  let n = 10;
  const ctx = (db: SqlDb) => ({ db, now: () => NOW, newId: () => `0199a000-0000-7000-8000-${String(++n).padStart(12, '0')}` });

  /** Three Asha books: one live, one in Recently deleted, one with only an erase mark (another prefix, not deleted). */
  function ashaPhone(): SqlDb {
    const { db } = nodeDb();
    migrate(db, { now: NOW, newId: ctx(db).newId });
    insertBook(db, { id: LIVE, name: 'Asha', at: NOW });
    insertBook(db, { id: BINNED, name: 'Asha', at: NOW });
    insertBook(db, { id: ERASING_ONLY, name: 'Asha', at: NOW });
    expect(markDeleted(ctx(db), BINNED)).toBe(true);
    db.run('INSERT INTO settings (key, value) VALUES (?, ?)', `book.erasing.${ERASING_ONLY}`, NOW);
    // A key that only starts with a book's deleted key is another key: it must not mark that book.
    db.run('INSERT INTO settings (key, value) VALUES (?, ?)', `${BOOK_DELETED_PREFIX}${LIVE}x`, NOW);
    return db;
  }
  const ids = (db: SqlDb, where: string) => db.all<{ id: string }>(`SELECT c.id FROM children c WHERE ${where} ORDER BY c.id`).map((r) => r.id);

  it('[D-085] bookNotDeletedSql keeps the live books and leaves out the one in Recently deleted; bookDeletedSql is its exact opposite', () => {
    const db = ashaPhone();
    expect(ids(db, bookNotDeletedSql('c.id'))).toEqual([LIVE, ERASING_ONLY]);
    expect(ids(db, bookDeletedSql('c.id'))).toEqual([BINNED]);
    expect(ids(db, BOOK_NOT_DELETED_SQL)).toEqual([LIVE, ERASING_ONLY]); // children.ts LISTED and wipe.ts onlyOnThisPhone
  });

  it('a letter with no book (child_id NULL) is never in Recently deleted, so bookNotDeletedSql keeps it', () => {
    // Asked through a real column on a real row whose value is NULL, so no caller ever needs to pass `NULL` itself.
    const db = ashaPhone();
    const NO_BOOK = '0199a000-0000-7000-8000-000000000101';
    const OF_LIVE = '0199a000-0000-7000-8000-000000000102';
    const OF_BINNED = '0199a000-0000-7000-8000-000000000103';
    for (const [id, childId] of [[NO_BOOK, null], [OF_LIVE, LIVE], [OF_BINNED, BINNED]] as const) {
      db.run(
        `INSERT INTO entries (id, kind, occurred_on, captured_at, capture_mode, edit_level, engine_version, raw_transcript, machine_edits,
           final_text, updated_at, child_id)
         VALUES (?, 'letter', '2026-12-04', ?, 'typed', 'light', 1, '', '[]', 'Asha found the big puddle.', ?, ?)`,
        id, NOW, NOW, childId,
      );
    }
    const letters = (where: string) => db.all<{ id: string }>(`SELECT id FROM entries WHERE ${where} ORDER BY id`).map((r) => r.id);
    expect(letters('child_id IS NULL')).toEqual([NO_BOOK]);
    expect(letters(bookNotDeletedSql('entries.child_id'))).toEqual([NO_BOOK, OF_LIVE]);
    expect(letters(bookDeletedSql('entries.child_id'))).toEqual([OF_BINNED]);
  });

  it('the ? form answers for the book passed in, and follows a delete and a restore', () => {
    const db = ashaPhone();
    const deleted = (id: string) => db.get<{ n: number }>(`SELECT 1 AS n WHERE ${bookDeletedSql('?')}`, id) !== null;
    expect([LIVE, BINNED, ERASING_ONLY].map(deleted)).toEqual([false, true, false]);
    expect(unmarkDeleted(ctx(db), BINNED)).toBe(true);
    expect(deleted(BINNED)).toBe(false);
  });

  it('[BL-2307] wipe.isDeleted and outbox.bookTakesUploads answer from it: the deleted book takes no uploads, the live one does', () => {
    const db = ashaPhone();
    expect([LIVE, BINNED, ERASING_ONLY].map((id) => isDeleted(ctx(db), id))).toEqual([false, true, false]);
    expect([LIVE, BINNED, ERASING_ONLY].map((id) => bookTakesUploads(db, id))).toEqual([true, false, true]);
    expect(bookTakesUploads(db, null)).toBe(true); // a letter with no book is decided elsewhere, as before
    expect(unmarkDeleted(ctx(db), BINNED)).toBe(true);
    expect(isDeleted(ctx(db), BINNED)).toBe(false);
    expect(bookTakesUploads(db, BINNED)).toBe(true);
  });
});

describe('BL-2261: the builders take only known book id SQL (type)', () => {
  it('a column outside BookIdSql, or a string read from data, does not compile (tsc checks each @ts-expect-error)', () => {
    // Never called: these lines are for the type checker. If the parameter were widened back to `string`, the
    // expected errors below would be unused directives and `npm run typecheck` would fail.
    const refused = (fromData: string): string[] => [
      // @ts-expect-error a column not in BookIdSql (another alias) is refused until it is added there
      bookDeletedSql('e.child_id'),
      // @ts-expect-error a book id read from data must be bound as `?`, never written into the SQL text
      bookNotDeletedSql(fromData),
      // @ts-expect-error nor interpolated into it
      bookNotDeletedSql(`'${fromData}'`),
      // @ts-expect-error NULL makes "not deleted" true for every row, so it would turn the check off
      bookNotDeletedSql('NULL'),
    ];
    expect(typeof refused).toBe('function');
    expect(SRC_BOOK_IDS.map((id) => bookNotDeletedSql(id)).every((sql) => sql.startsWith('NOT EXISTS ('))).toBe(true);
  });
});

describe('BL-2261: no behaviour change (text)', () => {
  it('the builders write exactly the SQL the hand-written copies held, so the Find view text and every query are unchanged', () => {
    expect(BOOK_DELETED_PREFIX).toBe('book.deletedAt.');
    expect(bookNotDeletedSql('c.id')).toBe("NOT EXISTS (SELECT 1 FROM settings s WHERE s.key = 'book.deletedAt.' || c.id)");
    expect(bookNotDeletedSql('entries.child_id')).toBe("NOT EXISTS (SELECT 1 FROM settings s WHERE s.key = 'book.deletedAt.' || entries.child_id)");
    expect(BOOK_NOT_DELETED_SQL).toBe(bookNotDeletedSql('c.id'));
  });
});
