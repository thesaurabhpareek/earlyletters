/**
 * First run (PRD B F1, essentials): the welcome, what we promise, the child's name (twins or more: add them
 * all now, each book is free), birthday or due date, what the child calls you, and "The book is open." One step
 * per screen; Continue is full width at the bottom.
 *
 * Disclosures: the registered "we can mishear" text is not shown here (EXPERIENCE_PASS S04): its two registered
 * places are the first Review note and Settings (in-app-disclosures.md 2). The beta label is NOT shown here:
 * in-app-disclosures.md 1 and PRD.md K-13 limit it to Settings > About.
 * Age (PRD-REQ-019): the 18+ entry gate runs at the app root before any route, this one included
 * (components/gate/age-gate-screen.tsx), so first run is only ever reached by someone who answered Yes.
 *
 * Design (EXPERIENCE_PASS 3.1 chapter 1, S03 to S08): one lit room and one object.
 * - The lamp arrived at the gate and never goes out: the same `persistKey` ("firstRun") carries it from the gate's
 *   centred pool to the welcome (1.0, breathing), down to the form steps (0.5, still) and up again as the book
 *   opens (1.0). One Lamp in one slot, so a step changes only its scene.
 * - The welcome's one logo is the stacked lockup from the registry (`app.welcome`); the name is never typed.
 * - The promise shows a small fix instead of describing one (components/onboarding/promise-sample.tsx).
 * - The book cover (components/book/book-cover.tsx, P1) takes the child's name as it is typed, is signed on the
 *   next step, and opens on "The book is open."
 * - No help line justifies a field. Why Continue is waiting is said in words above it, quietly, and only after a
 *   tap on the waiting Continue does it show its warning mark (on its own chip, never caution on lit paper), with
 *   focus moved to the empty field.
 * - VoiceOver focus moves to each step's heading (TDD 09 A11Y-F09).
 * Haptics: only the choices (selection, from Chip and ChoiceGroup) and the open book (success, once when the step
 * is reached). Continue and Back are navigation and stay silent (MOTION 6).
 *
 * The welcome's two doors (5.8 row 13, requests from P8): "I already have a book" opens the sign-in sheet with
 * trigger `sign_in`, "I was invited" opens /invite. Both are hidden with server features off. Once sign-in or
 * joining brings a book to this phone, first run is over and the person lands on the Book, never on Tonight.
 */
import { router, usePathname, type Href } from 'expo-router';
import { EyeIcon } from 'phosphor-react-native/src/icons/Eye';
import { LockSimpleIcon } from 'phosphor-react-native/src/icons/LockSimple';
import { MicrophoneIcon } from 'phosphor-react-native/src/icons/Microphone';
import { PlusIcon } from 'phosphor-react-native/src/icons/Plus';
import { WarningCircleIcon } from 'phosphor-react-native/src/icons/WarningCircle';
import { XIcon } from 'phosphor-react-native/src/icons/X';
import type { Icon as PhosphorIcon } from 'phosphor-react-native';
import { useEffect, useRef, useState } from 'react';
import { appleSignInAvailable } from '@/lib/auth/apple';
import { AccessibilityInfo, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View, type Text as RNText, type TextInput } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { CHILD_NAME_MAX, SIGNS_AS_MAX, clampText, languageInfo, nearLimit, textLength, type LanguageCode } from '@scribe/core';
import { tokens } from '@scribe/design-tokens';
import { BookCover } from '@/components/book/book-cover';
import { CoverHeading, useCoverPlace } from '@/components/child/cover-heading';
import { DateField, type DateFieldHandle } from '@/components/child/date-field';
import { dateRange } from '@/components/child/date-field.logic';
import { languageCopy } from '@/components/language/copy';
import { LanguagePicker } from '@/components/language/language-picker';
import { firstRunBookNames, firstRunChildBlock, firstRunSignsAsBlock } from '@/components/onboarding/child-step.logic';
import { showOnboardingLanguageRow } from '@/components/onboarding/language-row.logic';
import { PromiseSample } from '@/components/onboarding/promise-sample';
import { WelcomeLockup } from '@/components/onboarding/welcome-lockup';
import { WELCOME_LOCKUP } from '@/components/onboarding/welcome-lockup.logic';
import { SpeechConsentCard } from '@/components/speech/speech-consent-card';
import { authorSpeechLanguage } from '@/lib/models/author-language';
import { Button, IconButton } from '@/components/ui/button';
import { Chip, ChipGroup, ChoiceGroup } from '@/components/ui/choice-group';
import { Lamp } from '@/components/ui/lamp';
import { SafeAreaView } from '@/components/ui/safe-area-view';
import { BackButton } from '@/components/ui/screen-header';
import { Separator } from '@/components/ui/separator';
import { joinLastTwoWords } from '@/components/onboarding/finale-title.logic';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { ListRow, ListSection } from '@/components/ui/list-row';
import { announce, useFocusOnMount, useIsLargeText, useTheme } from '@/lib/a11y';
import { useAuth } from '@/lib/auth/session-provider';
import { useAnotherBusy } from '@/lib/first-run/account-books.logic';
import { SignedInNote } from '@/components/onboarding/signed-in-note';
import { capabilities, serverFeaturesEnabled } from '@/lib/capabilities';
import { clearFirstRunDraft as clearDraft } from '@/lib/first-run/draft'; // BL-2002: the one delete, shared with sign-out
import { FIRST_RUN_DRAFT_SETTING, draftIsEmpty, parseDraft, resumeStep, serializeDraft } from '@/lib/first-run/draft.logic';
import { backShown, childNameFieldWords, dateBlockShown, finishMayMakeBook, firstRunStartStep, hasSessionState, reportsPastWelcome, runFinishOnce, welcomeHandoffStep } from '@/lib/first-run/handoff.logic';
import { RECENTLY_DELETED_HREF, recentlyDeletedRowShown } from '@/lib/first-run/recently-deleted-row.logic';
import { continueMayShow, continueTapIsLocalStart } from '@/lib/first-run/route.logic';
import { useFirstRunRoute } from '@/lib/first-run/use-first-run-route';
import { backupInBuild } from '@/lib/backup/gate';
import { backupLineEnabled } from '@/lib/first-run/backup-line-flag';
import { ARRIVAL_SETTING, BACKUP_LINE_SETTING, arrivalToWrite, backupLineToWrite, methodLine } from '@/lib/first-run/new-phone.logic';
import { HeldScreen, NoBookHereScreen, OfflineBookScreen, OpeningBookScreen, SlowBookScreen } from '@/components/onboarding/new-phone-screens';
import { OutageScreen } from '@/components/onboarding/outage-screen';
import { WelcomeSignIn } from '@/components/onboarding/welcome-sign-in';
import { heardLanguagesForBuild, hearsOnlyEnglish } from '@/lib/language/heard-languages';
import { copy, fill, pendingCopy } from '@/lib/copy';
import { inviteHref, visibleCoParentDoors } from '@/lib/family/entry.logic';
import { ordinalOf, track } from '@/lib/analytics/track';
import { haptic } from '@/lib/haptics';
import { useMotion } from '@/lib/motion';
import { ensureTextRules } from '@/lib/language/packs';
import { useSpokenLanguage } from '@/lib/language/spoken-language';
import { addChildren, getActiveChildId, getSetting, listChildren, listDeleted, listDeletedBooks, setActiveChildId, setSetting, subscribe, subscribeTo, todayISO } from '@/lib/store';
import { shelfHelpShown } from '@/components/book/shelf.logic';
import { firstRunWelcome, welcomeMayLeave } from '@/components/family/welcome-handoff.logic';
import { CheckingScreen, OpenDeletionScreen } from '@/components/settings/open-deletion';
import { useFirstRunGate } from '@/lib/account-deletion';
import { useWelcomeJoinWait } from '@/components/family/join-wait';
import { familyCopy } from '@/lib/family/copy';
import { PLUS_ALPHA, plusLineFor } from '@/lib/billing/alpha';

