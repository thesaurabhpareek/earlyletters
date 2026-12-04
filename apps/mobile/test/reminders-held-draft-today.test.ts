/// <reference types="node" />
/**
 * BL-943 remainder (NS-13-R8, the "held" case): a letter made today counts whether it was kept, is waiting at Keep, or
 * is held at the gate (store.holdDraft, the "Leave it waiting" choice when the plan has lapsed). The real store on a
 * node database reads it, and the real planner then plans no evening nudge for today. Fictional family: Asha. The
 * waiting-at-Keep read is NS-13-R27 in reminders-backoff.test.ts; the scheduler's re-plan is
 * reminders-letter-today-replan.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodeDb } from './helpers/node-db';

vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));

const store = await import('../src/lib/store');
const { anchorAt, lastOwnSaveAt } = await import('../src/lib/reminders/prefs');
const { DEFAULT_PREFS, planReminders } = await import('../src/lib/reminders/planner');
const { parseIsoDate, zonedToEpoch } = await import('../src/lib/reminders/tz');

const LA = 'America/Los_Angeles';
const NOON = zonedToEpoch({ ...parseIsoDate('2026-10-05')!, hh: 12, mm: 0 }, LA);
const YESTERDAY = zonedToEpoch({ ...parseIsoDate('2026-10-04')!, hh: 9, mm: 0 }, LA);

function eveningsFrom(anchor: number | null, lastSave: number | null): string[] {
  return planReminders({
    now: NOON,
    timeZone: LA,
    prefs: { ...DEFAULT_PREFS, enabled: true, cadence: 'everyEvening', time: { hour: 20, minute: 30 } },
    children: [{ id: 'child-asha', name: 'Asha', birthday: null, included: true }],
    anchorAt: anchor,
    lastSaveAt: lastSave,
    lastForegroundAt: null,
  })
    .filter((n) => n.kind === 'evening')
    .map((n) => n.date);
}

describe('[NS-13-R8] no reminder after a made letter: a draft held at the gate counts', () => {
  let close: () => void = () => {};
  let seq = 0;
  const newId = () => `0199a5b0-0000-7000-8000-${String(++seq).padStart(12, '0')}`;

  beforeEach(() => {
    store.closeStore();
    const db = nodeDb();
    close = db.close;
    const nowIso = new Date(NOON).toISOString();
    expect(store.openStore({ open: () => ({ db: db.db, close: () => {} }), now: () => nowIso, newId }).ok).toBe(true);
  });
  afterEach(() => {
    store.closeStore();
    close();
  });

  it('with no letter, tonight is planned; a draft held at noon removes tonight and keeps tomorrow', () => {
    const book = store.addChild({ name: 'Asha', birthday: null, dueDate: null, signsAs: 'Mama' });
    // Before: reminders on since yesterday and nothing made, so tonight (day 1) is planned.
    expect(lastOwnSaveAt()).toBeNull();
    expect(eveningsFrom(YESTERDAY, null)[0]).toBe('2026-10-05');

    const d = store.createDraft({ childId: book.id, captureMode: 'typed', promptKey: null, audioUri: null, audioDurationMs: null, typedText: 'Asha laughed.' });
    expect(store.holdDraft(d.id, { inBookChoice: null })).toBe(true);
    expect(lastOwnSaveAt()).toBe(NOON);
    expect(anchorAt()).toBe(NOON);

    const evenings = eveningsFrom(anchorAt(), lastOwnSaveAt());
    expect(evenings.length).toBeGreaterThan(0);
    expect(evenings).not.toContain('2026-10-05');
    expect(evenings[0]).toBe('2026-10-06');
  });

  it('a held draft that is then let go no longer counts', () => {
    const book = store.addChild({ name: 'Asha', birthday: null, dueDate: null, signsAs: 'Mama' });
    const d = store.createDraft({ childId: book.id, captureMode: 'typed', promptKey: null, audioUri: null, audioDurationMs: null, typedText: 'Asha laughed.' });
    expect(store.holdDraft(d.id, { inBookChoice: null })).toBe(true);
    expect(store.beginDiscard(d.id)).toBe(true);
    expect(lastOwnSaveAt()).toBeNull();
  });
});
