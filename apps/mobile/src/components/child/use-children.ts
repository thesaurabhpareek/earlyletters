import { useEffect, useState } from 'react';
import { getActiveChild, listChildren, setActiveChildId, subscribe, type Child } from '@/lib/store';

/** What useChildren reads: the visible books and the active one (also timed by test/perf.sql.test.ts, BL-2227). */
export const readChildren = (): { children: Child[]; active: Child | null } => ({ children: listChildren(), active: getActiveChild() });

/** Children plus the active one; re-reads on any store change. */
export function useChildren() {
  const [state, setState] = useState<{ children: Child[]; active: Child | null }>(readChildren);
  useEffect(() => subscribe(() => setState(readChildren())), []);
  return { ...state, select: (id: string) => setActiveChildId(id) };
}
