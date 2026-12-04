/// <reference types="node" />
/**
 * NS-09-R6 (BL-1446): a let-go recording that will not delete shows in Storage with Remove now. Real SQLite engine,
 * real store; fictional Asha family only. The screen is checked from its source, as the other Storage tests do.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@scribe/content';
import { nodeDb } from './helpers/node-db';
import { letItGo } from '../src/lib/capture/let-it-go.logic';
import { removeNow, showRemoveNow } from '../src/components/settings/remove-now.logic';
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

function letGo(id: string, uri: string | null, deletes: boolean): boolean {
  return letItGo(id, uri, {
    beginDiscard: store.beginDiscard,
    deleteFile: () => {
      if (!deletes) throw new Error('permission');
    },
    finishDiscard: store.finishDiscard,
    onFailure: store.noteDiscardFailure,
  });
}

const deps = (deletes: boolean) => ({
  stuckIds: store.stuckLetGoIds,
  finish: (id: string) => letGo(id, store.getDraft(id)?.audioUri ?? null, deletes),
});

describe('[NS-09-R6] a stuck recording is visible in Storage', () => {
  it('[NS-09-R6] a stuck recording is visible in Storage: shown only after 3 failed deletes, then Remove now retries once', () => {
    const d = draft();
    letGo(d.id, d.audioUri, false);
    letGo(d.id, d.audioUri, false);
    expect(showRemoveNow(deps(false))).toBe(false); // 2 failures: not yet (mutant: threshold 1)
    letGo(d.id, d.audioUri, false);
    expect(showRemoveNow(deps(false))).toBe(true);

    expect(removeNow(deps(false))).toBe(true); // still will not go: line stays
    expect(store.discardFailures(d.id)).toBe(4); // one try, one count
    expect(removeNow(deps(true))).toBe(false); // goes: line and button leave
    expect(store.getDraft(d.id)).toBeNull();
    expect(store.stuckLetGoIds()).toEqual([]);
  });

  it('[NS-09-R6] the count survives a relaunch, so the line is there at the next start', () => {
    const d = draft();
    for (let i = 0; i < 3; i++) letGo(d.id, d.audioUri, false);
    expect(store.openStore({ open: () => ({ db, close: () => {} }), now: () => '2026-10-04T09:00:00.000Z', newId }).ok).toBe(true);
    expect(store.stuckLetGoIds()).toEqual([d.id]);
  });

  it('[NS-09-R6] a letter or a held draft is never listed as stuck', () => {
    const d = draft();
    expect(store.stuckLetGoIds()).toEqual([]);
    store.noteDiscardFailure(d.id); // not discarding: keeps no count
    expect(store.stuckLetGoIds()).toEqual([]);
  });

  it('[NS-09-R6] the screen shows the approved line and button with the approved hint, and no count or list', () => {
    const raw = readFileSync(new URL('../src/app/settings/storage.tsx', import.meta.url), 'utf8');
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(src).toMatch(/<StuckLetGo\s*\/>/); // the screen mounts it (a definition alone is not enough)
    expect(src).toMatch(/copy\.listen\.letGoStuck/);
    expect(src).toMatch(/copy\.listen\.removeNowButton/);
    expect(src).toMatch(/accessibilityHint=\{copy\.listen\.removeNowA11yHint\}/);
    expect(src).not.toMatch(/discardFailures|\.length\}|stuck\.length/);
    expect(src).not.toMatch(/track\(.*(stuck|remove_now)/i);
    expect(en.listen.letGoStuck).toBe('A recording you let go is still on this phone.');
  });
});
