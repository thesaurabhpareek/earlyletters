/// <reference types="node" />
/**
 * BL-2372 (BL-475 point 4): "Your letters are still on this phone." is drawn on the sign-in code step only when the
 * active book, the one in front of the person, holds a letter, as the council approved (exec read on #2398). A book is
 * made before its first letter, so the old signal (a book here) drew the line over a newborn's empty book, where there
 * are no letters to be anywhere. A letter in another book, or in a hidden book, does not draw it. A quiet-day mark is
 * not a letter and a letter in Recently deleted is not counted, as the Book counts them (`countBookLetters`). Run on a
 * real store; the hook through the mini React stand-in.
 * Fixtures: the fictional family Asha.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodeDb } from './helpers/node-db';
import { reactStandIn, renderHook } from './helpers/mini-react';

vi.mock('react', async () => (await import('./helpers/mini-react')).reactStandIn);
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));

const store = await import('../src/lib/store');
const { holdsALetter, useHoldsALetter } = await import('../src/components/child/use-children');
const { letter } = await import('./helpers/store-fixture');

/** Source without comments, so a pin is checked against code, not against what a comment says. */
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const codeStep = code(readFileSync(join(__dirname, '..', 'src', 'app', '(auth)', 'sign-in', 'code.tsx'), 'utf8'));

describe('[BL-2372] the code step says "still on this phone" only with a letter here', () => {
  let close: () => void = () => {};
  let seq = 0;
  const newId = () => `0199a5b0-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
  const addAsha = () => store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' });
  beforeEach(() => {
    store.closeStore();
    const h = nodeDb();
    close = h.close;
    expect(store.openStore({ open: () => ({ db: h.db, close: () => {} }), now: () => '2026-12-04T11:30:00.000Z', newId }).ok).toBe(true);
  });
  afterEach(() => {
    store.closeStore();
    close();
  });

  it('a fresh install holds no letter', () => {
    expect(holdsALetter()).toBe(false);
  });

  it("an empty book is not letters: Asha's book with nothing in it draws no line (the old signal drew it)", () => {
    addAsha();
    // The old signal, a book here, said yes.
    expect(store.getActiveChild()?.name).toBe('Asha');
    expect(holdsALetter()).toBe(false);
  });

  it('one letter in the book draws the line', () => {
    const asha = addAsha();
    expect(store.saveEntry(letter({ id: newId(), childId: asha.id }))).toBe(true);
    expect(holdsALetter()).toBe(true);
  });

  it('a quiet-day mark alone is not a letter', () => {
    const asha = addAsha();
    expect(store.saveEntry(letter({ id: newId(), childId: asha.id, kind: 'not_much' }))).toBe(true);
    expect(store.countBookLetters(asha.id)).toBe(0);
    expect(holdsALetter()).toBe(false);
  });

  it('a letter moved to Recently deleted no longer counts', () => {
    const asha = addAsha();
    const id = newId();
    expect(store.saveEntry(letter({ id, childId: asha.id }))).toBe(true);
    expect(store.deleteEntry(id)).toBe(true);
    expect(holdsALetter()).toBe(false);
  });

  it('a letter in another book draws no line while the book shown is empty', () => {
    const asha = addAsha();
    const second = store.addChild({ name: 'Asha', birthday: '2026-11-20', dueDate: null, signsAs: 'Papa' });
    expect(store.saveEntry(letter({ id: newId(), childId: asha.id }))).toBe(true);
    store.setActiveChildId(second.id);
    expect(store.getActiveChild()?.id).toBe(second.id);
    expect(store.countBookLetters(second.id)).toBe(0);
    expect(holdsALetter()).toBe(false);
    // Back to the book that holds the letter: the line is true again.
    store.setActiveChildId(asha.id);
    expect(holdsALetter()).toBe(true);
  });

  it("a hidden book's letter draws no line: no book is in front of the person (BL-489 point 3 stays on the quiet side)", () => {
    const asha = addAsha();
    expect(store.saveEntry(letter({ id: newId(), childId: asha.id }))).toBe(true);
    store.hideChild(asha.id);
    expect(store.getActiveChild()).toBeNull();
    expect(holdsALetter()).toBe(false);
  });

  it('the hook reads again when a letter arrives, and when the last one leaves', () => {
    const asha = addAsha();
    const run = renderHook(() => useHoldsALetter());
    expect(run.result.current).toBe(false);
    const id = newId();
    expect(store.saveEntry(letter({ id, childId: asha.id }))).toBe(true);
    expect(run.result.current).toBe(true);
    expect(store.deleteEntry(id)).toBe(true);
    expect(run.result.current).toBe(false);
    run.unmount();
  });

  it('on a phone that already holds a letter, the hook says yes on its first render', () => {
    const asha = addAsha();
    expect(store.saveEntry(letter({ id: newId(), childId: asha.id }))).toBe(true);
    const run = renderHook(() => useHoldsALetter());
    // The first read comes from the store, not from a later change: no render shows the line missing first.
    expect(run.result.current).toBe(true);
    expect(run.renders).toBe(1);
    run.unmount();
  });

  it('[BL-2379] a letter saved after the first render and before the hook subscribes is not missed', () => {
    const asha = addAsha();
    const { useEffect } = reactStandIn;
    // An effect earlier in the same render runs before the hook's own (React runs a component's effects in order, and a
    // child's before its parent's): the store changes after the hook's first read and before a subscribe made in an effect.
    const run = renderHook(() => {
      useEffect(() => {
        expect(store.saveEntry(letter({ id: newId(), childId: asha.id }))).toBe(true);
      }, []);
      return useHoldsALetter();
    });
    expect(holdsALetter()).toBe(true);
    expect(run.result.current).toBe(true);
    run.unmount();
  });

  it('[BL-2379] the hook follows the book in front of the person: hiding it, showing it again, switching books', () => {
    const asha = addAsha();
    expect(store.saveEntry(letter({ id: newId(), childId: asha.id }))).toBe(true);
    const run = renderHook(() => useHoldsALetter());
    expect(run.result.current).toBe(true);
    // Hidden: no book is in front of the person, so no line.
    store.hideChild(asha.id);
    expect(run.result.current).toBe(false);
    store.unhideChild(asha.id);
    expect(run.result.current).toBe(true);
    // Another book, still empty, in front: no line; back to Asha's: the line again.
    const second = store.addChild({ name: 'Asha', birthday: '2026-11-20', dueDate: null, signsAs: 'Papa' });
    store.setActiveChildId(second.id);
    expect(run.result.current).toBe(false);
    store.setActiveChildId(asha.id);
    expect(run.result.current).toBe(true);
    run.unmount();
  });

  it('the code step draws the line from this signal and from nothing else', () => {
    expect(codeStep).toMatch(/import \{ useHoldsALetter \} from '@\/components\/child\/use-children';/);
    expect(codeStep).toMatch(/const letterHere = useHoldsALetter\(\);/);
    expect(codeStep).toMatch(/\) : letterHere \? \(\s*<Text variant="subhead" tone="muted">\s*\{k\.lettersSafe\}/);
    expect(codeStep).not.toMatch(/useHoldsABook|useChildren\(\)/);
    expect(codeStep.match(/k\.lettersSafe/g)).toHaveLength(1);
  });
});
