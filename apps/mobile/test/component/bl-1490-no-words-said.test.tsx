/**
 * BL-1490 (cites BL-269 and BL-399; PER4-018; D-086): the no-words card's title is said once on arrival. iOS VoiceOver
 * does not read a live region, so Review's WordsStatus says the card's title itself (useWordsSaid) once Review has
 * dissolved in, and the card's InlineState passes `callerSpeaks` so it says nothing of its own.
 *
 * The real Review route (app/review.tsx) is mounted on the small stand-in for React's hooks (test/helpers/mini-react.ts),
 * because static markup runs no effects: Review is called as a function, and every function component in the tree it
 * returns is called in place (Review's own WordsStatus, the real InlineState below it), so their hooks and effects run
 * with React's rules for them. The words queue's job is done with `no_speech`, so the card is the no-words card.
 *
 * What this proves: nothing is said before Review has dissolved in; then the title, "No words in this one", is said
 * once, and only the title (never the letter's words, never the body); later renders of the same card say nothing
 * more. What it does NOT prove: whether VoiceOver speaks it on a phone, or over what; that is a device check, and
 * docs/qa/DEVICE_TEST_PLAN.md has no step for this card yet (a follow-up row).
 *
 * Stood in: React (the hooks stand-in), React Native and the drawing parts (plain names, never called), the route's
 * params, the store (one draft for Asha), the words queue, the player, and the parts of Review that need a phone.
 * The card's words, its speech and InlineState are the app's own. Fictional family "Asha" only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { harness } from './harness';

vi.mock('react', async () => (await import('../helpers/mini-react')).reactStandIn);
vi.mock('react-native', () => ({
  Alert: { alert: () => undefined },
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  View: 'View',
}));
vi.mock('react-native-reanimated', () => {
  const chain: any = new Proxy(() => chain, { get: () => chain });
  return { default: { View: 'Animated.View', Text: 'Animated.Text' }, FadeIn: chain, FadeOut: chain, ReduceMotion: { Never: 'never', System: 'system' } };
});
vi.mock('expo-router', () => ({
  router: { back: () => undefined, replace: () => undefined, push: () => undefined, canGoBack: () => true, dismissTo: () => undefined },
  useLocalSearchParams: () => ({ draftId: 'draft-asha' }),
  useIsFocused: () => true,
}));
vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('phosphor-react-native/src/icons/CaretDown', () => ({ CaretDownIcon: 'CaretDownIcon' }));
vi.mock('phosphor-react-native/src/icons/CaretRight', () => ({ CaretRightIcon: 'CaretRightIcon' }));
vi.mock('phosphor-react-native/src/icons/Check', () => ({ CheckIcon: 'CheckIcon' }));
vi.mock('phosphor-react-native/src/icons/Pause', () => ({ PauseIcon: 'PauseIcon' }));
vi.mock('phosphor-react-native/src/icons/Play', () => ({ PlayIcon: 'PlayIcon' }));

// The harness's a11y stand-in (setup.tsx): announce() is what the test counts. Plus the screen-reader hook Review reads.
vi.mock('@/lib/a11y', () => ({
  announce: (m: string) => void harness.announced.push(m),
  useTheme: () => ({ c: { accent: '#000', accentSoft: '#eee', textMuted: '#666' }, scheme: 'light', highContrast: false, reduceTransparency: false }),
  useFontScale: () => harness.fontScale,
  useIsLargeText: () => false,
  useIsAccessibilitySize: () => false,
  useFocusOnMount: () => undefined,
  useScreenReader: () => true,
}));

// The drawing parts are plain names here: the tree is walked, not drawn, and none of them speaks.
vi.mock('@/components/ui/button', () => ({ Button: 'Button', ButtonRow: 'ButtonRow' }));
vi.mock('@/components/ui/card', () => ({ Card: 'Card' }));
vi.mock('@/components/ui/text', () => ({ Text: 'Text' }));
vi.mock('@/components/ui/text-field', () => ({ TextField: 'TextField' }));
vi.mock('@/components/ui/safe-area-view', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('@/components/ui/screen-header', () => ({ ModalHeader: 'ModalHeader' }));
vi.mock('@/components/ui/line-art', () => ({ LineArt: 'LineArt' }));
vi.mock('@/components/ui/pinned-action', () => ({ PinnedActionLayout: 'PinnedActionLayout' }));
vi.mock('@/components/motion/breathe', () => ({ Breathe: 'Breathe' }));
vi.mock('@/components/ui/lamp', () => ({ useUnlitRoom: () => undefined }));
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ show: () => undefined }) }));
vi.mock('@/components/capture/review-scrub', () => ({ ReviewScrub: 'ReviewScrub' }));
vi.mock('@/components/capture/early-stop-line', () => ({ EarlyStopLine: 'EarlyStopLine' }));
vi.mock('@/components/capture/letter-sheet', () => ({ LetterSheet: 'LetterSheet' }));
vi.mock('@/components/capture/saved-moment', () => ({ SavedMoment: 'SavedMoment' }));
vi.mock('@/components/capture/transcript', () => ({ Transcript: 'Transcript' }));
vi.mock('@/components/capture/review-day-line', () => ({ ReviewDayLine: 'ReviewDayLine' }));
vi.mock('@/components/book/date-sheet', () => ({ DateSheet: 'DateSheet' }));
vi.mock('@/components/child/plus-gate', () => ({ PlusGate: 'PlusGate' }));
vi.mock('@/components/child/whose-book-sheet', () => ({ WhoseBookSheet: 'WhoseBookSheet' }));
vi.mock('@/components/photos/review-photo', () => ({ ReviewPhoto: 'ReviewPhoto' }));

// The data Review reads: one draft for Asha whose words came back empty.
const ASHA = { id: 'asha', name: 'Asha', birthday: '2025-08-01', dueDate: null, signsAs: 'Mama', remindersOn: true, quiet: false };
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
vi.mock('@/lib/store', () => ({
  currentUserId: () => null,
  dictionaryFor: () => [],
  getChild: (id: string) => (id === 'asha' ? ASHA : null),
  getDraft: (id: string) => (id === 'draft-asha' ? DRAFT : null),
  getDraftReview: () => null,
  getEntry: () => null,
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
}));
vi.mock('@/lib/transcription-queue/use-words', () => ({
  useWordsJob: () => ({ id: 'draft-asha', phase: 'done', outcome: 'no_speech' }),
  useSpeechDownload: () => ({ progress: null, hold: null }),
  useWordsTick: () => 0,
}));
vi.mock('@/lib/player', () => ({
  useLetterPlayer: () => ({ playing: false, position: 0, duration: 0, toggle: () => undefined, seek: () => undefined }),
}));

// Device-only, or never reached in this state.
vi.mock('@/lib/language', () => ({ languageCleanOptions: () => ({}), rulesForLanguage: () => undefined }));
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
vi.mock('@/lib/photos/hooks', () => ({ commitPendingPhoto: async () => undefined }));
vi.mock('@/lib/read-it-back', () => ({ clearReadItBack: () => undefined }));
vi.mock('@/lib/models/speech-consent', () => ({ speechAskFor: () => null, speechDownloadChoice: () => null }));
vi.mock('@/lib/capture/sign-as-other', () => ({ useFromName: () => ({ shown: (s: string) => s }) }));
vi.mock('@/lib/motion', () => ({
  STANDARD_EASING: 'standard',
  useMotion: () => {
    const chain: any = new Proxy(() => chain, { get: () => chain });
    return { reduced: false, enter: () => chain, layout: () => chain };
  },
}));

import { tokens } from '@scribe/design-tokens';
import { wordsCopy } from '@scribe/content';
import Review from '@/app/review';
import { renderHook, type HookRun } from '../helpers/mini-react';

/** Call every function component in the tree in place, so the hooks of Review and of every block below it run. */
function mount(node: unknown): void {
  if (Array.isArray(node)) return node.forEach(mount);
  if (!node || typeof node !== 'object' || !('type' in node)) return;
  const el = node as { type: unknown; props: { children?: unknown } };
  if (typeof el.type === 'function') mount((el.type as (p: unknown) => unknown)(el.props));
  else mount(el.props?.children);
}

let run: HookRun<void> | null = null;
beforeEach(() => {
  harness.announced.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  run?.unmount();
  run = null;
  vi.useRealTimers();
});

describe('[BL-1490] [BL-269] [PER4-018] the no-words card on the mounted Review says its title once on arrival', () => {
  it('says nothing before Review has dissolved in, then the title once, and nothing else', () => {
    run = renderHook(() => mount(Review()));
    expect(harness.announced).toEqual([]);
    vi.advanceTimersByTime(tokens.motion.route.dissolveMs - 1);
    expect(harness.announced).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(harness.announced).toEqual([wordsCopy.noSpeech.title]);
    // Only the title: never the body, and never a line that says nobody spoke (D-084).
    expect(harness.announced.join('\n')).not.toContain(wordsCopy.noSpeech.body);
  });

  it('later renders of the same card say nothing more', () => {
    run = renderHook(() => mount(Review()));
    vi.advanceTimersByTime(tokens.motion.route.dissolveMs);
    run.rerender();
    run.rerender();
    vi.advanceTimersByTime(60_000);
    expect(harness.announced).toEqual([wordsCopy.noSpeech.title]);
  });
});