type Step = 'welcome' | 'promise' | 'child' | 'signsAs' | 'finish';
const ORDER: Step[] = ['welcome', 'promise', 'child', 'signsAs', 'finish'];
/** Twins, triplets or more; a sane ceiling for one first run. */
const MAX_FIRST_RUN_CHILDREN = 6;
/** The cover takes a typed name after a pause this long, with no motion per letter (S05). */
const COVER_PAUSE_MS = 300;
/** The row that holds Back on every step but the welcome (min-h-12). */
const BACK_ROW = 48;
/** The welcome's layout under the lockup (S03): the hero 32 pt below it, the body 16 below that, the free line 12. */
const WELCOME = { heroGap: 32, bodyGap: 16, freeGap: 12, doorGap: 24 } as const;

function readDraft() {
  try {
    return parseDraft(getSetting(FIRST_RUN_DRAFT_SETTING));
  } catch {
    return null;
  }
}

/** "Asha", "Asha and Dev", "Asha, Dev and Nina". */
/** The welcome's Recently deleted row (BL-776, CPrivO-56): what waits on the shelf, and whether `shelfHelp` holds for it. */
function readShelf() {
  const books = listDeletedBooks();
  const letters = listDeleted();
  return { books: books.length, letters: letters.length, help: shelfHelpShown([...books, ...letters], Date.now()) };
}

function joinNames(names: string[], fallback: string): string {
  const n = names.map((x) => x.trim()).filter(Boolean);
  if (n.length === 0) return fallback;
  if (n.length === 1) return n[0];
  return fill(pendingCopy.onboarding.andJoin, { a: n.slice(0, -1).join(', '), b: n[n.length - 1] });
}

/** The value once it has held still for `ms` (the cover's name after a typing pause). */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

