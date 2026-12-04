/**
 * One undo window (BL-954, NS-01-R38a to R38c, NS-06-A2b, NS-33-R15, ruling T4), for every Undo in the app. Pure: the
 * clock and the moment the screen reader finished speaking the undo line are passed in, so it runs in Node. No
 * react-native import (the device ports are undo-ports.ts).
 *
 * Open for `seconds` from `openedAt`, or until the undo line has been spoken plus `seconds`, whichever is later. With
 * Switch Control on (`holdOpen`) it never expires; the parent moving on ends it. The toast closes at `closeDelayMs`
 * and the action checks `windowOpen`, so the button and the action expire together. Times are epoch milliseconds.
 *
 * The offered window (`createUndoWindow`, `offerUndo`) also keeps A MOTION MA-44 and CG-3 (BL-2338): its seconds start
 * once the toast has finished materialising, its clock pauses while the app is in the background, and with VoiceOver
 * on a line with no `announcementFinished` within 8 s counts as read at 8 s.
 */

/** The toast's glass materialises over 0.25 s (A MOTION MA-44, `glass.styleS`); the stated seconds start after it (CG-3). */
export const TOAST_MATERIALISE_MS = 250;

/** With VoiceOver on, no `announcementFinished` for the undo line within 8 s of the show counts as read at 8 s (MA-44). */
export const SPEECH_FALLBACK_MS = 8_000;

/** When the window ends (epoch ms). */
export function windowEndsAt(openedAt: number, seconds: number, speechDoneAt?: number): number {
  const base = openedAt + seconds * 1000;
  return speechDoneAt === undefined ? base : Math.max(base, speechDoneAt + seconds * 1000);
}

/** Is Undo still allowed at `now`? The last millisecond counts as open. */
export function windowOpen(now: number, openedAt: number, seconds: number, speechDoneAt?: number, holdOpen = false): boolean {
  return holdOpen || now <= windowEndsAt(openedAt, seconds, speechDoneAt);
}

/** Milliseconds until the toast must close, 0 when it already should have, null when it never closes by timer. */
export function closeDelayMs(now: number, openedAt: number, seconds: number, speechDoneAt?: number, holdOpen = false): number | null {
  if (holdOpen) return null;
  return Math.max(0, windowEndsAt(openedAt, seconds, speechDoneAt) - now);
}

