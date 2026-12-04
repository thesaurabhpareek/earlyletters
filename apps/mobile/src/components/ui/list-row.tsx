// web: apps/web/components/ui/list-row.tsx (later) | android: same; chevron hidden on Android when it ships
/**
 * ListSection, ListRow, ToggleRow (COMPONENTS 2.10, 2.11): the iOS inset-grouped list
 * (Settings, Apple Journal settings, Day One settings), drawn in paper tones.
 *
 * A pressable row always shows what it does (list-row.logic.ts showsChevron): chevron, value then
 * chevron, or its own control (a node: switch, check). Destructive rows never get a chevron.
 * Destructive rows use the destructive role and say the action in words.
 *
 * Accessibility contract
 * - One element per row; role button (pressable) or text. Min height 44, grows with type.
 * - At AX sizes the trailing value, or a trailing node, moves under the title (TDD 09 2.3); nothing truncates.
 * - `actionWord` (the word a tap does: Stop, Download, Remove) is the last part of the label, so Voice Control can say
 *   "Tap Stop" and VoiceOver with hints off still hears what a tap does (list-row.logic.ts rowLabel). The visible
 *   word is hidden from VoiceOver by its owner, so it is read once, in the label.
 * - ToggleRow: the switch (platform/toggle) carries label and description; the visible
 *   text is hidden from VoiceOver so it is read once, as "Label, switch, on".
 * Haptics: none (navigation is not a haptic moment; the native switch has its own).
 */
import { CaretRightIcon } from 'phosphor-react-native/src/icons/CaretRight';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';
import { tokens } from '@scribe/design-tokens';
import { Toggle } from '@/components/platform/toggle';
import { Text } from '@/components/ui/text';
import { useIsAccessibilitySize, useTheme } from '@/lib/a11y';
import { cn } from '@/lib/utils';
import { DIVIDER_INSET, rowLabel, showsChevron, trailingNodePlacement, withDividers } from './list-row.logic';

export function ListSection({ title, footer, children, className }: { title?: string; footer?: string; children: React.ReactNode; className?: string }) {
  // Fragments count as one row; pass rows directly (arrays and conditionals are fine).
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View className={cn('gap-2', className)}>
      {title ? (
        <Text variant="footnote" caps asHeading className="px-4" style={{ letterSpacing: 0.6 }}>
          {title}
        </Text>
      ) : null}
      <View className="overflow-hidden rounded-lg bg-card dark:border dark:border-border">
        {withDividers(rows, rowHasLeading).map((item) =>
          item.type === 'divider' ? <ListDivider key={item.key} inset={item.inset} /> : <React.Fragment key={item.key}>{item.row}</React.Fragment>,
        )}
      </View>
      {footer ? (
        <Text variant="footnote" className="px-4">
          {footer}
        </Text>
      ) : null}
    </View>
  );
}

/** A ListRow with a leading icon: its divider lines up with the row's text, not the icon. */
function rowHasLeading(row: React.ReactNode): boolean {
  return React.isValidElement<{ leading?: unknown }>(row) && row.type === ListRow && !!row.props.leading;
}

/** The hairline between two rows: inset from the leading edge, never the row itself (list-row.logic.ts). */
export function ListDivider({ inset = DIVIDER_INSET }: { inset?: number }) {
  return <View accessible={false} importantForAccessibility="no" className="bg-border" style={{ height: tokens.stroke.hairline, marginLeft: inset }} />;
}

export type ListRowProps = {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  trailing?: 'chevron' | 'none' | string | React.ReactNode;
  variant?: 'default' | 'destructive';
  /** The word a tap does, drawn by the `trailing` node (Stop, Download, Remove). Added to the row's label, last, on a pressable row. */
  actionWord?: string;
  /** A value shown before the chevron (Apple Settings "Reminders  Few times a week  >"). With a string `trailing`, that string wins. */
  value?: string;
  onPress?: () => void;
  disabled?: boolean;
  accessibilityHint?: string;
  /** 'link' for rows that open a web page (Privacy Policy, Terms). */
  accessibilityRole?: 'button' | 'link';
  /** E2E id (apps/mobile/e2e/TESTID_REQUESTS.md); inert for VoiceOver. */
  testID?: string;
  /** A taller floor than 44 pt, for a row the spec sizes (Read from here on a letter page: target.primary). Applies to a
   * row with onPress only: a static row is not a target, so it keeps its own height. */
  minHeight?: number;
  /** A second thing the row does, as a VoiceOver action on the one element (Read from here on a month row, RYT-10). */
  accessibilityActions?: readonly { name: string; label: string }[];
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  /** A static row whose words are a change the person should hear (a sign-out that waits): Android's TalkBack reads it from
   * this live region, since `announce` does nothing on Android (lib/a11y.ts). Static rows only. */
  liveRegion?: 'polite';
};