function FirstRunSteps({ localStartChosen: chosenOnOutage = false, onPastWelcome, onSignedOut }: { localStartChosen?: boolean; onPastWelcome?: () => void; onSignedOut?: () => void }) {
  const o = copy.onboarding;
  const pc = pendingCopy.onboarding;
  const motion = useMotion();
  const largeText = useIsLargeText();
  const heading = useRef<RNText>(null);
  const nameFields = useRef<(TextInput | null)[]>([]);
  const signsAsField = useRef<TextInput>(null);
  const dateField = useRef<DateFieldHandle>(null);
  const booksMade = useRef(false);
  // Account first (NX-31 R17, behind the server switch): a person who is signed in, or on the local start, is past the
  // Welcome. They open on the promise step (signed in) or the child step (local start); everyone else, and every build
  // with the switch off, opens on the Welcome as before (lib/first-run/handoff.logic.ts).
  const { state: authState, configured, account, signOut } = useAuth();
  const [leaving, setLeaving] = useState(false);
  // signOut() answers 'done' or 'waiting' (queued letters still uploading) and can reject. Either way the auth state decides
  // what shows next; this only keeps a second tap from starting another sign-out while one is in flight.
  const startAgain = () => {
    if (useAnotherBusy({ pressing: leaving, authStatus: authState.status })) return;
    setLeaving(true);
    signOut()
      // Signed out: the route forgets that the steps were past the welcome, so the person lands on the Welcome (D-160).
      // A sign-out that is still waiting on uploads, or that failed, leaves the session and the steps as they are.
      .then((outcome) => {
        if (outcome === 'done') {
          clearDraft(); // the answers belonged to the account that left (BL-1816)
          onSignedOut?.();
        }
      })
      .catch(() => undefined)
      .finally(() => setLeaving(false));
  };
  const [start] = useState<Step>(() =>
    firstRunStartStep({ serverFeatures: serverFeaturesEnabled() && configured, hasSession: hasSessionState(authState), localStartChosen: chosenOnOutage }),
  );
  const accountFirst = start !== 'welcome';
  // BL-1816: the answers kept as she went, read once. A relaunch resumes the step with them (lib/first-run/draft.logic.ts).
  const [saved] = useState(() => readDraft());
  const [step, setStep] = useState<Step>(() => resumeStep({ draft: saved, start, serverFeatures: serverFeaturesEnabled() && configured, hasSession: hasSessionState(authState) }));
  const [names, setNames] = useState<string[]>(saved?.names ?? ['']);
  const [expecting, setExpecting] = useState(saved?.expecting ?? false);
  // No date is chosen for the person: an untouched default would file a seven-month-old under "0 days". Only a date she picked is kept (D-087).
  const [birthday, setBirthday] = useState<string | null>(saved?.birthday ?? null);
  const [dueDate, setDueDate] = useState<string | null>(saved?.dueDate ?? null);
  const [signsAs, setSignsAs] = useState(saved?.signsAs ?? '');
  // The date block arrives once the first letter of the name is in (S05), and stays. Account first the name is optional,
  // so the block is there from the start (handoff.logic.ts dateBlockShown) and this only matters to the old flow.
  const [dateShown, setDateShown] = useState(false);
  // The person tapped a Continue that is waiting: the reason line shows its warning mark (S05).
  const [nudged, setNudged] = useState(false);
  // Tapping during "The book is open." lands the cover on its open state at once (S08: any tap completes it).
  const [settled, setSettledOpen] = useState(false);
  const child = joinNames(names, o.childFallback);
  const namedCount = names.filter((n) => n.trim()).length;
  const spoken = useSpokenLanguage();
  const doors = visibleCoParentDoors(capabilities.coParent, PLUS_ALPHA);
  const [languageOpen, setLanguageOpen] = useState(false);
  // BL-776: a deleted book waiting on this phone keeps its way back on the first screen (existing words, no new line).
  // CPrivO-56: so does a deleted letter, and the row drops its subtitle once anything there is past its 30 days.
  const [shelf, setShelf] = useState(readShelf);
  useEffect(() => subscribeTo(['children', 'settings', 'entries'], () => setShelf(readShelf())), []);

  // The cover: the name after each typing pause; a chip's signature at once, a typed one after a pause.
  const coverName = useSettled(names[0] ?? '', COVER_PAUSE_MS);
  const coverBehind = useSettled(names[1] ?? '', COVER_PAUSE_MS);
  const typedSignsAs = useSettled(signsAs, COVER_PAUSE_MS);
  const [chosenSignsAs, setChosenSignsAs] = useState<string | null>(null);
  const coverSignsAs = (chosenSignsAs === signsAs ? signsAs : typedSignsAs).trim();
  // Beside the heading, under it at accessibility text sizes, or away while the keyboard leaves under 480 pt (S05).
  const coverPlace = useCoverPlace();

  // "I already have a book" or "I was invited": once sign-in or joining brings a book to this phone, first run is
  // over (no second book is made by mistake), and the person lands on the Book, where the letters that came back
  // are, never on Tonight (EXPERIENCE_PASS 5.8 rows 12 and 13).
  // Only while the welcome, or the sign-in sheet over it, is in front (components/family/welcome-handoff.logic.ts): the
  // join sheet waits for Open or Close (S59, P8b), and no other screen is ever pulled back to the Book.
  // Account first: a person who opened signed in is on the promise step, not the welcome, and has not moved on. If their
  // account's book arrives it must hand over to the Book, never leave them to make a second book, so that one step is
  // asked as the welcome (handoff.logic.ts welcomeHandoffStep). The route now holds a signed-in phone with no book on
  // "Opening your book" until the account has said it has no book (NX-36-S17, lib/first-run/new-phone.logic.ts), so
  // this is the second guard, for a book that lands under the promise step anyway.
  const handoffStep = welcomeHandoffStep({ start, step });
  const pathname = usePathname();
  useEffect(() => {
    if (!welcomeMayLeave(handoffStep, pathname)) return;
    const done = () => {
      if (listChildren().length > 0) router.replace('/book');
    };
    done();
    return subscribe(done);
  }, [handoffStep, pathname]);
  // Closed the join sheet before the joined book arrived (S59, P8b, critics' pass S2): while it is on its way the welcome
  // says so and hides "Begin the book"; if it does not come, Try again, and "Begin the book" is back. Leaving the
  // welcome ends the wait.
  const joining = useWelcomeJoinWait({ onWelcome: step === 'welcome', inFront: pathname === '/onboarding' });
  const joinLine = joining.line;
  // Sign-in first (NX-31 R17, behind the server switch): on the welcome only, with no session and no book, "Begin the book"
  // waits, except where the local start is offered (R18). On later steps, and with server features off, the gate adds
  // nothing to the join wait (lib/first-run/route.logic.ts, tested in test/first-run-route.test.ts).
  // The local start was chosen on the outage screen (route) or by tapping "Begin the book" here: either keeps the button.
  const [chosenHere, setLocalStartChosen] = useState(false);
  const localStartChosen = chosenOnOutage || chosenHere;
  const showContinue = continueMayShow({
    begin: joining.begin,
    onWelcome: step === 'welcome',
    authState,
    localStartChosen,
    hasLocalBook: () => listChildren().length > 0,
  });
  // The join sheet's "Open the book" asks whether the welcome step is the one under it (S59, P8b).
  useEffect(() => {
    firstRunWelcome.set(step === 'welcome');
    return () => firstRunWelcome.set(false);
  }, [step]);

  useEffect(() => {
    if (names[0]?.trim()) setDateShown(true);
  }, [names]);

  // Each answer is kept when it is given, on this phone only; the draft goes once the book is made (BL-1816).
  useEffect(() => {
    if (booksMade.current) return;
    const draft = { step, names, expecting, birthday, dueDate, signsAs };
    try {
      if (draftIsEmpty(draft)) clearDraft();
      else setSetting(FIRST_RUN_DRAFT_SETTING, serializeDraft(draft));
    } catch {
      // A draft that cannot be kept never blocks first run.
    }
  }, [step, names, expecting, birthday, dueDate, signsAs]);

  // The book is open: one success, when the step is reached (MOTION 6).
  useEffect(() => {
    if (step === 'finish') haptic('success');
    setSettledOpen(false);
  }, [step]);

  // The language letters are spoken in (founder decisions 6 and 15): choosing it stores it and fetches its
  // small text rules. The speech model (large) downloads only after the explicit ask on the last step (D-087).
  const chooseLanguage = (code: LanguageCode) => {
    spoken.setPrimary(code);
    setLanguageOpen(false);
    // Never blocks or breaks first run: a download that cannot start now starts from Settings later.
    void Promise.resolve()
      .then(() => ensureTextRules(code))
      .catch(() => undefined);
  };

  useFocusOnMount(heading, step !== 'welcome', step);
  // Past the welcome step a name or a date may be typed: tell the route, so a lost session never swaps this for a sign-in screen.
  // A person who opened signed in is on the promise step and has typed nothing: they are past it only once they move on, so
  // signing out under it (consent's "Try another way") lands on the Welcome (handoff.logic.ts reportsPastWelcome).
  useEffect(() => {
    if (reportsPastWelcome({ start, step })) onPastWelcome?.();
  }, [start, step, onPastWelcome]);

  // Hand-off, not pile-up (MOTION 5l): the leaving step's words go up and out first (exitMs, also under Reduce
  // Motion), and only then does the next step arrive, so two steps' words are never on screen together. Controls
  // (Back, the reason line, Continue) change at once: they never animate.
  const [shown, setShown] = useState<Step>(step);
  useEffect(() => {
    if (shown === step) return;
    const id = setTimeout(() => setShown(step), tokens.motion.exitMs);
    return () => clearTimeout(id);
  }, [step, shown]);

  const next = () => {
    // "Begin the book" with no session is the local start (R18): remembered here, in memory, so the way back is not closed.
    if (continueTapIsLocalStart({ onWelcome: step === 'welcome', authState })) setLocalStartChosen(true);
    setStep(ORDER[ORDER.indexOf(step) + 1]);
  };
  const back = () => setStep(ORDER[Math.max(0, ORDER.indexOf(step) - 1)]);

  const setNameAt = (i: number, v: string) => setNames((all) => all.map((x, j) => (j === i ? clampText(v, CHILD_NAME_MAX) : x)));
  const addName = () => setNames((all) => (all.length < MAX_FIRST_RUN_CHILDREN ? [...all, ''] : all));
  const removeName = (i: number) => setNames((all) => all.filter((_, j) => j !== i));
  const chooseSignsAs = (v: string) => {
    setSignsAs(v);
    setChosenSignsAs(v);
  };

  const finish = () => {
    // Opened signed in, and the session is gone (one frame before the route puts the Welcome back): no book with no account (D-160).
    if (!finishMayMakeBook({ start, hasSession: hasSessionState(authState) })) return;
    // Every book made in first run is free (twins or more share the date).
    if (childBlock) return;
    // One transaction for every book (NS-43-R9): a throw on the second leaves no first book, and a retry starts clean.
    const created = addChildren(
      firstRunBookNames(names).map((n) => ({
        name: n,
        birthday: expecting ? null : birthday,
        dueDate: expecting ? dueDate : null,
        signsAs: signsAs.trim(),
      })),
    );
    booksMade.current = true;
    clearDraft();
    if (created[0] && getActiveChildId() !== created[0].id) setActiveChildId(created[0].id);
    // Dropped unless analytics is already a yes (it never is in first run; K-01). Kept for a reinstall that kept consent.
    for (const c of created) track('onboarding:book_create', { has_date: true, child_ordinal: ordinalOf(c.id), in_first_run: true, added_together: created.length > 1 });
    router.replace('/');
  };

  const finishOnce = () => runFinishOnce(booksMade, finish);

  // The account-first name field says the name is optional (NX-36 S7); other builds keep "Name" and no help line.
  const nameWords = (index: number, value: string) =>
    childNameFieldWords({ accountFirst, index, nearLimit: nearLimit(textLength(value), CHILD_NAME_MAX), multiple: names.length > 1 }, o.child);

  // Why Continue is waiting, in words (never only a greyed button).
  const today = todayISO();
  const childBlock = firstRunChildBlock({ names, expecting, birthday, dueDate, today });
  // Twins or more: the reason agrees in number with the title (S06).
  const signsAsBlock = firstRunSignsAsBlock({ signsAs, child, many: namedCount > 1 });
  const block = step === 'child' ? childBlock : step === 'signsAs' ? signsAsBlock : null;
  const disabled = block !== null;
  const cta = { welcome: o.welcome.startButton, promise: o.promise.cta, child: o.child.cta, signsAs: o.signsAs.cta, finish: o.finish.cta }[step];
  const signsAsTitle = fill(namedCount > 1 ? pc.signsAsTitleMany : o.signsAs.title, { child });

  // A new reason (or a new step) starts quiet again; only a tap on the waiting Continue raises it.
  useEffect(() => setNudged(false), [block, step]);

  /** As the date control does (DateField focus): keyboard focus on the web preview, VoiceOver focus on a phone, so no keyboard rises under VoiceOver. */
  const focusFirstName = () => {
    const field = nameFields.current[0];
    if (!field) return;
    if (Platform.OS === 'web') {
      field.focus();
      return;
    }
    try {
      AccessibilityInfo.sendAccessibilityEvent(field as unknown as Parameters<typeof AccessibilityInfo.sendAccessibilityEvent>[0], 'focus');
    } catch {}
  };

  /** The waiting Continue was tapped: say why with the warning mark, and move focus to what is missing. */
  const nudge = () => {
    if (!block) return;
    setNudged(true);
    announce(block);
    if (step === 'signsAs') {
      signsAsField.current?.focus();
      return;
    }
    const missing = names.length > 1 ? names.findIndex((n) => !n.trim()) : -1;
    if (missing >= 0) nameFields.current[missing]?.focus();
    else if (dateField.current) dateField.current.focus();
    // No date control drawn: servers off it arrives with the first letter of the name (S05, dateBlockShown), so the name is what is missing.
    else focusFirstName();
  };

  // Controls never animate in (MOTION principle 2). On every step but the last they follow the step's content in the scroll;
  // on "The book is open." they are pinned below it (S08): the cover, the line and the speech card scroll above one button.
  const pinned = step === 'finish';
  const controls = (
    <>
      {block ? <ReasonLine text={block} raised={nudged} /> : null}
      {joinLine ? (
        <View className="items-center gap-1 pb-2" testID="onboarding.joinWait">
          <Text variant="body" className="text-center" accessibilityLiveRegion="polite">
            {joinLine}
          </Text>
          {joining.retry ? <Button variant="quiet" size="sm" label={familyCopy.accept.tryAgain} loading={joining.retrying} onPress={joining.onRetry} testID="onboarding.joinWait.retry" /> : null}
        </View>
      ) : null}
      {showContinue ? (
        <View>
          <Button size="lg" fullWidth disabled={disabled} label={cta} accessibilityHint={block ?? undefined} onPress={step === 'finish' ? finishOnce : next} testID="onboarding.continue" />
          {/* A tap on the waiting Continue lands on this clear layer (a disabled button takes no tap) and raises the
              reason. Touch only: VoiceOver reads the button itself, "dimmed", with the reason as its hint. */}
          {disabled ? <Pressable onPress={nudge} accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} testID="onboarding.continue.waiting" /> : null}
        </View>
      ) : null}
    </>
  );

  // The welcome's words arrive one after another (S03); under Reduce Motion, one fade.
  const enterAt = (ms: number) => (motion.reduced ? motion.enter(0) : motion.enter(0)?.delay(ms));

  return (
    <SafeAreaView className="flex-1 bg-background">
      {/* One light through first run (persistKey "firstRun"): one Lamp in one slot, so a step changes only its scene. */}
      {step === 'welcome' ? (
        <Lamp scene="welcome" persistKey="firstRun" />
      ) : step === 'finish' ? (
        <Lamp scene="finish" persistKey="firstRun" />
      ) : (
        <Lamp scene="form" persistKey="firstRun" />
      )}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerClassName="flex-grow px-6 pb-6" keyboardShouldPersistTaps="handled">
          <View className="min-h-12 justify-center">
            {backShown({ accountFirst, step }) && <BackButton onPress={back} />}
          </View>

          {shown === step ? (
            <Animated.View
              key={step}
              entering={step === 'welcome' || step === 'finish' ? undefined : motion.enter()}
              exiting={motion.leave()}
              onTouchStart={step === 'finish' ? () => setSettledOpen(true) : undefined}
              className={step === 'welcome' ? 'flex-1 items-center pb-8' : step === 'finish' ? 'flex-1 items-center justify-center gap-6 py-6' : 'flex-1 gap-6 pb-8 pt-4'}>
              {step === 'welcome' && (
                <>
                  {/* The one logo: the stacked lockup, its top 96 pt below the safe area. The name is never typed (BRAND_SYSTEM 2a). */}
                  <WelcomeLockup label={o.welcome.title} style={{ marginTop: WELCOME_LOCKUP.top - BACK_ROW }} />
                  <Animated.View entering={enterAt(120)} style={{ marginTop: WELCOME.heroGap }}>
                    <Text variant="hero" asHeading={1} className="text-center">
                      {o.welcome.subtitle}
                    </Text>
                  </Animated.View>
                  <Animated.View entering={enterAt(150)} style={{ marginTop: WELCOME.bodyGap }}>
                    <Text variant="body" tone="muted" className="text-center">
                      {fill(o.welcome.body, { child: o.childFallback })}
                    </Text>
                  </Animated.View>
                  <Animated.View entering={enterAt(180)} style={{ marginTop: WELCOME.freeGap }}>
                    <Text variant="footnote" className="text-center">
                      {plusLineFor(PLUS_ALPHA, o.welcome.freeLine)}
                    </Text>
                  </Animated.View>
                </>
              )}

              {step === 'promise' && (
                <>
                  <View className="gap-3">
                    <Text ref={heading} variant="display" asHeading={1}>
                      {o.promise.title}
                    </Text>
                    {/*
                     * BL-424: the three promises carry the same weight, so each is the same IconRow (same type, tone and
                     * icon size); before, the first was body type and the other two muted callout, so two read as fine
                     * print. The words are unchanged. The first row stays straight after the title, in the layout and in
                     * VoiceOver order, because the title and that line together are the sentence the founder signed off.
                     * Its icon is the eye, for "every word we change is marked": you can see each change. Not a pencil,
                     * which in this app marks typed words and the parent's own edits, and beside "we never write for you"
                     * could read as the app writing.
                     */}
                    <View className="gap-4">
                      <IconRow icon={EyeIcon} text={o.promise.body2} />
                      <IconRow icon={MicrophoneIcon} text={fill(o.promise.recordingBody, { child: o.childFallback })} />
                      <IconRow icon={LockSimpleIcon} text={o.promise.privateNote} />
                    </View>
                  </View>
                  {/*
                   * A small fix, shown: the real engine's marks on a fictional sentence (S04). It comes after the three
                   * promises, not between them, so they stay one even group and the reading order stays title, the three
                   * promises, then the example.
                   */}
                  <PromiseSample />
                </>
              )}

              {step === 'child' && (
                <>
                  <CoverHeading title={o.child.title} headingRef={heading} place={coverPlace}>
                    <BookCover name={coverName} size="sm" behindName={names.length > 1 ? coverBehind : undefined} />
                  </CoverHeading>
                  <View className="gap-3">
                    {names.map((n, i) => (
                      <TextField
                        key={i}
                        ref={(r) => {
                          nameFields.current[i] = r;
                        }}
                        label={i === 0 ? nameWords(i, n).label : o.child.nameLabelMore}
                        face="serif"
                        value={n}
                        onChangeText={(v) => setNameAt(i, v)}
                        placeholder={i === 0 ? o.child.namePlaceholder : undefined}
                        autoCapitalize="words"
                        autoCorrect={false}
                        autoFocus={i > 0}
                        textContentType="givenName"
                        autoComplete="given-name"
                        returnKeyType="done"
                        helper={
                          nearLimit(textLength(n), CHILD_NAME_MAX)
                            ? fill(o.child.nameLimit, { n: CHILD_NAME_MAX })
                            : i === names.length - 1 && names.length > 1
                              ? o.child.addAnotherHelp
                              : (nameWords(i, n).help ?? undefined)
                        }
                        trailing={
                          i > 0 ? (
                            <IconButton icon={XIcon} label={fill(pc.removeChild, { child: n.trim() || `${o.child.nameLabel} ${i + 1}` })} size="sm" onPress={() => removeName(i)} className="mr-2" />
                          ) : undefined
                        }
                      />
                    ))}
                  </View>
                  {dateBlockShown({ dateShown, accountFirst }) ? (
                    <Animated.View entering={accountFirst ? undefined : motion.enter()} className="gap-4">
                      <ChoiceGroup
                        label={o.child.bornQuestion}
                        value={expecting ? 'expecting' : 'born'}
                        onChange={(v) => setExpecting(v === 'expecting')}
                        options={[
                          { value: 'born', label: o.child.bornLabel },
                          { value: 'expecting', label: o.child.expectingLabel },
                        ]}
                      />
                      <View className="gap-2">
                        <View className="min-h-12 flex-row flex-wrap items-center justify-between gap-2">
                          <Text variant="labelSmall" tone="muted">
                            {expecting ? pc.dueDateLabel : o.child.birthdayLabel}
                          </Text>
                          <View className="flex-row flex-wrap items-center justify-end gap-2">
                            {/* "Born today" is a chip beside the date control (S05). */}
                            {!expecting && birthday !== today ? <Chip label={o.child.bornToday} onPress={() => setBirthday(today)} /> : null}
                            <DateField
                              ref={dateField}
                              key={expecting ? 'due' : 'born'}
                              label={expecting ? pc.dueDateLabel : o.child.birthdayLabel}
                              chooseLabel={o.child.chooseDate}
                              value={expecting ? dueDate : birthday}
                              onChange={expecting ? setDueDate : setBirthday}
                              startISO={today}
                              {...dateRange(expecting ? 'due' : 'born', today)}
                            />
                          </View>
                        </View>
                        {expecting ? <Text variant="footnote">{o.child.expectingHelp}</Text> : null}
                      </View>
                    </Animated.View>
                  ) : null}
                  {/* "Add another child" sits below the date block (BL-419): the names and the date read as one form first. */}
                  {names.length < MAX_FIRST_RUN_CHILDREN && (
                    <Button variant="quiet" size="sm" icon={PlusIcon} label={o.child.addAnotherButton} className="-ml-4 self-start" onPress={addName} accessibilityHint={o.child.addAnotherHelp} />
                  )}
                  {/* A signed-in person sees whose account this is, and can start again (slice 4a). Local start: no session, no line. */}
                  {accountFirst && hasSessionState(authState) ? (
                    <SignedInNote maskedEmail={account.maskedEmail} provider={account.provider} onUseAnother={startAgain} busy={useAnotherBusy({ pressing: leaving, authStatus: authState.status })} />
                  ) : null}
                </>
              )}

              {step === 'signsAs' && (
                <>
                  {/* The one signature preview: "From Mama" on the cover's foot line (S06). */}
                  <CoverHeading title={signsAsTitle} headingRef={heading} place={coverPlace}>
                    <BookCover name={coverName} signsAs={coverSignsAs || undefined} size="sm" behindName={names.length > 1 ? coverBehind : undefined} />
                  </CoverHeading>
                  <TextField
                    ref={signsAsField}
                    label={signsAsTitle}
                    labelHidden
                    value={signsAs}
                    onChangeText={(v) => setSignsAs(clampText(v, SIGNS_AS_MAX))}
                    helper={nearLimit(textLength(signsAs), SIGNS_AS_MAX) ? fill(copy.childrenExtra.edit.signsAsLimit, { n: SIGNS_AS_MAX }) : undefined}
                    placeholder={o.signsAs.placeholder}
                    autoCapitalize="words"
                    autoCorrect={false}
                  />
                  <View className="gap-2">
                    <Text variant="labelSmall" tone="muted">
                      {o.signsAs.examplesLabel}
                    </Text>
                    <ChipGroup label={o.signsAs.examplesLabel}>
                      {o.signsAs.examples.map((ex) => (
                        <Chip key={ex} label={ex} selected={signsAs === ex} onPress={() => chooseSignsAs(ex)} />
                      ))}
                    </ChipGroup>
                    <Text variant="footnote">{o.signsAs.notYetHelp}</Text>
                  </View>
                  {/* The spoken language, under a hairline, with no footer (S06). Hidden in an English-only build (SET-06). */}
                  {showOnboardingLanguageRow(hearsOnlyEnglish(heardLanguagesForBuild())) && (
                    <View className="gap-4">
                      <Separator />
                      <ListSection>
                        <ListRow
                          title={copy.settingsHome.languageLabel}
                          trailing={languageInfo(spoken.primary.code).native}
                          onPress={() => setLanguageOpen(true)}
                          accessibilityHint={languageCopy.picker.rowHint}
                        />
                      </ListSection>
                    </View>
                  )}
                </>
              )}

              {step === 'finish' && (
                <>
                  {/* The cover opens: the light comes up as the book opens (S08). */}
                  <View testID="onboarding.finish.cover">
                    <BookCover
                      name={names[0] ?? ''}
                      signsAs={signsAs.trim() || undefined}
                      size="md"
                      state="open"
                      openOnMount
                      animate={!settled}
                      behindName={names.length > 1 ? names[1] : undefined}
                    />
                  </View>
                  <Animated.View entering={enterAt(200)} className="gap-3">
                    <Text ref={heading} variant="hero" asHeading={1} className="text-center">
                      {joinLastTwoWords(o.finish.title)}
                    </Text>
                    <Text variant="body" className="text-center">
                      {fill(o.finish.body, { child })}
                    </Text>
                  </Animated.View>
                  {/* One explicit ask for the speech download: nothing starts until the person taps (D-087). It holds
                      controls, so it does not animate in (MOTION principle 2); it arrives with the step. */}
                  <View className="self-stretch">
                    <SpeechConsentCard key={authorSpeechLanguage()} language={authorSpeechLanguage()} />
                  </View>
                  {/* No app lock offer here (NS-39-R9, NX-31-R14): the lock is offered from Settings, App lock. */}
                </>
              )}
            </Animated.View>
          ) : (
            // The moment between two steps: the leaving words finish going (exitMs) before the next ones come.
            <View className="flex-1" testID="onboarding.handoff" />
          )}

          {pinned ? null : controls}
          {step === 'welcome' && (capabilities.signIn || doors.joinButton) && (
            // Two doors, not offers: quiet text, no icon, no border, no line about accounts (S03).
            <View className={largeText ? 'mt-2 items-center' : 'mt-2 flex-row flex-wrap justify-center'} style={{ columnGap: WELCOME.doorGap }}>
              {capabilities.signIn ? (
                <Button variant="quiet" size="sm" accessibilityLabel={o.welcome.signInButton} onPress={() => router.push({ pathname: '/sign-in', params: { trigger: 'sign_in' } })}>
                  <Text variant="callout">{o.welcome.signInButton}</Text>
                </Button>
              ) : null}
              {doors.joinButton ? (
                <Button variant="quiet" size="sm" accessibilityLabel={o.welcome.joinButton} onPress={() => router.push(inviteHref('onboarding_join', capabilities.coParent, PLUS_ALPHA) as Href)}>
                  <Text variant="callout">{o.welcome.joinButton}</Text>
                </Button>
              ) : null}
            </View>
          )}
          {recentlyDeletedRowShown({ step, deletedBookCount: shelf.books, deletedLetterCount: shelf.letters }) && (
            <ListSection>
              <ListRow
                title={copy.settings.delete.recentlyDeleted}
                subtitle={shelf.help ? copy.settings.delete.shelfHelp : undefined}
                trailing="chevron"
                onPress={() => router.push(RECENTLY_DELETED_HREF as Href)}
              />
            </ListSection>
          )}
        </ScrollView>
        {/* "The book is open." pins its one primary below the scroll, so "Write the first one" is whole on an iPhone SE and
            is the first thing reached at accessibility text sizes, whatever the speech card above it grows to (S08). */}
        {pinned ? <View className="px-6 pb-6 pt-3">{controls}</View> : null}
      </KeyboardAvoidingView>
      <LanguagePicker visible={languageOpen} onClose={() => setLanguageOpen(false)} onSelect={chooseLanguage} selected={spoken.primary.code} />
    </SafeAreaView>
  );
}

