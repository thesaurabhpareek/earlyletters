/**
 * BL-1490 (cites BL-269 and BL-272; D-086): the no-words card, mounted. The real Review route (app/review.tsx) is
 * rendered to static markup on the BL-278 harness for a recording whose words came back empty (the queue's job is
 * done with `no_speech`), so the card on screen is Review's own WordsStatus drawn through the real InlineState and
 * Button, with the app's own words. The matching card on the real letter page (app/letter/[id].tsx, WaitingCard of kind
 * `noWords`) is rendered the same way for a kept letter with no words.
 *
 * What this proves, at the default text size and at AX5: on Review the card's title and body are on screen, and both
 * of its actions, "Keep the recording" and the quiet "Write the words", are buttons with their own names and testIDs,
 * whole, with no line limit, not disabled and not hidden from VoiceOver, and nothing else is offered (no Try again, no
 * Record again); on the letter page the note is whole and the card's one action, "Write the words", is the same; and
 * neither line says nobody spoke (D-084). At AX5 the app's own large-text branches run (the a11y hooks read the scale);
 * react-native-web draws no text scale, so the card's own markup is the same at both sizes (the letter page's top bar
 * and padding do change at AX5).
 * What it does NOT prove: VoiceOver's focus order, the height of the stack on an SE at AX5, or scrolling; those are
 * device checks, and docs/qa/DEVICE_TEST_PLAN.md has no step for this card yet (a follow-up row). The spoken title is
 * bl-1490-no-words-said.test.tsx.
 *
 * Stood in: the route params, the store (one draft and one kept letter for Asha), the words queue (the done, no-words
 * job), the player, the card-to-page carry, and the parts of both screens that need a phone or never draw in this
 * state. Fictional family "Asha" only.
 */
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wordsCopy } from '@scribe/content';
import { FONT_SCALE } from '@/lib/a11y.logic';
import { bookCopy } from '@/components/book/copy';
import { copy } from '@/lib/copy';
import { renderMarkup } from '../helpers/render-markup';
import { harness } from './harness';

const ASHA = { id: 'asha', name: 'Asha', birthday: '2025-08-01', dueDate: null, signsAs: 'Mama', remindersOn: true, quiet: false };
// A kept letter of Asha's whose words came back empty: spoken, no words, still able to take typed words.
const LETTER = {
  id: 'letter-asha',
  kind: 'letter',
  childId: 'asha',
  occurredOn: '2026-12-01',
  capturedAt: '2026-12-01T19:30:00.000Z',
  captureMode: 'spoken',
  editLevel: 'clean',
  promptKey: null,
  engineVersion: 1,
  rawTranscript: '',
  machineEdits: [],
  finalText: '',
  inBook: true,
  soundsLikeMe: null,
  audioUri: 'file:///asha-letter.m4a',
  audioDurationMs: 6_000,
  transcriptStatus: null,
  occurredPrecision: 'day',
};
const DRAFT = {
  id: 'draft-asha',
  childId: 'asha',
  state: 'saved',
  audioUri: 'file:///asha-take.m4a',
  audioBytes: 48_000,
  audioDurationMs: 6_000,
  audioHash: null,
  rawTranscript: null,
  typedText: null,
  promptKey: null,
  createdAt: '2026-12-01T19:30:00.000Z',
  recoveredAt: null,
};

