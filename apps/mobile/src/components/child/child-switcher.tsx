// android: same (ui/sheet is @gorhom/bottom-sheet on both platforms)
/**
 * "For Asha" with a chevron atop the Book (PRD B F2.2). A second child's book is
 * three taps away or fewer. The picker is the app's one `Sheet` with a radio list
 * (ChoiceGroup "list"), so it looks, moves and reads like Reading Size and Whose book.
 * The eyebrow uses the Text `caps` style: VoiceOver hears "For Asha", not letters.
 * Each row names the child's current month under the book ("Month 7", "The first weeks", "Before You"), from the
 * Book's own chapter titles; the current book has the check (EXPERIENCE_PASS S25). The Book shows this row only
 * when there is more than one book (S24), and so does Home, above its dateline (NS-14-R1, R2), with `surface="tonight"`.
 * Both screens read and write the one selection through useChildren, so a switch on one is the book the other opens
 * (NS-14-R6). VoiceOver hears the visible words as the name and whose book as the value ("For Asha", "Asha's book"),
 * so Voice Control's command stays the label on screen. The label wraps at accessibility sizes, never truncates (NS-14-R5).
 */
import { router } from 'expo-router';
import { CaretDownIcon } from 'phosphor-react-native/src/icons/CaretDown';
import { PlusIcon } from 'phosphor-react-native/src/icons/Plus';
import { useState } from 'react';
import { Pressable } from 'react-native';
import { tokens } from '@scribe/design-tokens';
import { Button } from '@/components/ui/button';
import { ChoiceGroup } from '@/components/ui/choice-group';
import { Sheet } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { useTheme } from '@/lib/a11y';
import { ordinalOf, track } from '@/lib/analytics/track';
import { copy, fill } from '@/lib/copy';
import { todayISO, type Child } from '@/lib/store';
import { chapterTitle, monthFor } from '@/components/book/chapters';
import { useChildren } from './use-children';

/** The month a child's book is in today, as its chapter names it. */
export function currentMonthLine(child: Pick<Child, 'birthday'>): string {
  return chapterTitle(monthFor(child, todayISO()));
}

/** Where the switcher sits, as the `capture:child_update` event's allowlist names it (packages/analytics catalog). */
export type SwitcherSurface = 'book' | 'tonight';

export function ChildSwitcher({ surface = 'book' }: { surface?: SwitcherSurface }) {
  const { c } = useTheme();
  const { children, active, select } = useChildren();
  const [open, setOpen] = useState(false);
  const s = copy.children.switcher;
  if (!active) return null;

  const close = () => setOpen(false);

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={fill(s.label, { child: active.name })}
        accessibilityValue={{ text: fill(copy.book.title, { child: active.name }) }}
        accessibilityHint={s.hint}
        hitSlop={8}
        testID="child.switcher"
        className="min-h-11 flex-row items-center gap-1 self-start">
        {/* shrink: in a row a Text does not wrap on its own, so a long name at AX5 would run off the screen. */}
        <Text variant="caption" caps tone="muted" className="shrink" style={{ letterSpacing: 1 }}>
          {fill(s.label, { child: active.name })}
        </Text>
        <CaretDownIcon size={tokens.iconSize.xs} color={c.textMuted} weight="bold" />
      </Pressable>

      <Sheet open={open} onClose={close} title={s.title}>
        <ChoiceGroup
          label={s.title}
          layout="list"
          className="-mx-4"
          value={active.id}
          options={children.map((ch) => ({ value: ch.id, label: fill(copy.book.title, { child: ch.name }), description: currentMonthLine(ch) }))}
          onChange={(id) => {
            select(id);
            track('capture:child_update', { child_ordinal: ordinalOf(id), surface });
          }}
          onSelect={close}
        />
        <Button
          variant="quiet"
          className="self-start px-0"
          onPress={() => {
            close();
            router.push('/settings/children/new');
          }}>
          <PlusIcon size={tokens.iconSize.lg} color={c.accent} weight="bold" />
          <Text>{s.addButton}</Text>
        </Button>
      </Sheet>
    </>
  );
}
