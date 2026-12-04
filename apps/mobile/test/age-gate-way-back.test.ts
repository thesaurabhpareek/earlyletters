/**
 * BL-2008: the stop screen's way back. "I answered by mistake" does nothing until the 24 hours have passed; once they
 * have, a press clears the stored No and puts the empty age question back on the same screen, with no answer and no
 * tick preselected (D-026, LEGAL-REQ-002, K-07, F2). The rules themselves are in age-gate.test.ts; this file runs the
 * screen's own component function under test/helpers/mini-react.ts and reads the element tree it returns, so a change
 * that leaves the stop line up after the press fails here, not only in the web journey J02.
 * The native seams (React Native, Reanimated, the design system) are stood in by plain element names; nothing renders.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async () => (await import('./helpers/mini-react')).reactStandIn);

const gate = vi.hoisted(() => ({ reopen: vi.fn(), answer: vi.fn(), accept: vi.fn() }));
vi.mock('@/lib/age-gate', () => ({ reopenAgeGate: gate.reopen, answerAgeGate: gate.answer, acceptBeforeYouBegin: gate.accept }));

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: () => undefined },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  View: 'View',
}));
vi.mock('react-native-reanimated', () => {
  const chain: unknown = new Proxy(() => chain, { get: () => chain });
  return {
    default: { View: 'Animated.View' },
    FadeIn: chain,
    FadeOut: chain,
    ReduceMotion: { Never: 'never' },
    runOnJS: (f: unknown) => f,
    useAnimatedStyle: () => ({}),
    useSharedValue: (v: unknown) => ({ value: v }),
    withTiming: (v: unknown) => v,
  };
});
vi.mock('expo-web-browser', () => ({ openBrowserAsync: () => Promise.resolve() }));
vi.mock('phosphor-react-native/src/icons/Check', () => ({ CheckIcon: 'CheckIcon' }));
vi.mock('phosphor-react-native/src/icons/WarningCircle', () => ({ WarningCircleIcon: 'WarningCircleIcon' }));
vi.mock('@/components/ui/agreement-row', () => ({ AgreementRow: 'AgreementRow' }));
vi.mock('@/components/ui/button', () => ({ Button: 'Button' }));
vi.mock('@/components/ui/lamp', () => ({ LampView: 'LampView' }));
vi.mock('@/components/ui/quote-pair', () => ({ QuotePair: 'QuotePair' }));
vi.mock('@/components/ui/safe-area-view', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('@/components/ui/text', () => ({ Text: 'Text' }));
vi.mock('@/lib/a11y', () => ({
  announce: () => undefined,
  useFocusOnMount: () => undefined,
  useIsLargeText: () => false,
  useTheme: () => ({ c: {} }),
}));
vi.mock('@/lib/haptics', () => ({ haptic: () => undefined }));
vi.mock('@/lib/motion', () => {
  const chain: unknown = new Proxy(() => chain, { get: () => chain });
  return { STANDARD_EASING: chain, useMotion: () => ({ reduced: false, fade: (v: number) => v, enter: () => chain }) };
});

import type { ReactElement } from 'react';
import { renderHook } from './helpers/mini-react';
import { AgeGateScreen } from '../src/components/gate/age-gate-screen';
import { copy } from '../src/lib/copy';

type El = ReactElement<Record<string, unknown>>;

/** Every element in the tree the screen returned (components are not called: their names are strings here). */
function walk(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => walk(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    out.push(node as El);
    walk((node as El).props.children, out);
  }
  return out;
}
const byId = (tree: unknown, id: string) => walk(tree).filter((e) => e.props.testID === id);
const texts = (tree: unknown) => walk(tree).flatMap((e) => (typeof e.props.children === 'string' ? [e.props.children] : []));

function screen(decision: 'stop' | 'ask') {
  const props = { decision: decision as 'stop' | 'ask' | 'agree', refresh: vi.fn() };
  const run = renderHook(() => AgeGateScreen(props));
  return {
    props,
    tree: () => run.result.current,
    /** The root layout passes a new decision (its once-a-minute refresh found the 24 hours over). */
    decide(next: 'stop' | 'ask') {
      props.decision = next;
      run.rerender();
    },
    pressWayBack() {
      const [b] = byId(run.result.current, 'gate.stop.mistake');
      (b.props.onPress as () => void)();
    },
  };
}

describe('[BL-2008] the stop screen: "I answered by mistake"', () => {
  beforeEach(() => {
    gate.reopen.mockReset();
    gate.answer.mockReset();
  });

  it('[BL-2008] inside the 24 hours the way back is laid out but takes no press, and the stop line stays', () => {
    const s = screen('stop');
    expect(byId(s.tree(), 'gate.stop')).toHaveLength(1);
    expect(byId(s.tree(), 'gate.stop.mistake')).toHaveLength(1);
    s.pressWayBack();
    expect(gate.reopen).not.toHaveBeenCalled();
    expect(s.props.refresh).not.toHaveBeenCalled();
    expect(byId(s.tree(), 'gate.stop')).toHaveLength(1);
    expect(byId(s.tree(), 'gate.continue')).toHaveLength(0);
  });

  it('[BL-2008] once the 24 hours pass on the open screen, a press clears the No and the empty question comes back', () => {
    const s = screen('stop');
    s.decide('ask'); // the stop screen stays up until the person presses: only the way back changes
    expect(byId(s.tree(), 'gate.stop')).toHaveLength(1);
    expect(texts(s.tree())).not.toContain(copy.ageGate.title);

    s.pressWayBack();
    expect(gate.reopen).toHaveBeenCalledTimes(1);
    expect(s.props.refresh).toHaveBeenCalledTimes(1);
    expect(byId(s.tree(), 'gate.stop')).toHaveLength(0);
    expect(byId(s.tree(), 'gate.stop.mistake')).toHaveLength(0);
    expect(texts(s.tree())).toContain(copy.ageGate.title);
    expect(byId(s.tree(), 'gate.continue')).toHaveLength(1);
    // Nothing preselected: no answer and no tick (K-07, F2).
    const [answers] = walk(s.tree()).filter((e) => 'adult' in e.props && 'onChoose' in e.props);
    expect(answers.props.adult).toBeNull();
    expect(byId(s.tree(), 'gate.agree')[0].props.checked).toBe(false);
    expect(gate.answer).not.toHaveBeenCalled();
  });

  it('[BL-2008] a No given on this screen leaves nothing behind for the second answer: no answer, no tick', () => {
    const s = screen('ask');
    const answers = () => walk(s.tree()).filter((e) => 'adult' in e.props && 'onChoose' in e.props)[0];
    (answers().props.onChoose as (v: boolean) => void)(false);
    (byId(s.tree(), 'gate.agree')[0].props.onChange as (v: boolean) => void)(true);
    (byId(s.tree(), 'gate.continue')[0].props.onPress as () => void)();
    expect(gate.answer).toHaveBeenCalledWith('no');
    expect(byId(s.tree(), 'gate.stop')).toHaveLength(1);
    s.decide('stop');
    s.decide('ask');
    s.pressWayBack();
    expect(byId(s.tree(), 'gate.stop')).toHaveLength(0);
    expect(answers().props.adult).toBeNull();
    expect(byId(s.tree(), 'gate.agree')[0].props.checked).toBe(false);
  });

  it('[BL-2008] a relaunch after the 24 hours opens on the question, with no stop line', () => {
    const s = screen('ask');
    expect(byId(s.tree(), 'gate.stop')).toHaveLength(0);
    expect(texts(s.tree())).toContain(copy.ageGate.title);
  });
});
