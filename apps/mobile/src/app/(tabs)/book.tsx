/**
 * Book: chapters by month of age, newest first, read like a printed book (DESIGN_LANGUAGE 12, EXPERIENCE_PASS S24 to
 * S26, S36; 5.8 rows 5 and 7; proposals/book-page.md, the Book page redesign).
 * Benchmarks (docs/design/BENCHMARK.md, "Screens"; book-page.md 2): Day One and Apple Journal (the entry is the
 * object), Airbnb (card restraint), Calm and Headspace (one warm focal point).
 * - The cover band is the one lit object: "Asha's book", the age in words, Read together full width, and on the
 *   title row Go to a month and More for this book (CoverBand; NS-22 fixed order, BL-938; no gear, Settings is Me).
 *   It scrolls under a material bar that fades in with the inline title, the Months button, More for this book and
 *   the compact month at the top of the list (the sticky header). Reduce Motion: the bar switches, no
 *   fade. Reduce Transparency and Increase Contrast: the bar is solid (BlurSurface).
 * - Months are chapters: a typographic heading, "This month" on the current one only (MonthOpener). No explainer
 *   box, no counts of gaps; the count line lives in the Months sheet, which lists only months with letters.
 *   Choosing one cross-fades the list there over fadeMs, never an animated scroll.
 * - Airbnb cards: letter cards with generous radius, metadata muted below; excerpts end on a whole word.
 * - The end of the book: the quotation-pair mark after the oldest chapter (EndOfBook).
 * Motion: the first view per session settles the header (MOTION 5a) and the first 6 cards enter (5f); after that
 * nothing re-enters (5.8 rule 2). A kept letter arrives in place with the 1.6 s wash (5e, row 5). A card grows into
 * its page (CardToPage, row 7) and the page goes back into it. A deleted card collapses out of its row, and Undo
 * puts it back with the wash (S36). Lamp: the still `book` scene, sharing the tabs' light.
 */
