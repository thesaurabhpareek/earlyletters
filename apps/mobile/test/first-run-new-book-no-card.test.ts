/// <reference types="node" />
/**
 * [BL-1616] A new book's Tonight has no card in front of Speak, proved by behaviour, not by the shape of the source.
 *
 * Test 5 of bl-423-first-run-ready.test.ts reads the screen's text and checks that cards come only from drafts or a
 * past letter (PR #1538 Reviews A and B: that proves a conditional shape, not that a new book has none). This file runs
 * the app's own path for a new book, in the real store over node:sqlite with the app's migrations (only natives are
 * stubbed, as in ns43-add-children.test.ts):
 *  - the book is made by first run's finish, `addChildren`, which also makes it the active book;
 *  - the room is read the way Tonight's readRoom reads it: getActiveChildId, readTonight, getActiveChild().quiet and
 *    listDrafts (a copy of readRoom, since the screen file pulls in React Native; keep the two in step);
 *  - draftCards, chooseSlip (the one slip registry) and resurfaced are run on it, and none returns a card;
 *  - the Plus line, which would sit above Speak, does not show for a new account (no letters kept, or not read yet).
 * Positive controls: one waiting draft (createDraft), or one book letter from a month ago (saveEntry), in the same book
 * makes a slip, so the empty result is the room's and not a registry that never shows anything.
 *
 * Not proved here: what Tonight draws (the screen is checked in its source by the BL-423 file and rendered by
 * test/component/home-child-switcher.test.tsx). Fictional family Asha only.
 */
import { randomBytes } from 'node:crypto';
import { MAX_FREE_LETTERS, type PlanView } from '@scribe/core';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { draftCards, resurfaced } from '../src/components/tonight/draft-card.logic';
import { chooseSlip, type SlipState } from '../src/components/tonight/slip-registry';
import { plusLineShows } from '../src/components/tonight/tonight-plus.logic';
import { nodeDb } from './helpers/node-db';
import { letter } from './helpers/store-fixture';

vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));

const TODAY = '2026-11-20';
const NOW = `${TODAY}T09:00:00.000Z`;
const asha = { name: 'Asha', birthday: '2026-04-10', dueDate: null, signsAs: 'Mama' };

type Store = typeof import('../src/lib/store');
let store: Store;

const dayShift = (iso: string, days: number): string => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** Tonight's readRoom (app/(tabs)/index.tsx) at NOW, turned into the SlipState the screen hands chooseSlip. */
function room(): SlipState {
  const childId = store.getActiveChildId();
  const read = store.readTonight(childId, TODAY);
  const cards = draftCards(childId ? store.listDrafts(childId) : [], new Date(NOW));
  return { cards, window: read.window, today: TODAY, quiet: store.getActiveChild()?.quiet === true };
}

/** A new account's plan: nothing bought, a store build (PlanView as test/tonight-plus.test.ts builds it). */
const NEW_PLAN = { state: 'none', effectiveUntil: null, verifiedAt: null, environment: 'production' } as PlanView;

/** A fresh store on a migrated in-memory database, finished by first run with these books. */
async function firstRun(books: (typeof asha)[]): Promise<string[]> {
  vi.resetModules();
  store = (await import('../src/lib/store')) as Store;
  const { db } = nodeDb();
  expect(store.openStore({ open: () => ({ db, close: () => {} }), now: () => NOW }).ok).toBe(true);
  return store.addChildren(books).map((c) => c.id);
}

let ashaId: string;
beforeEach(async () => {
  [ashaId] = await firstRun([asha]);
});

describe('[BL-1616] a new book: Tonight has no card in front of Speak', () => {
  it('first run made the book and made it active, and its room is empty: no drafts, no month-ago letters, not quieted', () => {
    expect(store.getActiveChildId()).toBe(ashaId);
    expect(store.getActiveChild()?.name).toBe('Asha');
    const r = room();
    expect(r.cards).toEqual([]);
    expect(r.window).toEqual([]);
    expect(r.quiet).toBe(false);
  });

  it('the one slip registry returns no slip for that room, and "A month ago" returns no card', () => {
    const r = room();
    expect(chooseSlip(r)).toBeNull();
    expect(resurfaced(r.window, r.today, r.cards.length, { quiet: r.quiet })).toBeNull();
  });

  it('twins: first run makes both books in one finish, and neither has a card', async () => {
    const ids = await firstRun([asha, { ...asha, name: 'Asha B' }]);
    expect(ids).toHaveLength(2);
    for (const id of ids) {
      store.setActiveChildId(id);
      expect(store.getActiveChildId()).toBe(id);
      const r = room();
      expect(r.cards, id).toEqual([]);
      expect(chooseSlip(r), id).toBeNull();
    }
  });

  it('the Plus line does not show above Speak for a new account: none kept, or the ledger not read yet', () => {
    for (const lettersKept of [0, null]) {
      for (const allowance of [undefined, MAX_FREE_LETTERS]) {
        for (const alpha of [false, true]) {
          expect(plusLineShows({ plan: NEW_PLAN, now: NOW, lettersKept, allowance, alpha }), `${lettersKept} ${String(allowance)} ${alpha}`).toBe(false);
        }
      }
    }
  });
});

describe('[BL-1616] positive controls: the same book with something in it does show a slip', () => {
  it('one waiting draft makes the waiting slip', () => {
    store.createDraft({ childId: ashaId, captureMode: 'spoken', promptKey: null, audioUri: 'file:///Documents/draft-1.m4a', audioDurationMs: 9000 });
    expect(chooseSlip(room())?.type).toBe('waiting');
  });

  it('one book letter dated a month ago makes the past-letter slip', () => {
    const day = dayShift(TODAY, -30);
    expect(store.saveEntry(letter({ childId: ashaId, inBook: true, occurredOn: day, capturedAt: `${day}T08:30:00.000Z` }))).toBe(true);
    expect(chooseSlip(room())?.type).toBe('pastLetter');
  });
});