export function ListRow({ title, subtitle, leading, trailing = 'none', actionWord, value: valueProp, variant = 'default', onPress, disabled, accessibilityHint, accessibilityRole = 'button', minHeight, accessibilityActions, onAccessibilityAction, testID, liveRegion }: ListRowProps) {
  const { c } = useTheme();
  const ax = useIsAccessibilitySize();
  const value = typeof trailing === 'string' && trailing !== 'chevron' && trailing !== 'none' ? trailing : (valueProp ?? null);
  const node = trailing !== 'chevron' && trailing !== 'none' && typeof trailing !== 'string' ? trailing : null;
  const label = rowLabel({ title, subtitle, value, actionWord, pressable: !!onPress, disabled });
  const nodeAt = trailingNodePlacement({ ax, hasNode: node !== null });
  const chevron = showsChevron({ pressable: !!onPress, disabled, destructive: variant === 'destructive', hasTrailingNode: node !== null, android: Platform.OS === 'android' });

  const body = (
    <>
      {leading ? <View className={cn('w-7 items-center', ax && 'self-start')}>{leading}</View> : null}
      <View className={cn(ax ? 'self-stretch gap-1' : 'flex-1 flex-row items-center gap-3')}>
        <View className={cn(!ax && 'flex-1', 'gap-0.5')}>
          <Text variant="body" tone={variant === 'destructive' ? 'destructive' : disabled ? 'muted' : 'default'}>
            {title}
          </Text>
          {subtitle ? <Text variant="footnote">{subtitle}</Text> : null}
        </View>
        {value ? (
          <Text variant="body" tone="muted" className={ax ? undefined : 'max-w-[50%] text-right'}>
            {value}
          </Text>
        ) : null}
        {nodeAt === 'under' ? <View className="self-start">{node}</View> : null}
      </View>
      {nodeAt === 'beside' ? node : null}
      {chevron ? (
        <View className={ax ? 'self-end' : undefined}>
          <CaretRightIcon size={16} color={c.textMuted} weight="bold" />
        </View>
      ) : null}
    </>
  );

  // At accessibility sizes the row is a column (leading, then the text on the full width, then the chevron on its own line),
  // so a long word never shares its line with an icon or a chevron and splits (A11Y audit FE-8). Nothing gets smaller.
  const rowClass = ax ? 'min-h-11 gap-2 px-4 py-3' : 'min-h-11 flex-row items-center gap-3 px-4 py-3';
  if (!onPress) {
    return (
      <View className={rowClass} accessible accessibilityLabel={label} accessibilityState={disabled ? { disabled: true } : undefined} accessibilityLiveRegion={liveRegion} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      role={accessibilityRole}
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      style={minHeight ? { minHeight } : undefined}
      className={cn(rowClass, 'active:bg-secondary', Platform.select({ web: 'outline-none focus-visible:bg-secondary' }))}>
      {body}
    </Pressable>
  );
}

/** `testID` goes on the switch itself (platform/toggle forwards it). */
export function ToggleRow({ title, description, value, onValueChange, disabled, testID }: { title: string; description?: string; value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean; testID?: string }) {
  const ax = useIsAccessibilitySize();
  return (
    <View className={cn('min-h-11 px-4 py-3', ax ? 'gap-3' : 'flex-row items-center gap-3')}>
      <View className={cn(!ax && 'flex-1', 'gap-0.5')} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text variant="body" tone={disabled ? 'muted' : 'default'}>
          {title}
        </Text>
        {description ? <Text variant="footnote">{description}</Text> : null}
      </View>
      <Toggle label={title} description={description} value={value} onValueChange={onValueChange} disabled={disabled} testID={testID} />
    </View>
  );
}
