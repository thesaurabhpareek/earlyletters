/**
 * Tonight (EXPERIENCE_PASS_2026-10 S09 and S33, package P3; DESIGN_LANGUAGE 12): one question, every unfinished
 * letter, and Speak and Type, in the lamp's light.
 * Benchmarks (docs/design/BENCHMARK.md, "Screens"):
 * - Things 3 "This Evening": time-of-day framing in the greeting.
 * - The website hero on main: one serif line on the lamp light, the greeting's two-tone "Asha is / asleep." move.
 * - Day One "On This Day": a month-old letter of the person's own, never a count.
 * - Airbnb sticky CTA: Speak and Type as equal twins, pinned in the thumb zone.
 *
 * Layout: with two or more books, the one child switcher ("For Asha", the Book's own) above the dateline, so the parent
 * sees whose book a new letter goes to before they speak (NS-14); with one book nothing, not even its space. Then the
 * dateline ("Asha · 7 months", read aloud as "Asha, 7 months"); the greeting in title2, two tones; the
 * prompt as the one literary line (promptHero), on the paper with no card, its caps label now only its accessibility
 * hint; "Another thought"; then one card per draft from listDrafts, newest first, no totals, except that two or more
 * letters held at the Keep step fold into one row that opens their list (F14-REQ-041) (or, when none is waiting,
 * "A month ago"); once the free letters are used and Plus is off, one standing line above Speak and Type says new
 * letters need Plus, with no button (SR-C-08, F14-REQ-040); Speak and Type pinned below, so several drafts scroll above them. At accessibility text sizes the
 * pinned buttons would take half the screen and scroll the question away, so they ride inline under the prompt, in the
 * scroll, before the cards (the rule Review's footer follows, footerPlacement; P3 critics' pass S1).
 *
 * Light: the `tonight` lamp scene, its tones from the greeting's own daypart (gold in the morning, amber in the
 * evening, a rose tail at night, a dusk tail late at night), breathing; persistKey "tabs", so a tab switch settles the
 * light instead of cutting it (5.8 row 6). Under Listen or a letter it leaves and returns (useUnlitRoom in those
 * rooms, rows 1 and 2); under Write's sheet it holds and pauses its breath (row 3a). Once today is kept as a quiet day,
 * the evening light goes down to 70 percent (S33). Increase Contrast and Reduce Transparency: plain paper.
 *
 * Motion: the dateline, greeting, prompt and cards enter once per cold launch (280 ms, 30 ms stagger, MOTION 5a); a
 * warm resume, a tab switch and a return from Listen, Review, Write or a letter move nothing (5.8 rule 2). Speak and
 * Type never animate in (MOTION principle 2). "Another thought": the old prompt leaves (exitMs) and the new one rises
 * in from when it is half gone. Reduce Motion: one 200 ms fade on a prompt change.
 * Haptics: Speak / Type `press` (a capture starts), Another thought `tap`, Not much today `soft`. Nothing else.
 * One capture entry (design spec 06 N3, PRD 01 section 3): Speak, Type and Not much today begin through
 * startCapture({ source }) in lib/capture/start-capture.ts; nothing else on any tab starts a letter.
 * Before the birth (a due date, no birthday) the dateline reads "Asha", the dot, "Before You" and the prompt comes from the set
 * written for it; "Another thought" never shows the prompt that is on screen again (components/tonight/prompt.logic).
 * Not much today saves a mark with no words (D-084); the kept line carries an inline Undo. Nothing on Tonight counts:
 * no totals, no days-since, no streak.
 * Time: the day, the greeting's daypart, the lamp's tone and each card's dateline come from the moment the room was
 * read (roomClock), and the room is read again on focus, on a change in the store and when the app comes back to the
 * front, so none of them is left from before the app went to the background.
 */
