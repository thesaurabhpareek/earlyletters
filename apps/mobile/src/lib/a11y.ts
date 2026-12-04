/**
 * Accessibility helpers (TDD 09 section 8.1). Components and screens use these instead of
 * reading AccessibilityInfo directly, so iOS, Android and web behave the same way.
 *
 *   announce()               speak a short status (iOS VoiceOver); Android uses live regions
 *   announceAfter()          the same, once, after a wait (a closing sheet settles first); returns a cancel
 *   useFocusOnMount()        move screen-reader focus to a heading or sheet title once
 *   isAccessibilitySize()    Dynamic Type at AX1 or above (UIContentSizeCategory.isAccessibilityCategory)
 *   useIsAccessibilitySize() the same, live; drives row stacking in components
 *   useIsLargeText()         xxxLarge and above: side-by-side pairs start to stack
 *   useContrastPreference()  Increase Contrast and Reduce Transparency
 *   useScheme()              'light' | 'dark': the ONE source of truth for the colour scheme
 *   useTheme()               colours for JS-styled parts (icons, borders), Increase Contrast applied
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { AccessibilityInfo, Platform, useWindowDimensions } from 'react-native';
import { useUniwind } from 'uniwind';
import { tokens, type ColorScheme, type Colors } from '@scribe/design-tokens';
import { e2eWebSeam } from '@/dev/e2e-web-seam-load';
import { getAudioMode } from '@/lib/audio-mode';
import { createGatedAnnounce } from '@/lib/speech-gate';

import { announceLater, isAccessibilitySize, isLargeText } from './a11y.logic';

export { ANNOUNCE_SETTLE_MS, FONT_SCALE, isAccessibilitySize, isLargeText } from './a11y.logic';

export function useFontScale(): number {
  const real = useWindowDimensions().fontScale || 1;
  // Web e2e preview only: null in every other build (dev/e2e-web-seam-load.ts).
  return e2eWebSeam?.fontScaleOverride() ?? real;
}

export function useIsAccessibilitySize(): boolean {
  return isAccessibilitySize(useFontScale());
}

export function useIsLargeText(): boolean {
  return isLargeText(useFontScale());
}

/* ------------------------------------------------------------------ */
/* Announcements                                                       */
/* ------------------------------------------------------------------ */

/**
 * Speak a short status ("Letter deleted. Undo available.").
 * - iOS and web: AccessibilityInfo.announceForAccessibilityWithOptions, queued behind
 *   whatever VoiceOver is saying when `queue` is set.
 * - Android: no-op. Recent TalkBack discourages announcements; the caller renders the
 *   message in an element with accessibilityLiveRegion="polite" (our Toast and
 *   TextField already do), which TalkBack reads.
 * - Never over a letter (TDD 09 rule S2): while a recording is playing, messages wait
 *   and are spoken when playback stops.
 * - Never into a take (SR-C-02, B2-21): while the recorder is capturing, every message is
 *   dropped, not queued, and a waiting one is dropped too (lib/speech-gate.ts). Listen sets
 *   the flag from the recorder's real state.
 */
export function announce(message: string, opts: { queue?: boolean } = {}): void {
  if (!message || Platform.OS === 'android') return;
  gated(message, opts);
}

/**
 * Say a status once, `delayMs` from now (NS-09-R4b): announce() after a wait, for a status that follows a sheet or
 * alert closing. `announceFn` is there so a test can pass a fake. Returns a cancel function for an effect's cleanup.
 */
export function announceAfter(text: string, delayMs: number, announceFn: (message: string) => void = announce): () => void {
  return announceLater(text, delayMs, announceFn);
}

/** react-native-web has announceForAccessibility only; never throw from a status message. */
function speak(message: string, queue: boolean) {
  try {
    if (typeof AccessibilityInfo.announceForAccessibilityWithOptions === 'function') {
      AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue });
    } else if (typeof AccessibilityInfo.announceForAccessibility === 'function') {
      AccessibilityInfo.announceForAccessibility(message);
    }
  } catch {}
}

/** The playback wait and the recording drop live in lib/speech-gate.ts (pure, tested in Node). */
const gated = createGatedAnnounce({ speak, audioMode: getAudioMode, later: (fn, ms) => setTimeout(fn, ms) });

/**
 * Move VoiceOver / TalkBack focus to `ref` after the first layout (a new onboarding step's
 * heading, a sheet's title). Runs once per `key` change, only while `when` is true.
 */
