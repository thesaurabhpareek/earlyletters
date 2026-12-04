/**
 * The device side of the undo window (lib/undo-window.ts, BL-954): the clock, timers, and VoiceOver's
 * `announcementFinished` for the one sentence the toast spoke. Switch Control has no React Native signal yet, so no
 * caller can pass `holdOpen` from the phone (BL-1654).
 */
import { AccessibilityInfo } from 'react-native';
import type { UndoOfferPorts } from './undo-window';

export const undoPorts: UndoOfferPorts = {
  now: Date.now,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  onSpoken: (sentence, done) => {
    const sub = AccessibilityInfo.addEventListener('announcementFinished', (e) => {
      if (e?.announcement === sentence) done(Date.now());
    });
    return () => sub.remove();
  },
};
