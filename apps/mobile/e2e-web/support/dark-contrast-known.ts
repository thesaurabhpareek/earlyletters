/**
 * BL-394: the dark-mode contrast misses J18 measured on develop that the app has not fixed yet. Shrink-only.
 *
 * Each entry is one element on one route that measures below its threshold in dark mode (support/dark-contrast.ts), with
 * the app file and line that paints it. J18 fails when a miss is not listed here (a new miss), and when a listed miss no
 * longer shows (it passes now, or the element left the route): then delete the entry and lower MAX_KNOWN_MISSES. Never add
 * an entry to make a new miss pass, and never change a threshold; fix the app instead (stream 2 owns apps/mobile/src).
 */
import type { Kind } from './dark-contrast';

export type Route = 'Appearance' | 'Tonight' | 'Book' | 'Letter' | 'Review' | 'Settings' | 'Plan' | 'Plan (store)' | 'Listening';

export type KnownMiss = {
  route: Route;
  kind: Kind;
  /** The audit's key for the element (support/dark-contrast.ts). */
  element: string;
  row: 'BL-394';
  /** The app file and line that paints it, from apps/mobile. */
  app: string;
  /** What J18 measured when the entry was written. */
  measured: string;
};

/** Shrink-only: lower it when an entry leaves. Never raise it. */
export const MAX_KNOWN_MISSES = 2;

export const KNOWN_MISSES: readonly KnownMiss[] = [
  {
    route: 'Letter',
    kind: 'control',
    element: 'control slider "player.scrub"',
    row: 'BL-394',
    app: 'src/components/player/audio-player.tsx:209',
    measured: 'track `line` #33302C on the pill #201D1A, 1.28:1 (needs 3:1; the accent fill is 0 wide before play)',
  },
  {
    route: 'Review',
    kind: 'control',
    element: 'control slider "review.scrub"',
    row: 'BL-394',
    app: 'src/components/capture/review-scrub.tsx:16',
    measured: 'track `line` #33302C on bg #161412, 1.4:1 (needs 3:1; the accent fill is 0 wide before play)',
  },
];