import { Redirect, router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { DotsThreeIcon } from 'phosphor-react-native/src/icons/DotsThree';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { SectionList, View } from 'react-native';
import Animated, {
  Extrapolation,
  FadeIn,
  interpolate,
  ReduceMotion,
  runOnJS,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { billingCopy } from '@scribe/content';
import { tokens } from '@scribe/design-tokens';
import { BookCover } from '@/components/book/book-cover';
import { joinLastTwoWords } from '@/components/onboarding/finale-title.logic';
import { BlurSurface } from '@/components/platform/blur-surface';
import { CardSource, useHiddenBehindCardPage } from '@/components/motion/card-transition';
import { Button, IconButton } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { EmptyState } from '@/components/ui/empty-state';
import { Lamp } from '@/components/ui/lamp';
import { PinnedActionLayout } from '@/components/ui/pinned-action';
import { useToast } from '@/components/ui/toast';
import { undoPorts } from '@/lib/undo-ports';
import { offerUndo, type UndoOffer } from '@/lib/undo-window';
import { authCopy } from '@/lib/auth/copy';
import { ARRIVAL_SETTING, ARRIVAL_SHOWN, BACKUP_LINE_DONE, BACKUP_LINE_SETTING, arrivalLineOwed, backupLineOwed } from '@/lib/first-run/new-phone.logic';
import { backupInBuild } from '@/lib/backup/gate';
import { backupLineEnabled } from '@/lib/first-run/backup-line-flag';
import { copy, fill } from '@/lib/copy';
import { speechSettingsCopy } from '@/lib/models/copy';
import { downloadingLine } from '@/lib/models/speech-download.logic';
import { planFor } from '@/lib/models/speech-packs';
import { springConfig, useMotion } from '@/lib/motion';
import { isReadItBack } from '@/lib/read-it-back';
import { bookArrivals, bookOutline, deleteEntry, getEntry, getSetting, listBookRange, setSetting, subscribe, todayISO, undeleteEntry, type Entry } from '@/lib/store';
import { languageFor } from '@/lib/transcription-queue';
import { useSpeechDownload, useWordsJob } from '@/lib/transcription-queue/use-words';
import { bookHandoff, createArrivalGate, watchBook, firstBookViewThisSession, firstSeen, parseSeen, secondFreeOnArrival, withLeaving } from '@/components/book/book.logic';
import { BOOK_PAGE, arrivalReach, createBookPages, monthsFromOutline } from '@/components/book/book-pages.logic';
import { bookChapters, openerOf, type Chapter } from '@/components/book/chapters';
import { BookRow, LetterCard } from '@/components/book/letter-card';
import { letterWords } from '@/components/book/letter-words.logic';
import { MonthOpener } from '@/components/book/month-opener';
import { compactMonth, coverAge, jumpTarget, monthRows, runJump, showsMonthsButton, topChapterKey, type MonthRow } from '@/components/book/book-page.logic';
import { bookCopy } from '@/components/book/copy';
import { CoverBand } from '@/components/book/cover-band';
import { LensCard, LensRow, type LensMode } from '@/components/photos/photos-lens';
import { photos } from '@/lib/photos/copy';
import { photoSurfaces, photosBuildEnabled } from '@/lib/photos/flag';
import { photoChapters } from '@/lib/photos/lens';
import { photosPausedNow } from '@/lib/photos/pause';
import { usePhotosLens } from '@/lib/photos/hooks';
import { EndOfBook } from '@/components/book/end-of-book';
import { MonthsSheet } from '@/components/book/months-sheet';
import { BookMenu } from '@/components/book/book-menu';
import { bookMenuHint } from '@/components/book/book-menu.logic';
import { monthsHintFor, readTheYearOn, yearRows } from '@/components/book/read-year.logic';
import { monthStarts } from '@/components/book/read-from-here.logic';
import { QuietDayRow } from '@/components/book/quiet-day-row';
import { isQuietMark, readableInBook } from '@/components/book/quiet-day.logic';
import { isOwnEntry } from '@/components/child/child-store';
import { joinedArrival } from '@/components/family/family-notice';
import { startJoinedArrival } from '@/components/family/joined-arrival.logic';
import { ChildSwitcher } from '@/components/child/child-switcher';
import { useChildren } from '@/components/child/use-children';

const AnimatedSectionList = Animated.createAnimatedComponent(SectionList<Entry, Chapter>);
/** Scroll distance over which the large title hands over to the inline bar. */
const TITLE_FADE = { start: 56, end: 96 };
/** The inline bar's title row, under the status bar. */
const BAR_HEIGHT = 44;
/** The other parent's letters this phone has shown (ids only, never words), so each washes once. */
const SEEN_KEY = 'book.seenFromOthers';

export default function Book() {
  const insets = useSafeAreaInsets();
  const { enter, reduced } = useMotion();
  const { children, active } = useChildren();
  const params = useLocalSearchParams<{ arrived?: string; secondFree?: string }>();
  // This book's letters are read in the initialiser, so the first frame is the book and never the empty-book state
  // (a Book that mounts with `arrived` has to find its card on that first look). `read.childId` says whose letters
  // these are, so the arrival waits for the right book. The read is one chapter of rows (BL-2225, PRD 7.1): the next
  // is read as the reader scrolls to it, an arrived letter dated back is read down to its day, and the whole book only
  // for what needs it (the Months sheet, the Photos lens). `bookArrivals` tells a letter synced in below the pages
  // held from the rows that were there, so it still washes when its page is read.
  const [pages] = useState(() => createBookPages(listBookRange, BOOK_PAGE, bookArrivals));
  const [read, setRead] = useState(() => ({ childId: active?.id ?? null, entries: active ? pages.first(active.id) : [] }));
  const entries = read.entries;
  const bookRead = read.childId === (active?.id ?? null);
  // `pages` moves its floor just before the setRead that carries the rows, or inside the updater that computes them
  // (watchBook's reread calls `first` on a child switch), so this render sees the floor its rows were read to.
  const done = pages.done(active?.id ?? null);
  const leaving = useSyncExternalStore(bookHandoff.subscribe, bookHandoff.get, bookHandoff.get);
  const [washes, setWashes] = useState<Record<string, number>>({});
  const behind = useHiddenBehindCardPage();
  const y = useSharedValue(0);
  const toast = useToast();
  // The Book's one offered Undo (a deleted letter or a removed quiet-day mark): it closes when the parent leaves the Book.
  const bookUndo = useRef<UndoOffer | null>(null);
  const listRef = useRef<SectionList<Entry, Chapter> | null>(null);
  // The Months sheet, the chapter at the top of the list (the bar's compact month), whether the bar is up (its
  // buttons take touches and VoiceOver only then), and the list's cross-fade for a jump to a month.
  const [monthsOpen, setMonthsOpen] = useState(false);
  // More for this book (NS-22-R3): Quiet and Hide, within 2 taps of the Book.
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const [topKey, setTopKey] = useState<string | null>(null);
  const [barUp, setBarUp] = useState(false);
  const listFade = useSharedValue(1);
  // The first view this session settles the header and staggers the first cards; returns move nothing (5.8 rule 2).
  const [firstView] = useState(firstBookViewThisSession);
  const [stagger, setStagger] = useState(firstView && !params.arrived);
  useEffect(() => setStagger(false), []);
  // The second parent's first Book (S59, 5.8 row 12; the join sheet's "Open the book" leaves the mark): its light rises from unlit over arriveMs, once.
  const [joinedAt, setJoinedAt] = useState(() => (joinedArrival.waiting() ? startJoinedArrival() : 0));
  useFocusEffect(
    useCallback(() => {
      if (joinedArrival.take()) setJoinedAt((t) => t || startJoinedArrival());
    }, []),
  );

  // NX-36-S17 (D4): the plain arrival line on the first Book after a book arrived from the account. It is read when the
  // Book comes into focus and written as shown when the Book is left, so it shows once and never on Tonight. Phone-local.
  const [arrivalLine, setArrivalLine] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!arrivalLineOwed(getSetting(ARRIVAL_SETTING))) return;
      setArrivalLine(true);
      return () => {
        setSetting(ARRIVAL_SETTING, ARRIVAL_SHOWN);
        setArrivalLine(false);
      };
    }, []),
  );

  // NS-10-R13 (BL-1865): one Book-level line while recordings are on the other phone and backup is off; no per-letter
  // warning. It stays until dismissed (phone-local, no name, date or text). Behind EXPO_PUBLIC_BACKUP_LINE (off), and
  // drawn only while this build has no backup, so it never says the recordings stay on the phone beside a backup.
  // The two keys are PROPOSED (docs/content/words-packet-20nov.md): counsel has not read the recording sentence.
  const [backupLine, setBackupLine] = useState(() => backupLineOwed(getSetting(BACKUP_LINE_SETTING), backupInBuild(), backupLineEnabled()));
  const dismissBackupLine = useCallback(() => {
    setSetting(BACKUP_LINE_SETTING, BACKUP_LINE_DONE);
    setBackupLine(false);
  }, []);

  useEffect(() => {
    if (!active) return;
    // Subscribe, then read once more and keep that read only if it differs from the initialiser's: a change between the
    // initialiser's read and this subscribe is picked up at once (BL-1428).
    return watchBook({ childId: active.id, read: pages.reread, subscribe, set: setRead });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id]);

  const today = todayISO();
  const shown = useMemo(() => (active ? withLeaving(entries, leaving, active.id) : []), [entries, leaving, active]);
  const chapters = useMemo(() => (active ? bookChapters(shown, active, today) : []), [shown, active, today]);
  const rows = useMemo(() => monthRows(chapters), [chapters]);
  // Read a year together (NS-24, BL-947): year rows in Go to a month, behind EXPO_PUBLIC_READ_THE_YEAR. The sheet opens
  // on the whole book (holdWholeBook), so its rows are the whole book's.
  const yearsOn = readTheYearOn(process.env.EXPO_PUBLIC_READ_THE_YEAR);
  const years = useMemo(() => (active && yearsOn ? yearRows(entries, active, today) : []), [entries, active, today, yearsOn]);
  // While older pages are unread, the Months button and Read together still answer for the whole book: one aggregate
  // row of dates and a flag, never words (BL-2225).
  const outline = useMemo(() => (active && !done ? bookOutline(active.id) : null), [active, done, entries]);
  const holdWholeBook = useCallback(() => {
    if (!active || !bookRead || pages.done(active.id)) return;
    setRead({ childId: active.id, entries: pages.all(active.id) });
  }, [active, bookRead, pages]);
  // The page joins what is held when React applies it, so a store change queued in the same tick is kept.
  const readMore = useCallback(() => {
    if (!active || !bookRead) return;
    const id = active.id;
    const join = pages.more(id);
    if (join) setRead((held) => (held.childId === id ? { childId: id, entries: join(held.entries) } : held));
  }, [active, bookRead, pages]);
  // Read from here (BL-1792): each month's first playable letter, behind the same flag; a month without one has no control.
  // The sheet opens on the whole book (holdWholeBook), so `chapters` is the whole book's whenever the sheet shows these.
  const starts = useMemo(() => (yearsOn ? monthStarts(chapters) : undefined), [chapters, yearsOn]);
  const readBack = useMemo(() => new Set(entries.filter((e) => e.captureMode !== 'typed' && isReadItBack(e.id)).map((e) => e.id)), [entries]);

  const wash = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const at = Date.now();
    setWashes((w) => ({ ...w, ...Object.fromEntries(ids.map((id) => [id, at])) }));
  }, []);

  // The other parent's letter, the first time this phone shows it: the same wash as a letter just kept, once.
  useEffect(() => {
    if (!active || entries.length === 0) return;
    const raw = getSetting(SEEN_KEY);
    // Not the older pages the reader scrolls to (BL-2225): the seen list starts from the first page, so a page read
    // later would wash every letter of theirs on it. A letter that came into the store since this book was last read
    // (synced in by the other parent, on any day, at launch or while another book was on screen) is not an older page:
    // it washes once when it is read, as the whole read did.
    const next = firstSeen(entries.filter((e) => !pages.olderPage(e.id)), (e) => isOwnEntry(e as Entry), parseSeen(raw));
    wash(next.wash);
    const value = JSON.stringify(next.seen);
    if (value !== raw) setSetting(SEEN_KEY, value);
    // The book's mark is kept after the seen list, so a letter it passes is on that list or was never news.
    const keep = pages.keepMark(active.id);
    if (keep !== null) bookArrivals.keep(active.id, keep);
  }, [entries, active, wash, pages]);

  // A kept letter arrives (5.8 row 5, P4 sets `arrived`): position the list on it under its opener at once, then, when
  // the Book is uncovered (Review dissolves away over it), wash it once and clear the param, so Back and tab taps
  // never replay it. The param stays until this book's letters are read and the card is found (P5 critics' pass, S1):
  // a Book that mounts with it, which is every first letter, must not lose the wash.
  // The arrived card may be older than the pages held (a letter dated back, BL-2225): read down to its day, then look.
  const reachDay = bookRead && active ? arrivalReach({ param: params.arrived, sections: chapters, childId: active.id, lookup: getEntry, holds: (day) => pages.holds(active.id, day) }) : null;
  const loaded = bookRead && reachDay === null;
  useEffect(() => {
    if (!active || !reachDay) return;
    const rows = pages.reach(active.id, reachDay);
    if (rows) setRead({ childId: active.id, entries: rows });
  }, [active, reachDay, pages]);
  const pendingScroll = useRef<{ sectionIndex: number; itemIndex: number } | null>(null);
  const scrollToArrival = useCallback(() => {
    const at = pendingScroll.current;
    const list = listRef.current;
    if (!at || !list) return;
    pendingScroll.current = null;
    // Near the top of its month: show the month's opener with it. Further down: the card itself, a third down the screen.
    const target = at.itemIndex < 3 ? { sectionIndex: at.sectionIndex, itemIndex: 0, viewPosition: 0 } : { sectionIndex: at.sectionIndex, itemIndex: at.itemIndex + 1, viewPosition: 0.3 };
    if (at.sectionIndex === 0 && at.itemIndex < 3) return; // already in view at the top of the book
    list.scrollToLocation({ ...target, animated: false });
  }, []);
  const [arrivalGate] = useState(createArrivalGate);
  const arrivalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The param is cleared on this screen's own route (`navigation`), never the focused one: a delayed `router.setParams`
  // would clear whichever screen the person has moved to by then.
  const navigation = useNavigation<{ setParams: (params: Record<string, unknown>) => void }>();
  const clearArrivalParams = useCallback(() => navigation.setParams({ arrived: undefined, secondFree: undefined }), [navigation]);
  // Leaving the Book, or closing it, while the wash waits: no wash or toast over another screen, and the param goes now.
  useFocusEffect(
    useCallback(
      () => () => {
        if (arrivalTimer.current) clearTimeout(arrivalTimer.current);
        arrivalTimer.current = null;
        if (arrivalGate.leave()) clearArrivalParams();
      },
      [arrivalGate, clearArrivalParams],
    ),
  );
  useEffect(() => {
    const step = arrivalGate.step({ param: params.arrived, sections: chapters, loaded, reduced });
    if (step.act !== 'run') return;
    const { arrival } = step;
    // The second kept letter (S21, D-082): one calm line once the landing is done, no action, no count of what is left.
    const secondFree = secondFreeOnArrival(params.secondFree);
    if (arrival) {
      pendingScroll.current = { sectionIndex: arrival.sectionIndex, itemIndex: arrival.itemIndex };
      scrollToArrival();
    }
    if (arrivalTimer.current) clearTimeout(arrivalTimer.current);
    arrivalTimer.current = setTimeout(() => {
      arrivalTimer.current = null;
      arrivalGate.finish();
      if (arrival) wash([arrival.id]);
      if (secondFree) toast.show({ message: billingCopy.keepGate.secondFreeNote });
      clearArrivalParams();
    }, step.afterMs);
    // The gate runs each param once; only the param, the letters and the read decide when to ask it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.arrived, chapters, loaded]);

  // Back on the Book after a letter was deleted from its page (S36): the card leaves its row, and one toast with
  // Undo sits above the tab bar until Undo, Close or leaving the Book. The undo window has no stated seconds (B G-13,
  // NS-21-R7b: by tap, never a timer); leaving the Book closes the toast and its Undo together (lib/undo-window.ts).
  useFocusEffect(
    useCallback(() => {
      const gone = bookHandoff.take();
      if (gone) {
        bookUndo.current = offerUndo(undoPorts, toast, {
          message: copy.settings.delete.entryToast,
          label: copy.common.undoButton,
          testID: 'book.undo',
          seconds: null,
          onUndo: () => {
            // BL-1959: Undo is a restore; a left book refuses it, so no wash, and the toast says so. No analytics event (CR-225).
            if (!undeleteEntry(gone.id)) return toast.show({ message: copy.settings.delete.restoreRefusedToast });
            wash([gone.id]);
          },
        });
      }
      return () => {
        bookUndo.current?.leave();
        bookUndo.current = null;
      };
    }, [toast, wash]),
  );

  // The Book tab coming into view is the `screen_view` of the generated name `book:book_screen_view`, not an event of its own (BL-2175).
  const activeId = active?.id ?? null;

  // Choosing another book cross-fades the Book's content over 200 ms (S25); the first book shows without a fade.
  const shownChild = useRef<string | null>(null);
  const switched = shownChild.current !== null && shownChild.current !== activeId;
  useEffect(() => {
    shownChild.current = activeId;
  }, [activeId]);

  const onScroll = useAnimatedScrollHandler((e) => {
    y.value = e.contentOffset.y;
  });
  const barStyle = useAnimatedStyle(() => {
    const o = reduced ? (y.value > TITLE_FADE.end ? 1 : 0) : interpolate(y.value, [TITLE_FADE.start, TITLE_FADE.end], [0, 1], Extrapolation.CLAMP);
    return { opacity: o };
  }, [reduced]);
  // The bar's buttons are live once it is mostly in, and gone (no touches, not read) while the band is in view.
  useAnimatedReaction(
    () => y.value > (TITLE_FADE.start + TITLE_FADE.end) / 2,
    (up, was) => {
      if (up !== was) runOnJS(setBarUp)(up);
    },
  );
  const listStyle = useAnimatedStyle(() => ({ opacity: listFade.value }));
  // The chapter at the top of the list, for the compact month in the bar: a render only when it changes.
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: { section?: { key?: string } | null }[] }) => {
    const key = topChapterKey(viewableItems);
    if (key) setTopKey((k) => (k === key ? k : key));
  }).current;
  // Going to a month (book-page.md 3): no animated scroll. The list fades out, moves at once, and fades back in,
  // over fadeMs in all (a fade either way, so Reduce Motion keeps it). runJump (book-page.logic.ts) always fades the
  // list back in, finds the month again by its key when the fade ends (the list may have changed since the tap), and
  // tries a month the list has not measured yet again after the next layout, a bounded number of times.
  const chaptersNow = useRef(chapters);
  chaptersNow.current = chapters;
  const barHeight = useRef(0);
  const jumpFailed = useRef(false);
  const pendingJump = useRef<(() => void) | null>(null);
  const runPendingJump = useCallback(() => {
    const retry = pendingJump.current;
    pendingJump.current = null;
    retry?.();
  }, []);
  const jumpTo = useCallback(
    (row: MonthRow) => {
      setMonthsOpen(false);
      const half = tokens.motion.fadeMs / 2;
      runJump({
        fadeOut: (next) => {
          listFade.value = withTiming(0, { duration: half, reduceMotion: ReduceMotion.Never }, () => runOnJS(next)());
        },
        locate: () => jumpTarget(chaptersNow.current, row.key),
        scroll: (sectionIndex) => {
          jumpFailed.current = false;
          // The bar's whole height (status bar, title row and the compact month), so the heading lands under it.
          const viewOffset = barHeight.current || insets.top + BAR_HEIGHT;
          listRef.current?.scrollToLocation({ sectionIndex, itemIndex: 0, viewPosition: 0, viewOffset, animated: false });
          return !jumpFailed.current;
        },
        afterLayout: (retry) => {
          pendingJump.current = retry;
          // The next content size change runs it; a frame later at the latest, if the size does not change.
          requestAnimationFrame(() => requestAnimationFrame(runPendingJump));
        },
        fadeIn: () => {
          listFade.value = withTiming(1, { duration: half, reduceMotion: ReduceMotion.Never });
        },
      });
    },
    [insets.top, listFade, runPendingJump],
  );

  // The Photos lens (NS-01-R10 to R12): offered only once a kept, open letter has a picture; absent when the switch is off.
  const [lensMode, setLensMode] = useState<LensMode>('months');
  const lens = usePhotosLens(active?.id ?? null);
  const lensOn = photoSurfaces({ build: photosBuildEnabled(), paused: photosPausedNow() }).lens && lens.visible;
  // A kept letter arriving lands on it in Months, whose sections the arrival scroll indexes; a lens that goes away
  // leaves Months chosen, so a later picture never opens the Book straight into Photos (R12).
  const showPhotos = lensOn && lensMode === 'photos' && !params.arrived;
  useEffect(() => {
    if (params.arrived || !lensOn) setLensMode('months');
  }, [params.arrived, lensOn]);
  // The Photos lens is the whole book's pictures: a page with none adds no rows, so the list would never grow to ask
  // for the next one (onEndReached fires once per content length). It holds the whole book (BL-2225).
  useEffect(() => {
    if (showPhotos) holdWholeBook();
  }, [showPhotos, holdWholeBook]);
  // Both lenses are the one SectionList below with different sections, so the header and its lens row stay mounted
  // across the switch and VoiceOver keeps its place on the option just chosen (NS-33-R3).
  const sections = useMemo(() => (showPhotos ? photoChapters(chapters, lens.photos) : chapters), [showPhotos, chapters, lens.photos]);

  // Switching lens starts the list at the top: the other lens has other rows, so the old offset means nothing (review B on #840).
  const lensScrolled = useRef(showPhotos);
  useEffect(() => {
    if (lensScrolled.current === showPhotos) return;
    lensScrolled.current = showPhotos;
    (listRef.current as unknown as { getScrollResponder?: () => { scrollTo?: (o: { y: number; animated: boolean }) => void } } | null)?.getScrollResponder?.()?.scrollTo?.({ y: 0, animated: false });
  }, [showPhotos]);

  if (children.length === 0 || !active) return <Redirect href="/onboarding" />;

  const child = active.name;
  const title = fill(copy.book.title, { child });
  const open = (id: string) => router.push({ pathname: '/letter/[id]', params: { id } });
  // Remove a quiet-day mark: reversible, with Undo (COMPONENTS 2.14). No card states seconds for it, so its window
  // closes only when the parent moves on; leaving the Book is one of those (the focus cleanup above).
  const removeMark = (id: string) => {
    if (!deleteEntry(id)) return; // nothing was removed (a left book, BL-1959): no "removed" line, no Undo
    bookUndo.current = offerUndo(undoPorts, toast, { message: copy.book.quietDay.removedToast, label: copy.notMuch.undo, seconds: null, onUndo: () => void undeleteEntry(id) });
  };

  // Stagger only the first 6 cards on screen, on the first view (MOTION 5f).
  const indexOf = new Map<string, number>();
  let n = 0;
  for (const ch of chapters) for (const e of ch.data) indexOf.set(e.id, n++);
  const entering = (id: string) => (stagger ? enter(indexOf.get(id) ?? 99) : undefined);

  const canRead = readableInBook(entries).length > 0 || !!outline?.readable;
  // Months goes to a month of the whole Book, so it is not offered while Photos shows. While the lens row is there its
  // name differs from the lens option "Months" (Voice Control, NS-01-R20e): a PROPOSED key for the founder.
  const months =
    !showPhotos && (outline ? monthsFromOutline(outline, active) : showsMonthsButton(rows))
      ? {
          label: lensOn ? photos.book.lens.monthsButton : bookCopy.monthsButton,
          hint: monthsHintFor(outline ? yearsOn && outline.readable : years.length > 0, bookCopy.monthsHint),
          onPress: () => {
            holdWholeBook();
            setMonthsOpen(true);
          },
        }
      : null;
  // The end control (NS-22-R3): the gear has left the Book; Settings is Me (R6).
  const more = { label: copy.book.menu.label, hint: bookMenuHint(children.length), onPress: () => setMenuOpen(true) };
  const header = (
    <Settle run={firstView && !params.arrived} reduced={reduced}>
      <View className="px-5 pb-2" style={{ paddingTop: insets.top + 4 }}>
        {/* The cover band (book-page.md 2): the one lit object. One book: "Asha's book" already says the name (S24).
            Read together only for what it can read: kept letters with words, as the screen itself reads them (L4). */}
        <CoverBand
          title={title}
          age={coverAge(active, today)}
          switcher={children.length > 1 ? <ChildSwitcher /> : null}
          readTogether={canRead ? { label: copy.readTogether.title, hint: fill(copy.readTogether.subtitle, { child }), onPress: () => router.push({ pathname: '/read-together', params: { childId: active.id } }) } : null}
          lens={
            // The lens switch (design spec 01 section 5.1): under the cover band and above the chapters, Months and Photos,
            // shown only while a kept, open letter has a picture (NS-01-R10). Before Go to a month in the tree (NS-22).
            lensOn ? (
              <View className="pt-2">
                <LensRow mode={lensMode} onChange={setLensMode} />
              </View>
            ) : null
          }
          months={chapters.length > 0 ? months : null}
          more={more}
        />
        {/* The arrival line (NX-36-S17 2.3): plain text above the first chapter, callout, muted, 12 pt below; not a card,
            no icon, no button, no dismiss, no line limit. VoiceOver reaches it after the header above (the title, Read
            together, the lens choice, Go to a month, More for this book) and before the list. */}
        {arrivalLine ? (
          <Text variant="callout" tone="muted" style={{ marginBottom: tokens.space[3] }} testID="book.arrivalLine">
            {authCopy.newPhone.arrivedPlain}
          </Text>
        ) : null}
        {backupLine ? (
          <View className="flex-row items-center gap-3" style={{ marginBottom: tokens.space[3] }} testID="book.backupLine">
            <Text variant="callout" tone="muted" style={{ flex: 1 }}>
              {authCopy.newPhone.recordingsElsewhere}
            </Text>
            <Button label={authCopy.newPhone.recordingsElsewhereDismiss} variant="quiet" size="sm" onPress={dismissBackupLine} />
          </View>
        ) : null}
        {/* P8c (S62): <RestoreLine /> from components/backup/restore-line.tsx sits here, above the first opener, while
            recordings come back to a new phone. It lands with P8c's file. */}
      </View>
    </Settle>
  );

  // The inline bar after scroll (book-page.md 2): the title, Go to a month and More for this book, then the compact month at the top of
  // the list, which wraps and never truncates. It cross-fades in with the scroll; while it is out, nothing in it takes a
  // touch or is read (the band is in view with the same buttons).
  const compact = compactMonth(sections, topKey ?? sections[0]?.key ?? null); // the list on screen, so the bar's month is one of its sections (N4)
  const topBar = (
    <Animated.View
      pointerEvents={barUp ? 'box-none' : 'none'}
      style={[{ position: 'absolute', top: 0, left: 0, right: 0 }, barStyle]}
      onLayout={(e) => {
        barHeight.current = e.nativeEvent.layout.height;
      }}
      accessibilityElementsHidden={!barUp}
      importantForAccessibility={barUp ? 'auto' : 'no-hide-descendants'}>
      <BlurSurface edge="bottom" style={{ paddingTop: insets.top, paddingBottom: tokens.space[2], paddingHorizontal: tokens.space[5] }}>
        <View className="flex-row items-center gap-2" style={{ minHeight: BAR_HEIGHT }}>
          <Text variant="headline" className="flex-1">
            {title}
          </Text>
          {months ? <Button variant="quiet" size="sm" label={months.label} accessibilityHint={months.hint} onPress={months.onPress} testID="book.bar.months" /> : null}
          <IconButton icon={DotsThreeIcon} label={more.label} accessibilityHint={more.hint} onPress={more.onPress} className="-mr-2" testID="book.bar.more" />
        </View>
        {compact ? (
          <View accessible accessibilityRole="header" accessibilityLabel={compact.a11yLabel} className="flex-row flex-wrap items-baseline gap-x-3" testID="book.bar.month">
            <Text variant="subhead">{compact.heading}</Text>
            {compact.range ? <Text variant="footnote">{compact.range}</Text> : null}
          </View>
        ) : null}
      </BlurSurface>
    </Animated.View>
  );

  return (
    <View className="flex-1 bg-background" {...behind}>
      {joinedAt ? <Lamp key={joinedAt} scene="book" persistKey="tabs" arrive /> : <Lamp scene="book" persistKey="tabs" />}
      <Animated.View key={active.id} className="flex-1" entering={switched ? FadeIn.duration(tokens.motion.fadeMs).reduceMotion(ReduceMotion.Never) : undefined}>
        {chapters.length === 0 ? (
          <View className="flex-1">
            {header}
            {/* S24: the closed cover the person named and signed in first run, 160 x 214, centred and still (the lamp is
                the only light). Decorative to VoiceOver: the heading above already says "Asha's book", so the reader
                hears the title, the body and the button, never the name twice. No count of what is missing. */}
            <PinnedActionLayout
              center
              insetBottom={false}
              contentContainerClassName="gap-8 px-5"
              action={<Button size="lg" fullWidth label={copy.book.empty.bookCta} onPress={() => router.navigate('/')} />}>
              <View className="items-center">
                <BookCover name={child} signsAs={active.signsAs} size="lg" animate={false} />
              </View>
              <EmptyState align="start" title={joinLastTwoWords(copy.book.empty.bookTitle)} body={fill(copy.book.empty.bookBody, { child })} />
            </PinnedActionLayout>
          </View>
        ) : (
          <>
            <Animated.View className="flex-1" style={listStyle}>
            <AnimatedSectionList
              ref={listRef as never}
              sections={sections}
              keyExtractor={(e: Entry) => e.id}
              ListHeaderComponent={header}
              ListFooterComponent={done ? EndOfBook : null}
              onEndReached={readMore}
              onEndReachedThreshold={1}
              onViewableItemsChanged={onViewableItemsChanged}
              stickySectionHeadersEnabled={false}
              contentContainerStyle={{ paddingBottom: 40 }}
              onScroll={onScroll}
              scrollEventThrottle={16}
              onContentSizeChange={() => {
                scrollToArrival();
                runPendingJump();
              }}
              onScrollToIndexFailed={(info: { averageItemLength: number; index: number }) => {
                // Not measured yet: go near it, then the next layout finishes the job (the arrival's pendingScroll, or
                // the jump's retry).
                jumpFailed.current = true;
                (listRef.current as unknown as { getScrollResponder?: () => { scrollTo?: (o: { y: number; animated: boolean }) => void } } | null)
                  ?.getScrollResponder?.()
                  ?.scrollTo?.({ y: info.averageItemLength * info.index, animated: false });
              }}
              renderSectionHeader={({ section }: { section: Chapter }) => <MonthOpener opener={openerOf(section)} first={section.key === sections[0].key} />}
              renderItem={({ item }: { item: Entry }) =>
                showPhotos ? (
                  <LensCard entry={item} picture={lens.photos.get(item.id)} child={active} onOpen={open} />
                ) : isQuietMark(item) ? (
                  <QuietDayRow entry={item} child={active} reduced={reduced} entering={entering(item.id)} onRemove={removeMark} />
                ) : (
                  <BookRow entering={entering(item.id)} reduced={reduced}>
                    {/* Measured on touch-down, so the card can grow into its page (CardToPage, P1's contract). */}
                    <CardSource id={item.id}>
                      {letterWords(item) === 'waiting' ? (
                        <WaitingCard entry={item} child={active} onPress={open} wash={washes[item.id]} />
                      ) : (
                        <LetterCard entry={item} child={active} onPress={open} wash={washes[item.id]} reason={readBack.has(item.id) ? copy.book.waitingReady : null} />
                      )}
                    </CardSource>
                  </BookRow>
                )
              }
            />
            </Animated.View>
            {topBar}
            <MonthsSheet open={monthsOpen && !showPhotos} rows={rows} onClose={() => setMonthsOpen(false)} onChoose={jumpTo} years={years} onChooseYear={(y) => { setMonthsOpen(false); router.push({ pathname: '/read-together', params: { childId: active.id, year: y.key } }); }} starts={starts} onReadFrom={(from) => { setMonthsOpen(false); router.push({ pathname: '/read-together', params: { childId: active.id, from } }); }} />
          </>
        )}
      </Animated.View>
      {/* Empty or not: Quiet and Hide apply to a book with no letters too (B-S01.empty). */}
      <BookMenu open={menuOpen} child={active} books={children.length} onClose={closeMenu} />
    </View>
  );
}

