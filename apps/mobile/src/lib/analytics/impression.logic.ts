/**
 * Impressions of the few registered surfaces (ER-B07, BL-1260). A surface counts when at least half of it is on screen
 * for one second without a break. The one dedupe rule is the one in `createBasics` (packages/analytics basics.ts,
 * BL-2122): at most once per surface per foreground session, kept in memory only, never written anywhere. This file
 * only decides when the second has passed; it hands the surface id to `basics.impress`, which goes through the
 * consent gate like every event, so nothing is sent while production analytics stay off.
 *
 * Pure and clock-injected, so tests need no React renderer: `use-impression.ts` is the thin hook around it. It takes
 * a number and a registered id, never text, so no entry text, transcript, audio or child name can reach it. No SDK
 * autocapture or replay is involved.
 */
import type { Basics, Lifecycle, RouteValue, SurfaceId } from '@scribe/analytics';

/** At least half of the surface must be on screen. */
export const IMPRESSION_MIN_FRACTION = 0.5;
/** For at least this long without a break. */
export const IMPRESSION_MIN_MS = 1000;

export interface ImpressionClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: ImpressionClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface ImpressionWatch {
  /** The share of the surface on screen now, 0 to 1. Anything that is not a number of at least 0.5 counts as hidden. */
  see(fraction: number): void;
  /** False while the app is not in the foreground: the run stops, and starts again from zero when it comes back. */
  setActive(active: boolean): void;
  /** Unmount: stop the timer. */
  dispose(): void;
}

export interface ImpressionWatchOptions {
  surface: SurfaceId;
  /** The screen the surface is on, read when the second has passed; null sends nothing. */
  route: () => RouteValue | null;
  impress: Basics['impress'];
  clock?: ImpressionClock;
}

export function createImpressionWatch(opts: ImpressionWatchOptions): ImpressionWatch {
  const clock = opts.clock ?? systemClock;
  let fraction = 0;
  let active = true;
  let disposed = false;
  // Start of the current unbroken run at half or more, and whether that run already counted.
  let since: number | null = null;
  let counted = false;
  let timer: unknown = null;

  const stopTimer = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };
  const endRun = () => {
    stopTimer();
    since = null;
    counted = false;
  };
  const fire = () => {
    timer = null;
    if (since === null || counted || disposed) return;
    const left = IMPRESSION_MIN_MS - (clock.now() - since);
    if (left > 0) {
      timer = clock.setTimeout(fire, left);
      return;
    }
    counted = true;
    const route = opts.route();
    if (route) opts.impress(opts.surface, route);
  };
  const evaluate = () => {
    if (disposed) return;
    if (!active || !(fraction >= IMPRESSION_MIN_FRACTION)) {
      endRun();
      return;
    }
    if (since !== null) return;
    since = clock.now();
    timer = clock.setTimeout(fire, IMPRESSION_MIN_MS);
  };

  return {
    see(f) {
      fraction = typeof f === 'number' ? f : 0;
      evaluate();
    },
    setActive(a) {
      active = a;
      evaluate();
    },
    dispose() {
      endRun();
      disposed = true;
    },
  };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The share of `item` inside `viewport` (both in window coordinates, as `measureInWindow` gives them), 0 to 1. */
export function visibleFraction(item: Rect, viewport: Rect): number {
  if (!(item.width > 0 && item.height > 0)) return 0;
  const w = Math.min(item.x + item.width, viewport.x + viewport.width) - Math.max(item.x, viewport.x);
  const h = Math.min(item.y + item.height, viewport.y + viewport.height) - Math.max(item.y, viewport.y);
  if (!(w > 0 && h > 0)) return 0;
  return (w * h) / (item.width * item.height);
}

/**
 * The app came back to the foreground. When the lifecycle says this starts a new session (cold start, or 30 minutes
 * or more away), the impression dedupe starts again; a shorter trip away keeps it.
 */
export async function startForegroundSession(
  lifecycle: Pick<Lifecycle, 'foreground'>,
  basics: Pick<Basics, 'newSession'>,
): Promise<boolean> {
  const fresh = await lifecycle.foreground();
  if (fresh) basics.newSession();
  return fresh;
}
