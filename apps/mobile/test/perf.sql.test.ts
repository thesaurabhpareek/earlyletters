/// <reference types="node" />
/**
 * BL-1402: the phone's local store at five years of use, timed on the SQL path.
 *
 * This times the app's real local database (node:sqlite with the app's MIGRATIONS, the repos the Book and
 * Tonight screens read through) on a CI machine. It is NOT a phone figure: phone timings come from the
 * Maestro runs (BL-1403) and the device run (BL-044). The budgets are BL-408's, not new ones.
 * Fixture: 2,000 letters for the fictional family Asha (two children, 1,000 each, over five years).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// child-store reads the native store; chapters.ts uses only its signature rule (as test/book-chapters.test.ts does).
vi.mock('@/components/child/child-store', () => ({ authorOf: (e: { authorSignsAs?: string }, c: { signsAs: string }) => e.authorSignsAs ?? c.signsAs }));
// [BL-2227] the store facade over node:sqlite, as test/store.facade.test.ts opens it.
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));

import { BOOK_PAGE, createBookPages, type RangeRead } from '../src/components/book/book-pages.logic';
import { firstSeen, parseSeen, watchBook, withLeaving, type BookRead } from '../src/components/book/book.logic';
import { bookIsShared, resetBookWritersForTest } from '../src/components/book/book-writers';
import * as store from '../src/lib/store';
import { bookChapters } from '../src/components/book/chapters';
import { monthRows } from '../src/components/book/book-page.logic';
import { entries, children, letters, settings } from '../src/lib/db/repos';
import { readRoom, type Room } from '../src/lib/tonight/room';
import { readChildren } from '../src/components/child/use-children';
import { fixture, insertBook, letter } from './helpers/store-fixture';

/** The one place the budgets and the sample count are named (BL-408, PRD 7.1). */
export const BUDGETS = { chapterMs: 500, saveMs: 200, switchMs: 300 } as const;
export const SAMPLES = 40;
export const LETTERS_TOTAL = 2000;
export const CHAPTER_SIZE = 60;

const ASHA = 'child-asha';
const NIA = 'child-nia';

/** Nearest-rank p95. */
export function p95(samples: number[]): number {
  const s = [...samples].sort((a, b) => a - b);
  return s[Math.ceil(0.95 * s.length) - 1];
}

/** Times `fn` `n` times; returns the elapsed milliseconds of each run. */
export function time(n: number, fn: (i: number) => void): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    fn(i);
    out.push(performance.now() - t);
  }
  return out;
}

/** True when the p95 of the samples is inside the budget. */
export const within = (samples: number[], budgetMs: number): boolean => p95(samples) <= budgetMs;

const day = (i: number): string => {
  // 1,000 letters per child spread over five years (about 1.8 days apart), from 2021-11-01.
  const d = new Date(Date.UTC(2021, 10, 1) + Math.floor((i * 1826) / 1000) * 86_400_000);
  return d.toISOString().slice(0, 10);
};

function seeded() {
  const f = fixture();
  insertBook(f.db, { id: ASHA, name: 'Asha', birthday: '2021-10-01' });
  insertBook(f.db, { id: NIA, name: 'Nia', birthday: '2021-10-01' });
  settings.setSetting(f.ctx, 'activeChildId', ASHA);
  f.db.transaction(() => {
    for (let i = 0; i < LETTERS_TOTAL; i++) {
      const childId = i % 2 === 0 ? ASHA : NIA;
      const n = Math.floor(i / 2);
      entries.upsert(
        f.ctx,
        letter({
          id: `0199a5b0-0000-7000-8000-${i.toString(16).padStart(12, '0')}`,
          childId,
          occurredOn: day(n),
          capturedAt: `${day(n)}T08:30:00.000Z`,
          finalText: `Asha laughed at the rain, letter ${i}.`,
          rawTranscript: `um Asha laughed at the rain letter ${i}`,
        }),
        { childId, authorSignsAs: 'Mama' },
      );
    }
  });
  return f;
}