/**
 * The waiting card's live reason beside its length (S26): "Getting ready, 40%" while the speech files download, or
 * "Waits for Wi-Fi, 575 MB". Only waiting cards follow the words queue, so the rest of the Book never re-renders on
 * its tick.
 */
function WaitingCard(props: Omit<Parameters<typeof LetterCard>[0], 'reason'>) {
  const job = useWordsJob(props.entry.id);
  const packWait = job?.phase === 'waiting_for_pack';
  const language = packWait ? languageFor(props.entry.id) : null;
  const download = useSpeechDownload(language);
  const s = speechSettingsCopy;
  const reason = !language
    ? null
    : download.progress !== null
      ? downloadingLine(download.progress, (n) => fill(s.downloading, { n }))
      : download.hold === 'waiting_for_wifi'
        ? fill(s.waitingForWifi, { n: Math.round(planFor([language]).bytes / 1e6) })
        : null;
  return <LetterCard {...props} reason={reason} />;
}

/** The first Book view per session: the header settles, opacity 0.6 to 1 and up 6 pt, on `gentle` (MOTION 5a). */
function Settle({ run, reduced, children }: { run: boolean; reduced: boolean; children: ReactNode }) {
  const o = useSharedValue(run ? 0.6 : 1);
  const dy = useSharedValue(run && !reduced ? 6 : 0);
  useEffect(() => {
    if (!run) return;
    if (reduced) {
      o.value = withTiming(1, { duration: tokens.motion.fadeMs, reduceMotion: ReduceMotion.Never });
      return;
    }
    o.value = withSpring(1, springConfig('gentle'));
    dy.value = withSpring(0, springConfig('gentle'));
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const style = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: dy.value }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}
