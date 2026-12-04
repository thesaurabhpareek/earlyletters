/**
 * "Let it go" in Review and Discard in Listen, both confirmed (BL-379, BL-924; F04-REQ-009). Three steps, in this
 * order, so a kill between any two never leaves a draft whose audio is gone but which still looks like a letter:
 *   1. beginDiscard marks the draft `discarding` (it leaves every list at once),
 *   2. the audio file is deleted (a file already gone is the same as removed; any other failure stops here),
 *   3. finishDiscard removes the row.
 * A kill after step 1 leaves the mark; the launch sweep finishes it (sweep.ts finishLetGo, BL-923): the file if it is
 * still there, then the row. It never re-attaches the file.
 *
 * Pure: the three steps are passed in. Tested in Node (test/let-it-go.test.ts).
 */
export interface LetItGoSteps {
  beginDiscard: (id: string) => boolean;
  /** Must treat a file that is already gone as success (see deleteIfPresent); any throw means the file may still be there. */
  deleteFile: (uri: string) => void;
  finishDiscard: (id: string) => boolean;
  /**
   * Called once for each let-go that ends with the draft still on the phone, after step 1 was taken (NS-09-R15):
   * it keeps the persisted failure count. A throw here never changes the result.
   */
  onFailure?: (id: string) => void;
}

/**
 * NS-09-R6 (`docs/product/prd/08-keeping-and-trust.md`): a let-go whose delete has failed this many times shows in
 * Storage with Remove now. The count is the one NS-09-R15 keeps (`discard.failures.<draft id>`), one per failed try:
 * the first try (Review or Listen) and each launch sweep after it, so 3 is the card's "failed on 3 launches" or
 * sooner, never later. Below it the sweep is still expected to finish the job by itself, and nothing is shown.
 */
export const STUCK_AFTER_FAILURES = 3;

/** Whether a let-go with this many failed deletes is shown in Storage (NS-09-R6). */
export function isStuckLetGo(failures: number): boolean {
  return failures >= STUCK_AFTER_FAILURES;
}

/** The file-system side of step 2: a file that is not there counts as removed; a real failure (permission, IO) throws. */
export function deleteIfPresent(file: { exists: boolean; delete: () => void }): void {
  if (file.exists) file.delete();
}

/**
 * True when the draft is gone. False when there was no such draft (nothing was touched, no file deleted), or when the
 * audio file could not be deleted: then the row is NOT removed and stays `discarding` (off every list), so the audio is
 * never orphaned behind a vanished row and the next launch sweep can finish the job.
 */
export function letItGo(id: string, audioUri: string | null | undefined, steps: LetItGoSteps): boolean {
  if (!steps.beginDiscard(id)) return false;
  const failed = (): false => {
    try {
      steps.onFailure?.(id);
    } catch {
      // the count is a record, never a reason to stop
    }
    return false;
  };
  if (audioUri) {
    try {
      steps.deleteFile(audioUri);
    } catch {
      return failed();
    }
  }
  return steps.finishDiscard(id) || failed();
}