/**
 * One promise on the first-run promise screen, with its glyph (Phosphor Regular 20 pt, textMuted). BL-424: type, tone
 * and icon size live here and nowhere else, so every promise has the same weight; a caller passes only the icon and the
 * words. The 20 pt icon sits 2 pt down, centred on body's 24 pt first line.
 */
function IconRow({ icon: Icon, text }: { icon: PhosphorIcon; text: string }) {
  const { c } = useTheme();
  return (
    <View className="flex-row items-start gap-3">
      <Icon size={20} color={c.textMuted} style={{ marginTop: 2 }} />
      <Text variant="body" tone="default" className="flex-1">
        {text}
      </Text>
    </View>
  );
}

/**
 * Why Continue is waiting, directly above it. Quiet (footnote, textMuted) until the waiting Continue is tapped; then
 * the same words with the warning mark, on their own accentSoft chip, so no status colour sits on the lit paper
 * (D-110). Announced politely; a change cross-fades (swapMs) and never shakes.
 */
function ReasonLine({ text, raised }: { text: string; raised: boolean }) {
  const { c } = useTheme();
  return (
    <Animated.View key={`${raised ? 'raised' : 'quiet'}:${text}`} entering={FadeIn.duration(tokens.motion.swapMs).reduceMotion(ReduceMotion.Never)} accessibilityLiveRegion="polite" className="mb-3">
      {raised ? (
        <View className="flex-row items-center gap-2 self-start rounded-2xl bg-secondary px-3 py-2" testID="onboarding.reason.raised">
          <WarningCircleIcon size={18} color={c.caution} weight="bold" />
          <Text variant="footnote" tone="default" className="shrink">
            {text}
          </Text>
        </View>
      ) : (
        <Text variant="footnote">{text}</Text>
      )}
    </Animated.View>
  );
}

