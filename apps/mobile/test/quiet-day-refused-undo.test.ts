/// <reference types="node" />
/**
 * [NS-01-R38b, NS-07-C5-6, BL-2339] The quiet-day line's Undo leaves with its window. The window ("A quiet day, kept."
 * has no stated seconds) closes on the first tap. When the store refuses the delete (a left book, store.ts
 * deleteEntry), Tonight keeps the mark and so keeps the line; before this change the line kept an Undo that could no
 * longer do anything. The component is called as a plain function on the small stand-in for React's hooks, with
 * native modules mocked, and the Undo is found in the element tree it returns. When the refused Undo leaves, VoiceOver
 * focus is moved to the line (useFocusOnMount, Review B on #2350); the test pins the call, and whether VoiceOver lands
 * there and reads it is a device check. Fictional family Asha.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Every useFocusOnMount call, in render order: the ref it was given and whether it was asked to move focus. */
const h = vi.hoisted(() => ({ focus: [] as { ref: unknown; when: boolean | undefined }[] }));

vi.mock('react', async () => (await import('./helpers/mini-react')).reactStandIn);
vi.mock('react-native', () => ({ View: 'View', Platform: { OS: 'ios' } }));
vi.mock('react-native-reanimated', () => ({ default: { View: 'Animated.View' } }));
vi.mock('phosphor-react-native/src/icons/Moon', () => ({ MoonIcon: 'MoonIcon' }));
vi.mock('@/components/ui/button', () => ({ Button: 'Button' }));
vi.mock('@/components/ui/text', () => ({ Text: 'Text' }));
vi.mock('@/lib/a11y', () => ({
  announce: () => {},
  useFocusOnMount: (ref: unknown, when?: boolean) => void h.focus.push({ ref, when }),
  useTheme: () => ({ c: { textMuted: '#666' } }),
}));

import { QuietDayInline } from '../src/components/tonight/quiet-day-inline';
import { copy } from '../src/lib/copy';
import { renderHook } from './helpers/mini-react';

interface El {
  type: unknown;
  props: { children?: unknown; label?: string; onPress?: () => void; ref?: unknown };
}

/** Every element in the tree the component returned. */
const elements = (node: unknown): El[] => {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const el = node as El;
  return [el, ...elements(el.props.children)];
};
const undoButtons = (tree: unknown) => elements(tree).filter((e) => e.type === 'Button' && e.props.label === copy.notMuch.undo);

/** Tonight's Undo for the Asha book's mark: `refuse` stands in for the store keeping it (a left book). */
const tonight = (refuse: boolean) => {
  const calls: string[] = [];
  const onUndo = () => void calls.push(refuse ? 'refused' : 'deleted');
  return { calls, onUndo };
};

describe('[NS-01-R38b] the quiet-day Undo leaves with its window', () => {
  let asha: ReturnType<typeof tonight>;
  beforeEach(() => {
    asha = tonight(true);
    h.focus.length = 0;
  });

  it('[NS-01-R38b] the line shows one Undo while its window is open', () => {
    const r = renderHook(() => QuietDayInline({ onUndo: asha.onUndo }));
    expect(undoButtons(r.result.current)).toHaveLength(1);
    r.unmount();
  });

  it('[NS-01-R38b] an Undo the store refused leaves the screen: the line stays, with no Undo that does nothing', () => {
    const r = renderHook(() => QuietDayInline({ onUndo: asha.onUndo }));
    undoButtons(r.result.current)[0].props.onPress!();
    // Tonight kept its mark, so it did not unmount the line; the line is drawn again as it stands.
    r.rerender();
    expect(asha.calls).toEqual(['refused']);
    expect(elements(r.result.current).some((e) => e.type === 'Text' && e.props.children === copy.notMuch.savedToast)).toBe(true);
    expect(undoButtons(r.result.current)).toEqual([]);
    r.unmount();
  });

  it('[NS-07-C5-6] the first tap still reaches Tonight\'s Undo exactly once, and a second tap has nothing to press', () => {
    const ok = tonight(false);
    const r = renderHook(() => QuietDayInline({ onUndo: ok.onUndo }));
    const [button] = undoButtons(r.result.current);
    button.props.onPress!();
    // A tap already in flight on the old control during the swap restores nothing twice (the window is closed).
    button.props.onPress!();
    expect(ok.calls).toEqual(['deleted']);
    expect(undoButtons(r.result.current)).toEqual([]);
    r.unmount();
  });

  it('[NS-01-R38b] when the refused Undo leaves, VoiceOver focus goes to the line, and not while the Undo is open', () => {
    const r = renderHook(() => QuietDayInline({ onUndo: asha.onUndo }));
    const lineOf = (tree: unknown) => elements(tree).find((e) => e.type === 'Text' && e.props.children === copy.notMuch.savedToast);
    // While the Undo is drawn, focus stays where the person put it.
    expect(h.focus.length).toBeGreaterThan(0);
    expect(h.focus.every((f) => f.when === false)).toBe(true);
    undoButtons(r.result.current)[0].props.onPress!();
    r.rerender();
    // The control under focus is gone; the hook is asked to move focus, and to the line's own Text, not elsewhere.
    const last = h.focus[h.focus.length - 1];
    expect(last.when).toBe(true);
    const line = lineOf(r.result.current);
    expect(line?.props.ref).toBeDefined();
    expect(last.ref).toBe(line?.props.ref);
    r.unmount();
  });
});
