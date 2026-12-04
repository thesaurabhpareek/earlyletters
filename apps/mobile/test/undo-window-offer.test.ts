// BL-954: every Undo offered through one undo window (lib/undo-window.ts, ruling T4). The window is open for its stated
// seconds, or until VoiceOver has finished the undo line plus those seconds, whichever is later; with Switch Control on,
// until the parent moves on; a window with no stated seconds closes only when the parent moves on. The toast and the
// action read the same window, so they expire together. Runs on the app's real toast store (ui/toast.logic.ts) and a
// hand-driven clock; the vectors are docs/design/e2e/C-keeping-and-trust/MOTION.md section 3, counted from the end of the
// toast's materialising (A CG-3), so each close lands 0.25 s later than C counts it from the show. Fictional family Asha.
import { describe, expect, it } from 'vitest';
import { createToastStore } from '../src/components/ui/toast.logic';
import * as photosPath from '../src/lib/photos/undo-window';
import { createUndoWindow, offerUndo, type UndoOfferPorts, type UndoSeconds } from '../src/lib/undo-window';

type Opts = { message: string; action?: { label: string; onPress: () => void; testID?: string }; onDismiss?: () => void };

const LINE = 'Mark removed.';
const UNDO = 'Undo';
const SPOKEN = `${LINE} ${UNDO}.`;

