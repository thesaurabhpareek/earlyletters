/// <reference types="node" />
/**
 * [BL-378] First run's last button makes each book once. A second tap (or call) before the route changes does nothing:
 * twins make two books, not four. The guard is pure (runFinishOnce); the screen's wiring is pinned from source because
 * the screen cannot run in node. Fictional family Asha only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { finishStepWords, makeFirstRunBooks, runFinishOnce } from '../src/lib/first-run/handoff.logic';
import { nodeDb } from './helpers/node-db';

vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));
vi.mock('../src/lib/analytics/track', () => ({ track: () => {} }));

const onboarding = readFileSync(join(__dirname, '..', 'src', 'app', 'onboarding.tsx'), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');

/** Mirrors the screen's finish: blocked calls make nothing; otherwise one book per name, then the latch is set. */
const screen = (names: string[], opts: { blocked?: boolean; failOnce?: boolean } = {}) => {
  const latch = { current: false };
  const books: string[] = [];
  let failed = false;
  const finish = () => {
    if (opts.blocked) return;
    if (opts.failOnce && !failed) {
      failed = true;
      throw new Error('store');
    }
    for (const n of names) books.push(n);
    latch.current = true;
  };
  return { books, tap: () => runFinishOnce(latch, finish) };
};

describe('[BL-378] finish makes one book per name', () => {
  it('a double call makes one book for one name', () => {
    const s = screen(['Asha']);
    s.tap();
    s.tap();
    expect(s.books).toEqual(['Asha']);
  });

  it('twins: two books, not four, however many taps', () => {
    const s = screen(['Asha', 'Asha B']);
    s.tap();
    s.tap();
    s.tap();
    expect(s.books).toEqual(['Asha', 'Asha B']);
  });

  it('a blocked call makes nothing and does not latch: the next call can still make the book', () => {
    const blocked = screen(['Asha'], { blocked: true });
    blocked.tap();
    blocked.tap();
    expect(blocked.books).toEqual([]);
    const retry = screen(['Asha'], { failOnce: true });
    expect(() => retry.tap()).toThrow();
    retry.tap();
    retry.tap();
    expect(retry.books).toEqual(['Asha']);
  });

  it('the screen sets the latch after the books are made and sends the button through the guard', () => {
    expect(onboarding).toMatch(/const created = makeFirstRunBooks\(\s*\(\) =>\s*addChildren\([\s\S]*?if \(!created\) return;\s*booksMade\.current = true;/);
    expect(onboarding).toMatch(/const finishOnce = \(\) => runFinishOnce\(booksMade, finish\);/);
    expect(onboarding).toMatch(/onPress=\{step === 'finish' \? finishOnce : next\}/);
    expect(onboarding).not.toMatch(/onPress=\{step === 'finish' \? finish :/);
  });
});

/**
 * [BL-2144] [BL-378] A failing addChildren at the last step shows the calm retry card instead of an uncaught throw, keeps
 * the latch open, and Try again makes exactly one book per name. Runs the real store (node:sqlite) behind the real
 * helpers the screen calls (makeFirstRunBooks inside runFinishOnce); the screen's use of them is pinned from source below.
 */
const at = (i: number) => `0199a000-0000-7000-8000-${String(i).padStart(12, '0')}`;
const book = (name: string) => ({ name, birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' });

async function firstRun(names: string[], opts: { failTimes?: number; ids?: string[] } = {}) {
  vi.resetModules();
  const store = await import('../src/lib/store');
  const { db } = nodeDb();
  const ids = [...(opts.ids ?? [])];
  store.openStore({ open: () => ({ db, close: () => {} }), now: () => '2026-11-20T09:00:00.000Z', newId: () => ids.shift() ?? at(500 + Math.floor(Math.random() * 1e6)) });
  let failsLeft = opts.failTimes ?? 0;
  const latch = { current: false };
  const card = { shown: 0 };
  // As onboarding.tsx's finish: make the books through makeFirstRunBooks; nothing made leaves the latch open.
  const finish = () => {
    const created = makeFirstRunBooks(
      () => {
        if (failsLeft > 0) {
          failsLeft -= 1;
          throw new Error('disk full');
        }
        return store.addChildren(names.map(book));
      },
      () => {
        card.shown += 1;
      },
    );
    if (!created) return;
    latch.current = true;
  };
  return { store, latch, card, tap: () => runFinishOnce(latch, finish) };
}

describe('[BL-2144] a failing addChildren shows the retry card, and Try again makes one book per name', { timeout: 30_000 }, () => {
  it('the press does not throw; the card shows, no book is made and the latch stays open', async () => {
    const s = await firstRun(['Asha'], { failTimes: 1 });
    expect(() => s.tap()).not.toThrow();
    expect(s.card.shown).toBe(1);
    expect(s.store.listChildren()).toEqual([]);
    expect(s.latch.current).toBe(false);
  });

  it('Try again after the card makes Asha once, and more taps add nothing', async () => {
    const s = await firstRun(['Asha'], { failTimes: 1 });
    s.tap();
    s.tap(); // Try again
    s.tap();
    s.tap();
    expect(s.store.listChildren().map((c) => c.name)).toEqual(['Asha']);
    expect(s.card.shown).toBe(1);
    expect(s.latch.current).toBe(true);
  });

  it('two failures in a row show the card each time, then one Asha', async () => {
    const s = await firstRun(['Asha'], { failTimes: 2 });
    s.tap();
    s.tap();
    expect(s.card.shown).toBe(2);
    expect(s.store.listChildren()).toEqual([]);
    s.tap();
    expect(s.store.listChildren().map((c) => c.name)).toEqual(['Asha']);
  });

  it('a real store throw (the second twin collides) rolls back, shows the card, and the retry makes Asha and Asha B once', async () => {
    const s = await firstRun(['Asha', 'Asha B'], { ids: [at(1), at(1), at(7), at(8)] });
    expect(() => s.tap()).not.toThrow();
    expect(s.card.shown).toBe(1);
    expect(s.store.listChildren()).toEqual([]);
    s.tap();
    s.tap();
    expect(s.store.listChildren().map((c) => c.name)).toEqual(['Asha', 'Asha B']);
  });
});

describe('[BL-2144] the retry card takes the place of "The book is open." (CDesO-52)', () => {
  it('uses the approved words from packages/content, never the open-book words, and Try again on the button', async () => {
    const { copy } = await import('../src/lib/copy');
    const o = copy.onboarding;
    const failed = finishStepWords(true, o);
    expect(failed).toMatchObject({ title: o.finishRetry.title, body: o.finishRetry.body, cta: o.finishRetry.tryAgainButton });
    expect(failed.spoken).toBe(`${o.finishRetry.title.replace(/[.!?]?$/, '.')} ${o.finishRetry.body}`);
    expect([failed.title, failed.body, failed.cta]).not.toContain(o.finish.title);
    expect(finishStepWords(false, o)).toMatchObject({ title: o.finish.title, body: o.finish.body, cta: o.finish.cta });
  });

  it('the screen shows the card when making the books fails: state set and said aloud, heading, line and button from finishStepWords', () => {
    expect(onboarding).toMatch(/\(\) => \{\s*setFinishFailed\(true\);\s*announce\(finishStepWords\(true, \{ finish: o\.finish, finishRetry: o\.finishRetry \}\)\.spoken\);\s*\},?\s*\);\s*if \(!created\) return;/);
    expect(onboarding).toMatch(/const finishWords = finishStepWords\(finishFailed, \{ finish: o\.finish, finishRetry: o\.finishRetry \}\);/);
    expect(onboarding).toMatch(/finish: finishWords\.cta \}\[step\]/);
    expect(onboarding).toMatch(/\{joinLastTwoWords\(finishWords\.title\)\}/);
    expect(onboarding).toMatch(/\{fill\(finishWords\.body, \{ child \}\)\}/);
    expect(onboarding).not.toMatch(/o\.finish\.(title|body|cta)/);
    // Try again is the same guarded button: the latch, not a second path, keeps it to one book per name.
    expect(onboarding).toMatch(/onPress=\{step === 'finish' \? finishOnce : next\}/);
  });
});
