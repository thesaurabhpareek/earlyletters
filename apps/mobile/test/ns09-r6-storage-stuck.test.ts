/// <reference types="node" />
/**
 * [NS-09-R6] a stuck recording is visible in Storage (BL-1446; ruling D-27 / CR-199). The words are the approved
 * `listen.letGoStuck` and `listen.removeNowButton`. Real SQLite engine and store for what is stuck; the screen is read
 * as source (Node cannot load React Native), as in storage-and-words-labels.test.ts. Asha only.
 *
 * Mutants these tests were written to catch: the line shown before 3 failures; a draft that is not being let go shown
 * as stuck; Remove now removing a draft that was brought back; a count or list on the screen; the line removed from
 * Storage; a throw from one recording stopping the rest.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@scribe/content';
import { nodeDb } from './helpers/node-db';
import { letItGo } from '../src/lib/capture/let-it-go.logic';
import { feedbackFor, removeNow, STUCK_AFTER_FAILURES } from '../src/lib/capture/stuck-recording.logic';
import type { SqlDb } from '../src/lib/db/sql';

vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));

const store = await import('../src/lib/store');
const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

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
  return store.createDraft({ childId, captureMode: 'spoken', promptKey: null, audioUri: `file:///rec/take-${++seq}.m4a`, audioDurationMs: 600, typedText: null });
}

/** One let-go whose file will not delete. */
function failLetGo(id: string, uri: string | null): void {
  letItGo(id, uri, {
    beginDiscard: store.beginDiscard,
    deleteFile: () => {
      throw new Error('permission');
    },
    finishDiscard: store.finishDiscard,
    onFailure: store.noteDiscardFailure,
  });
}

describe('[NS-09-R6] what counts as stuck', () => {
  it('[NS-09-R6] nothing is stuck until the delete has failed 3 times', () => {
    const d = draft();
    for (let i = 1; i < STUCK_AFTER_FAILURES; i++) {
      failLetGo(d.id, d.audioUri);
      expect(store.stuckLetGoIds(STUCK_AFTER_FAILURES)).toEqual([]); // mutant: shown after the first failure
    }
    failLetGo(d.id, d.audioUri);
    expect(store.stuckLetGoIds(STUCK_AFTER_FAILURES)).toEqual([d.id]);
  });

  it('[NS-09-R6] a draft that is not being let go is never stuck, whatever a stale count says', () => {
    const d = draft();
    db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', `discard.failures.${d.id}`, '9');
    expect(store.getDraft(d.id)?.state).not.toBe('discarding');
    expect(store.stuckLetGoIds(STUCK_AFTER_FAILURES)).toEqual([]);
  });

  it('[NS-09-R6] a recording that deletes on Remove now leaves the row, the count and the line', () => {
    const d = draft();
    for (let i = 0; i < STUCK_AFTER_FAILURES; i++) failLetGo(d.id, d.audioUri);
    const result = removeNow(store.stuckLetGoIds(STUCK_AFTER_FAILURES), (id) =>
      letItGo(id, d.audioUri, { beginDiscard: () => store.getDraft(id)?.state === 'discarding', deleteFile: () => {}, finishDiscard: store.finishDiscard, onFailure: store.noteDiscardFailure }),
    );
    expect(result).toBe('cleared');
    expect(store.getDraft(d.id)).toBeNull();
    expect(store.stuckLetGoIds(STUCK_AFTER_FAILURES)).toEqual([]);
  });

  it('[NS-09-R6] a draft a pull brought back is not removed by Remove now', () => {
    const d = draft();
    for (let i = 0; i < STUCK_AFTER_FAILURES; i++) failLetGo(d.id, d.audioUri);
    db.run("UPDATE drafts SET state = 'ready' WHERE id = ?", d.id); // another phone kept it
    let deleted = false;
    const result = removeNow([d.id], (id) =>
      letItGo(id, d.audioUri, { beginDiscard: () => store.getDraft(id)?.state === 'discarding', deleteFile: () => { deleted = true; }, finishDiscard: store.finishDiscard }),
    );
    expect(deleted).toBe(false); // the words and the recording are untouched
    expect(result).toBe('still-there');
    expect(store.getDraft(d.id)).not.toBeNull();
  });
});

