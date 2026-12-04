/**
 * `surface_impressed` for one registered surface (ER-B07, BL-1260): the thin hook around `impression.logic.ts`.
 *
 *   const seen = useImpression('reminder_card');
 *   // a list row: viewabilityConfig { itemVisiblePercentThreshold: 50 }, then seen(isViewable ? 1 : 0)
 *   // a measured view: seen(visibleFraction(rectFromMeasureInWindow, windowRect))
 *
 * Counts once the surface has been at least half on screen for one second, at most once per surface per foreground
 * session (the rule in `createBasics`, memory only). The route comes from the file-route segments, as `screen_view`
 * does, never the concrete path. The app leaving the foreground stops the second. Every send goes through the consent
 * gate, so nothing leaves while analytics are off.
 */
import { useSegments } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { routeForSegments, type SurfaceId } from '@scribe/analytics';
import { createImpressionWatch } from './impression.logic';
import { basics } from './index';

/** iOS reports `inactive` while a system sheet covers the app; neither that nor `background` is the surface being seen. */
const inForeground = (state: string | null | undefined) => state !== 'background' && state !== 'inactive';

export function useImpression(surface: SurfaceId): (fraction: number) => void {
  const segments = useSegments() as string[];
  const route = useRef(routeForSegments(segments));
  route.current = routeForSegments(segments);

  const watch = useMemo(
    () => createImpressionWatch({ surface, route: () => route.current, impress: basics.impress }),
    [surface],
  );

  useEffect(() => {
    watch.setActive(inForeground(AppState.currentState));
    const sub = AppState.addEventListener('change', (state) => watch.setActive(inForeground(state)));
    return () => {
      sub.remove();
      watch.dispose();
    };
  }, [watch]);

  return watch.see;
}
