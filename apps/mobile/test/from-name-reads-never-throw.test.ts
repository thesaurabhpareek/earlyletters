/// <reference types="node" />
/**
 * [BL-2328] NS-16 (refines BL-980): the From name's reads on Review's first render cannot throw. `useFromName` reads
 * two things inside its `useState` initialisers, which run during Review's render: the name typed for this draft (the
 * `signAs.draft` slot, through typedFor) and this phone's names used before (the `signAs.recent` list, through
 * recentFromNames). A read that throws there throws out of Review's render. Each read falls back to no name: the draft to
 * no typed name, the list to no names. One test per read, each beside a control where the read works.
 *
 * [BL-2368] A kept letter's stored signature is no longer read by the hook. Review passes it from its own read of the
 * letter (review.tsx `keptLetter`), so there is no second read whose failure could show the parent's name over a letter
 * someone else signed (Karma's call of 4 Dec 2026: that adds meaning the person did not give).
 *
 * The hook runs on the mini-react stand-in; the store is a stand-in whose reads can be made to throw. Mutants this file
 * was written to catch: the try/catch taken out of typedFor or of recentFromNames; the kept letter shown from a read of
 * the store, or as the parent, instead of the signature Review passed. Fictional family only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactStandIn, renderHook } from './helpers/mini-react';

const h = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  /** Settings keys whose read throws, as a store that cannot be read does. */
  failing: new Set<string>(),
  entries: new Map<string, { authorSignsAs: string | null }>(),
  /** The letter read throws, as a database that cannot be read does. */
  entryFails: false,
}));
vi.mock('react', () => reactStandIn);
vi.mock('@/lib/store', () => ({
  getSetting: (k: string) => {
    if (h.failing.has(k)) throw new Error('store cannot be read');
    return h.settings.get(k) ?? null;
  },
  setSetting: (k: string, v: string) => void h.settings.set(k, v),
  deleteSetting: (k: string) => void h.settings.delete(k),
  getEntry: (id: string) => {
    if (h.entryFails) throw new Error('letter cannot be read');
    return h.entries.get(id) ?? null;
  },
}));

const { setSignAsOtherForTest, setSignAsOtherRemoteForTest, useFromName } = await import('../src/lib/capture/sign-as-other');
const { serializeDraftName, SIGN_AS_DRAFT_SETTING, SIGN_AS_RECENT_SETTING } = await import('../src/lib/capture/sign-as-other.logic');

const src = (f: string) => readFileSync(join(__dirname, '../src', f), 'utf8');
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const DRAFT = '0199a5b0-0000-7000-8000-0000000000d1';
const KEPT = '0199a5b0-0000-7000-8000-0000000000e1';
const PARENT = 'Mama';

beforeEach(() => {
  h.settings.clear();
  h.failing.clear();
  h.entries.clear();
  h.entryFails = false;
  setSignAsOtherForTest(true);
  // No pause: the From control is offered for a draft, so every read below is made.
  setSignAsOtherRemoteForTest(() => ({ getRemoteConfig: () => ({ killSwitches: { signAsOther: false } }) }));
});
afterEach(() => {
  setSignAsOtherForTest(null);
  setSignAsOtherRemoteForTest(null);
});

describe("[BL-2328, BL-2368] each From name read on Review's first render falls back to no name when it fails, and a kept letter's signature is never read twice", () => {
  it('[BL-2368] a kept letter shows the signature Review read, even when the store cannot be read again: never the parent', () => {
    h.entries.set(KEPT, { authorSignsAs: 'Nani' });
    h.entryFails = true;
    // Before BL-2368 the hook took a letter id and read it again; that read failing showed the parent here.
    const run = renderHook(() => useFromName({ draftId: null, kept: { signsAs: 'Nani' } }));
    const from = run.result.current;
    expect(from.offered).toBe(false);
    expect(from.paused).toBe(false);
    expect(from.shown(PARENT)).toBe('Nani');
    run.unmount();
  });

  it('[BL-2368] a kept letter with no stored signature shows under the parent, as the Book shows it (child-store.ts authorOf)', () => {
    const run = renderHook(() => useFromName({ draftId: null, kept: { signsAs: null } }));
    const from = run.result.current;
    expect(from.offered).toBe(false);
    expect(from.paused).toBe(false);
    expect(from.shown(PARENT)).toBe(PARENT); // mutant: an empty From line, or any other name, fails here
    run.unmount();
  });

  it('[BL-2368] the hook makes no read of the letter: the signature comes only from what Review passes', () => {
    h.entries.set(KEPT, { authorSignsAs: 'Dada' }); // a different name in the store must never reach the screen
    const run = renderHook(() => useFromName({ draftId: null, kept: { signsAs: 'Nani' } }));
    expect(run.result.current.shown(PARENT)).toBe('Nani');
    run.unmount();
    expect(code(src('lib/capture/sign-as-other.ts'))).not.toMatch(/\bgetEntry\b/);
  });

  it('[BL-2368] Review passes the signature from its own single read of the letter (source)', () => {
    const review = code(src('app/review.tsx'));
    expect(review).toMatch(/const \[keptLetter\] = useState\(\(\) => \(!draftId && entryId \? getEntry\(entryId\) : null\)\);/);
    expect(review).toMatch(/laterWordsDraft\(keptLetter, isOwnEntry\)/);
    expect(review).toMatch(/kept: later \? \{ signsAs: keptLetter\?\.authorSignsAs \?\? null \} : null/);
    expect(review.match(/getEntry\(entryId\)/g)).toHaveLength(1);
  });

  it('[BL-2328] the draft slot read throws: no typed name, and Review signs as the parent', () => {
    h.settings.set(SIGN_AS_DRAFT_SETTING, serializeDraftName(DRAFT, 'Nani'));
    h.failing.add(SIGN_AS_DRAFT_SETTING);
    const run = renderHook(() => useFromName({ draftId: DRAFT, kept: null })); // mutant: typedFor unwrapped throws here
    const from = run.result.current;
    expect(from.offered).toBe(true);
    expect(from.typed).toBe('');
    expect(from.shown(PARENT)).toBe(PARENT);
    run.unmount();
  });

  it('[BL-2328] control: a draft slot that can be read gives the name typed for this draft', () => {
    h.settings.set(SIGN_AS_DRAFT_SETTING, serializeDraftName(DRAFT, 'Nani'));
    const run = renderHook(() => useFromName({ draftId: DRAFT, kept: null }));
    expect(run.result.current.typed).toBe('Nani');
    expect(run.result.current.shown(PARENT)).toBe('Nani');
    run.unmount();
  });

  it('[BL-2328] the names-used-before read throws: no names offered, and the draft is otherwise read as usual', () => {
    h.settings.set(SIGN_AS_RECENT_SETTING, JSON.stringify(['Nani', 'Dada']));
    h.failing.add(SIGN_AS_RECENT_SETTING);
    const run = renderHook(() => useFromName({ draftId: DRAFT, kept: null })); // mutant: recentFromNames unwrapped throws here
    const from = run.result.current;
    expect(from.offered).toBe(true);
    expect(from.recent).toEqual([]);
    expect(from.typed).toBe('');
    expect(from.shown(PARENT)).toBe(PARENT);
    run.unmount();
  });

  it('[BL-2328] control: a names-used-before list that can be read is offered, most recent first', () => {
    h.settings.set(SIGN_AS_RECENT_SETTING, JSON.stringify(['Nani', 'Dada']));
    const run = renderHook(() => useFromName({ draftId: DRAFT, kept: null }));
    expect(run.result.current.recent).toEqual(['Nani', 'Dada']);
    run.unmount();
  });
});