import { Redirect, router, useFocusEffect } from 'expo-router';
import { ArrowsClockwiseIcon } from 'phosphor-react-native/src/icons/ArrowsClockwise';
import { MicrophoneIcon } from 'phosphor-react-native/src/icons/Microphone';
import { PencilSimpleIcon } from 'phosphor-react-native/src/icons/PencilSimple';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { selectPrompt } from '@scribe/core';
import { PROMPT_LIBRARY_VERSION, PROMPTS } from '@scribe/content';
import { tokens } from '@scribe/design-tokens';
import { ChildSwitcher } from '@/components/child/child-switcher';
import { useChildren } from '@/components/child/use-children';
import { CardSource, useHiddenBehindCardPage } from '@/components/motion/card-transition';
import { DraftCard } from '@/components/tonight/draft-card';
import { HeldRow } from '@/components/tonight/held-row';
import { PhotoStartButton } from '@/components/photos/photo-start';
import { PlusLine } from '@/components/tonight/plus-line';
import {
  draftCards,
  greetingParts,
  resumed,
  roomClock,
  tonightArrival,
  tonightDateline,
  tonightLampIntensity,
} from '@/components/tonight/draft-card.logic';
import { chooseSlip } from '@/components/tonight/slip-registry';
import { tonightPromptInput, tonightStageLabel } from '@/components/tonight/prompt.logic';
import { heldCountOf, plusLineShows } from '@/components/tonight/tonight-plus.logic';
import { QuietDayInline } from '@/components/tonight/quiet-day-inline';
import { ResurfacedCard } from '@/components/tonight/resurfaced-card';
import { Button, ButtonRow } from '@/components/ui/button';
import { Lamp } from '@/components/ui/lamp';
import { SafeAreaView } from '@/components/ui/safe-area-view';
import { Text } from '@/components/ui/text';
import { announce, useIsAccessibilitySize } from '@/lib/a11y';
import { freeLettersAllowance, lettersKeptNow, PLUS_ALPHA, usePlan } from '@/lib/billing';
import { startCapture } from '@/lib/capture/start-capture';
import { copy, fill } from '@/lib/copy';
import { dayDate } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { usePhotoStart } from '@/lib/photos/use-photo-start';
import { STANDARD_EASING, useMotion } from '@/lib/motion';
import { footerPlacement } from '@/lib/review-layout.logic';
import {
  deleteEntry,
  getActiveChild,
  getActiveChildId,
  getEntry,
  getFamily,
  listDrafts,
  readTonight,
  subscribe,
  todayISO,
  type Draft,
  type Entry,
  type Family,
} from '@/lib/store';

const M = tokens.motion;

/**
 * What Tonight shows: the book, whether this person quieted it, every waiting draft (listDrafts, all of them), the
 * the few letters "A month ago" may pick from, whether today holds a quiet-day mark, and the moment they were read
 * (never the whole book: BL-434). The day, the greeting's daypart, the lamp's tone and each card's
 * dateline all come from `at`, so a room read again (on focus, on a change in the store, on coming back from the
 * background) is never stale.
 */
type Room = { family: Family | null; quiet: boolean; included: boolean; drafts: Draft[]; window: Entry[]; markToday: boolean; at: Date };

function readRoom(): Room {
  const childId = getActiveChildId();
  const at = new Date();
  const read = readTonight(childId, todayISO(at));
  return {
    family: getFamily(),
    quiet: getActiveChild()?.quiet === true,
    included: getActiveChild()?.remindersOn === true,
    drafts: childId ? listDrafts(childId) : [],
    window: read.window,
    markToday: read.markToday,
    at,
  };
}

