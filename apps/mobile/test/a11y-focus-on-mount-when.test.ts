/// <reference types="node" />
/**
 * [BL-2339] `useFocusOnMount` (lib/a11y.ts) moves screen-reader focus only while its `when` input is true, and moves it
 * again when `when` turns from false to true. The quiet-day line (BL-2339) and the card transition both rely on that
 * false-to-true change; every other test mocks the hook, so a later edit to the hook (dropping `when` from the effect's
 * dependencies, or its early return) could break those focus moves with everything green (Review B of PR #2350, M6 and
 * M7). This runs the real hook on the small stand-in for React's hooks with AccessibilityInfo mocked, and counts the
 * focus events sent. Where VoiceOver lands on a phone stays a device check.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ sent: [] as { node: unknown; type: string }[] }));
vi.mock('react', async () => (await import('./helpers/mini-react')).reactStandIn);
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AccessibilityInfo: { sendAccessibilityEvent: (node: unknown, type: string) => void h.sent.push({ node, type }) },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('uniwind', () => ({ useUniwind: () => ({ theme: 'light' }) }));
vi.mock('expo-audio', () => ({ setAudioModeAsync: async () => {} }));

const { useFocusOnMount } = await import('../src/lib/a11y');
const { renderHook } = await import('./helpers/mini-react');

/** The hook waits this long for a sheet or screen transition to settle before it moves focus (a11y.ts). */
const SETTLE_MS = 350;

describe('[BL-2339] useFocusOnMount moves focus only while `when` is true, and on its false-to-true change', () => {
  // A stable ref, as useRef gives a component: the effect must re-run on `when`, not on a new ref object.
  const line = { name: 'Asha quiet-day line' };
  const ref = { current: line as unknown };
  let when: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    h.sent.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('[BL-2339] sends no focus event while `when` is false, however long it waits and however often it renders', () => {
    when = false;
    const r = renderHook(() => useFocusOnMount(ref, when));
    vi.advanceTimersByTime(5000);
    r.rerender();
    vi.advanceTimersByTime(5000);
    expect(h.sent).toEqual([]);
    r.unmount();
  });

  it('[BL-2339] moves focus to the node once, 350 ms after `when` turns true on a later render, and not again', () => {
    when = false;
    const r = renderHook(() => useFocusOnMount(ref, when));
    vi.advanceTimersByTime(1000);
    when = true;
    r.rerender();
    vi.advanceTimersByTime(SETTLE_MS - 1);
    expect(h.sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(h.sent).toEqual([{ node: line, type: 'focus' }]);
    // Later renders with `when` still true are not a change: no second focus move.
    r.rerender();
    r.rerender();
    vi.advanceTimersByTime(5000);
    expect(h.sent).toHaveLength(1);
    r.unmount();
  });

  it('[BL-2339] a `when` that turns false again before the move lands cancels it', () => {
    when = false;
    const r = renderHook(() => useFocusOnMount(ref, when));
    when = true;
    r.rerender();
    vi.advanceTimersByTime(SETTLE_MS - 50);
    when = false;
    r.rerender();
    vi.advanceTimersByTime(5000);
    expect(h.sent).toEqual([]);
    r.unmount();
  });
});
