/**
 * A recording that will not delete (NS-09-R6, BL-1446). A let-go whose file delete has failed this many times is
 * "stuck": Storage shows one line and Remove now. The count is the persisted one (`discard.failures.<draft id>`,
 * NS-09-R15); it rises on each failed try, and the launch sweep tries once per launch.
 *
 * The line is one line, never a list or a count (R6): this module answers a yes or a no, and nothing here returns an
 * id, a name, a date or a number a screen could show.
 */
export const STUCK_AFTER_FAILURES = 3;

/** What the Storage screen is given: whether to show the line. Never the ids behind it. */
export interface StuckSteps {
  stuckIds: (atLeast: number) => string[];
  /** One more try at letting this recording go; true when the draft is gone. */
  retry: (id: string) => boolean;
}

export function hasStuck(steps: Pick<StuckSteps, 'stuckIds'>): boolean {
  return steps.stuckIds(STUCK_AFTER_FAILURES).length > 0;
}

/** Remove now: each stuck recording gets exactly one try. Returns whether any is still stuck. */
export function removeNow(steps: StuckSteps): boolean {
  for (const id of steps.stuckIds(STUCK_AFTER_FAILURES)) {
    try {
      steps.retry(id);
    } catch {
      // a failed retry is already counted by the let-go; nothing is logged and the line stays
    }
  }
  return hasStuck(steps);
}