// Review opens on Asha's draft; the letter page on Asha's kept letter.
vi.mock('expo-router', () => ({
  router: { back: () => undefined, replace: () => undefined, push: () => undefined, canGoBack: () => true, dismissTo: () => undefined },
  useLocalSearchParams: () => ({ draftId: 'draft-asha', id: 'letter-asha' }),
  useIsFocused: () => true,
  useFocusEffect: () => undefined,
  useNavigation: () => ({ addListener: () => () => undefined }),
  Redirect: () => null,
  Stack: { Screen: () => null },
}));
vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('react-native-safe-area-context', async () => {
  const { View } = await import('react-native-web');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
vi.mock('@/components/ui/safe-area-view', async () => ({ SafeAreaView: (await import('react-native-web')).View }));
vi.mock('phosphor-react-native/src/icons/CaretDown', () => ({ CaretDownIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/CaretLeft', () => ({ CaretLeftIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/Pause', () => ({ PauseIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/Play', () => ({ PlayIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/X', () => ({ XIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/BookOpen', () => ({ BookOpenIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/CalendarBlank', () => ({ CalendarBlankIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/LockSimple', () => ({ LockSimpleIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/Microphone', () => ({ MicrophoneIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/PencilSimpleLine', () => ({ PencilSimpleLineIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/Trash', () => ({ TrashIcon: () => null }));
vi.mock('phosphor-react-native/src/icons/Waveform', () => ({ WaveformIcon: () => null }));
vi.mock('react-native-gesture-handler', () => {
  const chain: any = new Proxy(() => chain, { get: () => chain });
  return { Gesture: chain, GestureDetector: ({ children }: { children: unknown }) => children };
});
// The harness's reanimated stand-in (setup.tsx), plus the shared values the letter page fades its rest in with.
vi.mock('react-native-reanimated', async () => {
  const RN = await import('react-native-web');
  const React = await import('react');
  const strip = (C: React.ElementType) => (p: Record<string, unknown>) => {
    const { entering: _e, exiting: _x, layout: _l, ...rest } = p;
    return React.createElement(C, rest);
  };
  const chain: any = new Proxy(() => chain, { get: () => chain });
  return {
    default: { View: strip(RN.View), Text: strip(RN.Text) },
    FadeIn: chain,
    FadeOut: chain,
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    runOnJS: (f: unknown) => f,
    useAnimatedStyle: () => ({}),
    useSharedValue: (v: unknown) => ({ value: v }),
    withDelay: (_d: number, v: unknown) => v,
    withTiming: (v: unknown) => v,
  };
});

// The harness's a11y stand-in (setup.tsx), plus the screen-reader hook Review reads to open its fold.
vi.mock('@/lib/a11y', async () => {
  const { tokens } = await import('@scribe/design-tokens');
  const logic = await import('@/lib/a11y.logic');
  return {
    announce: (m: string) => void harness.announced.push(m),
    useTheme: () => ({ c: tokens.light, scheme: 'light', highContrast: false, reduceTransparency: false }),
    useScheme: () => 'light',
    useFontScale: () => harness.fontScale,
    useIsLargeText: () => logic.isLargeText(harness.fontScale),
    useIsAccessibilitySize: () => logic.isAccessibilitySize(harness.fontScale),
    useFocusOnMount: () => undefined,
    useScreenReader: () => false,
  };
});

// The data both screens read: Review's draft and the kept letter, both Asha's, both with no words.
vi.mock('@/lib/store', () => ({
  dictionaryFor: () => [],
  getChild: (id: string) => (id === 'asha' ? ASHA : null),
  getDraft: (id: string) => (id === 'draft-asha' ? DRAFT : null),
  getDraftReview: () => null,
  getEntry: (id: string) => (id === 'letter-asha' ? LETTER : null),
  getActiveChild: () => ASHA,
  currentUserId: () => null,
  canTypeWordsFor: () => true,
  canChangeLetterWords: () => false,
  subscribeTo: () => () => undefined,
  listDeleted: () => [],
  listLeftBooks: () => [],
  deleteEntry: () => undefined,
  deleteLeftBookLetter: () => undefined,
  undeleteEntry: () => undefined,
  setEntryDate: () => undefined,
  setEntryInBook: () => undefined,
  setTypedWordsForWaitingEntry: () => undefined,
  getSetting: () => null,
  setSetting: () => undefined,
  listChildren: () => [ASHA],
  listHiddenChildren: () => [],
  listEntriesForChild: () => [],
  todayISO: () => '2026-12-01',
  beginDiscard: () => undefined,
  finishDiscard: () => undefined,
  noteDiscardFailure: () => undefined,
  holdDraft: () => true,
  keepReviewedWords: () => true,
  saveLetterFromDraft: () => undefined,
  saveVoiceOnlyFromDraft: () => undefined,
  setActiveChildId: () => undefined,
  setDraftChild: () => undefined,
  setDraftOccurred: () => undefined,
  setDraftReview: () => undefined,
}));
vi.mock('@/lib/transcription-queue', () => ({
  languageFor: () => 'en',
  requestWords: () => undefined,
  retryWords: () => undefined,
  sampleWordsFor: () => null,
  spokenFor: (l: string) => l,
  startSpeechDownload: () => undefined,
  waitingForLanguageNote: () => null,
}));
vi.mock('@/lib/transcription-queue/use-words', () => ({
  useWordsJob: () => ({ id: 'draft-asha', phase: 'done', outcome: 'no_speech' }),
  useSpeechDownload: () => ({ progress: null, hold: null }),
  useWordsTick: () => 0,
}));
vi.mock('@/lib/player', () => ({
  useLetterPlayer: () => ({ playing: false, position: 0, duration: 0, toggle: () => undefined, seek: () => undefined }),
}));

// Device-only or never drawn in this state.
vi.mock('@/lib/audio-mode', () => ({ setAudioMode: async () => undefined }));
vi.mock('@/lib/capture/keep-intent', () => ({ consumeKeep: () => null, peekKeep: () => null }));
vi.mock('@/lib/capture/recorder', () => ({ ensureAudioHash: async () => 'hash', finishingTake: () => false, isFinishing: () => false }));
vi.mock('@/lib/analytics/track', () => ({
  childIndexOf: () => 0,
  fromReminderWithin2h: () => false,
  promptKindOf: () => 'none',
  track: () => undefined,
  trackLetterSaved: () => undefined,
  trackMachineEditsRejected: () => undefined,
  wordCountOf: () => 0,
}));
vi.mock('@/lib/auth/session-provider', () => ({ useAuth: () => ({ canSync: false, client: null, state: { kind: 'signedOut' } }) }));
vi.mock('@/lib/billing', () => ({ afterLetterKept: async () => undefined }));
vi.mock('@/lib/billing/keep-step', () => ({ countAfterSave: async () => undefined, keepSheetFor: async () => null }));
vi.mock('@/lib/asks', () => ({
  askAfterSave: () => null,
  fireDelayedAsk: () => undefined,
  keepBookTrigger: () => null,
  requestReminderPrime: () => undefined,
  surfaceBusy: () => false,
}));
vi.mock('@/lib/photos/hooks', () => ({ commitPendingPhoto: async () => undefined, useLetterPhoto: () => null }));
vi.mock('@/components/photos/letter-photo', () => ({ LetterPhoto: () => null, LetterPicture: () => null }));
vi.mock('@/components/player/audio-player', () => ({ AudioPlayer: () => null }));
vi.mock('@/components/ui/provider', () => ({ UIProvider: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/ui/sheet', () => ({ Sheet: () => null }));
vi.mock('@/components/book/confirm-sheet', () => ({ ConfirmSheet: () => null }));
vi.mock('@/components/book/change-words', () => ({ ChangeRows: () => null, ChangeWordsSheet: () => null }));
vi.mock('@/components/book/reading-size-sheet', () => ({ ReadingSizeSheet: () => null }));
vi.mock('@/components/motion/excerpt-fade', () => ({ ExcerptFade: () => null }));
// The card-to-page carry is motion: the stand-in draws the opening (the dateline and the letter's note) and the page.
vi.mock('@/components/motion/card-transition', () => ({
  cardRects: { get: () => undefined, set: () => undefined },
  useCardToPageClose: () => () => undefined,
  PageOpening: () => null,
  CardToPage: ({ opening, children }: { opening: (f: null) => ReactNode; children: ReactNode }) => (
    <>
      {opening(null)}
      {children}
    </>
  ),
}));
vi.mock('@/components/photos/review-photo', () => ({ ReviewPhoto: () => null }));
// The letter's language rules (a native pack lookup): no words here, so no rule is read.
vi.mock('@/lib/language', () => ({ languageCleanOptions: () => ({}), rulesForLanguage: () => undefined }));
// The language download's size (a native model lookup): never shown for a letter with no words.
vi.mock('@/lib/models/speech-packs', () => ({ planFor: () => ({ bytes: 0 }) }));
vi.mock('@/lib/read-it-back', () => ({ clearReadItBack: () => undefined, isReadItBack: () => false }));
vi.mock('@/lib/models/speech-consent', () => ({ speechAskFor: () => null, speechDownloadChoice: () => null }));
vi.mock('@/lib/capture/sign-as-other', () => ({ useFromName: () => ({ shown: (s: string) => s }) }));
vi.mock('@/lib/motion', () => ({
  STANDARD_EASING: 'standard',
  curve: () => 'standard',
  layoutSpring: () => undefined,
  useReducedMotion: () => false,
  useMotion: () => {
    const chain: any = new Proxy(() => chain, { get: () => chain });
    return { reduced: false, enter: () => chain, layout: () => chain };
  },
}));
vi.mock('@/components/ui/lamp', () => ({ useUnlitRoom: () => undefined }));
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ show: () => undefined }) }));
vi.mock('@/components/ui/line-art', () => ({ LineArt: () => null }));
vi.mock('@/components/motion/breathe', () => ({ Breathe: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/capture/review-scrub', () => ({ ReviewScrub: () => null }));
vi.mock('@/components/capture/letter-sheet', () => ({ LetterSheet: () => null }));
vi.mock('@/components/capture/saved-moment', () => ({ SavedMoment: () => null }));
vi.mock('@/components/capture/transcript', () => ({ Transcript: () => null }));
vi.mock('@/components/capture/review-day-line', () => ({ ReviewDayLine: () => null }));
vi.mock('@/components/book/date-sheet', () => ({ DateSheet: () => null }));
vi.mock('@/components/child/plus-gate', () => ({ PlusGate: () => null }));
vi.mock('@/components/child/whose-book-sheet', () => ({ WhoseBookSheet: () => null }));

import Review from '@/app/review';
import LetterScreen from '@/app/letter/[id]';

const AX5 = FONT_SCALE.ax5; // the on-device accessibility-5 scale (RN 0.86), as the a11y hooks read it
const NO_LINE_LIMIT = /r-textOverflow|r-whiteSpace|r-WebkitLineClamp|line-clamp|-webkit-box/;
const KEEP = copy.review.voiceOnlyButton;
const WRITE = wordsCopy.waiting.writeButton;
/** Text as react-dom/server writes it into markup. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;');

type Found = { label: string; testID: string | null; disabled: boolean; hidden: boolean };
/** Every button in a piece of markup, in reading order, with its name, its testID and whether it is disabled or hidden. */
function buttons(html: string): Found[] {
  return [...html.matchAll(/<[a-z]+ [^>]*role="button"[^>]*>/g)].map(([tag]) => ({
    label: /aria-label="([^"]*)"/.exec(tag)?.[1] ?? '',
    testID: /data-testid="([^"]*)"/.exec(tag)?.[1] ?? null,
    disabled: /aria-disabled="true"|\sdisabled[=\s>]/.test(tag),
    hidden: /aria-hidden="true"/.test(tag),
  }));
}

/** The whole <div> element whose opening tag carries `marker`, with everything inside it. */
function divWith(html: string, marker: string): string {
  const at = html.indexOf(marker);
  expect(at, `${marker} is on screen`).toBeGreaterThan(-1);
  const start = html.lastIndexOf('<div', at);
  let depth = 0;
  for (const m of html.slice(start).matchAll(/<div[\s>]|<\/div>/g)) {
    depth += m[0] === '</div>' ? -1 : 1;
    if (depth === 0) return html.slice(start, start + m.index + m[0].length);
  }
  throw new Error(`${marker}: the element never closes`);
}

beforeEach(() => {
  harness.announced.length = 0;
});

describe.each([
  ['default size', FONT_SCALE.large],
  ['AX5', AX5],
])('[BL-1490] [BL-269] [%s] the no-words card on the mounted Review (WordsStatus)', (_name, scale) => {
  beforeEach(() => {
    harness.fontScale = scale;
  });

  it('shows the title as a heading and the body, each whole, and the title never says nobody spoke (D-084)', () => {
    const html = renderMarkup(<Review />);
    expect(html).toMatch(new RegExp(`role="heading"[^>]*>${esc(wordsCopy.noSpeech.title)}<`));
    expect(html).toContain(`>${esc(wordsCopy.noSpeech.body)}<`);
    expect(wordsCopy.noSpeech.title).not.toMatch(/nobody|no one|silen|did not speak|didn.t speak|no talking/i);
  });

  it('both actions are buttons on the card: Keep the recording (primary) then the quiet Write the words, each named, whole, enabled and not hidden', () => {
    const html = renderMarkup(<Review />);
    // The card is the last block on Review in this state (no footer, no save line), so it runs from its title to the end.
    const card = html.slice(html.indexOf(`>${esc(wordsCopy.noSpeech.title)}<`));
    expect(buttons(card)).toEqual([
      { label: esc(KEEP), testID: 'review.keepVoice', disabled: false, hidden: false },
      { label: esc(WRITE), testID: 'review.write', disabled: false, hidden: false },
    ]);
    // Each name is drawn as its own whole text node, not only as a label VoiceOver reads.
    expect(card).toContain(`>${esc(KEEP)}<`);
    expect(card).toContain(`>${esc(WRITE)}<`);
    expect(card).not.toMatch(NO_LINE_LIMIT);
    expect(card).not.toContain('aria-hidden="true"');
  });

  it('offers nothing else on the screen: Hear it and Close in the header, the two actions, and no Try again or Record again', () => {
    const html = renderMarkup(<Review />);
    expect(buttons(html).map((b) => b.testID ?? b.label)).toEqual([copy.review.playButton, copy.common.closeButton, 'review.keepVoice', 'review.write']);
    expect(html).not.toContain('data-testid="review.retry"');
    expect(html).not.toContain('data-testid="review.recordAgain"');
  });
});

/**
 * The matching card on the letter page (app/letter/[id].tsx WaitingCard, kind `noWords` from words-card.logic.ts): the
 * letter's note says there are no words and the recording is kept, and the card under it has one action, Write the
 * words. There is no Keep there (the letter is kept already) and no Try again or Get words ready (words-card.logic.ts).
 */
describe.each([
  ['default size', FONT_SCALE.large],
  ['AX5', AX5],
])('[BL-1490] [BL-269] [%s] the no-words card on the mounted letter page', (_name, scale) => {
  beforeEach(() => {
    harness.fontScale = scale;
  });

  it("shows the letter's note whole, and it never says nobody spoke (D-084)", () => {
    const html = renderMarkup(<LetterScreen />);
    expect(html).toContain(`>${esc(bookCopy.nobodySpoke)}<`);
    expect(bookCopy.nobodySpoke).not.toMatch(/nobody|no one|silen|did not speak|didn.t speak|no talking/i);
  });

  it('the card offers Write the words as a named, whole, enabled button, and nothing to try again or fetch', () => {
    const card = divWith(renderMarkup(<LetterScreen />), 'data-testid="letter.waiting"');
    expect(buttons(card)).toEqual([{ label: esc(WRITE), testID: 'letter.write', disabled: false, hidden: false }]);
    expect(card).toContain(`>${esc(WRITE)}<`);
    expect(card).not.toMatch(NO_LINE_LIMIT);
    expect(card).not.toContain('aria-hidden="true"');
    expect(card).not.toContain('data-testid="letter.retry"');
    expect(card).not.toContain('data-testid="letter.getReady"');
  });
});