export function useFocusOnMount(ref: RefObject<unknown>, when: boolean = true, key?: unknown): void {
  useEffect(() => {
    if (!when) return;
    const id = setTimeout(() => {
      const node = ref.current as Parameters<typeof AccessibilityInfo.sendAccessibilityEvent>[0] | null;
      if (node) {
        try {
          AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
        } catch {}
      }
    }, 350); // after native sheet / screen transitions settle, or VoiceOver keeps its old focus
    return () => clearTimeout(id);
  }, [when, key, ref]);
}

/** Screen reader running (VoiceOver / TalkBack). Toasts stay put; timers stop. */
export function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((v) => alive && setOn(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return on;
}

/* ------------------------------------------------------------------ */
/* Contrast and transparency                                           */
/* ------------------------------------------------------------------ */

let contrast = { highContrast: false, reduceTransparency: false };
const contrastListeners = new Set<(v: typeof contrast) => void>();
let contrastSubscribed = false;

function setContrast(patch: Partial<typeof contrast>) {
  const next = { ...contrast, ...patch };
  if (next.highContrast === contrast.highContrast && next.reduceTransparency === contrast.reduceTransparency) return;
  contrast = next;
  contrastListeners.forEach((l) => l(contrast));
}

function subscribeContrast() {
  if (contrastSubscribed) return;
  contrastSubscribed = true;
  if (Platform.OS === 'ios') {
    // "Increase Contrast" on iOS is UIAccessibilityDarkerSystemColorsEnabled.
    AccessibilityInfo.isDarkerSystemColorsEnabled().then((v) => setContrast({ highContrast: v })).catch(() => {});
    AccessibilityInfo.addEventListener('darkerSystemColorsChanged', (v) => setContrast({ highContrast: v }));
    AccessibilityInfo.isReduceTransparencyEnabled().then((v) => setContrast({ reduceTransparency: v })).catch(() => {});
    AccessibilityInfo.addEventListener('reduceTransparencyChanged', (v) => setContrast({ reduceTransparency: v }));
  } else if (Platform.OS === 'android') {
    AccessibilityInfo.isHighTextContrastEnabled().then((v) => setContrast({ highContrast: v })).catch(() => {});
    AccessibilityInfo.addEventListener('highTextContrastChanged', (v) => setContrast({ highContrast: v }));
  } else if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const more = window.matchMedia('(prefers-contrast: more)');
    const less = window.matchMedia('(prefers-reduced-transparency: reduce)');
    setContrast({ highContrast: more.matches, reduceTransparency: less.matches });
    more.addEventListener?.('change', (e) => setContrast({ highContrast: e.matches }));
    less.addEventListener?.('change', (e) => setContrast({ reduceTransparency: e.matches }));
  }
}

export function useContrastPreference(): { highContrast: boolean; reduceTransparency: boolean } {
  subscribeContrast();
  const [v, setV] = useState(contrast);
  useEffect(() => {
    contrastListeners.add(setV);
    setV(contrast);
    return () => {
      contrastListeners.delete(setV);
    };
  }, []);
  return v;
}

/** Palette for a scheme, with the Increase Contrast overrides applied when asked. */
export function paletteFor(scheme: ColorScheme, highContrast: boolean): Colors {
  return highContrast ? { ...tokens[scheme], ...tokens.highContrast[scheme] } : tokens[scheme];
}

/**
 * The colour scheme the app is showing right now. Read from Uniwind (the same value that
 * flips every class-based colour), never from React Native's useColorScheme(): on web
 * Uniwind.setTheme() does not call Appearance.setColorScheme(), so useColorScheme() stays
 * on the system scheme while the classes flip, and every JS-styled colour (tab bar, header,
 * icons, the recording disc) kept its light value on a dark page. On iOS and Android
 * setTheme() does drive Appearance, so both agree. A source-scan test
 * (test/theme-leaks.test.ts) keeps useColorScheme() out of every other file.
 */
export function useScheme(): ColorScheme {
  return useUniwind().theme === 'dark' ? 'dark' : 'light';
}

/**
 * Colours for JS-styled parts (icon colours, borders drawn in style, navigation chrome).
 * Always read colours from here (or from a className token), never from `tokens.light`.
 */
export function useTheme(): { c: Colors; scheme: ColorScheme; highContrast: boolean; reduceTransparency: boolean } {
  const scheme = useScheme();
  const { highContrast, reduceTransparency } = useContrastPreference();
  return { c: paletteFor(scheme, highContrast), scheme, highContrast, reduceTransparency };
}

/** Stable ref helper for focus targets. */
export function useA11yRef<T = unknown>() {
  return useRef<T>(null);
}