/**
 * The route every "no book" path ends at: a cold launch with no book, Tonight, the Book tab and the Family tab (each
 * redirects here), and a sign-in on another phone. While a request to delete the account is open it is never the
 * welcome: the deletion screen takes its place, so "Begin the book" is not offered and a book cannot be made over the
 * request (lib/account-deletion/open-request.ts chooseScreen; critics' pass 30 Oct 2026, M1).
 */
export default function Onboarding() {
  const gate = useFirstRunGate();
  if (gate.screen === 'deletion' && gate.request) return <OpenDeletionScreen request={gate.request} />;
  if (gate.screen === 'checking') return <CheckingScreen />;
  return <FirstRun />;
}

/**
 * Account first (NX-31 R17, behind the server switch): with no session and no book, the route is the Welcome with the two
 * ways in (S2), or the outage screen (S3) when sign-in cannot be reached. A signed-in phone with no book is "Opening your
 * book" (NX-36-S17: the loading, slow, offline and No book here yet screens, components/onboarding/new-phone-screens.tsx)
 * until its account has said it has no book; when the book arrives, Tonight. Everything else, and every build with the
 * switch off, is `FirstRunSteps` exactly as before (the gate answers `unchanged`). A person already past the welcome step
 * of the steps stays in them whatever happens to the session (lib/first-run/welcome.logic.ts firstRunScreen).
 */
