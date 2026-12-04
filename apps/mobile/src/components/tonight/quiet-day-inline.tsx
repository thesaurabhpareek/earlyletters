// web: same (React Native Web) | android: same
/**
 * "A quiet day, kept." in place of the "Not much today" link (EXPERIENCE_PASS_2026-10 S33, package P3; D-084).
 *
 * The Moon glyph (20 pt, textMuted), the line in `text` (not success green: nothing here is a result to celebrate or
 * count), and Undo beside it. It stays until Undo or until the person leaves Tonight. The mark it reports stores no
 * words; Tonight saves it (quiet-day.logic.ts newQuietMark). Its Undo is an undo window with no stated seconds
 * (NS-07-C5-6, A CG-9: T4 holds because the line has no timer); the window (lib/undo-window.ts) closes when the line
 * leaves, and runs Undo once, so a second tap during the swap back to the link restores nothing twice. The Undo leaves
 * with its window (NS-01-R38b, BL-2339): when the store refuses the delete (a left book), Tonight keeps the mark and
 * the line, and the line stays without an Undo that could no longer do anything.
 *
 * Motion (Tonight passes it): the link fades out over exitMs and this line fades in over fadeMs from when the link
 * is half gone, with the `soft` haptic on the tap. Under Reduce Motion the same fades. Undo is a control: opaque
 * from the first frame. The line is a polite live region for TalkBack; on iOS it says itself once when it appears
 * (PER4-018), so Tonight does not also say it.
 *
 * Status colours: none (D-110).
 */
import { MoonIcon } from 'phosphor-react-native/src/icons/Moon';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { View, type Text as RNText } from 'react-native';
import Animated from 'react-native-reanimated';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { announce, useFocusOnMount, useTheme } from '@/lib/a11y';
import { copy } from '@/lib/copy';
import { undoPorts } from '@/lib/undo-ports';
import { createUndoWindow, type UndoWindow } from '@/lib/undo-window';

export function QuietDayInline({ onUndo: undoMark, entering }: { onUndo: () => void; entering?: ComponentProps<typeof Animated.View>['entering'] }) {
  const { c } = useTheme();
  // Drawn only while the window is open (NS-01-R38b). The window has no clock, so the one way it closes with the line
  // still up is the first tap: use() closes it before it calls onUndo, and the control goes in the same render.
  // Without this, a delete the store refused left a live-looking Undo whose every later tap did nothing.
  const [undoOpen, setUndoOpen] = useState(true);
  const onUndo = () => {
    setUndoOpen(false);
    undoMark();
  };
  // Once per appearance: the line mounts when the mark is kept and unmounts on Undo or when Tonight loses focus.
  useEffect(() => {
    announce(copy.notMuch.savedToast);
  }, []);
  // Opened with the line, closed when it leaves (the parent moved on). Made in the effect, not during render, so a
  // remount (React's development double effect) gets a fresh, open window rather than the one the unmount closed.
  const undo = useRef<UndoWindow | null>(null);
  useEffect(() => {
    const w = createUndoWindow(undoPorts, { seconds: null }, () => {});
    undo.current = w;
    return () => void w.moveOn();
  }, []);
  // The refused Undo leaves from under VoiceOver's focus, and iOS would then pick a target on its own and say nothing.
  // Focus goes to the line instead, which is the truthful outcome (the mark stayed), with no new words. On a working
  // Undo the line unmounts in that same render, so the hook's timer is cleared before it fires.
  const line = useRef<RNText>(null);
  useFocusOnMount(line, !undoOpen);
  return (
    <Animated.View entering={entering} className="min-h-12 flex-row flex-wrap items-center justify-center gap-x-2" accessibilityLiveRegion="polite">
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
        <MoonIcon size={20} color={c.textMuted} weight="regular" />
      </View>
      <Text ref={line} variant="callout">{copy.notMuch.savedToast}</Text>
      {undoOpen ? <Button variant="quiet" size="sm" label={copy.notMuch.undo} onPress={() => void undo.current?.use(onUndo)} /> : null}
    </Animated.View>
  );
}
