/// <reference types="node" />
/**
 * NS-09-R6 (BL-1446): a recording you let go whose delete keeps failing shows in Storage as one line with Remove now.
 * Real SQLite engine and store; fictional Asha family only.
 *
 * Mutants these tests were written to catch:
 *  R6 the line shown with no stuck recording, or not shown at 3 failures;
 *  R6 Remove now that does nothing, or that tries twice;
 *  R6 the line built as a list or a count.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@scribe/content';
import { nodeDb } from './helpers/node-db';
import { letItGo } from '../src/lib/capture/let-it-go.logic';
import { hasStuck, removeNow, STUCK_AFTER_FAILURES, type StuckSteps } from '../src/lib/capture/stuck-let-go.logic';
import type { SqlDb } from '../src/lib/db/sql';

vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));

const store = await import('../src/lib/store');

let db: SqlDb;
let close: () => void = () => {};
let seq = 0;
const newId = () => `0199a5b0-0000-7000-8000-${String(++seq).padStart(12, '0')}`;

beforeEach(() => {
  store.closeStore();
  const h = nodeDb();
  db = h.db;
  close = h.close;
  expect(store.openStore({ open: () => ({ db, close: () => {} }), now: () => '2026-10-03T09:00:00.000Z', newId }).ok).toBe(true);
});
afterEach(() => {
  store.closeStore();
  close();
});

function draft() {
  const childId = store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' }).id;
  return store.createDraft({ childId, captureMode: 'spoken', promptKey: null, audioUri: 'file:///rec/take-1.m4a', audioDurationMs: 600, typedText: null });
}

let fileStuck = true;
function letGo(id: string, uri: string | null): boolean {
  return letItGo(id, uri, {
    beginDiscard: store.beginDiscard,
    deleteFile: () => {
      if (fileStuck) throw new Error('permission');
    },
    finishDiscard: store.finishDiscard,
    onFailure: store.noteDiscardFailure,
  });
}
const steps = (tries: string[] = []): StuckSteps => ({
  stuckIds: store.stuckLetGoIds,
  retry: (id) => {
    tries.push(id);
    return letGo(id, store.getDraft(id)?.audioUri ?? null);
  },
});

describe('[NS-09-R6] a stuck recording is visible in Storage', () => {
  beforeEach(() => {
    fileStuck = true;
  });

  it('[NS-09-R6] a stuck recording is visible in Storage: shown after 3 failed deletes, not before', () => {
    const d = draft();
    for (let i = 1; i < STUCK_AFTER_FAILURES; i++) {
      letGo(d.id, d.audioUri);
      expect(hasStuck(steps()), `after ${i}`).toBe(false);
    }
    letGo(d.id, d.audioUri);
    expect(hasStuck(steps())).toBe(true); // mutant: no line, or a higher threshold
  });

  it('[NS-09-R6] nothing is shown when no recording is stuck, and a kept draft never is', () => {
    expect(hasStuck(steps())).toBe(false);
    draft();
    expect(hasStuck(steps())).toBe(false);
  });

  it('[NS-09-R6] Remove now retries once; when the file goes, the line goes', () => {
    const d = draft();
    for (let i = 0; i < STUCK_AFTER_FAILURES; i++) letGo(d.id, d.audioUri);
    const tries: string[] = [];
    fileStuck = false;
    expect(removeNow(steps(tries))).toBe(false);
    expect(tries).toEqual([d.id]); // mutant: no retry, or two
    expect(store.getDraft(d.id)).toBeNull();
    expect(hasStuck(steps())).toBe(false);
  });

  it('[NS-09-R6] when Remove now fails too, the same line stays and the failure is counted', () => {
    const d = draft();
    for (let i = 0; i < STUCK_AFTER_FAILURES; i++) letGo(d.id, d.audioUri);
    expect(removeNow(steps())).toBe(true);
    expect(store.getDraft(d.id)?.state).toBe('discarding');
    expect(store.discardFailures(d.id)).toBe(STUCK_AFTER_FAILURES + 1);
  });

  it('[NS-09-R6] a retry that throws is swallowed and the line stays', () => {
    const d = draft();
    for (let i = 0; i < STUCK_AFTER_FAILURES; i++) letGo(d.id, d.audioUri);
    const boom: StuckSteps = { stuckIds: store.stuckLetGoIds, retry: () => { throw new Error('io'); } };
    expect(removeNow(boom)).toBe(true);
  });

  it('[NS-09-R6] never a list or a count: the answer is a boolean however many are stuck', () => {
    const a = draft();
    const b = draft();
    for (let i = 0; i < STUCK_AFTER_FAILURES; i++) {
      letGo(a.id, a.audioUri);
      letGo(b.id, b.audioUri);
    }
    expect(store.stuckLetGoIds(STUCK_AFTER_FAILURES)).toHaveLength(2);
    expect(hasStuck(steps())).toBe(true);
    expect(removeNow(steps())).toBe(true);
    const screen = readFileSync(join(__dirname, '..', 'src', 'app', 'settings', 'storage.tsx'), 'utf8');
    expect(screen).toContain('copy.listen.letGoStuck');
    expect(screen).toContain('copy.listen.removeNowButton');
    expect(screen).not.toMatch(/stuckLetGoIds|stuck\.length|stuck\.map/); // the screen only ever holds a boolean
  });

  it('[NS-09-R6] the words are the approved key, with no digit in them', () => {
    expect(en.listen.letGoStuck).toBe('A recording you let go is still on this phone.'); // CPO-85 / CR-199
    expect(en.listen.letGoStuck).not.toMatch(/\d/);
  });
});