/** Runs `fn` and returns each SELECT the repos sent (the real SQL, not a copy) with its plan lines. */
function plansOf(f: ReturnType<typeof seeded>, fn: (ctx: typeof f.ctx) => void): string[][] {
  const seen: { sql: string; params: Parameters<typeof f.db.get>[1][] }[] = [];
  const spy = {
    ...f.db,
    get: (sql: string, ...params: never[]) => (seen.push({ sql, params }), f.db.get(sql, ...params)),
    all: (sql: string, ...params: never[]) => (seen.push({ sql, params }), f.db.all(sql, ...params)),
  } as typeof f.db;
  fn({ ...f.ctx, db: spy });
  return seen.map(({ sql, params }) =>
    f.db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...(params as never[])).map((r) => r.detail),
  );
}

describe('[BL-1402] the local store at five years, SQL path on a CI machine', () => {
  const f = seeded();

  it('[BL-1402] the fixture is 2,000 letters in two children', () => {
    expect(entries.listForChild(f.ctx, ASHA)).toHaveLength(LETTERS_TOTAL / 2);
    expect(entries.listForChild(f.ctx, NIA)).toHaveLength(LETTERS_TOTAL / 2);
  });

  it('[BL-1402] a chapter of 60 letters reads inside 500 ms (p95)', () => {
    const t = time(SAMPLES, () => {
      const all = entries.listForChild(f.ctx, ASHA); // the Book's read, newest first
      expect(all.slice(0, CHAPTER_SIZE)).toHaveLength(CHAPTER_SIZE);
    });
    expect(p95(t)).toBeLessThanOrEqual(BUDGETS.chapterMs);
  });

  it('[BL-1402] one local save finishes inside 200 ms (p95)', () => {
    const t = time(SAMPLES, (i) => {
      f.tick();
      const id = `0199a5b1-0000-7000-8000-${i.toString(16).padStart(12, '0')}`;
      letters.saveFromDraft(f.ctx, id, letter({ id, childId: ASHA, finalText: `Asha, save ${i}.` }), { childId: ASHA, authorSignsAs: 'Mama' });
    });
    expect(p95(t)).toBeLessThanOrEqual(BUDGETS.saveMs);
  });

  it('[BL-1402] switching the active child (and reading its letters) finishes inside 300 ms (p95)', () => {
    const t = time(SAMPLES, (i) => {
      const to = i % 2 === 0 ? NIA : ASHA;
      settings.setSetting(f.ctx, 'activeChildId', to);
      expect(children.listVisible(f.ctx)).toHaveLength(2);
      expect(children.get(f.ctx, to)?.id).toBe(to);
      expect(entries.listForChild(f.ctx, to).length).toBeGreaterThan(CHAPTER_SIZE);
    });
    expect(p95(t)).toBeLessThanOrEqual(BUDGETS.switchMs);
  });

  it('[BL-434] the Book\'s whole light read (listForBook, then the first chapter sliced) and Tonight\'s reads fit the budgets; neither selects machine_edits', () => {
    const chapter = time(SAMPLES, () => {
      expect(entries.listForBook(f.ctx, ASHA).slice(0, CHAPTER_SIZE)).toHaveLength(CHAPTER_SIZE);
    });
    expect(p95(chapter)).toBeLessThanOrEqual(BUDGETS.chapterMs);
    const tonight = time(SAMPLES, () => {
      expect(entries.recentPromptKeys(f.ctx, ASHA, 10).length).toBeGreaterThan(0);
      expect(entries.latestOccurredOn(f.ctx, ASHA)).not.toBeNull();
      entries.listOccurredBetween(f.ctx, ASHA, '2024-01-01', '2024-01-10');
    });
    expect(p95(tonight)).toBeLessThanOrEqual(BUDGETS.switchMs);
    // The whole Tonight read is cheaper than the old whole-book read it replaced.
    const old = time(SAMPLES, () => entries.listForChild(f.ctx, ASHA));
    expect(p95(tonight)).toBeLessThan(p95(old));
  });

  it('[BL-1402] planted slow read: the budget check turns red on a slow path and green on the real one', () => {
    const slow = time(5, () => {
      // Planted slowness: an unindexed scan repeated until it costs more than the chapter budget.
      const end = performance.now() + BUDGETS.chapterMs + 20;
      while (performance.now() < end) f.db.all("SELECT count(*) FROM entries WHERE lower(final_text) LIKE '%rain%'");
    });
    expect(within(slow, BUDGETS.chapterMs)).toBe(false);
    const real = time(5, () => entries.listForChild(f.ctx, ASHA));
    expect(within(real, BUDGETS.chapterMs)).toBe(true);
  });

  it('[BL-2225] the Book\'s first chapter (one page read, chaptered and listed for Months) renders inside 500 ms (p95), reading one page of rows', () => {
    const asha = children.get(f.ctx, ASHA)!;
    let rowsRead = 0;
    const read: RangeRead = (childId, range) => {
      const rows = entries.listBookRange(f.ctx, childId, range);
      rowsRead = Math.max(rowsRead, rows.length);
      return rows;
    };
    const t = time(SAMPLES, () => {
      const pages = createBookPages(read);
      pages.first(ASHA); // the Book's read on focus (book.tsx initialiser)
      const first = pages.reread(ASHA); // watchBook's catch-up read, from the floor
      const chapters = bookChapters(first, asha, '2026-11-01');
      expect(monthRows(chapters).length).toBeGreaterThan(0);
      entries.bookOutline(f.ctx, ASHA); // the Months button and Read together while older pages are unread
    });
    expect(p95(t)).toBeLessThanOrEqual(BUDGETS.chapterMs);
    // Goes red when the paging is removed: the whole book would be 1,000 rows here.
    expect(rowsRead).toBeGreaterThan(0);
    expect(rowsRead).toBeLessThanOrEqual(Math.min(BOOK_PAGE, CHAPTER_SIZE));
  });

  // [BL-1627] Loose on purpose: "uses entries_child" and "no full scan of entries", never the whole plan text.
  const usesEntriesChild = (plan: string[]) => plan.some((l) => /SEARCH entries USING (COVERING )?INDEX entries_child/.test(l));
  const noFullScan = (plan: string[]) => !plan.some((l) => /^SCAN entries/.test(l));

  it.each([
    ['listOccurredBetween', (c: typeof f.ctx) => entries.listOccurredBetween(c, ASHA, '2024-01-01', '2024-01-10')],
    ['latestOccurredOn', (c: typeof f.ctx) => entries.latestOccurredOn(c, ASHA)],
    ['recentPromptKeys', (c: typeof f.ctx) => entries.recentPromptKeys(c, ASHA, 10)],
  ])('[BL-1627] Tonight read %s searches entries_child and never scans all of entries', (_name, run) => {
    const plans = plansOf(f, (c) => void run(c));
    expect(plans).toHaveLength(1);
    expect(usesEntriesChild(plans[0])).toBe(true);
    expect(noFullScan(plans[0])).toBe(true);
  });

  it.each([
    ['the first page', (c: typeof f.ctx) => entries.listBookRange(c, ASHA, { limit: BOOK_PAGE })],
    ['the next page (keyset)', (c: typeof f.ctx) => entries.listBookRange(c, ASHA, { before: '2024-06-01', limit: BOOK_PAGE })],
    ['a reread from the floor', (c: typeof f.ctx) => entries.listBookRange(c, ASHA, { from: '2026-09-01' })],
  ])('[BL-2225] the Book read %s searches entries_child and never scans all of entries', (_name, run) => {
    const plans = plansOf(f, (c) => void run(c));
    expect(plans).toHaveLength(1);
    expect(usesEntriesChild(plans[0])).toBe(true);
    expect(noFullScan(plans[0])).toBe(true);
  });

  it('[BL-2225] the Book\'s outline searches one book by child and never scans all of entries', () => {
    // One aggregate row over the book's rows; SQLite may pick either index that leads with child_id.
    const plans = plansOf(f, (c) => void entries.bookOutline(c, ASHA));
    expect(plans).toHaveLength(1);
    expect(plans[0].some((l) => /SEARCH entries USING (COVERING )?INDEX \w+ \(child_id=\?/.test(l))).toBe(true);
    expect(noFullScan(plans[0])).toBe(true);
  });
});

/**
 * BL-2227: one child switch, timed as the app runs it, on the same 2,000-letter fixture, against the switch budget.
 *
 * The switch is the switcher's `select` (child-switcher.tsx, through useChildren): one setting write and the store
 * event it raises. Both tabs are mounted (a tab once visited stays mounted), so the event reaches, in the order the
 * tabs subscribe: each useChildren (Tonight's screen and its switcher, the Book's screen and its switcher), Tonight's
 * room (lib/tonight/room.ts `readRoom`, the one index.tsx calls) and the Book's watchBook, which rereads the old book's held pages from their floor. The
 * render after it then reads the new book: watchBook's reread calls `first` (one chapter through listBookRange,
 * BL-2225), the chapters and month rows are built, the outline is read while older pages are unread, the first card
 * asks bookIsShared, and the first-seen effect reads the seen list and keeps the book's mark. Not the whole-book
 * listForChild the [BL-1402] switch case times.
 */
describe('[BL-2227] a child switch (Tonight and the Book\'s first chapter) on 2,000 letters, through the store facade', () => {
  const f = seeded();
  const SEEN_KEY = 'book.seenFromOthers'; // (tabs)/book.tsx

  // The room reads "A month ago" from today's date; the fixture's last letters are in late October 2026, so a fixed day
  // keeps that window full and the check below meaningful whenever the suite runs. Only Date is faked: the timings use
  // performance.now.
  const PINNED_NOW = new Date('2026-11-20T19:00:00.000Z');

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(PINNED_NOW);
    store.closeStore();
    expect(store.openStore({ open: () => ({ db: f.db, close: () => {} }), now: f.ctx.now, newId: f.ctx.newId }).ok).toBe(true);
  });
  afterAll(() => {
    resetBookWritersForTest();
    store.closeStore();
    f.close();
    vi.useRealTimers();
  });

  // Tonight's room and useChildren's read are the app's own functions (imported above), not copies, so the timed
  // reads cannot drift from the reads the screens make (BL-2227 follow-up).

  /**
   * Both tabs mounted on `from`, wired to the store as the screens wire them. `read` is the Book's ranged read
   * (store.listBookRange unless a test plants another). Returns the switch and what each screen holds after it.
   */
  function mountTabs(from: string, read: RangeRead = store.listBookRange) {
    store.setActiveChildId(from);
    let room = readRoom();
    let chosen = readChildren();
    const pages = createBookPages(read, BOOK_PAGE, store.bookArrivals);
    let book: BookRead = { childId: from, entries: pages.first(from) };
    // React applies the Book's queued state updates on its next render; here they are applied where that render runs.
    const queued: ((held: BookRead) => BookRead)[] = [];
    const set = (next: (held: BookRead) => BookRead) => void queued.push(next);
    const render = () => {
      while (queued.length) book = queued.shift()!(book);
    };
    const offs = [
      store.subscribe(() => void (chosen = readChildren())), // Tonight's useChildren
      store.subscribe(() => void (chosen = readChildren())), // Tonight's ChildSwitcher
      store.subscribe(() => void (room = readRoom())), // Tonight: subscribe(load)
      store.subscribe(() => void (chosen = readChildren())), // the Book's useChildren
      store.subscribe(() => void (chosen = readChildren())), // the Book's ChildSwitcher
    ];
    let offBook = watchBook({ childId: from, read: pages.reread, subscribe: store.subscribe, set });
    render();

    /** One switch, from the switcher's select to the new book's first chapter on screen. */
    const switchTo = (to: string) => {
      store.setActiveChildId(to); // select(id): the setting and its event (every listener above runs here)
      render(); // the old book's queued reread
      const active = chosen.active!;
      // The Book's effect on active.id: off the old book, watch the new one (its reread is `first`: one chapter).
      offBook();
      offBook = watchBook({ childId: active.id, read: pages.reread, subscribe: store.subscribe, set });
      render();
      // The render: chapters and month rows of what is held, the outline while older pages are unread, the cards.
      const chapters = bookChapters(withLeaving(book.entries, null, active.id), active, store.todayISO());
      const months = monthRows(chapters);
      const outline = pages.done(active.id) ? null : store.bookOutline(active.id);
      bookIsShared(active.id);
      // The first-seen effect: the seen list, then the book's mark. isOwnEntry with no one signed in (the fixture's
      // case, child-store.ts) counts every row as this phone's own.
      const raw = store.getSetting(SEEN_KEY);
      const next = firstSeen(book.entries.filter((e) => !pages.olderPage(e.id)), () => true, parseSeen(raw));
      const value = JSON.stringify(next.seen);
      if (value !== raw) store.setSetting(SEEN_KEY, value);
      const keep = pages.keepMark(active.id);
      if (keep !== null) store.bookArrivals.keep(active.id, keep);
      return { room, active, book, months, outline };
    };
    const unmount = () => {
      offBook();
      for (const off of offs) off();
    };
    return { switchTo, unmount };
  }

  /** Times `n` switches back and forth between the two books. */
  function timeSwitches(n: number, read?: RangeRead) {
    const tabs = mountTabs(ASHA, read);
    const rowsRead: number[] = [];
    const rooms: { to: string; room: Room }[] = [];
    const t = time(n, (i) => {
      const to = i % 2 === 0 ? NIA : ASHA;
      const after = tabs.switchTo(to);
      expect(after.active.id).toBe(to);
      expect(after.room.family?.childName).toBe(to === ASHA ? 'Asha' : 'Nia');
      rooms.push({ to, room: after.room });
      expect(after.book.childId).toBe(to);
      expect(after.months.length).toBeGreaterThan(0);
      rowsRead.push(after.book.entries.length);
    });
    tabs.unmount();
    // Outside the timing: the room each switch read is the new book's Tonight read (its window and today's mark), and
    // that book is not empty, so the timed readTonight ran its queries rather than the empty-book early return.
    for (const { to, room } of rooms) {
      const direct = store.readTonight(to, store.todayISO(room.at));
      expect(direct.lastOccurredOn).not.toBeNull();
      expect(direct.window.length).toBeGreaterThan(0); // a full window, so a wrong book's read cannot match it
      expect(room.window.map((e) => e.id)).toEqual(direct.window.map((e) => e.id));
      expect(room.markToday).toBe(direct.markToday);
    }
    return { t, rowsRead };
  }

  it('[BL-2227] switching the active child reads Tonight and the new book\'s first chapter inside 300 ms (p95)', () => {
    const { t, rowsRead } = timeSwitches(SAMPLES);
    expect(p95(t)).toBeLessThanOrEqual(BUDGETS.switchMs);
    // The Book after a switch holds one chapter, never the whole book (1,000 rows a child here).
    expect(Math.max(...rowsRead)).toBeLessThanOrEqual(BOOK_PAGE);
    expect(Math.min(...rowsRead)).toBeGreaterThan(0);
  });

  it('[BL-2227] planted slow read: the switch check turns red when the Book\'s read is slow and green on the real one', () => {
    // Planted slowness inside the switch: the Book's ranged read also runs an unindexed scan until past the budget.
    const slowRead: RangeRead = (childId, range) => {
      const end = performance.now() + BUDGETS.switchMs + 20;
      while (performance.now() < end) f.db.all("SELECT count(*) FROM entries WHERE lower(final_text) LIKE '%rain%'");
      return store.listBookRange(childId, range);
    };
    expect(within(timeSwitches(5, slowRead).t, BUDGETS.switchMs)).toBe(false);
    expect(within(timeSwitches(5).t, BUDGETS.switchMs)).toBe(true);
  });
});
