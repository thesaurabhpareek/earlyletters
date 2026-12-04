import { useEffect, useState } from 'react';
import { countBookLetters, getActiveChild, listChildren, listHiddenChildren, setActiveChildId, subscribe, type Child } from '@/lib/store';

/** Children plus the active one; re-reads on any store change. */
export function useChildren() {
  const read = () => ({ children: listChildren(), active: getActiveChild() });
  const [state, setState] = useState<{ children: Child[]; active: Child | null }>(read);
  useEffect(() => subscribe(() => setState(read())), []);
  return { ...state, select: (id: string) => setActiveChildId(id) };
}

/**
 * Whether any book on this phone holds a letter, hidden books included (BL-489 point 3, BL-2372). "Your letters are
 * still on this phone." is drawn only then: a book is made before its first letter, so a book alone (a newborn's empty
 * book) is not letters (BL-475 point 4). A quiet-day mark is not a letter, and a letter in Recently deleted is not
 * counted (`countBookLetters`). `useChildren().active` comes from `listChildren()`, which leaves hidden books out.
 */
export function holdsALetter(): boolean {
  return [...listChildren(), ...listHiddenChildren()].some((c) => countBookLetters(c.id) > 0);
}

/** `holdsALetter()`, re-read on any store change. */
export function useHoldsALetter(): boolean {
  const [holds, setHolds] = useState(holdsALetter);
  useEffect(() => subscribe(() => setHolds(holdsALetter())), []);
  return holds;
}
