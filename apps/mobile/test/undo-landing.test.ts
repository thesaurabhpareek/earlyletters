// BL-2342 (MA-44, NS-33-R15, CR-262): the letter page's "Letter deleted." Undo outlives the page, because the app's one
// toast sits above every screen. Off the Book, the page offers it through the undo window and the screen it lands on
// owns it: the Undo closes when the parent moves on from that screen, never carried to the next. Runs on the app's
// real toast store (ui/toast.logic.ts) and a hand-driven navigator. Fictional family Asha.
import { describe, expect, it } from 'vitest';
import { createToastStore } from '../src/components/ui/toast.logic';
import { leaveWithLanding, type ScreenWatchPort } from '../src/lib/undo-landing';
import { offerUndo, type UndoOfferPorts } from '../src/lib/undo-window';

type Opts = { message: string; action?: { label: string; onPress: () => void; testID?: string }; onDismiss?: () => void };

const LINE = 'Letter deleted.';
const UNDO = 'Undo';

function rig(start = 'letter-asha-1') {
  const ports: UndoOfferPorts = {
    now: () => 0,
    setTimer: () => 0,
    clearTimer: () => {},
    onSpoken: () => () => {},
  };
  const store = createToastStore<Opts>();
  const toast = { show: (o: Opts) => void store.show('tabs', o), hide: () => store.hide() };
  // The root navigator: the focused screen's key, and its state listeners (addListener('state') on the container).
  let focused: string | undefined = start;
  const listeners = new Set<() => void>();
  const watch: ScreenWatchPort = {
    current: () => focused,
    onChange: (changed) => {
      listeners.add(changed);
      return () => void listeners.delete(changed);
    },
  };
  /** The navigator's state changes, with `key` focused afterwards. */
  const go = (key: string | undefined) => {
    focused = key;
    [...listeners].forEach((l) => l());
  };
  let restored = 0;
  /** The letter page deletes Asha's letter off the Book: the Undo is offered and handed to where the page lands. */
  const deleteFromPage = () => {
    const offer = offerUndo(ports, toast, { message: LINE, label: UNDO, seconds: null, onUndo: () => void restored++ });
    leaveWithLanding(watch, offer);
    return offer;
  };
  const press = (o = store.get()?.options) => o?.action?.onPress();
  return { store, toast, go, deleteFromPage, press, restored: () => restored, listening: () => listeners.size };
}

describe('the letter page\'s Undo, owned by the screen it lands on', () => {
  it('[MA-44] the Undo closes when the parent leaves the screen it landed on, and a press after that restores nothing', () => {
    const r = rig();
    const offer = r.deleteFromPage();
    r.go('tabs-tonight-1'); // the page goes back to Tonight's "A month ago"
    expect(r.store.get()?.options.message).toBe(LINE);
    const stale = r.store.get()!.options;
    r.go('settings-1'); // the parent opens Settings from Tonight
    expect(r.store.get()).toBeNull();
    expect(offer.isOpen()).toBe(false);
    r.press(stale);
    expect(r.restored()).toBe(0);
    expect(r.listening()).toBe(0);
  });

  it('[NS-33-R15] the Undo stays while the parent is on the screen it landed on, and runs once there', () => {
    const r = rig();
    r.deleteFromPage();
    r.go('letter-asha-1'); // the card page still closing: the navigator has not popped it yet
    r.go('tabs-tonight-1');
    r.go('tabs-tonight-1'); // the landing changing its own params is not moving on
    expect(r.store.get()?.options.message).toBe(LINE);
    const o = r.store.get()!.options;
    r.press(o);
    r.press(o);
    expect(r.restored()).toBe(1);
  });

  it('[MA-44] switching tab from the landing, or opening another letter there, closes the Undo', () => {
    for (const next of ['tabs-book-1', 'letter-asha-2']) {
      const r = rig();
      r.deleteFromPage();
      r.go('tabs-tonight-1');
      r.go(next);
      expect(r.store.get(), next).toBeNull();
    }
  });

  it('[MA-44] a deep link replaced by the Book: the Book is the landing, and leaving it closes the Undo', () => {
    const r = rig();
    r.deleteFromPage();
    r.go(undefined); // mid-replace, nothing focused yet
    r.go('tabs-book-1');
    expect(r.store.get()?.options.message).toBe(LINE);
    r.go('tabs-tonight-1');
    expect(r.store.get()).toBeNull();
  });

  it('[NS-01-R38b] once the Undo has closed another way, leaving the landing hides nothing and stops listening', () => {
    const r = rig();
    r.deleteFromPage();
    r.go('tabs-tonight-1');
    r.press();
    r.toast.show({ message: 'Asha\'s next line.' }); // a newer toast now on screen
    r.go('settings-1');
    expect(r.store.get()?.options.message).toBe('Asha\'s next line.');
    expect(r.listening()).toBe(0);
  });
});
