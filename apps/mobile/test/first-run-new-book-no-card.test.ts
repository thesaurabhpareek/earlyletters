/// <reference types="node" />
/**
 * [BL-1616] A new book's Tonight has no card in front of Speak, proved by behaviour, not by the shape of the source.
 *
 * Test 5 of bl-423-first-run-ready.test.ts reads the screen's text and checks that cards come only from drafts or a
 * past letter (PR #1538 Reviews A and B: that proves a conditional shape, not that a new book has none). This file runs
 * the pure logic Tonight uses on the room a new book really has:
 *  - the book is made with the children repository (as first run's addChildren does) in a migrated in-memory store;
 *  - the room is read the way readTonight and listDrafts read it (drafts for the book; letters 27 to 36 days back);
 *  - draftCards, chooseSlip (the one slip registry) and resurfaced are run on it, and none returns a card;
 *  - the Plus line, which would sit above Speak, does not show for a new account (no letters kept, or not read yet).
 * Positive controls: one waiting draft, or one letter from a month ago, in the same book makes a slip, so the empty
 * result is the room's and not a registry that never shows anything.
 *
 * Not proved here: what Tonight draws (the screen is checked in its source by the BL-423 file and rendered by
 * test/component/home-child-switcher.test.tsx). Fictional family Asha only.
 */
import { MAX_FREE_LETTERS, type PlanView } from '@scribe/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { draftCards, resurfaced } from '../src/components/tonight/draft-card.logic';
import { chooseSlip, type SlipState } from '../src/components/tonight/slip-registry';
import { plusLineShows } from '../src/components/tonight/tonight-plus.logic';
import { children, drafts, entries } from '../src/lib/db/repos';
import { fixture, letter, type Fixture } from './helpers/store-fixture';

const TODAY = '2026-10-03'; // the fixture clock's day (T0)
const NOW = '2026-10-03T09:00:00.000Z';
const ASHA = 'child-asha';

/** As store.ts: the same day shift readTonight uses for its "A month ago" window. */
const dayShift = (iso: string, days: number): string => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** The room Tonight reads for a book (readTonight's window, listDrafts, the quiet flag), as SlipState. */
function roomOf(f: Fixture, childId: string): SlipState {
  const cards = draftCards(drafts.listForChild(f.ctx, childId), new Date(NOW));
  const window = entries.listOccurredBetween(f.ctx, childId, dayShift(TODAY, -36), dayShift(TODAY, -27));
  const quiet = children.prefsOf(f.ctx, childId)?.quiet ?? false;
  return { cards, window, today: TODAY, quiet };
}

/** A new account's plan: nothing bought, a store build (PlanView as test/tonight-plus.test.ts builds it). */
const NEW_PLAN = { state: 'none', effectiveUntil: null, verifiedAt: null, environment: 'production' } as PlanView;

let f: Fixture;
beforeEach(() => {
  f = fixture();
  children.insert(f.ctx, ASHA, { name: 'Asha', birthday: '2026-04-10', dueDate: null, signsAs: 'Mama' });
});
afterEach(() => f.close());

describe('[BL-1616] a new book: Tonight has no card in front of Speak', () => {
  it('the new book exists and its room is empty: no drafts, no letters in the month-ago window, not quieted', () => {
    expect(children.get(f.ctx, ASHA)?.name).toBe('Asha');
    const room = roomOf(f, ASHA);
    expect(room.cards).toEqual([]);
    expect(room.window).toEqual([]);
    expect(room.quiet).toBe(false);
  });

  it('the one slip registry returns no slip for that room, and "A month ago" returns no card', () => {
    const room = roomOf(f, ASHA);
    expect(chooseSlip(room)).toBeNull();
    expect(resurfaced(room.window, room.today, room.cards.length, { quiet: room.quiet })).toBeNull();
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
    drafts.insert(f.ctx, 'draft-1', { childId: ASHA, captureMode: 'spoken', promptKey: null, audioUri: 'file:///Documents/draft-1.m4a', audioDurationMs: 9000 });
    const slip = chooseSlip(roomOf(f, ASHA));
    expect(slip?.type).toBe('waiting');
  });

  it('one letter dated a month ago makes the past-letter slip', () => {
    const day = dayShift(TODAY, -30);
    entries.upsert(f.ctx, letter({ childId: ASHA, inBook: true, occurredOn: day, capturedAt: `${day}T08:30:00.000Z` }), { childId: ASHA, authorSignsAs: 'Mama' });
    const slip = chooseSlip(roomOf(f, ASHA));
    expect(slip?.type).toBe('pastLetter');
  });
});
