import { useEffect, useState, useSyncExternalStore } from 'react';
import { countBookLetters, getActiveChild, listChildren, setActiveChildId, subscribe, type Child } from '@/lib/store';

/** Children plus the active one; re-reads on any store change. */
export function useChildren() {
  const read = () => ({ children: listChildren(), active: getActiveChild() });
  const [state, setState] = useState<{ children: Child[]; active: Child | null }>(read);
  useEffect(() => subscribe(() => setState(read())), []);
  return { ...state, select: (id: string) => setActiveChildId(id) };
}

/**
 * Whether the active book, the one in front of the person, holds a letter (BL-2372, as the council approved in the exec
 * read on #2398). "Your letters are still on this phone." is drawn only then: a book is made before its first letter,
 * so a book alone (a newborn's empty book) is not letters (BL-475 point 4). A letter in another book, or in a hidden
 * book, does not count: hidden books are never active, so a phone whose only books are hidden draws no line (BL-489
 * point 3 stays on the quiet side). A quiet-day mark is not a letter, and a letter in Recently deleted is not counted
 * (`countBookLetters`).
 */
export function holdsALetter(): boolean {
  const active = getActiveChild();
  return active !== null && countBookLetters(active.id) > 0;
}

/**
 * `holdsALetter()`, re-read on any store change. Read through `useSyncExternalStore` (BL-2379), so a change made after
 * the first render and before an effect could subscribe (a letter saved by an earlier effect) is not missed.
 */
export function useHoldsALetter(): boolean {
  return useSyncExternalStore(subscribe, holdsALetter, holdsALetter);
}
