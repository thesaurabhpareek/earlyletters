/**
 * What Tonight reads from the store (app/(tabs)/index.tsx), in one place the screen and the switch timing in
 * test/perf.sql.test.ts ([BL-2227]) both import, so the timed read cannot drift from the read the screen makes.
 * Moved out of the screen unchanged (BL-2227 follow-up): same calls, same order, same fields.
 */
import {
  getActiveChild,
  getActiveChildId,
  getFamily,
  listDrafts,
  readTonight,
  todayISO,
  type Draft,
  type Entry,
  type Family,
} from '@/lib/store';

/**
 * What Tonight shows: the book, whether this person quieted it, every waiting draft (listDrafts, all of them), the
 * few letters "A month ago" may pick from, whether today holds a quiet-day mark, and the moment they were read
 * (never the whole book: BL-434). The day, the greeting's daypart, the lamp's tone and each card's
 * dateline all come from `at`, so a room read again (on focus, on a change in the store, on coming back from the
 * background) is never stale.
 */
export type Room = { family: Family | null; quiet: boolean; drafts: Draft[]; window: Entry[]; markToday: boolean; at: Date };

export function readRoom(): Room {
  const childId = getActiveChildId();
  const at = new Date();
  const read = readTonight(childId, todayISO(at));
  return {
    family: getFamily(),
    quiet: getActiveChild()?.quiet === true,
    drafts: childId ? listDrafts(childId) : [],
    window: read.window,
    markToday: read.markToday,
    at,
  };
}
