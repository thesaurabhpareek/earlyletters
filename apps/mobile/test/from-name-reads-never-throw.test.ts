/// <reference types="node" />
/**
 * [BL-2328] NS-16 (refines BL-980): the From name's reads on Review's first render cannot throw. `useFromName` reads
 * three things inside its `useState` initialisers, which run during Review's render: the kept letter's stored signature
 * (`getEntry`), the name typed for this draft (the `signAs.draft` slot, through typedFor) and this phone's names used
 * before (the `signAs.recent` list, through recentFromNames). A read that throws there throws out of Review's render.
 * Each read falls back to no name: the kept letter to no stored signature (Review shows the parent's), the draft to no
 * typed name, the list to no names. One test per read, each beside a control where the read works.
 *
 * The hook runs on the mini-react stand-in; the store is a stand-in whose reads can be made to throw. Mutants this file
 * was written to catch: the kept read unwrapped (it threw here before BL-2328), and the try/catch taken out of typedFor
 * or of recentFromNames. Fictional Asha family only.
 */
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

describe("[BL-2328] each From name read on Review's first render falls back to no name when it fails", () => {
  it('[BL-2328] a kept letter whose read throws: Review still draws, with no stored name, so the parent is shown', () => {
    h.entries.set(KEPT, { authorSignsAs: 'Nani' });
    h.entryFails = true;
    const run = renderHook(() => useFromName({ draftId: null, keptEntryId: KEPT })); // mutant: the unwrapped getEntry throws here
    const from = run.result.current;
    expect(from.offered).toBe(false);
    expect(from.shown(PARENT)).toBe(PARENT);
    run.unmount();
  });

  it('[BL-2328] control: a kept letter that can be read shows its stored signature, never the parent', () => {
    h.entries.set(KEPT, { authorSignsAs: 'Nani' });
    const run = renderHook(() => useFromName({ draftId: null, keptEntryId: KEPT }));
    expect(run.result.current.shown(PARENT)).toBe('Nani');
    run.unmount();
  });

  it('[BL-2328] the draft slot read throws: no typed name, and Review signs as the parent', () => {
    h.settings.set(SIGN_AS_DRAFT_SETTING, serializeDraftName(DRAFT, 'Nani'));
    h.failing.add(SIGN_AS_DRAFT_SETTING);
    const run = renderHook(() => useFromName({ draftId: DRAFT, keptEntryId: null })); // mutant: typedFor unwrapped throws here
    const from = run.result.current;
    expect(from.offered).toBe(true);
    expect(from.typed).toBe('');
    expect(from.shown(PARENT)).toBe(PARENT);
    run.unmount();
  });

  it('[BL-2328] control: a draft slot that can be read gives the name typed for this draft', () => {
    h.settings.set(SIGN_AS_DRAFT_SETTING, serializeDraftName(DRAFT, 'Nani'));
    const run = renderHook(() => useFromName({ draftId: DRAFT, keptEntryId: null }));
    expect(run.result.current.typed).toBe('Nani');
    expect(run.result.current.shown(PARENT)).toBe('Nani');
    run.unmount();
  });

  it('[BL-2328] the names-used-before read throws: no names offered, and the draft is otherwise read as usual', () => {
    h.settings.set(SIGN_AS_RECENT_SETTING, JSON.stringify(['Nani', 'Dada']));
    h.failing.add(SIGN_AS_RECENT_SETTING);
    const run = renderHook(() => useFromName({ draftId: DRAFT, keptEntryId: null })); // mutant: recentFromNames unwrapped throws here
    const from = run.result.current;
    expect(from.offered).toBe(true);
    expect(from.recent).toEqual([]);
    expect(from.typed).toBe('');
    expect(from.shown(PARENT)).toBe(PARENT);
    run.unmount();
  });

  it('[BL-2328] control: a names-used-before list that can be read is offered, most recent first', () => {
    h.settings.set(SIGN_AS_RECENT_SETTING, JSON.stringify(['Nani', 'Dada']));
    const run = renderHook(() => useFromName({ draftId: DRAFT, keptEntryId: null }));
    expect(run.result.current.recent).toEqual(['Nani', 'Dada']);
    run.unmount();
  });
});
