/**
 * Text-size thresholds for layout decisions (TDD 09 2.3). Pure and tested
 * (a11y.logic.test.ts); a11y.ts re-exports these and adds the live hooks.
 */

/** React Native's iOS font-scale multipliers (RCTAccessibilityManager.mm, RN 0.86). */
export const FONT_SCALE = {
  large: 1, // default
  xxxLarge: 1.353,
  ax1: 1.786,
  ax3: 2.643,
  ax5: 3.571,
} as const;

/** True at AX1 and above, Apple's definition of an accessibility text size. */
export function isAccessibilitySize(fontScale: number): boolean {
  return fontScale >= FONT_SCALE.ax1 - 0.001;
}

/** True at xxxLarge and above: where two labelled buttons no longer fit side by side on an SE. */
export function isLargeText(fontScale: number): boolean {
  return fontScale >= FONT_SCALE.xxxLarge - 0.001;
}

/**
 * How long a spoken status waits for a closing sheet or alert to settle, so VoiceOver does not cut it off with its own
 * focus move (the same wait useFocusOnMount uses).
 */
export const ANNOUNCE_SETTLE_MS = 350;

/**
 * Say `text` once, `delayMs` from now, through `announceFn` (NS-09-R4b). Nothing is said at once. Returns a cancel
 * function, so a screen's effect can drop a status that has not been said yet when it goes away. a11y.ts wraps this
 * as announceAfter, whose default `announceFn` is announce().
 */
export function announceLater(text: string, delayMs: number, announceFn: (message: string) => void): () => void {
  const id = setTimeout(() => announceFn(text), delayMs);
  return () => clearTimeout(id);
}