describe('[NS-09-R6] Remove now retries once and keeps the same words if it fails', () => {
  it('tries each recording once, counts a throw as still there, and goes on to the next', () => {
    const tried: string[] = [];
    const result = removeNow(['a', 'b', 'c'], (id) => {
      tried.push(id);
      if (id === 'a') throw new Error('io');
      return id === 'c';
    });
    expect(tried).toEqual(['a', 'b', 'c']);
    expect(result).toBe('still-there');
  });

  it('is cleared only when every recording went, and with none stuck it does nothing', () => {
    expect(removeNow(['a', 'b'], () => true)).toBe('cleared');
    let called = false;
    expect(removeNow([], () => (called = true))).toBe('cleared');
    expect(called).toBe(false);
  });

  it('a failed Remove now moves the local counter and nothing else', () => {
    const d = draft();
    for (let i = 0; i < STUCK_AFTER_FAILURES; i++) failLetGo(d.id, d.audioUri);
    const result = removeNow([d.id], (id) =>
      letItGo(id, d.audioUri, { beginDiscard: () => store.getDraft(id)?.state === 'discarding', deleteFile: () => { throw new Error('io'); }, finishDiscard: store.finishDiscard, onFailure: store.noteDiscardFailure }),
    );
    expect(result).toBe('still-there');
    expect(store.discardFailures(d.id)).toBe(STUCK_AFTER_FAILURES + 1);
    expect(store.getDraft(d.id)?.state).toBe('discarding'); // the row stays, off every list, for the next launch
  });
});

describe('[NS-09-R6] a stuck recording is visible in Storage', () => {
  const screen = src('app/settings/storage.tsx');
  const row = src('components/settings/stuck-recording.tsx');

  it('[NS-09-R6] Storage renders the stuck line (fails without it)', () => {
    expect(screen).toMatch(/import \{ StuckRecording \} from '@\/components\/settings\/stuck-recording';/);
    expect(screen).toMatch(/<StuckRecording onCleared=/);
  });

  it('the line and the button are the approved keys, and the button carries the shared hint', () => {
    expect(row).toMatch(/\{t\.letGoStuck\}/);
    expect(row).toMatch(/accessibilityLabel=\{t\.removeNowButton\}/);
    expect(row).toMatch(/accessibilityHint=\{t\.removeNowA11yHint\}/);
    expect(row).toMatch(/const t = copy\.listen;/);
    expect(en.listen.letGoStuck).toBe('A recording you let go is still on this phone.');
    expect(en.listen.removeNowButton).toBe('Remove now');
  });

  it('[NS-09-R6] never a list or a count: nothing is mapped over, no length is shown, no id reaches a label or log', () => {
    expect(row).not.toMatch(/\.map\(/);
    expect(row).not.toMatch(/\{ids\.length\}|\{count\}/);
    expect(row).not.toMatch(/console\.|track\(|logError|accessibilityLabel=\{[^}]*(id|ids)\b/);
    expect(row).not.toMatch(/fill\(/); // no placeholder is filled with a name, a number or a date
  });

  it('[NS-09-R6] a press that leaves the recording there says the same line aloud; a cleared one moves focus (fails on the silent version)', () => {
    expect(feedbackFor('still-there')).toBe('say-line');
    expect(feedbackFor('cleared')).toBe('move-focus');
    expect(row).toMatch(/const result = removeNow\(ids, finishLetGo\);/);
    expect(row).toMatch(/if \(feedbackFor\(result\) === 'say-line'\) announce\(t\.letGoStuck\);\s*else onCleared\?\.\(\);/);
    expect(row).toMatch(/import \{ announce \} from '@\/lib\/a11y';/);
    expect(screen).toMatch(/useFocusOnMount\(introRef, clearedCount > 0, clearedCount\)/);
    expect(screen).toMatch(/<Text ref=\{introRef\}/);
    expect(screen).toMatch(/<StuckRecording onCleared=/);
  });

  it('shows nothing when no recording is stuck, and a read that throws shows nothing', () => {
    expect(row).toMatch(/if \(ids\.length === 0\) return null;/);
    expect(row).toMatch(/catch \{\s*return \[\];/);
  });

  it('Remove now runs the let-go finisher that re-reads the mark, and the header comment says what Storage now shows', () => {
    expect(row).toMatch(/removeNow\(ids, finishLetGo\)/);
    expect(src('lib/capture/sweep.ts')).toMatch(/export function finishLetGo\(id: string\): boolean/);
    expect(screen).not.toMatch(/Letters and recordings never appear here/);
    expect(screen).toMatch(/NS-09-R6/);
  });
});