function rig() {
  let t = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const heard = new Map<string, ((at: number) => void)[]>();
  const appState = new Set<(inBackground: boolean) => void>();
  const ports: UndoOfferPorts = {
    now: () => t,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimer: (h) => void timers.delete(h as number),
    onSpoken: (sentence, done) => {
      heard.set(sentence, [...(heard.get(sentence) ?? []), done]);
      return () => heard.set(sentence, (heard.get(sentence) ?? []).filter((d) => d !== done));
    },
    onBackground: (change) => {
      appState.add(change);
      return () => void appState.delete(change);
    },
  };
  const store = createToastStore<Opts>();
  const toast = { show: (o: Opts) => void store.show('tabs', o), hide: () => store.hide() };
  /** Move the clock to `to` ms, firing every timer due on the way, in order. */
  const at = (to: number) => {
    for (;;) {
      const due = [...timers.entries()].filter(([, x]) => x.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      t = due[1].at;
      due[1].fn();
    }
    t = to;
  };
  /** VoiceOver finishes speaking `sentence` now. */
  const speak = (sentence: string) => (heard.get(sentence) ?? []).forEach((d) => d(t));
  /** The app goes to the background (true) or comes back to the front (false) now. */
  const background = (inBackground: boolean) => [...appState].forEach((f) => f(inBackground));
  let undone = 0;
  const offer = (seconds: UndoSeconds, holdOpen = false, screenReader = false) =>
    offerUndo(ports, toast, { message: LINE, label: UNDO, seconds, holdOpen, screenReader, onUndo: () => void undone++ });
  /** Press the Undo of the toast on screen now, as ui/toast.tsx does (its onPress, then its own hide). */
  const press = (o = store.get()?.options) => o?.action?.onPress();
  return { ports, store, toast, at, speak, background, offer, press, undone: () => undone, timers, appState };
}

describe('the undo window, offered on the app toast', () => {
  it('[NS-01-R38b] the toast and its Undo leave in the same moment the window closes', () => {
    const r = rig();
    r.offer(10);
    r.at(10_249);
    expect(r.store.get()?.options.message).toBe(LINE);
    const stale = r.store.get()!.options; // a press already on its way when the window closes
    r.at(10_250);
    expect(r.store.get()).toBeNull();
    r.press(stale);
    expect(r.undone()).toBe(0);
  });

  it('[NS-01-R38b] Undo inside the window runs once, however many times it is tapped', () => {
    const r = rig();
    r.offer(10);
    r.at(9_900);
    const o = r.store.get()!.options;
    r.press(o);
    r.press(o);
    expect(r.undone()).toBe(1);
    expect(r.timers.size).toBe(0); // no close timer is left to fire over a later toast
  });

  // MOTION C section 3 lists "read done at 0.3 s, closes at 10.0 s", but its own formula (and the card's "whichever is
  // later") gives max(10, 0.3 + 10) = 10.3 s; the card wins, so the early vector is checked at 10.3 s.
  it('[NS-01-R38a] Undo follows the VoiceOver rule: the line read by 2.4 s keeps it to 12.4 s; read by 0.3 s, to 10.3 s', () => {
    const late = rig();
    late.offer(10);
    late.at(2_400);
    late.speak(SPOKEN);
    late.at(12_399);
    expect(late.store.get()).not.toBeNull();
    late.at(12_400);
    expect(late.store.get()).toBeNull();

    const early = rig();
    early.offer(10);
    early.at(300);
    early.speak(SPOKEN);
    early.at(10_299);
    expect(early.store.get()).not.toBeNull();
    early.at(10_300);
    expect(early.store.get()).toBeNull();
  });

  it('[NS-01-R38a] only the end of the toast\'s own sentence moves the window, not another announcement', () => {
    const r = rig();
    r.offer(10);
    r.at(5_000);
    r.speak('Letter kept for Asha.');
    r.at(10_250);
    expect(r.store.get()).toBeNull();
  });

  // BL-2338: the timed path, A MOTION MA-44 and CG-3. The glass materialises over 0.25 s (`glass.styleS`), so 10 stated
  // seconds end at 10.25 s from the show.
  it('[NS-01-R38a] the stated seconds start when the toast has finished materialising (A CG-3): 10 s end at 10.25 s', () => {
    const r = rig();
    r.offer(10);
    r.at(10_249);
    expect(r.store.get()?.options.message).toBe(LINE);
    r.press();
    expect(r.undone()).toBe(1);

    const late = rig();
    late.offer(10);
    late.at(10_249);
    expect(late.store.get()).not.toBeNull();
    late.at(10_250);
    expect(late.store.get()).toBeNull();
  });

  it('[NS-33-R15] the clock pauses while the app is in the background and resumes on return (A CG-3)', () => {
    const r = rig();
    r.offer(10);
    r.at(4_000);
    r.background(true);
    r.at(64_000); // a minute away from the app
    expect(r.store.get()?.options.message).toBe(LINE);
    r.background(false);
    r.at(70_249); // 4 s before, 6.25 s after: 10.25 s in front of the parent
    expect(r.store.get()).not.toBeNull();
    r.at(70_250);
    expect(r.store.get()).toBeNull();
    expect(r.appState.size).toBe(0); // the closed window no longer listens to the app's state
  });

  it('[NS-01-R38a] with VoiceOver on and no announcementFinished, the line counts as read at 8 s (A MA-44): closes at 18 s', () => {
    const r = rig();
    r.offer(10, false, true);
    r.at(17_999);
    expect(r.store.get()?.options.message).toBe(LINE);
    r.at(18_000);
    expect(r.store.get()).toBeNull();

    const tooLate = rig(); // an event after the 8 s does not move the window again
    tooLate.offer(10, false, true);
    tooLate.at(9_000);
    tooLate.speak(SPOKEN);
    tooLate.at(18_000);
    expect(tooLate.store.get()).toBeNull();

    const inTime = rig(); // an event inside the 8 s still wins
    inTime.offer(10, false, true);
    inTime.at(2_400);
    inTime.speak(SPOKEN);
    inTime.at(12_399);
    expect(inTime.store.get()).not.toBeNull();
    inTime.at(12_400);
    expect(inTime.store.get()).toBeNull();
  });

  it('[NS-33-R15] a read that finishes while the app is in the background waits for the return (A CG-3)', () => {
    // Going to the Home Screen cuts the toast's sentence short, and iOS reports a cut sentence as finished.
    const r = rig();
    r.offer(10, false, true);
    r.at(2_000);
    r.background(true);
    r.at(30_000);
    r.speak(SPOKEN); // read at 2 s on the window's own clock
    r.at(62_000);
    expect(r.store.get()?.options.message).toBe(LINE);
    r.background(false);
    r.at(71_999); // 2 s in front, then 9.999 s after the return: 10 s after the read
    expect(r.store.get()).not.toBeNull();
    r.at(72_000);
    expect(r.store.get()).toBeNull();
  });

  it('[NS-01-R38a] a read after time in the background is placed on the window\'s own clock (A MA-44, CG-3)', () => {
    const r = rig();
    r.offer(10, false, true);
    r.at(1_000);
    r.background(true);
    r.at(61_000);
    r.background(false);
    r.at(65_000);
    r.speak(SPOKEN); // 5 s in front of the parent: inside the 8 s, so it counts
    r.at(74_999);
    expect(r.store.get()).not.toBeNull();
    r.at(75_000);
    expect(r.store.get()).toBeNull();
  });

  it('a window held open does not listen to the app going to the background', () => {
    const r = rig();
    r.offer(10, true);
    expect(r.appState.size).toBe(0);
  });

  it('[NS-01-R38c] Switch Control keeps Undo until the parent moves on', () => {
    const r = rig();
    const offer = r.offer(10, true);
    r.at(3_600_000);
    expect(r.store.get()).not.toBeNull();
    const o = r.store.get()!.options;
    offer.leave();
    expect(r.store.get()).toBeNull();
    r.press(o);
    expect(r.undone()).toBe(0);
  });

  it('[NS-06-A2b] Undo stays open for VoiceOver and Switch Control', () => {
    const vo = rig();
    vo.offer(10);
    vo.at(6_000);
    vo.speak(SPOKEN);
    vo.at(15_999);
    vo.press();
    expect(vo.undone()).toBe(1);

    const sc = rig();
    sc.offer(10, true);
    sc.at(60_000);
    sc.press();
    expect(sc.undone()).toBe(1);
  });

  it('[NS-33-R15] a window with no stated seconds never closes on a clock, only when the parent moves on', () => {
    const r = rig();
    const offer = r.offer(null);
    expect(r.timers.size).toBe(0);
    r.at(86_400_000);
    expect(r.store.get()?.options.message).toBe(LINE);
    const o = r.store.get()!.options;
    offer.leave(); // leaving the screen: an Undo is never carried to another screen
    expect(r.store.get()).toBeNull();
    r.press(o);
    expect(r.undone()).toBe(0);
  });

  it('[NS-33-R15] Close or a swipe (the toast\'s onDismiss) closes the window with nothing run', () => {
    const r = rig();
    r.offer(null);
    const o = r.store.get()!.options;
    o.onDismiss?.();
    r.press(o);
    expect(r.undone()).toBe(0);
  });

  it('[NS-01-R38b] a newer toast closes the replaced Undo, and the old window never closes the newer toast', () => {
    const r = rig();
    const first = r.offer(10);
    const old = r.store.get()!.options;
    r.at(1_000);
    r.toast.show({ message: 'Letter deleted.' });
    expect(first.isOpen()).toBe(false);
    r.at(60_000);
    expect(r.store.get()?.options.message).toBe('Letter deleted.');
    first.leave();
    expect(r.store.get()?.options.message).toBe('Letter deleted.');
    r.press(old);
    expect(r.undone()).toBe(0);
  });
});

describe('the window on its own (an inline Undo line, such as the quiet day)', () => {
  it('[NS-33-R15] with no stated seconds it is open until the line leaves; Undo runs once; after the line leaves it runs nothing', () => {
    const r = rig();
    let n = 0;
    const once = createUndoWindow(r.ports, { seconds: null }, () => {});
    r.at(86_400_000);
    expect(once.use(() => n++)).toBe(true);
    expect(once.use(() => n++)).toBe(false);
    const left = createUndoWindow(r.ports, { seconds: null }, () => {});
    expect(left.moveOn()).toBe(true);
    expect(left.use(() => n++)).toBe(false);
    expect(n).toBe(1);
  });

  it('the photos path is the same helper (re-export), so there is one clock in the app', () => {
    expect(photosPath.createUndoWindow).toBe(createUndoWindow);
    expect(photosPath.offerUndo).toBe(offerUndo);
  });
});
