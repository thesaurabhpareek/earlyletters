/**
 * `surface_impressed` for one registered surface (ER-B07, BL-1260): the thin hook around `impression.logic.ts`.
 *
 *   const seen = useImpression('reminder_card');
 *   // a list row: viewabilityConfig { itemVisiblePercentThreshold: 50 }, then seen(isViewable ? 1 : 0)
 *   // a measured view: seen(visibleFraction(rectFromMeasureInWindow, windowRect))
 *
 * Counts once the surface has been at least half on screen for one second, at most once per surface per foreground
 * session (the rule in `createBasics`, memory only). The route comes from the file-route segments, as `screen_view`
 * does, never the concrete path. The app leaving the foreground, or the screen losing focus, stops the second.
 * Every send goes through the consent gate, so nothing leaves while analytics are off.
 */
import { useIsFocused, useSegments } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { routeForSegments, type SurfaceId } from '@scribe/analytics';
import { createImpressionWatch, type ImpressionWatch } from './impression.logic';
import { basics } from './index';

/** iOS reports `inactive` while a system sheet covers the app; neither that nor `background` is the surface being seen. */
const inForeground = (state: string | null | undefined) => state !== 'background' && state !== 'inactive';

/**
 * The watch is made inside the effect, so a React StrictMode re-run (mount, cleanup, mount) gets a fresh one rather
 * than a disposed one. The returned `see` is stable and keeps the last fraction, so a fraction reported before the
 * effect runs still counts. A screen that is not focused (a tab or stack screen left mounted underneath) counts as
 * not seen, the same as the app leaving the foreground.
 */
export function useImpression(surface: SurfaceId): (fraction: number) => void {
  const segments = useSegments() as string[];
  const route = useRef(routeForSegments(segments));
  route.current = routeForSegments(segments);

  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const foreground = useRef(inForeground(AppState.currentState));
  const lastFraction = useRef(0);
  const watchRef = useRef<ImpressionWatch | null>(null);

  useEffect(() => {
    const watch = createImpressionWatch({ surface, route: () => route.current, impress: basics.impress });
    watchRef.current = watch;
    foreground.current = inForeground(AppState.currentState);
    watch.setActive(foreground.current && focusedRef.current);
    watch.see(lastFraction.current);
    const sub = AppState.addEventListener('change', (state) => {
      foreground.current = inForeground(state);
      watch.setActive(foreground.current && focusedRef.current);
    });
    return () => {
      sub.remove();
      watch.dispose();
      if (watchRef.current === watch) watchRef.current = null;
    };
  }, [surface]);

  useEffect(() => {
    watchRef.current?.setActive(foreground.current && focused);
  }, [focused]);

  return useCallback((fraction: number) => {
    lastFraction.current = fraction;
    watchRef.current?.see(fraction);
  }, []);
}