export interface UndoTimerPorts {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

/**
 * The close timer of ONE offered undo. Each offer owns its own handle, so an older toast's dismissal (the toast store
 * calls it synchronously when a new toast replaces it) can only stop its own timer, never the newer one's.
 */
export function createUndoTimer(
  ports: UndoTimerPorts,
  w: { openedAt: number; speechDoneAt?: number; holdOpen?: boolean },
  seconds: number,
  onExpire: () => void,
) {
  let handle: unknown = null;
  let stopped = false;
  // Paused (the app is in the background): a read that lands now is kept, and the timer waits for `arm()`.
  let paused = false;
  const stop = () => {
    stopped = true;
    if (handle !== null) ports.clearTimer(handle);
    handle = null;
  };
  const arm = () => {
    paused = false;
    if (handle !== null) ports.clearTimer(handle);
    handle = null;
    if (stopped) return;
    const wait = closeDelayMs(ports.now(), w.openedAt, seconds, w.speechDoneAt, w.holdOpen);
    if (wait === null) return;
    handle = ports.setTimer(() => {
      handle = null;
      stopped = true;
      onExpire();
    }, wait);
  };
  /** The undo line finished being spoken at `at`: the window now runs from there. */
  const speechDone = (at: number) => {
    w.speechDoneAt = at;
    if (!paused) arm();
  };
  /** Holds the close timer without ending the window; `arm()` starts it again. */
  const pause = () => {
    paused = true;
    if (handle !== null) ports.clearTimer(handle);
    handle = null;
  };
  return { arm, stop, speechDone, pause };
}

/**
 * The seconds a window states. `null` is a window with no stated seconds (the Book's "Letter deleted." Undo, B G-13; the
 * quiet-day line, NS-07-C5-6): it never closes on a clock, only when the parent moves on, which is how T4 holds for them.
 */
export type UndoSeconds = number | null;

export interface UndoWindowPorts extends UndoTimerPorts {
  /** Calls `change(true)` when the app goes to the background and `change(false)` when it is back; returns the unsubscribe. */
  onBackground?: (change: (inBackground: boolean) => void) => () => void;
}

/**
 * ONE offered Undo, and the single owner of "may Undo still run". The control and the action both read it: once it
 * closes (its seconds ran out, the parent moved on, or Undo ran) the Undo runs nothing, so no control that still looks
 * live can act late, and a double tap restores once.
 *
 * A timed window runs on the time the app was in front of the parent (A CG-3): its seconds start at the end of the
 * toast's materialising, and time in the background does not count. `screenReader` is VoiceOver running (the caller's
 * `useScreenReader()`): then the line counts as read at 8 s unless its `announcementFinished` came first (MA-44).
 */
export function createUndoWindow(
  ports: UndoWindowPorts,
  o: { seconds: UndoSeconds; holdOpen?: boolean; screenReader?: boolean },
  onExpire: () => void,
) {
  let closed = false;
  // The window's own clock: wall time less the time spent in the background.
  let awayMs = 0;
  let awaySince: number | null = null;
  const away = () => awayMs + (awaySince === null ? 0 : ports.now() - awaySince);
  const clock: UndoTimerPorts = { now: () => ports.now() - away(), setTimer: ports.setTimer, clearTimer: ports.clearTimer };
  const shownAt = ports.now();
  const fallbackAt = o.screenReader ? shownAt + SPEECH_FALLBACK_MS : undefined;
  let unlisten: (() => void) | null = null;
  const timer =
    o.seconds === null
      ? null
      : createUndoTimer(clock, { openedAt: shownAt + TOAST_MATERIALISE_MS, speechDoneAt: fallbackAt, holdOpen: o.holdOpen }, o.seconds, () => {
          if (closed) return;
          closed = true;
          unlisten?.();
          onExpire();
        });
  // A window held open (Switch Control) never runs its timer, so it has nothing to pause.
  if (timer && ports.onBackground && !o.holdOpen) {
    unlisten = ports.onBackground((inBackground) => {
      if (closed) return;
      if (inBackground && awaySince === null) {
        awaySince = ports.now();
        timer.pause();
      } else if (!inBackground && awaySince !== null) {
        awayMs += ports.now() - awaySince;
        awaySince = null;
        timer.arm();
      }
    });
  }
  timer?.arm();
  /** True only for the call that closed it, so the caller knows its own control is still the one showing. */
  const close = (): boolean => {
    if (closed) return false;
    closed = true;
    timer?.stop();
    unlisten?.();
    return true;
  };
  return {
    isOpen: () => !closed,
    /** Undo pressed: runs `undo` only while the window is open, and closes it. */
    use: (undo: () => void): boolean => (close() ? (undo(), true) : false),
    /** The parent moved on (Close, a swipe, a newer toast, leaving the screen): closes with nothing run. */
    moveOn: close,
    /** The undo line finished being spoken at `at` (a window with no seconds has nothing to move). After the 8 s fallback it moves nothing. */
    speechDone: (at: number) => {
      const read = at - away();
      if (fallbackAt !== undefined && read > fallbackAt) return;
      timer?.speechDone(read);
    },
  };
}

export type UndoWindow = ReturnType<typeof createUndoWindow>;

export interface UndoOfferPorts extends UndoWindowPorts {
  /** Calls `done(at)` when the screen reader has finished speaking exactly `sentence`; returns the unsubscribe. */
  onSpoken: (sentence: string, done: (at: number) => void) => () => void;
}

/** The toast as an offer needs it: the app's one toast (ui/toast.tsx `useToast`). */
export interface UndoToastPort {
  show: (o: { message: string; action: { label: string; onPress: () => void; testID?: string }; onDismiss: () => void }) => void;
  hide: () => void;
}

/**
 * Show an Undo toast whose control and action expire together (NS-01-R38b). The toast speaks `${message} ${label}.`
 * once (ui/toast.tsx); only the end of THAT sentence moves the window (NS-01-R38a, NS-06-A2b). With Switch Control
 * (`holdOpen`) it never closes on a clock (NS-01-R38c). `leave()` is the parent moving on from the screen: an Undo is
 * never carried to another screen. A newer toast replacing this one calls its onDismiss, which closes this window, so a
 * window still open means its toast is still the one on screen, and hide() can only ever close its own toast.
 */
export function offerUndo(
  ports: UndoOfferPorts,
  toast: UndoToastPort,
  o: { message: string; label: string; testID?: string; seconds: UndoSeconds; holdOpen?: boolean; screenReader?: boolean; onUndo: () => void },
) {
  let unsubscribe: (() => void) | null = null;
  const stopListening = () => {
    unsubscribe?.();
    unsubscribe = null;
  };
  const win = createUndoWindow(ports, o, () => {
    stopListening();
    toast.hide();
  });
  if (o.seconds !== null) unsubscribe = ports.onSpoken(`${o.message} ${o.label}.`, (at) => win.speechDone(at));
  toast.show({
    message: o.message,
    action: { label: o.label, testID: o.testID, onPress: () => (stopListening(), win.use(o.onUndo)) },
    onDismiss: () => (stopListening(), win.moveOn()),
  });
  return {
    isOpen: win.isOpen,
    leave: () => {
      stopListening();
      if (win.moveOn()) toast.hide();
    },
  };
}

export type UndoOffer = ReturnType<typeof offerUndo>;
