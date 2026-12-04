/**
 * Storage's "Remove now" (NS-09-R6, BL-1446). Pure: the store and the sweep's finish step are passed in, so it runs in
 * Node. Shows one line and one button when a let-go recording is still on the phone after the persisted failure
 * threshold (drafts.ts DISCARD_STUCK_AFTER); never a list or a count. The button retries the removal once, the same
 * steps the launch sweep takes (capture/sweep.ts finishLetGo). Nothing is logged or sent.
 */
export interface RemoveNowDeps {
  stuckIds: () => string[];
  finish: (id: string) => boolean;
}

/** Whether the line and the button show. */
export function showRemoveNow(deps: Pick<RemoveNowDeps, 'stuckIds'>): boolean {
  try {
    return deps.stuckIds().length > 0;
  } catch {
    return false;
  }
}

/** Retries every stuck recording once. Returns whether the line and button should still show. */
export function removeNow(deps: RemoveNowDeps): boolean {
  let ids: string[] = [];
  try {
    ids = deps.stuckIds();
  } catch {
    return false;
  }
  for (const id of ids) {
    try {
      deps.finish(id);
    } catch {
      // a recording that will not go stays marked; the next launch tries again
    }
  }
  return showRemoveNow(deps);
}
