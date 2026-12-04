import { useEffect, useState } from 'react';
import { getActiveChild, listChildren, listHiddenChildren, setActiveChildId, subscribe, type Child } from '@/lib/store';

/** Children plus the active one; re-reads on any store change. */
export function useChildren() {
  const read = () => ({ children: listChildren(), active: getActiveChild() });
  const [state, setState] = useState<{ children: Child[]; active: Child | null }>(read);
  useEffect(() => subscribe(() => setState(read())), []);
  return { ...state, select: (id: string) => setActiveChildId(id) };
}

/**
 * Whether this phone holds a book, hidden books included (BL-489 point 3). `useChildren().active` comes from
 * `listChildren()`, which leaves hidden books out, so a phone whose only books are hidden read as holding none.
 */
export function holdsABook(): boolean {
  return getActiveChild() !== null || listHiddenChildren().length > 0;
}

/** `holdsABook()`, re-read on any store change. */
export function useHoldsABook(): boolean {
  const [holds, setHolds] = useState(holdsABook);
  useEffect(() => subscribe(() => setHolds(holdsABook())), []);
  return holds;
}