export default function Tonight() {
  const motion = useMotion();
  const t = copy.tonight;
  // Read on the first render, so the first painted frame has the lamp and the words: the light from "The book is
  // open." never goes out on the way to Tonight (P1 on #221). Focus, the store and a resume read it again.
  const [room, setRoom] = useState<Room | undefined>(readRoom);
  // Prompt inputs are read on focus and on coming back to the front only, so a save or a quiet-day mark never swaps
  // the prompt under the person.
  const [recent, setRecent] = useState<string[]>([]);
  const [daysSince, setDaysSince] = useState<number | null>(null);
  const [shuffle, setShuffle] = useState(0);
  // The prompt "Another thought" was last pressed on: it is left out of the next draw, so a press never repeats it.
  const [leftKey, setLeftKey] = useState<string | null>(null);
  // At accessibility text sizes Speak and Type follow the prompt inside the scroll instead of pinning (S1).
  const inlineActions = footerPlacement(useIsAccessibilitySize()) === 'inline';
  // The mark kept for today while its line is showing (so Undo knows what to remove).
  const [keptMark, setKeptMark] = useState<string | null>(null);
  // The tap could not save the mark: one calm line shows until the next tap (BL-1723).
  const [notSaved, setNotSaved] = useState(false);
  // Tonight's lines enter once per cold launch, on the first render that shows them; a later mount, and a card that
  // appears later (a typed draft when Write closes), is already in place.
  const [arriving, setArriving] = useState(() => tonightArrival.pending());
  // While a card's page is up (CardToPage), Tonight is hidden from screen readers under it.
  const behind = useHiddenBehindCardPage();
  // Plus (SR-C-08, F14-REQ-040): the plan from usePlan, and letters kept read again with the room on focus and on a
  // return to the front (never awaited before the first frame). Null until read, so the line never shows on a guess.
  const plan = usePlan();
  const [lettersKept, setLettersKept] = useState<number | null>(null);
  // Two or more held letters fold into one row (F14-REQ-041); the row opens their list in place.
  const [heldOpen, setHeldOpen] = useState(false);
  // The visible books, for the switcher only (NS-14-R1, R9: a hidden book is not listed). A switch writes the one
  // selection, and the store event it raises re-reads the room for the new book (the subscribe below).
  const { children } = useChildren();

  const load = useCallback(() => setRoom(readRoom()), []);
  const focused = useRef(false);

  // Child switcher, saves, drafts and marks elsewhere update Tonight live.
  useEffect(() => subscribe(load), [load]);

  // The room and the prompt's inputs, read again: on focus, and when the app comes back to the front.
  const refresh = useCallback(() => {
    load();
    void lettersKeptNow().then(setLettersKept);
    const read = readTonight(getActiveChildId(), todayISO());
    setRecent(read.recentKeys);
    setDaysSince(read.lastOccurredOn ? Math.floor((Date.parse(todayISO()) - Date.parse(read.lastOccurredOn)) / 864e5) : null);
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      refresh();
      return () => {
        focused.current = false;
        // The kept line stays until Undo or until the person leaves Tonight (S33).
        setKeptMark(null);
      };
    }, [refresh]),
  );

  // Back from the background (after midnight, or into another part of the day): the day, the greeting, the lamp's
  // tone, the cards' datelines and the drafts are read again. A tab behind another one waits for its own focus.
  useEffect(() => {
    let last = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      if (resumed(last, next) && focused.current) refresh();
      last = next;
    });
    return () => sub.remove();
  }, [refresh]);

  useEffect(() => {
    if (!room?.family || !arriving) return;
    tonightArrival.done();
    setArriving(false);
  }, [room?.family, arriving]);

  const clock = roomClock(room?.at ?? new Date());
  const today = clock.today;
  const family = room?.family;
  const birthday = family?.childBirthday ?? null;

  const childName = family?.childName;
  const prompt = useMemo(
    () => selectPrompt(tonightPromptInput({ birthday, today, daysSinceLastEntry: daysSince, recentKeys: recent, shuffle, leftKey, childName }), PROMPTS),
    [birthday, daysSince, recent, today, shuffle, leftKey, childName],
  );

  const cards = useMemo(() => draftCards(room?.drafts ?? [], room?.at), [room?.drafts, room?.at]);
  // The one slip Home shows, in the one fixed order (BL-963, [FRAME-SLIP]): the waiting set, else one past letter. A
  // quieted book brings no past letter back (NS-23-R8, J-N19).
  const slip = useMemo(
    () => chooseSlip({ cards, window: room?.window ?? [], today, quiet: !!room?.quiet, included: !!room?.included }),
    [cards, room?.window, room?.quiet, room?.included, today],
  );
  // A new held letter, or one kept or let go, closes the held list; the row shows the new count, closed.
  const heldCount = slip?.type === 'waiting' ? heldCountOf(slip.rows) : 0;
  useEffect(() => setHeldOpen(false), [heldCount]);
  // The held list also closes when the person leaves Tonight (blur).
  useFocusEffect(useCallback(() => () => setHeldOpen(false), []));
  const showPlusLine = plusLineShows({ plan: plan.view, now: new Date().toISOString(), lettersKept, allowance: freeLettersAllowance(), alpha: PLUS_ALPHA });
  // Photo-first (NS-01, behind EXPO_PUBLIC_PHOTOS): the one place a photo can start a letter, through the one capture
  // entry once the system picker has returned a picture. Absent when off.
  const photoStart = usePhotoStart(() => startCapture({ source: 'photo', prompt: { key: prompt.key, libraryVersion: PROMPT_LIBRARY_VERSION } }));

  if (room === undefined) return null;
  if (room.family === null) return <Redirect href="/onboarding" />;
  const book = room.family;

  const child = book.childName;
  const daypart = clock.daypart;
  const greeting = greetingParts(t.greeting[daypart], book.signsAs);
  // The stage is always there ("7 months", or "Before You" before the birth), so the dateline always names the stage,
  // and the child too when the book has a name (NX-36 S13); the day's date is only the function's fallback for its
  // other caller, the Family tab.
  const dateline = tonightDateline(child, tonightStageLabel(book.childBirthday, today), dayDate(today));
  // S33: lights down for the evening once today is kept as a quiet day; Undo brings the light back.
  const lampLevel = tonightLampIntensity(daypart, room.markToday);
  const enter = (i: number) => (arriving ? motion.enter(i) : undefined);

  // "Another thought": the old prompt leaves (exit), the new one rises in from when it is half gone. Reduce Motion: one fade.
  const promptIn = motion.reduced
    ? FadeIn.duration(M.fadeMs).reduceMotion(ReduceMotion.Never)
    : FadeInDown.duration(M.enter.durationMs).delay(Math.round(M.exitMs / 2)).easing(STANDARD_EASING);
  const promptOut = motion.reduced ? undefined : motion.leave();
  // "Not much today": the link fades out over exitMs; the kept line fades in over fadeMs from when it is half gone.
  const linkOut = FadeOut.duration(M.exitMs).reduceMotion(ReduceMotion.Never);
  const lineIn = FadeIn.duration(M.fadeMs).delay(Math.round(M.exitMs / 2)).reduceMotion(ReduceMotion.Never);

  const keepNotMuch = () => {
    // One mark a day, no words (D-084): the one capture entry keeps it; the line and its Undo stay here.
    const kept = startCapture({ source: 'notMuchToday' });
    if (kept.kind === 'quietDayNotSaved') {
      // Never silent (BL-1723): one calm line, said aloud too. The link stays, so the next tap tries again.
      setNotSaved(true);
      announce(copy.errors.generic.body);
      return;
    }
    if (kept.kind !== 'quietDay') return;
    setNotSaved(false);
    haptic('soft');
    // QuietDayInline says "Marked as a quiet day." when it appears (PER4-018); a call here would say it twice.
    setKeptMark(kept.markId);
  };

  const undoNotMuch = () => {
    // The mark stays when the store refused the delete (a left book, BL-1959), so the line is not cleared over it.
    if (keptMark && !deleteEntry(keptMark) && getEntry(keptMark)) return;
    setKeptMark(null);
  };

  // Speak and Type: the one capture entry opens Listen or Write, carrying the prompt on screen (lib/capture/start-capture.ts).
  const promptParam = { key: prompt.key, libraryVersion: PROMPT_LIBRARY_VERSION };

  // Speak, Type and the quiet link: pinned under the scroll, or inline under the prompt at accessibility sizes.
  const actions = (
    <View className={inlineActions ? 'mt-6 gap-2' : 'gap-2 px-5 pb-3 pt-3'}>
      {/* Before the person records, not only at Review: new letters need Plus (SR-C-08). Never a count or a price. */}
      {showPlusLine ? <PlusLine /> : null}
      <ButtonRow>
        <Button size="capture" icon={MicrophoneIcon} label={t.speakButton} haptic="press" onPress={() => startCapture({ source: 'speak', prompt: promptParam })} />
        <Button size="capture" icon={PencilSimpleIcon} label={t.typeButton} haptic="press" onPress={() => startCapture({ source: 'type', prompt: promptParam })} />
      </ButtonRow>
      {photoStart.show ? <PhotoStartButton child={child} onPress={photoStart.start} failed={photoStart.failed} /> : null}
      {notSaved && !keptMark ? (
        <Text variant="callout" tone="muted" className="text-center" accessibilityLiveRegion="polite" testID="home.notMuch.notSaved">
          {copy.errors.generic.body}
        </Text>
      ) : null}
      {keptMark ? (
        <QuietDayInline onUndo={undoNotMuch} entering={lineIn} />
      ) : (
        <Animated.View exiting={linkOut} className="self-center">
          <Button variant="quiet" label={t.notMuchButton} onPress={keepNotMuch} accessibilityHint={copy.notMuch.confirmBody} />
        </Animated.View>
      )}
    </View>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background" {...behind}>
      <Lamp scene="tonight" daypart={daypart} persistKey="tabs" intensity={lampLevel} />
      <ScrollView className="flex-1" contentContainerClassName="px-5 pb-6 pt-5">
        <Animated.View entering={enter(0)}>
          {/* Inside the dateline's own view, so it enters with it and one book leaves no gap (NS-14-R2). */}
          {children.length > 1 ? <ChildSwitcher surface="tonight" /> : null}
          <Text variant="letterDateline" caps accessibilityLabel={dateline.a11y}>
            {dateline.text}
          </Text>
        </Animated.View>

        <Animated.View entering={enter(1)} className="mt-3">
          <Text variant="title2" asHeading={1}>
            {greeting.lead}
            <Text variant="title2" tone="muted">
              {greeting.rest}
            </Text>
          </Text>
        </Animated.View>

        {/* The one question on screen: the prompt, on the paper. Its old caps label is now only its hint. */}
        <Animated.View entering={enter(2)} className="mt-6">
          <Animated.View key={prompt.key} entering={shuffle === 0 ? undefined : promptIn} exiting={promptOut}>
            <Text variant="promptHero" accessibilityHint={t.promptLabel}>
              {fill(prompt.text, { child })}
            </Text>
          </Animated.View>
          <Button
            variant="quiet"
            size="sm"
            icon={ArrowsClockwiseIcon}
            label={t.newPromptButton}
            className="-ml-4 mt-3 self-start"
            onPress={() => {
              haptic('tap');
              setLeftKey(prompt.key);
              setShuffle((s) => s + 1);
            }}
          />
        </Animated.View>

        {/* Dynamic Type at accessibility sizes: the actions scroll with the page, under the question, before the cards. */}
        {inlineActions ? actions : null}

        {slip?.type === 'waiting' ? (
          <View className="mt-8 gap-3">
            {slip.rows.map((row, i) =>
              row.kind === 'held' ? (
                <Animated.View key={row.id} entering={enter(3 + i)}>
                  <HeldRow row={row} open={heldOpen} onToggle={() => setHeldOpen((o) => !o)} onOpenCard={(card) => router.push(card.route)} />
                </Animated.View>
              ) : (
                <Animated.View key={row.card.id} entering={enter(3 + i)}>
                  <DraftCard card={row.card} onPress={() => router.push(row.card.route)} />
                </Animated.View>
              ),
            )}
          </View>
        ) : slip?.type === 'pastLetter' ? (
          <Animated.View entering={enter(3)} className="mt-8">
            <CardSource id={slip.card.id}>
              <ResurfacedCard card={slip.card} onPress={() => router.push({ pathname: '/letter/[id]', params: { id: slip.card.id } })} />
            </CardSource>
          </Animated.View>
        ) : null}
      </ScrollView>

      {/* Pinned at the default sizes: Speak and Type are opaque and hittable from the first frame (MOTION principle 2). */}
      {inlineActions ? null : actions}
    </SafeAreaView>
  );
}
