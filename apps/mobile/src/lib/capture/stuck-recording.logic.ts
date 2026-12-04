/**
 * A recording that will not delete, shown in Storage (NS-09-R6, BL-1446; ruling D-27 / CR-199: the line is
 * `listen.letGoStuck` with `listen.removeNowButton`).
 *
 * Pure: the store and the file system are passed in. Rules this file holds:
 *  - Stuck means (the store reads it with `stuckLetGoIds(STUCK_AFTER_FAILURES)`) the let-go delete has failed on STUCK_AFTER_FAILURES launches or tries (the count of NS-09-R15,
 *    `discard.failures.<draft id>`, BL-977). Fewer than that stays quiet: the launch sweep is still on it.
 *  - The screen is told yes or no, never a list or a count, and nothing here names a recording, book, child or date.
 *  - Remove now tries each stuck recording once. It only ever finishes a let-go the person already confirmed (a draft
 *    marked `discarding`); `finishOne` is `finishLetGo`, which re-reads that mark and never deletes a file a draft or
 *    letter still owns, so the only copy of someone's words is never removed here.
 *  - A throw from one recording counts as "still there" and never stops the others, and never reaches the screen.
 */

/** Failed deletes before Storage says so (NS-09-R6: "after 3 launches"). */
export const STUCK_AFTER_FAILURES = 3;

export type RemoveNowResult = 'cleared' | 'still-there';

/**
 * One try at each stuck recording. 'cleared' only when every one is gone; otherwise 'still-there', and the line stays
 * with the same words (the card: "the same words stay if Remove now does not finish either"). Each failure was already
 * counted by `finishOne`'s onFailure, a local counter only.
 */
export function removeNow(ids: readonly string[], finishOne: (id: string) => boolean): RemoveNowResult {
  let left = 0;
  for (const id of ids) {
    let gone = false;
    try {
      gone = finishOne(id);
    } catch {
      gone = false;
    }
    if (!gone) left += 1;
  }
  return left === 0 ? 'cleared' : 'still-there';
}

/**
 * What a screen reader hears after a press. Still there: the same line again (`listen.letGoStuck`, no new words), so
 * the press is never silent. Cleared: the line is gone, so focus moves to the screen's intro instead of being lost.
 */
export function feedbackFor(result: RemoveNowResult): 'say-line' | 'move-focus' {
  return result === 'cleared' ? 'move-focus' : 'say-line';
}
