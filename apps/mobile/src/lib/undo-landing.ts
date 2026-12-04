/**
 * An Undo offered by a screen that is on its way out (BL-2342; MA-44: "an Undo is never carried to another screen";
 * NS-33-R15; CR-262). The letter page deletes a letter and goes back, but the app's one toast lives above every screen,
 * so its Undo outlives the page and sits over whatever screen the parent lands on. That screen owns the Undo: the first
 * screen other than the one that offered it to come into focus is where the Undo landed, and once the parent moves on
 * from there (a tab, a push, a pop, a replace) the offer's leave() closes the toast and its Undo together. Pure: the
 * navigator is passed in (letter/[id].tsx gives the root navigator), so it runs in Node.
 */
import type { UndoOffer } from './undo-window';

/** The focused screen as the root navigator reports it: one key per screen instance, so the same screen reopened is a new one. */
export interface ScreenWatchPort {
  /** The focused screen's key now; undefined before the navigator is ready. */
  current: () => string | undefined;
  /** Calls `changed` after every change of the navigator's state; returns the unsubscribe. */
  onChange: (changed: () => void) => () => void;
}

/**
 * Closes `offer` when the parent leaves the screen it lands on. Call it on the screen that offers the Undo, while that
 * screen is still the focused one. Once the offer has closed any other way (Undo, Close, a newer toast) the next state
 * change only stops the watch, so nothing is left listening. Returns the stop, for a caller that ends it itself.
 */
export function leaveWithLanding(watch: ScreenWatchPort, offer: Pick<UndoOffer, 'isOpen' | 'leave'>): () => void {
  const from = watch.current();
  let landed: string | undefined;
  let unsubscribe: (() => void) | null = null;
  const stop = () => {
    unsubscribe?.();
    unsubscribe = null;
  };
  unsubscribe = watch.onChange(() => {
    if (!offer.isOpen()) return stop();
    const now = watch.current();
    // Still on the offering screen (a card page closes before the navigator pops it), or the navigator is mid-change.
    if (now === undefined || now === from) return;
    if (landed === undefined) {
      landed = now;
      return;
    }
    // The same screen changing its own params is not moving on; any other screen is.
    if (now === landed) return;
    stop();
    offer.leave();
  });
  return stop;
}