function FirstRun() {
  const route = useFirstRunRoute();
  const { signOut, lastMethod, signInWithApple, state: authState } = useAuth();
  // NS-41-R12 (card 19): Apple stays reachable when a 429 on SENDING an email (`email_wait`) put the person here, and only then.
  const emailWait = authState.status === 'signedOut' && authState.error === 'email_wait';
  // FP-6: Apple's button on the outage screen, only where Apple sign-in is available on this phone.
  const [appleAvailable, setAppleAvailable] = useState(false);
  useEffect(() => {
    void appleSignInAvailable().then(setAppleAvailable);
  }, []);
  const method = methodLine(lastMethod);
  // NX-36-S17 state B: the book reached this phone from the account. Owe the arrival line once (the first Book shows it,
  // app/(tabs)/book.tsx), then Tonight. Phone-local; it holds no name, date or text, and it goes with the rest of the
  // settings table when the store is erased (lib/store.ts eraseEverythingLocal; the Settings row behind it is not offered
  // on a phone that has signed in, so on such a phone only a fresh install reaches that: nothing in account deletion calls
  // eraseEverythingLocal or releases the owner).
  useEffect(() => {
    if (!route.arrivedFromAccount) return;
    const next = arrivalToWrite(getSetting(ARRIVAL_SETTING));
    if (next) setSetting(ARRIVAL_SETTING, next);
    // NS-10-R13 (BL-1865): backup off on a phone the book has just reached owes the Book one line, once decided.
    const line = backupLineToWrite(getSetting(BACKUP_LINE_SETTING), backupInBuild(), backupLineEnabled());
    if (line) setSetting(BACKUP_LINE_SETTING, line);
    router.replace('/');
  }, [route.arrivedFromAccount]);
  // "Try another way" signs out; the session ending puts the route back on the Welcome (use-first-run-route.ts). A sign-out
  // that fails leaves the screen as it is (the person can try again), and is never an unhandled rejection.
  const tryAnother = () => {
    signOut().catch(() => undefined);
  };
  if (route.arrivedFromAccount || route.screen === 'opening') return <OpeningBookScreen lettersComing={route.accountHasBook} />;
  if (route.screen === 'slow') return <SlowBookScreen onTryAgain={route.retryOpening} onTryAnother={tryAnother} />;
  if (route.screen === 'offlineBook') return <OfflineBookScreen onTryAgain={route.retryOpening} onTryAnother={tryAnother} />;
  if (route.screen === 'finishSetup') return <HeldScreen onTryAnother={tryAnother} />;
  if (route.screen === 'noBookHere') return <NoBookHereScreen onStartBook={route.startBook} onTryAnother={tryAnother} method={method} />;
  if (route.screen === 'blank') return <SafeAreaView className="flex-1 bg-background" />;
  if (route.screen === 'welcome') return <WelcomeSignIn />;
  if (route.screen === 'outage' && route.outage) {
    return <OutageScreen variant={route.outage} localStartOffered={route.localStartOffered} onTryAgain={route.tryAgain} onLocalStart={route.chooseLocalStart} onApple={appleAvailable && emailWait ? () => void signInWithApple() : undefined} />;
  }
  return <FirstRunSteps localStartChosen={route.localStartChosen} onPastWelcome={route.markPastWelcome} onSignedOut={route.restartFromWelcome} />;
}
