/**
 * Review (DESIGN_LANGUAGE 12, COMPONENTS 2.19, MOTION 5d and 5e).
 *
 * Shows what was said with every machine edit marked: removed words struck
 * through, changed words dotted. Each fix explains itself in plain words and
 * can be put back (withoutEdit). One control, "With small fixes | Exactly as
 * said", is both the view and the choice for this letter until it is saved;
 * choosing Exactly as said keeps the fixes in state, so it is reversible
 * (D-086, review-view.logic.ts). The person's own choices (fixes put back,
 * the view, their words from Change words) are written to the draft as they
 * happen and come back when Review reopens, so a kill before Keep loses none
 * of them (SR-C-06, CR-39; lib/capture/review-persist.logic.ts). The raw
 * transcript is set once on the draft and never changed. Saving writes the
 * entry locally first, then the success haptic, then the saved moment, which
 * lands on the Book (components/capture/saved-moment.tsx, EXPERIENCE_PASS S21).
 *
 * Save is one transaction (DATA-REQ-048): the audio is hashed first, then
 * the letter is inserted and the draft removed together. When words are not
 * available (no transcriber, model not ready, failure) the parent can keep
 * the recording as a letter waiting for its words (TDD 03 FM-9). Sample
 * words (development builds) are never saved as a transcript.
 *
 * The Keep gate (D-082, D-083): the first 2 letters are free, then keeping another needs
 * Plus. It runs here, at the Keep buttons (spoken or typed), after the recording is hashed
 * and BEFORE anything is saved. M17 (D-103): it asks only when the letter's words are on
 * screen; a voice kept without words never counts and never opens the sheet. When Plus is needed, the
 * sheet opens and nothing is written: the draft stays exactly where it is, so a closed
 * sheet, a kill or no network never loses a letter. After Plus starts, this same Review
 * shows again and the person taps Keep themselves.
 *
 * A letter whose words arrived later (F14 6.1 :129, 6.2 B2): the letter page never counts its words and never
 * shows a Plus sheet; it opens Review with the letter's `entryId` instead. The letter is already saved, so Review
 * shows its words exactly as stored (no fix, no Change words), and the same Keep step decides: keepNeedsPlus, then
 * keepReviewedWords counts it and puts it where the person chose, then countAfterSave (later-words.logic.ts).
 *
 * Words come from the transcription queue (src/lib/transcription-queue),
 * never from a transcriber called here, so reopening Review never starts a
 * second job (TDD 03 FM-18). Progress is honest: "Part 2 of 5" from the
 * queue, or the language download's own percentage. While the author's
 * language is still downloading, the voice can be kept now and its words
 * follow when the phone is ready (ADR 0015).
 */
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { CaretDownIcon } from 'phosphor-react-native/src/icons/CaretDown';
import { CaretRightIcon } from 'phosphor-react-native/src/icons/CaretRight';
import { CheckIcon } from 'phosphor-react-native/src/icons/Check';
import { PauseIcon } from 'phosphor-react-native/src/icons/Pause';
import { PlayIcon } from 'phosphor-react-native/src/icons/Play';
import { WarningCircleIcon } from 'phosphor-react-native/src/icons/WarningCircle';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { File } from 'expo-file-system';
import { Alert, AppState, BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
import {
  ENGINE_VERSION,
  describeEdit,
  finalText as languageFinalText,
  segments as toSegments,
  toNFC,
  withoutEdit,
  type Edit,
  type EditKind,
  type EditLevel,
  type RejectedEdit,
} from '@scribe/core';
import { tokens } from '@scribe/design-tokens';
import { deleteIfPresent, letItGo } from '@/lib/capture/let-it-go.logic';
import { ReviewScrub } from '@/components/capture/review-scrub';
import { EarlyStopLine } from '@/components/capture/early-stop-line';
import { laterWordsDraft } from '@/components/capture/later-words.logic';
import { settleDraft, settleForKeep } from '@/components/capture/review-settle.logic';
import { LetterSheet } from '@/components/capture/letter-sheet';
import { SavedMoment } from '@/components/capture/saved-moment';
import { Transcript } from '@/components/capture/transcript';
import { useWordsSaid } from '@/components/capture/use-words-said';
import { monthFor } from '@/components/book/chapters';
import { entryDateline, entryDatelineA11y } from '@/components/book/date-change.logic';
import { DateSheet } from '@/components/book/date-sheet';
import { reviewAboutDay } from '@/components/capture/about-day.logic';
import { ReviewDayLine } from '@/components/capture/review-day-line';
import {
  DEFAULT_VIEW_SETTING,
  arrivalParams,
  countLine,
  letterHeader,
  primaryDestination,
  putBackNoteShows,
  putBackSpeech,
  reviewHasOwnChanges,
  reviewHeading,
  savePrimaryLabel,
  savedMoment,
  signInAfterLandingMs,
  typedFinalText,
  fixesInForce,
  rowShows,
  setAsideAtSave,
  showViewControl,
  viewFromSetting,
  type ReviewView,
} from '@/components/capture/review-view.logic';
import { clockOf } from '@/components/tonight/draft-card.logic';
import {
  isShortTake,
  lengthA11y,
  progressClock,
  recordingKept,
  stopLine,
  takeFile,
  waitingHints,
  wordsActionLabel,
  wordsCard,
  type WordsAction,
  type WordsCard,
} from '@/components/capture/words-state.logic';
import { isOwnEntry } from '@/components/child/child-store';
import { useFromName } from '@/lib/capture/sign-as-other';
import { PlusGate } from '@/components/child/plus-gate';
import { holdOnce, holdWithoutSheet, storedWords } from '@/components/child/plus-gate.logic';
import { WhoseBookSheet } from '@/components/child/whose-book-sheet';
import { Button, ButtonRow } from '@/components/ui/button';
import { useUnlitRoom } from '@/components/ui/lamp';
import { TextField } from '@/components/ui/text-field';
import { SafeAreaView } from '@/components/ui/safe-area-view';
import { ModalHeader } from '@/components/ui/screen-header';
import { InlineState, StateScreen } from '@/components/ui/state-screen';
import { Text } from '@/components/ui/text';
import { useToast } from '@/components/ui/toast';
import { billingCopy } from '@scribe/content';
import { childIndexOf, fromReminderWithin2h, promptKindOf, track, trackLetterSaved, trackMachineEditsRejected, wordCountOf } from '@/lib/analytics/track';
import { setAudioMode } from '@/lib/audio-mode';
import { consumeKeep, peekKeep } from '@/lib/capture/keep-intent';
import { TYPED_WRITE_DEBOUNCE_MS, mountReview, restoreApplied, reviewWriter, withoutPutBack, wordsBase } from '@/lib/capture/review-persist.logic';
import { ensureAudioHash, finishingTake, isFinishing } from '@/lib/capture/recorder';
import { brand } from '@scribe/brand';
import { copy, fill, pendingCopy, plural } from '@/lib/copy';
import { useLetterPlayer } from '@/lib/player';
import { devShortcutsAllowed } from '@/lib/build-env';
import { haptic } from '@/lib/haptics';
import { ReviewPhoto } from '@/components/photos/review-photo';
import { commitPendingPhoto } from '@/lib/photos/hooks';
import { languageCleanOptions, rulesForLanguage } from '@/lib/language';
import { clearReadItBack } from '@/lib/read-it-back';
import { askAfterSave, fireDelayedAsk, keepBookTrigger, requestReminderPrime, surfaceBusy, type NextAsk } from '@/lib/asks';
import { useAuth } from '@/lib/auth/session-provider';
import { afterLetterKept, type KeepGate } from '@/lib/billing';
import { countAfterSave, keepSheetFor } from '@/lib/billing/keep-step';
import { useMotion } from '@/lib/motion';
import {
  dictionaryFor,
  getChild,
  getDraft,
  getDraftReview,
  getEntry,
  getSetting,
  beginDiscard,
  finishDiscard,
  noteDiscardFailure,
  holdDraft,
  keepReviewedWords,
  listChildren,
  listEntriesForChild,
  listHiddenChildren,
  saveLetterFromDraft,
  saveVoiceOnlyFromDraft,
  setActiveChildId,
  setDraftChild,
  setDraftOccurred,
  setDraftReview,
  setSetting,
  todayISO,
  type Draft,
  type OccurredPrecision,
} from '@/lib/store';
import { languageFor, requestWords, retryWords, sampleWordsFor, spokenFor, startSpeechDownload } from '@/lib/transcription-queue';
import { showReviewAsk } from '@/lib/models/speech-consent.logic';
import { speechAskFor, speechDownloadChoice } from '@/lib/models/speech-consent';
import { formatBytes } from '@/lib/packs/copy';
import { cleanSpoken, spokenEditLevel } from '@/lib/transcription-queue/clean';
import { useSpeechDownload, useWordsJob } from '@/lib/transcription-queue/use-words';
import { announce, useIsAccessibilitySize, useScreenReader, useTheme } from '@/lib/a11y';
import { footerPlacement } from '@/lib/review-layout.logic';
import { reviewRescue, rescueStore } from '@/lib/rescue';
import { countRowText, foldApplies, foldedControlsShow, foldHint, foldIsOpen, foldToggledTo, keepLine, keepLinesShow, markCardTiming, type KeepLineKind } from '@/lib/review-fold.logic';

/** Labels per edit; `script` is a punctuation edit that only wrote characters in the author's script (core describeEdit). */
const EDIT_COPY: Record<EditKind, keyof typeof copy.review.edits> = {
  filler: 'filler',
  false_start: 'falseStart',
  repeat: 'repeat',
  stt_fix: 'misheardName',
  punctuation: 'punctuation',
  agreement: 'grammarSlip',
  paragraph: 'paragraph',
  script: 'script',
};

/**
 * Keep a letter whose words arrived later, after the gate allowed it: the review mark, the count and the place the
 * person chose, in one transaction (store keepReviewedWords). Then the letter page's card goes. Throws when the
 * letter no longer has words waiting (deleted, or kept on another screen) or sits in a left book (BL-1959: the store
 * refuses the write), so Review says the save did not work. Both read as `later_words_not_waiting`.
 */
function keepLaterLetter(id: string, inBook: boolean): void {
  if (!keepReviewedWords(id, inBook)) throw new Error('later_words_not_waiting');
  clearReadItBack(id);
}

/** The local calendar day a draft was said (its `createdAt`): the about-day until the parent picks another (NS-15). */
function saidOnOf(draft: Pick<Draft, 'createdAt'>): string {
  return draft.createdAt ? todayISO(new Date(draft.createdAt)) : todayISO();
}

/** Any letter on this phone yet, in any book (hidden books count). */
function hasAnyLetter(): boolean {
  return [...listChildren(), ...listHiddenChildren()].some((c) => listEntriesForChild(c.id).length > 0);
}

/**
 * transcribing: words for this recording are on their way (queued, being written down, waiting for the
 * language download, failed or nobody spoke: WordsStatus shows which). waiting: the take is unrecoverable, either
 * empty (no bytes) or with sound the phone could not open (words-state.logic `takeFile`).
 */
type Phase = 'transcribing' | 'ready' | 'waiting' | 'saved';

export default function Review() {
  const c = useTheme().c;
  const inlineFooter = footerPlacement(useIsAccessibilitySize()) === 'inline';
  const r = copy.review;
  const motion = useMotion();
  // A room with no lamp (5.2): the light underneath leaves while Review is up and returns after (5.8 rows 4 and 4a).
  useUnlitRoom();
  const { draftId, entryId, stopped } = useLocalSearchParams<{ draftId?: string; entryId?: string; stopped?: string }>();
  // A letter whose words arrived later, opened from the letter page (see the header); null for every draft.
  const [later] = useState<Draft | null>(() => (!draftId && entryId ? laterWordsDraft(getEntry(entryId), isOwnEntry) : null));
  const [draft, setDraft] = useState<Draft | null>(() => (draftId ? getDraft(draftId) : later));
  const [childId, setChildId] = useState(draft?.childId ?? '');
  // NS-16 (BL-980): the From name, settable only on a draft before Keep; a kept letter shows its stored one.
  const from = useFromName({ draftId: later ? null : (draftId ?? null), keptEntryId: later ? (entryId ?? null) : null });
  const child = childId ? getChild(childId) : null;

  const typed = draft?.typedText != null && draft.typedText.trim().length > 0;
  const spoken = !!draft?.audioUri;
  const captureMode = typed && spoken ? 'mixed' : typed ? 'typed' : 'spoken';

  const [phase, setPhase] = useState<Phase>(
    typed || draft?.rawTranscript ? 'ready' : draft?.state === 'unrecoverable' ? 'waiting' : 'transcribing',
  );
  const language = draft ? languageFor(draft.id) : 'en';
  const job = useWordsJob(phase === 'transcribing' ? draft?.id : null);
  const download = useSpeechDownload(phase === 'transcribing' && job?.phase === 'waiting_for_pack' ? language : null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [letGoPending, setLetGoPending] = useState(false);
  const letGoTold = useRef<string | null>(null);
  // Set when the Keep step needs Plus: the letter is held, not saved (see the header).
  const [gate, setGate] = useState<KeepGate | null>(null);
  const toast = useToast();
  // The calm line on the saved card after the second free letter (once: the count passes it once).
  const [secondFree, setSecondFree] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [voiceOnly, setVoiceOnly] = useState(false);
  const [keptForWords, setKeptForWords] = useState(false);
  const [raw, setRaw] = useState<string>(typed ? draft!.typedText! : (draft?.rawTranscript ?? ''));
  // The person's choices from an earlier visit (a kill, or Close and reopen), on these same words only (SR-C-06).
  // A letter whose words arrived later has no draft row, so nothing is stored or restored for it.
  const [mounted] = useState(() =>
    mountReview({
      saved: draftId && !later ? getDraftReview(draftId) : null,
      words: raw,
      defaultView: typed ? 'fixes' : viewFromSetting(getSetting(DEFAULT_VIEW_SETTING)),
    }),
  );
  const [isSample, setIsSample] = useState(false);
  const [level] = useState<EditLevel>(typed ? 'verbatim' : spokenEditLevel(language));
  const [applied, setApplied] = useState<Edit[]>([]);
  const [openEdit, setOpenEdit] = useState<number | null>(null);
  const [restored, setRestored] = useState<{ edit: Edit; index: number } | null>(null);
  const [wash, setWash] = useState(false);
  // How this letter reads: with the small fixes, or exactly as said. Starts from the Settings default (Word for word switch).
  // The view the person chose on an earlier visit (SR-C-06), else the Settings default (Word for word switch).
  const [view, setView] = useState<ReviewView>(mounted.view);
  // The view Review opened with: choosing the other one is a change of the person's, kept on the draft until Keep (S1).
  const [openedView] = useState(view);
  // How many fixes the machine proposed for this letter (the view control and the zero wordings read it).
  const [proposed, setProposed] = useState(0);
  const [editing, setEditing] = useState(false);
  // Words, put-backs or the view on screen could not be written to the draft (BL-377, BL-2374, BL-2375, BL-2381): shown
  // as soon as a write fails, and when Close, Android's back or Keep finds them still not written and Review stays.
  const [notSaved, setNotSaved] = useState(false);
  const [userText, setUserText] = useState<string | null>(mounted.userText);
  const [wordsArrived, setWordsArrived] = useState(false);
  const [savedTo, setSavedTo] = useState<'book' | 'private' | null>(null);
  const [firstNote, setFirstNote] = useState(() => !typed && getSetting('review.firstNoteSeen') !== '1');
  // The view control, the fix rows and "Change words" fold behind the count row (spec 14, QD-01). `foldToggled` is what the
  // parent chose on this Review and nothing else: it is never stored, so the next Review opens folded (QD-10).
  const [foldToggled, setFoldToggled] = useState<boolean | null>(null);
  // With a screen reader on the rows are the path to every mark, so Review opens unfolded (QD-11; P4 critics' pass S3).
  const screenReader = useScreenReader();
  // Did Write's "Add to the book" or "Keep private" send this typed letter here a moment ago? (S20) Looked at without
  // spending it, so the first frame already holds the sheet still; spent once, in the effect below.
  // While that one Keep runs, the sheet holds still; once the Plus sheet opens or the save does not work, this is the
  // ordinary Review for the letter (the person taps Keep themselves after Plus starts, as everywhere else). No Close
  // while it runs, by design: a typed letter has no recording to hash, and the gate reads this phone's own ledger.
  const [keeping, setKeeping] = useState(() => typed && peekKeep(draftId) !== null);

  const dictionary = useMemo(
    () => (child ? dictionaryFor({ childName: child.name, childBirthday: child.birthday, signsAs: child.signsAs }) : []),
    [child?.name, child?.signsAs], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // The recording's language with the author's script (Chinese) and its installed text-rules pack (ADR 0014).
  const letterLanguage = useMemo(() => spokenFor(language), [language]);
  const rules = useMemo(() => rulesForLanguage(letterLanguage), [letterLanguage]);
  const labelOf = (e: Edit) => r.edits[EDIT_COPY[describeEdit(e, rules)]];

  // Clean once per raw transcript, in the recording's language: the engine proposes, the verifier decides.
  // What the verifier refused is counted once at save (machine_edit_rejected: type, source, reason only).
  const rejected = useRef<RejectedEdit[]>([]);
  const reverted = useRef(0);
  // The fixes the person put back, as the engine proposed them; stored on the draft (SR-C-06).
  const putBacks = useRef<Edit[]>(mounted.putBack);
  useEffect(() => {
    if (!raw || typed) return;
    const result = cleanSpoken(raw, dictionary, language, undefined, languageCleanOptions(letterLanguage));
    rejected.current = result.rejected;
    // Only leaves out what the person put back: every fix shown is one the verifier just accepted (constitution).
    const kept = restoreApplied(result.applied, putBacks.current);
    putBacks.current = kept.putBack;
    reverted.current = kept.putBack.length;
    setApplied(kept.applied);
    setProposed(result.applied.length);
  }, [raw, typed, dictionary, language, letterLanguage]);

  // Writes the person's choices to the draft as they happen (SR-C-06): put-backs and the view at once, typed words
  // at most 300 ms after the first change, however long the editing goes on (F04-REQ-011, F06-REQ-036), and at once
  // when the app leaves the foreground, at Done and at Close.
  // Sample words (development builds) are never saved, so nothing is stored for them either.
  // A write that threw keeps what it carried (words, put-backs, the view) waiting for the next change, Done or Close
  // (BL-377, BL-2374). The last two arguments run only around such a throw, never in ordinary saving: the first throw
  // shows "Not saved yet" at once (BL-2381), as Write shows its line when a write does not go through, so a change taken
  // back that could not be written never leaves Close's hint saying saved; once a later write leaves nothing waiting,
  // the line goes, as Write's goes at its next good save.
  const persist = useRef({ base: wordsBase(raw), on: !!draftId && !later && !isSample });
  persist.current = { base: wordsBase(raw), on: !!draftId && !later && !isSample };
  // "Not saved yet" is said to VoiceOver once for each thing that brings it (Android's live region reads the line): a
  // write that failed, or a Close, Android back or Keep that it holds. A hold whose own write is the one that failed is
  // one thing, said once. Keep's write before the save says nothing (`keepWriting`): a kept letter takes its words
  // from the screen, and a hold or a save that did not work says its own line.
  // Once Review has gone (`gone`), a write that fails in its last flush has no screen to show the line on and no one
  // on Review to say it to, so nothing is shown or said; the words stay waiting as before.
  const notSavedSaid = useRef(false);
  const keepWriting = useRef(false);
  const gone = useRef(false);
  const showNotSaved = useCallback(() => {
    if (gone.current) return;
    setNotSaved(true);
    if (notSavedSaid.current || keepWriting.current) return;
    notSavedSaid.current = true;
    announce(copy.write.notSaved);
  }, []);
  // BL-2377: what a write could not keep also goes to the rescue file, synchronously, until nothing waits.
  const [rescue] = useState(() => (draftId && !later ? reviewRescue(rescueStore, { id: draftId, childId: draft?.childId ?? '', base: () => persist.current.base }) : null));
  const [writer] = useState(() =>
    reviewWriter((patch) => {
      if (draftId && persist.current.on) setDraftReview(draftId, persist.current.base, patch);
    }, TYPED_WRITE_DEBOUNCE_MS, undefined, () => setNotSaved(false), () => {
      notSavedSaid.current = false;
      showNotSaved();
    }, rescue),
  );
  // While Review is open the launch apply leaves this draft's rescue file alone.
  useEffect(() => (draftId && !later ? rescueStore.holdOpen(() => draftId) : undefined), [draftId, later]);
  useEffect(() => {
    gone.current = false;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') writer.flush();
    });
    return () => {
      sub.remove();
      gone.current = true;
      writer.flush();
    };
  }, [writer]);
  // Every change of the person's words goes to the draft within 300 ms; the words restored on mount are already there.
  const lastWords = useRef(userText);
  useEffect(() => {
    if (userText === lastWords.current) return;
    lastWords.current = userText;
    writer.text(userText);
  }, [userText, writer]);
  // Done writes the words at once. Once they are on the draft, a "Not saved yet" from an earlier Close goes.
  useEffect(() => {
    if (!editing && writer.flush()) setNotSaved(false);
  }, [editing, writer]);
  // Close (and Android's back, which is Close) writes the person's words, put-backs and view first and leaves only once
  // nothing waits. What could not be written keeps Review open and "Not saved yet" says so, as on Write (BL-377,
  // BL-2374): a lost put-back would bring the machine's fix back over the person's choice on reopen. The next Close,
  // Done or change writes it again. Every change is on the draft within 300 ms, so in every other case Close just leaves.
  // Held (true) when what is on screen is still not on the draft after writing it now.
  const holdUnsaved = useCallback(() => {
    notSavedSaid.current = false;
    if (writer.flush()) return false;
    showNotSaved();
    return true;
  }, [writer, showNotSaved]);
  const close = () => {
    if (!holdUnsaved()) router.back();
  };
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      // Only what could not be written (words, put-backs, the view) holds Review: otherwise the stack's own back runs as before.
      const sub = BackHandler.addEventListener('hardwareBackPress', holdUnsaved);
      return () => sub.remove();
    }, [holdUnsaved]),
  );

  // Ask the queue for words (idempotent: a reopened Review joins the same job).
  useEffect(() => {
    // A slow save on Listen opens Review while the take is still being kept (state 'recording', no length or hash):
    // wait for that save, show the finished row, and only then ask for words (BL-563; review-settle.logic).
    if (phase !== 'transcribing' || !draft?.audioUri) return;
    let live = true;
    void settleDraft(draft.id, { getDraft, running: finishingTake, waitMs: null }).then((settled) => {
      if (!live || !settled) return;
      if (settled !== draft) setDraft(settled);
      if (settled.state !== 'recording') requestWords(settled.id);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Words arrived: the queue set the draft's raw transcript once (or, in development, sample words).
  useEffect(() => {
    if (phase !== 'transcribing' || !draft || job?.phase !== 'done' || job.outcome !== 'ok') return;
    const samplePart = sampleWordsFor(draft.id);
    const stored = getDraft(draft.id)?.rawTranscript ?? null;
    const words = stored ?? samplePart?.raw ?? null;
    if (!words) return;
    setIsSample(!stored && !!samplePart);
    setRaw(toNFC(words)); // the queue stores NFC; sample words get the same form
    setWordsArrived(true); // the letter fades in once, never word by word (MOTION 5c)
    setPhase('ready');
  }, [phase, draft, job?.phase, job?.outcome]);

  // The calm "could not write it down" card counts as a shown error (error_shown, once per failure).
  useEffect(() => {
    if (job?.phase === 'failed') track('system:error_view', { code: 'transcription_failed' });
  }, [job?.phase]);

  // S14: how long the words have been on their way, and since the last sign of progress (a new part or phase).
  // Re-read once a second while they are being written down; "Read it back later", once offered, stays.
  const writingNow = phase === 'transcribing' && (!job || job.phase === 'queued' || job.phase === 'running');
  const shownAt = useRef(Date.now());
  // A new part, or a whole percent more within one, is progress (whisper.rn reports within a part).
  const progressKey = `${job?.phase ?? 'none'}:${job?.progress?.done ?? 0}:${Math.floor((job?.progress?.fraction ?? 0) * 100)}`;
  const progress = useRef({ key: progressKey, at: Date.now() });
  progress.current = progressClock(progress.current, progressKey, Date.now());
  const laterOffered = useRef(false);
  const [, setWaitTick] = useState(0);
  useEffect(() => {
    if (!writingNow) return;
    const id = setInterval(() => setWaitTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [writingNow]);

  const tryAgain = () => {
    if (!draft) return;
    haptic('tap');
    // retryWords also re-listens to a take where nobody spoke; requestWords joins a job that is already there.
    if (job?.phase === 'failed' || (job?.phase === 'done' && job.outcome === 'no_speech')) retryWords(draft.id);
    else requestWords(draft.id);
  };

  // "Record again": the take stays as a draft, untouched (the only path that deletes audio is a confirmed Discard).
  const recordAgain = () => {
    haptic('tap');
    router.replace({ pathname: '/listen', params: draft?.promptKey ? { promptKey: draft.promptKey } : {} });
  };

  // "Let it go" (BL-379): asks first; the row and the audio file go only after the confirm. Nothing else deletes audio here.
  const letGo = () => {
    if (!draft) return;
    const id = draft.id;
    const uri = draft.audioUri;
    Alert.alert(copy.listen.discardTitle, copy.listen.discardBody, [
      { text: copy.listen.keepButton, style: 'cancel' },
      {
        text: copy.listen.discardConfirm,
        style: 'destructive',
        onPress: () => {
          haptic('warning');
          let gone = false;
          try {
            gone = letItGo(id, uri, { beginDiscard, deleteFile: (u) => deleteIfPresent(new File(u)), finishDiscard, onFailure: noteDiscardFailure });
          } catch {
            gone = false; // any throw is the same as not removed yet
          }
          // Not removed yet (BL-926): stay on Review, say so once; the launch sweep tries again.
          if (!gone) {
            setLetGoPending(true);
            return;
          }
          setLetGoPending(false);
          if (router.canGoBack()) router.back();
          else router.replace('/');
        },
      },
    ]);
  };

  // Mini player for the recording ("Hear it").
  // The same player as the letter page (lib/player): it keeps the audio session, stops on leaving the app, and has the
  // position VoiceOver moves within (BL-1825). The web design preview's seeded recordings are handled inside it.
  const player = useLetterPlayer(draft?.audioUri ?? null, { fallbackDurationMs: draft?.audioDurationMs });
  const togglePlay = () => {
    if (!player.playing) {
      track('capture:review_update', { action: 'play_back' });
      track('book:playback_start', { surface: 'review', author_relation: 'self', version: 'original' });
    }
    player.toggle();
  };
  useEffect(() => () => void setAudioMode('idle').catch(() => {}), []);

  // Display: the person's words plus edits; a just-restored span is marked as an identity edit.
  // In "Exactly as said" no fix is in force; the fixes themselves stay in `applied`, so the choice is reversible.
  const inForce = useMemo(() => fixesInForce(view, applied), [view, applied]);
  const marker = restored && view === 'fixes' ? applied.length : null;
  const segs = useMemo(() => {
    const all = restored && view === 'fixes' ? [...applied, { ...restored.edit, replacement: restored.edit.original }] : inForce;
    return toSegments(raw, all, typed ? undefined : rules);
  }, [raw, applied, inForce, restored, view, typed, rules]);
  // Typed words are kept exactly as typed (S19; F04-REQ-012, F06-REQ-037): trimmed, no character swapped. Spoken text
  // uses its language's final-text rule.
  const cleanedText = useMemo(() => (typed ? typedFinalText(raw) : languageFinalText(raw, inForce, rules)), [raw, inForce, typed, rules]);
  const finalText = userText ?? cleanedText;

  /** The count line under the letter for `n` fixes in force (shown, and spoken after Put back). */
  const countTextFor = (n: number) => {
    const kind = countLine({ view, applied: n, proposed, hasFixRules: spokenEditLevel(language) === 'clean' });
    return kind === 'count'
      ? plural(n, pendingCopy.review.changesLabelOne, fill(r.changesLabel, { count: n }))
      : kind === 'afterUndo'
        ? r.noChangesAfterUndo
        : kind === 'none'
          ? r.noChanges
          : r.noChangesNoRules;
  };

  const putBack = (index: number) => {
    const edit = applied[index];
    const next = withoutEdit(raw, applied, index, rules);
    haptic('tap');
    reverted.current++;
    track('capture:edit_restore', { edit_type: edit.type, source: edit.source });
    putBacks.current = [...putBacks.current, edit];
    writer.putBack(putBacks.current);
    setApplied(next.applied);
    setRestored({ edit, index });
    // iOS VoiceOver ignores the live region on the note below the letter, so this is said (BL-1793).
    announce(putBackSpeech({ putBack: pendingCopy.review.putBack, undo: copy.common.undoButton, countText: countTextFor(next.applied.length) }));
    setOpenEdit(null);
    setWash(true);
    setTimeout(() => setWash(false), tokens.motion.newMarkMs);
  };

  const undoPutBack = () => {
    if (!restored) return;
    haptic('tap');
    reverted.current = Math.max(0, reverted.current - 1);
    const next = [...applied];
    next.splice(restored.index, 0, restored.edit);
    putBacks.current = withoutPutBack(putBacks.current, restored.edit);
    writer.putBack(putBacks.current);
    setApplied(next);
    setRestored(null);
  };

  /** The view control. Reversible: nothing is discarded by choosing Exactly as said. */
  const chooseView = (next: ReviewView) => {
    if (next === view) return;
    haptic('tap');
    if (next === 'exact') track('capture:review_update', { action: 'show_exactly_said' });
    writer.view(next);
    setView(next);
    setRestored(null);
    setOpenEdit(null);
    setWash(false);
  };

  // The day this letter is about (NS-15-R1): the dateline opens DateSheet, and Save writes the pick to the draft at
  // once (setDraftOccurred), so a held draft, a kill before Keep and Keep itself all keep it. The words are never read
  // for a date (NS-15-R4). A letter whose words arrived later is kept already: its letter page moves it. Never gated by
  // a plan (NS-15-R15). A write that does not finish shows the generic line, as the letter page does.
  const [dateOpen, setDateOpen] = useState(false);
  const openDay = () => {
    haptic('tap');
    setDateOpen(true);
  };
  const changeDay = (next: { occurredOn: string; precision: OccurredPrecision }) => {
    setDateOpen(false);
    if (!draft || later) return;
    if (!setDraftOccurred(draft.id, next.occurredOn, next.precision)) return toast.show({ message: copy.errors.generic.title });
    haptic('tap');
    setDraft((d) => (d ? { ...d, occurredOn: next.occurredOn, occurredPrecision: next.precision } : d));
  };

  const pickChild = () => {
    if (listChildren().length < 2 || !draft || later) return; // a saved letter stays in its book
    haptic('tap');
    setPickerOpen(true);
  };
  const chooseChild = (id: string) => {
    if (!draft) return;
    track('capture:review_update', { action: 'change_child' });
    setDraftChild(draft.id, id);
    setChildId(id);
  };

  // Save: commit, haptic, then animate (MOTION principle 3). The saved moment (components/capture/saved-moment.tsx)
  // files the letter into its month and then lands on the Book (S21, 5.8 row 5).
  // After the save, one ask at most, in the decided order (DR-12 B, F02 6.1, F13-REQ-023; lib/asks/next-ask.logic):
  // the reminder card after the first letter, then Keep the book (the sign-in sheet, servers on and signed out) on
  // the second letter or the first save of a later session. Either rises over the Book once the letter is seen in
  // its place, never in place of Review (5.8 row 5b), and "Not now" / "No reminders" always work (local-first).
  const auth = useAuth();
  const askAfterLanding = useRef<NextAsk>(null);
  const left = useRef(false);
  const land = () => {
    if (left.current || !draft || !child) return; // the timer and a tap must not both navigate
    left.current = true;
    // The Book, on the book the letter was kept in (Review can move a draft to another book), on the new letter:
    // one navigation back to the tabs selects the Book tab under Review as Review dissolves away over it, so Tonight
    // is never seen between them (as Add a child returns to the Book, add-child-form.tsx). The Book reads and clears `arrived` (P5); `secondFree` asks it for the second-free toast (D-082).
    setActiveChildId(child.id);
    router.dismissTo({ pathname: '/book', params: arrivalParams({ entryId: draft.id, secondFree }) });
    if (askAfterLanding.current === 'keep_book') {
      // keepBookTrigger() is read inside the show callback, which fireDelayedAsk runs only after it has marked the sheet
      // shown: that mark is what tells the one re-offer (third_letter) from the first offer (BL-1562, BL-1985).
      setTimeout(
        () => fireDelayedAsk('keep_book', () => router.push({ pathname: '/sign-in', params: { trigger: keepBookTrigger() } })),
        signInAfterLandingMs(motion.reduced),
      );
    } else if (askAfterLanding.current === 'reminder_prime') {
      setTimeout(() => fireDelayedAsk('reminder_prime', requestReminderPrime), signInAfterLandingMs(motion.reduced));
    }
  };
  const finishSave = (inBook: boolean, firstLetter: boolean) => {
    askAfterLanding.current = askAfterSave({
      firstLetter,
      signInOffered: auth.configured && auth.state.status === 'signedOut',
      surfaceBusy: surfaceBusy(), // a take or an export in progress: no ask (BL-1985)
    });
    haptic('success');
    setSavedTo(inBook ? 'book' : 'private');
    setPhase('saved');
  };

  // Development profile only (Expo Go has no StoreKit): lets the founder pass the sheet.
  const devPass = useRef(false);
  /**
   * True when the Keep sheet opened instead: the caller returns without saving. Never throws.
   * `wordsOnScreen` is the letter's words the person sees at this Keep (M17, D-103): `finalText`.
   * The rule (no words on screen: no gate, no sheet) lives in lib/billing/keep-step.ts, tested there.
   */
  const keepNeedsPlus = async (wordsOnScreen: string): Promise<boolean> => {
    if (devPass.current) return false;
    const g = await keepSheetFor(wordsOnScreen);
    if (g === null) return false;
    if (g.decision.kind === 'hold') {
      // Plus is not known yet on this phone (no StoreKit read, no cached plan; RT-PLS-10): hold the letter exactly as
      // "Keep it here for now" does, with the destination chosen at this Keep, and show no Plus sheet. Tonight shows
      // it waiting; by the next Keep the read has landed and the gate decides. The held line says so, on screen and
      // to VoiceOver (the toast announces once and outlives this screen), the same words the Keep sheet uses. A second
      // tap does nothing (holdWithoutSheet: one hold, one line, one back). No letter_held event: that one counts holds
      // chosen at the Keep sheet, and no sheet was shown here (keepSheetFor notes nothing for a hold either).
      // A hold keeps only what is on the draft, so what could not be written keeps Review open with "Not saved yet", as
      // Close does (BL-2375): nothing is held, said or left, and the next Keep tries again.
      if (holdUnsaved()) return true;
      holdWithoutSheet(holding, {
        hold: () => (later || !draft ? true : holdDraft(draft.id, { inBookChoice: heldInBook.current })),
        say: () => toast.show({ message: later ? billingCopy.keepGate.heldNoteLetter : billingCopy.keepGate.heldNote }),
        leave: () => (router.canGoBack() ? router.back() : router.replace('/')),
      });
      return true;
    }
    setGate(g);
    return true;
  };

  const saving = useRef(false);
  // The destination the person chose at this Keep ("Add to the book" or "Keep private"): a letter held at the Keep
  // sheet keeps it (F14 6.2 B step 2a; store.holdDraft), so Keep after Plus puts it where they asked.
  const heldInBook = useRef<boolean | null>(null);
  // "Keep it here for now" runs once (plus-gate.logic holdOnce).
  const holding = useRef(false);
  const save = async (inBook: boolean) => {
    if (!draft || !child || saving.current || isSample) return; // sample words are never saved
    const signature = from.signatureFor(child.signsAs); // NS-16-R6: over 30 is refused before anything is written or uploaded
    if (!signature.ok) return;
    saving.current = true;
    heldInBook.current = inBook;
    // The words on screen go to the draft before Keep: a kept letter takes them from the screen; a held one keeps only
    // what is on the draft, so each hold asks again and stays on Review if they are still not there (BL-2375).
    keepWriting.current = true;
    writer.flush();
    keepWriting.current = false;
    player.pause();
    // Out of playback, as togglePlay does: announcements wait while a recording plays (lib/a11y), so the saved
    // moment's sentence would otherwise be held until the Book (#289 lens B, S6).
    await setAudioMode('idle').catch(() => {});
    setSaveFailed(false);
    try {
      const audio = await ensureAudioHash(draft);
      if (await keepNeedsPlus(finalText)) {
        saving.current = false; // held: the draft is untouched
        return;
      }
      // The row as it is now: a save that finished after Review opened has the real length and file (BL-563).
      const live = getDraft(draft.id) ?? draft;
      // The day it is about (NS-15-R2): the parent's pick on the live row, else the day it was said; captured_at stays.
      const day = reviewAboutDay(live, saidOnOf(draft));
      const firstLetter = !hasAnyLetter();
      // A letter whose words arrived later is already saved: its words count now, at this Keep (later-words.logic).
      if (later) keepLaterLetter(draft.id, inBook);
      else if (!saveLetterFromDraft(
        draft.id,
        {
          id: draft.id,
          kind: 'letter',
          occurredOn: day.occurredOn,
          occurredPrecision: day.occurredPrecision,
          capturedAt: draft.createdAt,
          captureMode,
          editLevel: view === 'exact' ? 'verbatim' : level,
          promptKey: draft.promptKey,
          engineVersion: ENGINE_VERSION,
          rawTranscript: raw,
          machineEdits: inForce,
          finalText,
          inBook,
          soundsLikeMe: null, // "Does this sound like you?" is not asked in v1.0 (D-086); the field stays null
          childId: child.id,
          authorSignsAs: signature.authorSignsAs,
          audioUri: live.audioUri,
          audioDurationMs: live.audioDurationMs,
          audioSha256: audio.sha256,
          audioBytes: audio.bytes,
        },
        audio.exists,
      )) throw new Error('book_left'); // BL-1959: nothing was written and the draft is intact, so Review says the save did not work
      from.kept(signature);
      // letter_saved went when the recording was kept; keeping its words later is not a second letter.
      if (!later) trackLetterSaved({
        mode: typed ? 'typed' : 'spoken',
        inBook,
        childIndex: childIndexOf(child.id),
        role: 'parent',
        promptKind: promptKindOf(draft.promptKey),
        audioMs: live.audioDurationMs,
        wordCount: wordCountOf(finalText),
        machineEdits: inForce.length,
        editsReverted: reverted.current + setAsideAtSave(view, applied),
        editsRejected: typed ? undefined : rejected.current.length,
        engine: typed ? 'none' : 'on_device',
        fromNotificationWithin2h: fromReminderWithin2h(),
      });
      if (!typed && rejected.current.length > 0) trackMachineEditsRejected(rejected.current);
      // The picture chosen with this letter (NS-01), stored now that the letter exists. A picture that cannot be stored
      // never un-keeps the letter (NS-01-R17); with the photos switch off nothing is pending.
      await commitPendingPhoto(draft.id, finalText);
      // The count goes to the Keychain; marks only ("...") never count (M17), so only words can note the allowance.
      if (await countAfterSave(finalText)) setSecondFree(true);
      finishSave(inBook, firstLetter);
    } catch {
      saving.current = false;
      track('system:error_view', { code: 'save_failed' });
      setSaveFailed(true); // the draft is intact; nothing was half-saved
    }
  };

  /** Keep the recording as a letter waiting for its words (private until the parent adds it). */
  const keepRecordingOnly = async () => {
    if (!draft || !child || saving.current) return;
    const signature = from.signatureFor(child.signsAs); // NS-16-R6, as in save
    if (!signature.ok) return;
    saving.current = true;
    player.pause();
    await setAudioMode('idle').catch(() => {}); // as in save: the saved moment is said at once
    setSaveFailed(false);
    try {
      // A take still being saved has no real length or hash: join that save first, and keep nothing while it runs
      // (BL-563). The take stays; the words wait in Review starts when the save ends.
      const settled = await settleForKeep(draft.id, { getDraft, running: finishingTake });
      if (!settled) {
        saving.current = false;
        // Nothing was kept. Say why only when waiting can help: the save is still running (the hung-save case, #618).
        // A save that ended and left the row unfinished, or no row, keeps the old quiet return.
        if (isFinishing(draft.id)) toast.show({ message: copy.review.keepStillSaving });
        return;
      }
      const audio = await ensureAudioHash(settled);
      // No Keep gate here (M17, D-103; F14 6.1): this letter has no words (the queue has none yet, nobody spoke,
      // or only development sample words show, never saved), so it never counts and never opens the Keep sheet.
      // It counts later, at the save where its words are first on screen.
      const firstLetter = !hasAnyLetter();
      const fresh = getDraft(draft.id) ?? draft;
      saveVoiceOnlyFromDraft(
        { ...fresh, audioSha256: audio.sha256, audioBytes: audio.bytes },
        { childId: child.id, authorSignsAs: signature.authorSignsAs, inBook: false, engineVersion: ENGINE_VERSION, audioExists: audio.exists },
      );
      from.kept(signature);
      trackLetterSaved({
        mode: 'spoken',
        inBook: false,
        childIndex: childIndexOf(child.id),
        role: 'parent',
        promptKind: promptKindOf(fresh.promptKey),
        audioMs: fresh.audioDurationMs,
        wordCount: 0,
        machineEdits: 0,
        editsReverted: 0,
        engine: 'pending',
        fromNotificationWithin2h: fromReminderWithin2h(),
      });
      setDraft(fresh);
      setKeptForWords(phase === 'transcribing' && job?.outcome !== 'no_speech');
      setVoiceOnly(true);
      await afterLetterKept(); // never counted (M17), so never the second-free line or free_allowance_reached
      finishSave(false, firstLetter);
    } catch {
      saving.current = false;
      setSaveFailed(true);
    }
  };

  useEffect(() => {
    if (gate || saveFailed) setKeeping(false);
  }, [gate, saveFailed]);

  /** The person's choice of where the letter goes; "Try again" after a failed save keeps it where they chose (S17). */
  const lastDestination = useRef(true);
  const keepTo = (inBook: boolean) => {
    lastDestination.current = inBook;
    void save(inBook);
  };

  // A typed letter keeping from Write (S20, 5.8 row 5a): the person already chose where it goes, so the one Keep step
  // runs at once, with no "Read it back" screen. Only Write's tap arms it, for this draft (lib/capture/keep-intent.ts).
  useEffect(() => {
    const intent = consumeKeep(draftId);
    if (intent && phase === 'ready' && typed) keepTo(intent.inBook);
    else setKeeping(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A save that did not work is said aloud as well as shown (iOS VoiceOver ignores live regions): the words are safe
  // first, then what happened (S17, VOICE).
  useEffect(() => {
    if (saveFailed) announce(r.saveFailed);
  }, [saveFailed, r.saveFailed]);

  // BL-926: the line belongs to one recording; another recording on this Review starts clean.
  useEffect(() => {
    setLetGoPending(false);
    letGoTold.current = null;
  }, [draft?.id]);

  // BL-926: a Let it go the phone would not finish is said aloud once for this recording (iOS VoiceOver ignores live regions).
  useEffect(() => {
    if (!letGoPending || letGoTold.current === draft?.id) return;
    letGoTold.current = draft?.id ?? null;
    announce(fill(r.letGoPending, { app: brand.name }));
  }, [letGoPending, draft?.id, r.letGoPending]);

  const dismissFirstNote = () => {
    setSetting('review.firstNoteSeen', '1');
    setFirstNote(false);
  };

  if (!draft || !child) {
    // Opened with nothing to read back (a stale link, S23): not an error, nothing to try again. The page drawing,
    // still; one way on to the book; Close in the header.
    return (
      <StateScreen
        kind="notFound"
        title={r.noDraft.title}
        header={<ModalHeader onClose={() => (router.canGoBack() ? router.back() : router.replace('/'))} />}
        primary={{ label: r.noDraft.button, onPress: () => router.dismissTo('/book'), testID: 'review.noDraft.book' }}
      />
    );
  }

  const line = countLine({ view, applied: applied.length, proposed, hasFixRules: spokenEditLevel(language) === 'clean' });
  const applies = foldApplies({ typed, userText, editing, proposed });
  const foldOpen = foldIsOpen({ applies, toggled: foldToggled, screenReader });
  const foldedShow = foldedControlsShow({ applies, open: foldOpen });
  const countText = countRowText({ kind: line === 'count' ? 'count' : 'other', applied: applied.length, other: countTextFor(applied.length) });

  // The letter sheet's header (S17): the month it files into, from the day it is about (NS-15-R2): the parent's pick,
  // else the day it was said. Never a date read from the words (NS-15-R4).
  const about = reviewAboutDay(draft, saidOnOf(draft));
  const month = monthFor(child, about.occurredOn);
  const header = letterHeader({ childName: child.name, signsAs: from.shown(child.signsAs), month });
  const openE = openEdit !== null ? applied[openEdit] : null;
  const markTiming = markCardTiming(motion.reduced);
  const many = listChildren().length > 1;

  // Review before the words are there (S14 to S16): one card, one primary, at most one quiet action.
  const ask = job?.phase === 'waiting_for_pack' ? speechAskFor(language) : null;
  const hints = waitingHints({ elapsedMs: Date.now() - shownAt.current, sinceProgressMs: Date.now() - progress.current.at, laterOffered: laterOffered.current });
  // An unrecoverable take is empty only with no bytes (Tonight's rule); with bytes it is a kept recording the phone
  // could not open (the launch sweep's unplayable take), never "Nothing was recorded".
  const file = takeFile(draft);
  if (writingNow && hints.later) laterOffered.current = true;
  const card =
    phase === 'transcribing' || phase === 'waiting'
      ? wordsCard({
          emptyFile: file === 'empty',
          unreadable: file === 'unreadable',
          shortTake: isShortTake(draft.audioDurationMs),
          job,
          download: {
            ask: showReviewAsk({ choice: speechDownloadChoice(), progress: download.progress, hold: download.hold }),
            progress: download.progress,
            hold: download.hold,
            lowSpace: ask?.kind === 'low_space',
            // The size comes from this phone's plan, never a typed number (D-087).
            size: ask ? formatBytes(ask.bytes) : '',
            mb: ask ? Math.round(ask.bytes / 1e6) : 0,
            neededSize: ask ? formatBytes(ask.neededBytes) : '',
          },
          hints,
          playing: player.playing,
        })
      : null;
  // No sound to hear: the file is empty or missing (S16), so "Hear it" is not offered.
  const hasSound = spoken && file !== 'empty' && !(job?.phase === 'failed' && job.failure === 'file_missing');
  // "Everything before that is kept." only above a recording that was kept (S16).
  const stopNote = stopLine({ stopped, recoveredAt: draft.recoveredAt, spoken, kept: recordingKept(card) });
  const runWordsAction: Record<WordsAction, () => void> = {
    retry: tryAgain,
    keep: () => void keepRecordingOnly(),
    type: () => router.replace({ pathname: '/write', params: { draftId: draft.id } }),
    // The person writes the words for this recording; the app never fills them in (S16).
    write: () => router.replace({ pathname: '/write', params: { draftId: draft.id } }),
    recordAgain,
    letGo,
    download: () => void startSpeechDownload(language),
    // Cellular data for this download only, on this tap only; the Wi-Fi default stays (D-087).
    cellular: () => void startSpeechDownload(language, { allowCellularOnce: true }),
    // Review closes; the queue carries on, and Tonight shows the recording waiting for its words (S14).
    later: () => (router.canGoBack() ? router.back() : router.replace('/')),
  };

  // The Keep sheet rises over this Review (S22, 5.8 row 5c), drawn last in its screen; the letter stays underneath.
  let keepSheet: ReactNode = null;
  if (gate && gate.decision.kind === 'offer' && phase !== 'saved') {
    keepSheet = (
      <PlusGate
        variant="keep_letter"
        childName={child.name}
        lapsed={gate.decision.lapsed}
        lettersKept={gate.lettersKept}
        heldOn={later ? 'letter' : 'tonight'}
        // What waits is what is stored (the words Tonight's card and a reopened Review start from), never this Review's
        // unsaved changes: a hold does not store them.
        held={{ ...header, words: storedWords(later ?? getDraft(draft.id) ?? draft) }}
        onHold={() => {
          // "Keep it here for now" (F14 6.2 B step 2a): the draft stays exactly as it is, marked held, with the
          // destination chosen at this Keep, so Tonight shows it as waiting to be kept. A later letter is saved already:
          // only its words wait, on the letter, so there is no draft to hold. Once only (a double tap does nothing);
          // a hold that does not take still closes, uncounted, and Tonight shows the draft as it was.
          // What could not be written to the draft would be left behind by the hold (BL-2375): back to Review, with
          // "Not saved yet" as at Close, nothing held or counted; the next Keep opens the sheet again.
          if (holdUnsaved()) {
            setGate(null);
            return;
          }
          const outcome = holdOnce(holding, () => (later ? true : holdDraft(draft.id, { inBookChoice: heldInBook.current })));
          if (outcome === 'again') return;
          if (outcome === 'held') track('plus:letter_hold_create', { letters_kept: Math.min(1000, gate.lettersKept) });
          router.back();
        }}
        onPlus={() => setGate(null)} // the same Review again; the person taps Keep
        onDismiss={() => setGate(null)} // back to the letter, nothing held or kept
        onContinueDev={
          devShortcutsAllowed
            ? () => {
                devPass.current = true;
                setGate(null);
              }
            : undefined
        }
      />
    );
  }

  // One primary (56 pt), one quiet 44 pt: the footer is about 100 pt, not 130 (QA journey J06-01). While the
  // letter is being edited the footer is just "Done", so the only way out of the most committing task is a primary.
  const footerShell = (children: ReactNode) => (
    <View className={inlineFooter ? 'gap-1 pt-2' : 'gap-1 border-t border-border bg-background px-5 pb-2 pt-3'}>{children}</View>
  );
  // "Add to Asha's book" (primary; "Add to the book" when the name makes it long) and "Keep private" (quiet). A save
  // that did not work keeps the letter, says so directly above the primary, and the primary reads "Try again" (S17).
  const lines = keepLinesShow({ saveFailed, editing });
  const footer =
    phase === 'ready' && !isSample
      ? footerShell(
          editing ? (
            <Button size="lg" fullWidth label={copy.common.doneButton} onPress={() => setEditing(false)} testID="review.edit.done" />
          ) : (
            <>
              {saveFailed && (
                <Text variant="subhead" tone="caution" accessibilityLiveRegion="assertive" className="pb-1 text-center" testID="review.saveFailed">
                  {r.saveFailed}
                </Text>
              )}
              <Button
                size="lg"
                fullWidth
                onPress={() => keepTo(primaryDestination({ saveFailed, lastInBook: lastDestination.current }))}
                disabled={!finalText.trim()}
                accessibilityHint={lines ? keepLine('add') : undefined}
                testID="review.save.book">
                <Text>{savePrimaryLabel({ childName: child.name, saveFailed })}</Text>
              </Button>
              {lines && <KeepLine kind="add" />}
              {/* Stays after a failed save, so focus is never dropped and the other destination is one tap away (S17). */}
              <Button variant="quiet" fullWidth onPress={() => keepTo(false)} disabled={!finalText.trim()} accessibilityHint={lines ? keepLine('private') : undefined} testID="review.save.private">
                <Text>{r.destination.privateButton}</Text>
              </Button>
              {lines && <KeepLine kind="private" />}
            </>
          ),
        )
      : null;
  // Sample words (development builds) are never saved: the footer keeps the recording itself. Every other state that
  // can keep the recording carries "Keep the recording" in its own card (S15, S16), so there is never a second one here.
  const keepFooter =
    spoken && phase === 'ready' && isSample
      ? footerShell(
          <Button size="lg" fullWidth onPress={keepRecordingOnly} testID="review.keepVoice">
            <Text>{pendingCopy.review.voiceOnlyButton}</Text>
          </Button>,
        )
      : null;

  // The saved moment (S21), and, for a typed letter keeping from Write (S20), the same sheet holding still while the
  // one Keep step runs: the moment starts from exactly what the person saw.
  const keepingFromWrite = keeping && phase === 'ready' && !saveFailed && !gate;
  if (phase === 'saved' || keepingFromWrite) {
    const moment = savedMoment({ kind: voiceOnly ? 'voice' : savedTo === 'private' ? 'private' : 'book', childName: child.name, month, keptForWords });
    return (
      <SafeAreaView className="flex-1 bg-background">
        <SavedMoment
          header={header}
          words={voiceOnly ? pendingCopy.book.waitingForWords : finalText}
          chip={moment.chip}
          lock={moment.lock}
          line={moment.line}
          committed={phase === 'saved'}
          onDone={land}
        />
      </SafeAreaView>
    );
  }

  // The open mark's card ("You said / Now it reads", Put it back): it opens under the line the mark ends on (S17,
  // MOTION 5d; P4 critics' pass S8), so on a long letter it is never off screen below the last line.
  const markCard = openE ? (
    <Animated.View entering={FadeIn.delay(markTiming.delayMs).duration(markTiming.ms).reduceMotion(ReduceMotion.Never)} className="my-3 gap-2 rounded-2xl bg-muted p-4" testID="review.card">
      <Text variant="labelSmall">{labelOf(openE).label}</Text>
      <Text variant="subhead">{labelOf(openE).explain}</Text>
      {/* You said / Now it reads: before and after, in the parent's own words (D-086). */}
      {openE.original.trim() !== '' && (
        <>
          <Text variant="footnote">{r.cardYouSaid}</Text>
          <Text className="font-serif text-lg text-foreground">"{openE.original.trim()}"</Text>
        </>
      )}
      {openE.replacement.trim() !== '' ? (
        <>
          <Text variant="footnote">{r.cardNowReads}</Text>
          <Text className="font-serif text-lg text-foreground">"{openE.replacement.trim()}"</Text>
        </>
      ) : (
        <Text variant="footnote">{r.cardTakenOut}</Text>
      )}
      <ButtonRow>
        <Button size="sm" onPress={() => putBack(openEdit!)} testID="review.card.putBack">
          <Text>{r.undoEditButton}</Text>
        </Button>
        <Button size="sm" variant="quiet" onPress={() => setOpenEdit(null)}>
          <Text tone="muted">{copy.common.closeButton}</Text>
        </Button>
      </ButtonRow>
    </Animated.View>
  ) : null;

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ModalHeader
        onClose={close}
        // The person's own changes (Change words, a fix put back, the other view) are written to the draft as they
        // happen (SR-C-06), but the hint still steps aside while any is there (P4 critics' pass S1): whether Close
        // should now say "Saved on this phone" over them is a design and copy call, handed off (W6b PR). While "Not saved
        // yet" shows, something is not on the draft, so the hint never says saved (BL-2376); there is no approved hint
        // for that state yet, so Close has none then, as Write's Close has none.
        closeHint={notSaved || reviewHasOwnChanges({ userText, applied: applied.length, proposed, view, openedView }) ? undefined : pendingCopy.write.savedOnPhone}
        leading={
          editing ? (
            // Done sits in the header while editing (S18), and above the keyboard on iOS.
            <Button variant="quiet" size="sm" className="-ml-4" label={copy.common.doneButton} onPress={() => setEditing(false)} testID="review.edit.doneHeader" />
          ) : hasSound ? (
            <Button variant="quiet" size="sm" className="-ml-4" onPress={togglePlay} accessibilityLabel={player.playing ? copy.common.pauseButton : r.playButton}>
              {player.playing ? <PauseIcon color={c.accent} size={20} weight="fill" /> : <PlayIcon color={c.accent} size={20} />}
              <Text>{player.playing ? copy.common.pauseButton : r.playButton}</Text>
            </Button>
          ) : null
        }
      />
      {/* The person's choices are not yet on this phone, in Write's words: shown as soon as a write fails (BL-2381), and
          when Close, Android's back or Keep holds Review for them (BL-377, BL-2374, BL-2375). */}
      {notSaved ? (
        <View className="flex-row items-center gap-1.5 px-5 pb-1" accessibilityLiveRegion="polite" testID="review.notSaved">
          <WarningCircleIcon size={14} color={c.textMuted} weight="bold" />
          <Text variant="footnote" tone="default" className="shrink">
            {copy.write.notSaved}
          </Text>
        </View>
      ) : null}
      {hasSound && !editing && player.duration > 0 ? <ReviewScrub position={player.position} duration={player.duration} onSeek={player.seek} /> : null}

      {/* While words are changed the footer's Done rides above the keyboard (S18), and the letter scrolls clear of it. */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView className="flex-1" contentContainerClassName="gap-5 px-5 pb-6 pt-2" keyboardShouldPersistTaps="handled">
          {/* The title, then the letter on its sheet. No reassurance line: the marks speak for themselves (S17). */}
          <Text variant="title1" asHeading>
            {reviewHeading({ typedOnly: typed && !spoken })}
          </Text>
          {isSample && (
            <View className="rounded-2xl border border-caution p-3">
              <Text variant="subhead" tone="caution">
                {pendingCopy.review.sampleBanner}
              </Text>
              <Text variant="subhead" tone="caution">
                {pendingCopy.review.sampleNotSaved}
              </Text>
            </View>
          )}

          {firstNote && phase === 'ready' && (
            <Animated.View
              entering={motion.enter()}
              exiting={FadeOut.duration(motion.reduced ? tokens.motion.fadeMs : tokens.motion.exitMs).reduceMotion(ReduceMotion.Never)}
              layout={motion.layout()}>
              {/* Compact first-time note; "Got it" collapses it for good (review.firstNoteSeen). */}
              <View className="gap-1 bg-secondary py-3 pl-4 pr-2" style={{ borderRadius: tokens.radius.lg }} testID="review.firstNote">
                <View className="flex-row items-center justify-between gap-2">
                  <Text variant="headline" className="flex-1">
                    {r.firstNote.title}
                  </Text>
                  <Button variant="quiet" size="sm" label={r.firstNote.dismissButton} onPress={dismissFirstNote} testID="review.firstNote.dismiss" />
                </View>
                <Text variant="subhead" className="pr-2">
                  {r.firstNote.body}
                </Text>
              </View>
            </Animated.View>
          )}

          {/* Why the take stopped early (S14): leaving the app, a call or an alert, or the app closing. One honest line. */}
          {stopNote && (
            <EarlyStopLine note={stopNote} />
          )}

          {card && (
            // The words are on their way, or they did not come (S14 to S16). The card enters just after Listen dissolves in (5.8 row 4).
            <Animated.View entering={motion.enter(3)}>
              <WordsStatus card={card} size={ask ? formatBytes(ask.bytes) : ''} lengthMs={draft.audioDurationMs} run={runWordsAction} />
            </Animated.View>
          )}

          {/* A keep that did not work before the words were there: the words are safe first (VOICE), then what happened. */}
          {saveFailed && phase !== 'ready' && (
            <Text variant="subhead" tone="caution" accessibilityLiveRegion="assertive">
              {r.saveFailed}
            </Text>
          )}

          {letGoPending && (
            <Text variant="subhead" tone="muted" className="text-center" testID="review.letGoPending">
              {fill(r.letGoPending, { app: brand.name })}
            </Text>
          )}

          {phase === 'ready' && (
            <>
              {/* The letter on its sheet (S17), arriving with one fade when its words have just come (MOTION 5c). */}
              <Animated.View layout={motion.layout()} entering={wordsArrived ? FadeIn.duration(tokens.motion.swapMs) : undefined}>
                <LetterSheet
                  header={header}
                  editing={editing}
                  onChangeBook={many && !later ? pickChild : undefined}
                  changeLabel={fill(pendingCopy.review.toChildA11y, { child: child.name })}
                  from={from}>
                  {/* Line 2 of the header: the day it is about, a control for the author until the words are being changed. */}
                  <ReviewDayLine
                    text={entryDateline(child, about)}
                    spoken={entryDatelineA11y(child, about)}
                    hint={copy.book.entryMenu.changeDate}
                    onPress={!later && !editing ? openDay : undefined}
                  />
                  {editing ? (
                    // Edit in place on the same sheet (S18): no inner box, the caret in the letter face; the sheet's edge
                    // is the accent line. The system draws Full Keyboard Access's own focus ring.
                    <TextField
                      variant="letter"
                      label={pendingCopy.write.label}
                      labelHidden
                      value={finalText}
                      onChangeText={setUserText}
                      multiline
                      autoFocus
                      inputClassName="min-h-40"
                      testID="review.editField"
                    />
                  ) : userText !== null ? (
                    <Text variant="letterBody" selectable>
                      {userText}
                    </Text>
                  ) : (
                    // "With small fixes" and "Exactly as said" cross-fade (S17: 150 ms, swapMs; a fade is also the Reduce Motion form).
                    <Animated.View key={view} entering={FadeIn.duration(tokens.motion.swapMs)}>
                    <Transcript
                      segments={segs}
                      edits={view === 'fixes' ? applied : undefined}
                      openEdit={openEdit}
                      restoredIndex={wash ? marker : null}
                      card={openE && view === 'fixes' ? markCard : null}
                      accessibilityLabel={finalText}
                      onPressEdit={(i) => {
                        if (i >= applied.length) return;
                        haptic('tap');
                        setOpenEdit(openEdit === i ? null : i);
                      }}
                    />
                    </Animated.View>
                  )}

                  {putBackNoteShows({ restored: !!restored, editing, userText }) && (
                    <View className="flex-row flex-wrap items-center gap-x-2" accessibilityLiveRegion="polite">
                      <Text variant="subhead" tone="muted">{pendingCopy.review.putBack}</Text>
                      <Button size="sm" variant="quiet" onPress={undoPutBack}>
                        <Text>{copy.common.undoButton}</Text>
                      </Button>
                      <Button size="sm" variant="quiet" onPress={() => setRestored(null)}>
                        <Text tone="muted">{copy.common.closeButton}</Text>
                      </Button>
                    </View>
                  )}
                </LetterSheet>
              </Animated.View>

              {!typed && userText === null && !editing && (
                <View className="gap-3">
                  {/* The count row is the one disclosure: the view control, the fix rows and "Change words" sit behind it
                      (spec 14, QD-01 to QD-04). It stays after "Exactly as said" or after every fix is put back (QD-03). */}
                  {applies ? (
                    <Pressable
                      onPress={() => {
                        haptic('tap');
                        setFoldToggled(foldToggledTo(foldOpen));
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: foldOpen }}
                      accessibilityHint={foldHint(foldOpen)}
                      accessibilityLiveRegion="polite"
                      className="min-h-12 flex-row items-center justify-between gap-3"
                      testID="review.count">
                      <Text variant="subhead" className="flex-1">{countText}</Text>
                      {foldOpen ? <CaretDownIcon size={16} color={c.textMuted} weight="bold" /> : <CaretRightIcon size={16} color={c.textMuted} weight="bold" />}
                    </Pressable>
                  ) : (
                    <Text variant="subhead" testID="review.count" accessibilityLiveRegion="polite">
                      {countText}
                    </Text>
                  )}
                  {/* One control, both the view and the choice for this letter. Reversible until save. */}
                  {showViewControl(proposed) && foldedShow && <ViewControl view={view} onChange={chooseView} />}
                  {/* Every fix as a row: the VoiceOver path to the marks (COMPONENTS 2.19). */}
                  {view === 'fixes' && applied.length > 0 && foldedShow && (
                    <View>
                      {applied.map((e, i) => (
                        <FixRow
                          key={`${e.start}-${e.type}`}
                          label={labelOf(e).label}
                          shows={rowShows(e)}
                          open={openEdit === i}
                          onPress={() => {
                            haptic('tap');
                            setOpenEdit(openEdit === i ? null : i);
                          }}
                        />
                      ))}
                    </View>
                  )}
                </View>
              )}

              {/* A later letter's words are kept as they are stored: keeping them writes no words. */}
              {!isSample && !editing && !later && foldedShow && (
                <Button
                  variant="quiet"
                  size="sm"
                  className="-ml-4 self-start"
                  testID="review.edit"
                  onPress={() => {
                    track('capture:review_update', { action: 'edit_text' });
                    // The put-back line speaks about the fixes; once the words are the person's own it is stale (QE-02).
                    setRestored(null);
                    setEditing(true);
                  }}>
                  <Text>{pendingCopy.review.editTextButton}</Text>
                </Button>
              )}

            </>
          )}
          {/* The picture chosen with this letter (NS-01-R7): add, change, take off, with Undo. It comes after the parent's
              words and their small fixes and before Let it go and Keep (spec 01 section 4), so it never leads the words, and
              when it is stored after Review opens nothing above it moves. Absent when off. */}
          {draft && !isSample ? <ReviewPhoto draftId={draft.id} finalText={finalText} /> : null}

          {/* Dynamic Type at accessibility sizes: the actions scroll with the letter instead of pinning over it. The footer is
              null until the words are ready. */}
          {inlineFooter ? footer : null}
          {inlineFooter ? keepFooter : null}
        </ScrollView>

        {/* Save is always on screen, in the thumb zone (DESIGN_LANGUAGE 1.2): a sticky footer, never at the end of a scroll.
            At accessibility text sizes it moves into the scroll instead, so the letter keeps the screen. */}
        {!inlineFooter && footer}
        {!inlineFooter && keepFooter}
      </KeyboardAvoidingView>

      <WhoseBookSheet
        visible={pickerOpen}
        books={listChildren()}
        selectedId={child.id}
        onSelect={chooseChild}
        onClose={() => setPickerOpen(false)}
      />
      {!later && (
        <DateSheet open={dateOpen} child={child} entry={about} todayISO={todayISO()} onClose={() => setDateOpen(false)} onSave={changeDay} />
      )}
      {keepSheet}
    </SafeAreaView>
  );
}

/**
 * The one line under a Keep button (spec 14 section 5): footnote size, muted. The button carries the same words once as
 * its spoken hint, so this visible copy is hidden from VoiceOver and is not read a second time.
 */
function KeepLine({ kind }: { kind: KeepLineKind }) {
  return (
    <Text
      variant="footnote"
      tone="muted"
      className="px-1 pb-1 text-center"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={`review.keepLine.${kind}`}>
      {keepLine(kind)}
    </Text>
  );
}

/**
 * "With small fixes | Exactly as said" (COMPONENTS 2.19, D-086 5.4). Full width under the card, 44 pt tall, pill
 * shaped. Selected: accentSoft fill, accent edge (stroke.selected) and a check, so it never relies on colour alone.
 * At accessibility text sizes the two options stack, full width, with no line limit, so neither label is cut
 * (COMPONENTS 0.1; P4 critics' pass S4).
 */
function ViewControl({ view, onChange }: { view: ReviewView; onChange: (v: ReviewView) => void }) {
  const { c } = useTheme();
  const stacked = useIsAccessibilitySize();
  const r = copy.review;
  const options: { value: ReviewView; label: string }[] = [
    { value: 'fixes', label: r.view.fixes },
    { value: 'exact', label: r.view.exact },
  ];
  return (
    <View className={stacked ? 'gap-2' : 'flex-row gap-2'} accessibilityRole="radiogroup" accessibilityLabel={r.view.a11y} testID="review.view">
      {options.map((o) => {
        const selected = view === o.value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            accessibilityLabel={o.label}
            testID={`review.view.${o.value}`}
            className={stacked ? 'min-h-11 flex-row items-center justify-center gap-1.5 px-3 py-2' : 'min-h-11 flex-1 flex-row items-center justify-center gap-1.5 px-3 py-2'}
            style={{
              borderRadius: tokens.radius.pill,
              backgroundColor: selected ? c.accentSoft : 'transparent',
              borderWidth: selected ? tokens.stroke.selected : tokens.stroke.control,
              borderColor: selected ? c.accent : c.controlBorder,
            }}>
            {selected && <CheckIcon size={16} color={c.accent} weight="bold" />}
            <Text variant="labelSmall" numberOfLines={stacked ? undefined : 2} className="shrink" style={{ textAlign: 'center' }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * One fix as a row: what happened, then what it was. 48 pt tall, a chevron, the VoiceOver path to the marks. Below
 * accessibility sizes the detail is a one-line preview (the whole of it is in the row's label). At accessibility sizes
 * the row stacks: the label and the chevron, then the detail in full with no line limit, so the parent's words are
 * never cut (NS-33-R4). The button, its label, hint and expanded state are the same at every size.
 */
function FixRow({ label, shows, open, onPress }: { label: string; shows: ReturnType<typeof rowShows>; open: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const stacked = useIsAccessibilitySize();
  const detail =
    shows.kind === 'change' ? fill(copy.review.rowChange, { a: shows.from, b: shows.to }) : shows.kind === 'mark' ? '' : shows.text;
  const chevron = <CaretRightIcon size={16} color={c.textMuted} weight="bold" />;
  const words = (
    <Text
      variant="footnote"
      className={stacked ? undefined : 'flex-1'}
      numberOfLines={stacked ? undefined : 1}
      style={shows.kind === 'struck' ? { textDecorationLine: 'line-through' } : undefined}>
      {detail}
    </Text>
  );
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityHint={pendingCopy.review.editA11yHint}
      accessibilityState={{ expanded: open }}
      testID="review.fixRow"
      className={stacked ? 'min-h-12 justify-center gap-1 py-1' : 'min-h-12 flex-row items-center gap-3 py-1'}>
      {stacked ? (
        <>
          <View className="flex-row items-center gap-3">
            <Text variant="labelSmall" className="flex-1">
              {label}
            </Text>
            {chevron}
          </View>
          {detail ? words : null}
        </>
      ) : (
        <>
          <Text variant="labelSmall">{label}</Text>
          {words}
          {chevron}
        </>
      )}
    </Pressable>
  );
}

/** Where each action's testID comes from (e2e flows and journey steps read them). */
const WORDS_TEST_ID: Record<WordsAction, string> = {
  retry: 'review.retry',
  keep: 'review.keepVoice',
  type: 'review.type',
  write: 'review.write',
  recordAgain: 'review.recordAgain',
  letGo: 'review.letGo',
  download: 'review.getReady',
  cellular: 'review.mobileData',
  later: 'review.later',
};

/**
 * Review before the words are there (S14 to S16), one calm card: no spinner, real numbers only. While the words are
 * written down the moon breathes (still while "Hear it" plays) over the recording's length; every other state holds
 * its drawing still. One primary, at most one quiet action (components/capture/words-state.logic.ts).
 */
function WordsStatus({ card, size, lengthMs, run }: { card: WordsCard; size: string; lengthMs: number | null; run: Record<WordsAction, () => void> }) {
  // VoiceOver is told the card's state once Review has dissolved in, on each change of state and when the longer line
  // appears; never on each part (use-words-said.ts). The card itself says nothing of its own (`callerSpeaks`).
  useWordsSaid(card);
  const action = (a: WordsAction | null) => (a ? { label: wordsActionLabel(a, size), onPress: run[a], testID: WORDS_TEST_ID[a] } : undefined);
  const primary = action(card.primary);
  const quiet = action(card.quiet);
  const length = card.state === 'writing' ? clockOf(lengthMs) : null;
  return (
    <InlineState
      callerSpeaks
      kind={card.kind}
      art={card.art}
      still={card.still}
      title={card.title}
      body={card.body}
      primary={primary}
      quiet={quiet ? [quiet] : undefined}>
      {length && (
        <Text variant="footnote" style={{ fontVariant: ['tabular-nums'] }} accessibilityLabel={lengthA11y(lengthMs) ?? undefined}>
          {length}
        </Text>
      )}
      {card.note && <Text variant="footnote">{card.note}</Text>}
      {card.bar !== undefined && <ProgressLine value={card.bar} />}
    </InlineState>
  );
}

/**
 * A thin, determinate line: progress the parent can trust. It sits on InlineState's raised card, so its track is
 * `tokens.progress.thinTrack`: the fill holds 3:1 against it and the card in every palette (WCAG 1.4.11), where the
 * old controlBorder track was 1.52:1. Colours are named, not `c[P.fill]`, so the lamp's status scan can read them;
 * test/semantic-tokens.test.ts holds the names to the token roles.
 */
function ProgressLine({ value }: { value: number }) {
  const { c } = useTheme();
  const P = tokens.progress;
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
  return (
    <View
      className="w-full overflow-hidden"
      style={{ height: P.thin, borderRadius: tokens.radius.pill, backgroundColor: c.accentSoft }}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: pct }}>
      <View style={{ height: P.thin, borderRadius: tokens.radius.pill, width: `${pct}%`, backgroundColor: c.accent }} />
    </View>
  );
}
