/**
 * BL-2330: the line for a refused Undo or Restore of a letter. A book this phone left keeps "Its book is one you left."
 * (BL-1959). A book this person is no longer in that this phone did not see them leave (removed, or left on another
 * phone) gets its own line, which says neither left nor removed (`leftBook.restoreRefusedNotLeftHere`). Any other
 * refusal keeps today's line; CDesO-60 and BL-2255 change that one. Pure: the reason comes from the store's
 * `restoreRefusal(entryId)` (db/repos/children.ts).
 */
import { en, leftBookCopy } from '@scribe/content';
import type { RestoreRefusal } from '@/lib/db/repos/children';

export function restoreRefusedLine(reason: RestoreRefusal): string {
  return reason === 'notLeftHere' ? leftBookCopy.restoreRefusedNotLeftHere : en.settings.delete.restoreRefusedToast;
}
