/// <reference types="node" />
/**
 * review.tsx's wiring for Review's own choices (SR-C-06, CR-39; RT-REV-02, RT-REV-07). The screen cannot render in
 * Node, so its source is pinned: it mounts through the same functions the replay test runs, and it writes typed words
 * still waiting at once when the app leaves the foreground (inactive or background), at Done, at Close, at unmount
 * and before Keep.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const review = readFileSync(join(__dirname, '..', 'src', 'app', 'review.tsx'), 'utf8');

describe('[SR-C-06] review.tsx mounts through review-persist.logic', () => {
  it('restores with mountReview from the draft (never for a letter whose words arrived later)', () => {
    expect(review).toMatch(/mountReview\(\{\s*saved: draftId && !later \? getDraftReview\(draftId\) : null,\s*words: raw,/);
    expect(review).toMatch(/useState<ReviewView>\(mounted\.view\)/);
    expect(review).toMatch(/useState<string \| null>\(mounted\.userText\)/);
    expect(review).toMatch(/useRef<Edit\[\]>\(mounted\.putBack\)/);
  });

  it('leaves out put-backs only from the fixes cleanSpoken just verified', () => {
    expect(review).toMatch(/const result = cleanSpoken\(raw, [^\n]*\);[\s\S]{0,400}const kept = restoreApplied\(result\.applied, putBacks\.current\);/);
    expect(review).toMatch(/setApplied\(kept\.applied\);/);
  });
});

describe('[F04-REQ-011] review.tsx flushes typed words at once', () => {
  it('when the app is no longer active (inactive or background), and on unmount', () => {
    expect(review).toMatch(/AppState\.addEventListener\('change', \(s\) => \{\s*if \(s !== 'active'\) writer\.flush\(\);\s*\}\);/);
    expect(review).toMatch(/return \(\) => \{\s*sub\.remove\(\);\s*gone\.current = true;\s*writer\.flush\(\);\s*\};/);
  });

  it('at Done', () => {
    expect(review).toMatch(/if \(!editing && writer\.flush\(\)\) setNotSaved\(false\);/);
  });

  it('at Close, before going back', () => {
    expect(review).toMatch(/onClose=\{close\}/);
    expect(review).toMatch(/const close = \(\) => \{\s*if \(!holdUnsaved\(\)\) router\.back\(\);\s*\};/);
    expect(review).toMatch(/const holdUnsaved = useCallback\(\(\) => \{\s*notSavedSaid\.current = false;\s*if \(writer\.flush\(\)\) return false;/);
  });

  it('at Keep, before the gate and the save', () => {
    const save = review.slice(review.indexOf('const save = async (inBook: boolean)'), review.indexOf('const keepRecordingOnly = async'));
    const flush = save.indexOf('writer.flush();');
    expect(flush).toBeGreaterThan(0);
    expect(flush).toBeLessThan(save.indexOf('keepNeedsPlus(finalText)'));
    expect(flush).toBeLessThan(save.indexOf('saveLetterFromDraft('));
  });

  it('every change of the person\'s words, put-backs and the view goes to the writer', () => {
    expect(review).toMatch(/writer\.text\(userText\);/);
    expect(review.match(/writer\.putBack\(putBacks\.current\);/g)).toHaveLength(2); // put back, undo
    expect(review).toMatch(/writer\.view\(next\);/);
  });
});

describe('[BL-377] Close keeps the words the person changed', () => {
  const hold = review.slice(review.indexOf('const holdUnsaved = useCallback('), review.indexOf('const close = () =>'));

  it('words that could not be written keep Review open and say "Not saved yet", in Write\'s words', () => {
    expect(hold).toMatch(/if \(writer\.flush\(\)\) return false;\s*showNotSaved\(\);\s*return true;/);
    expect(review).toMatch(/const showNotSaved = useCallback\(\(\) => \{\s*if \(gone\.current\) return;\s*setNotSaved\(true\);[\s\S]{0,200}announce\(copy\.write\.notSaved\);\s*\}, \[\]\);/);
    expect(hold).not.toMatch(/router\./);
    expect(review).toMatch(/\{notSaved \? \([\s\S]{0,300}testID="review\.notSaved"[\s\S]{0,300}\{copy\.write\.notSaved\}/);
  });

  it("Android's back is Close: held only while the words are not on the draft, the stack's own back otherwise", () => {
    expect(review).toMatch(/if \(Platform\.OS !== 'android'\) return;\s*[^\n]*\n\s*const sub = BackHandler\.addEventListener\('hardwareBackPress', holdUnsaved\);/);
  });

  it('Close no longer goes back whatever the write answered', () => {
    expect(review).not.toMatch(/onClose=\{\(\) => \{\s*writer\.flush\(\);\s*router\.back\(\);/);
  });
});

describe('[BL-2374] put-backs and the view are held at Close like words, and the line goes once all is written', () => {
  it('the writer clears "Not saved yet" when a later write leaves nothing waiting, and does nothing else there', () => {
    expect(review).toMatch(
      /reviewWriter\(\(patch\) => \{\s*if \(draftId && persist\.current\.on\) setDraftReview\(draftId, persist\.current\.base, patch\);\s*\}, TYPED_WRITE_DEBOUNCE_MS, undefined, \(\) => setNotSaved\(false\), \(\) => \{/,
    );
    // Put-backs and the view reach the store only through that writer, which Close flushes.
    expect(review.match(/setDraftReview\(/g)).toHaveLength(1);
  });
});

describe('[BL-2375] "Keep it here for now" holds Review, like Close, while what is on screen is not on the draft', () => {
  // A held draft keeps only what the draft holds, so leaving on a hold would leave a failed write behind.
  const sheetHold = review.slice(review.indexOf('onHold={() => {'), review.indexOf('onPlus={'));
  const quietHold = review.slice(review.indexOf("if (g.decision.kind === 'hold')"), review.indexOf('setGate(g);'));

  it('the Keep sheet\'s hold writes first; held: back to Review with "Not saved yet", nothing held, counted or left', () => {
    const held = sheetHold.match(/if \(holdUnsaved\(\)\) \{([\s\S]*?)\}/);
    expect(held).not.toBeNull();
    expect(held![1]).toMatch(/^\s*setGate\(null\);\s*return;\s*$/);
    expect(sheetHold.indexOf('if (holdUnsaved())')).toBeLessThan(sheetHold.indexOf('holdOnce('));
    expect(sheetHold.indexOf('if (holdUnsaved())')).toBeLessThan(sheetHold.indexOf('track('));
    expect(sheetHold.indexOf('if (holdUnsaved())')).toBeLessThan(sheetHold.indexOf('router.back()'));
  });

  it('the hold with no sheet (Plus not known yet) writes first; held: no hold, no toast, no way back, and nothing saved', () => {
    expect(quietHold).toMatch(/if \(holdUnsaved\(\)\) return true;\s*holdWithoutSheet\(holding, \{/);
  });

  it('the same hold as Close: holdUnsaved sets "Not saved yet" and announces it, and never navigates', () => {
    const hold = review.slice(review.indexOf('const holdUnsaved = useCallback('), review.indexOf('const close = () =>'));
    expect(hold).toMatch(/showNotSaved\(\);/);
    expect(hold).not.toMatch(/router\.|toast\./);
  });
});

describe('[BL-2376] Close\'s VoiceOver hint never says "Saved on this phone" while "Not saved yet" shows', () => {
  // A change taken back (the view chosen and chosen back, a put-back undone) is no change of the person's, yet the write
  // that takes it back can throw: "Not saved yet" then shows while reviewHasOwnChanges is false.
  const header = review.slice(review.indexOf('<ModalHeader'), review.indexOf('leading={', review.indexOf('<ModalHeader')));
  const hint = header.match(/closeHint=\{([^\n]*)\}\n/);

  it('the hint is set from one expression, and "Not saved yet" drops it before anything else is asked', () => {
    expect(hint).not.toBeNull();
    expect(hint![1]).toMatch(/^notSaved \|\| [^?]+\? undefined : pendingCopy\.write\.savedOnPhone$/);
  });

  it('no other words stand in for it: the hint is the saved line or nothing', () => {
    expect(hint![1].match(/\b\w*[cC]opy(?:\.\w+)+/g)).toEqual(['pendingCopy.write.savedOnPhone']);
  });
});

describe('[BL-2381] a write that fails shows "Not saved yet" at once, said once, by the same path a hold uses', () => {
  const show = review.slice(review.indexOf('const showNotSaved = useCallback('), review.indexOf('const [writer] = useState('));
  const writerArgs = review.slice(review.indexOf('reviewWriter((patch) => {'), review.indexOf('useEffect(', review.indexOf('reviewWriter((patch) => {')));
  const hold = review.slice(review.indexOf('const holdUnsaved = useCallback('), review.indexOf('const close = () =>'));

  it('the writer\'s unsettled shows the line and says it, through showNotSaved, as a new thing to say', () => {
    // BL-2377: the sixth argument hands the waiting state to the rescue file.
    expect(writerArgs).toMatch(/\(\) => setNotSaved\(false\), \(\) => \{\s*notSavedSaid\.current = false;\s*showNotSaved\(\);\s*\}, rescue\),\s*\);/);
  });

  it('showNotSaved shows the line always and says it once: not again for the same thing, and not for Keep\'s own write', () => {
    expect(show).toMatch(
      /setNotSaved\(true\);\s*if \(notSavedSaid\.current \|\| keepWriting\.current\) return;\s*notSavedSaid\.current = true;\s*announce\(copy\.write\.notSaved\);/,
    );
  });

  it('a hold is a new thing to say, but a failure in its own write is the same thing: said once', () => {
    expect(hold).toMatch(/notSavedSaid\.current = false;\s*if \(writer\.flush\(\)\) return false;\s*showNotSaved\(\);/);
  });

  it('Keep\'s write before the save says nothing itself: a kept letter takes the screen\'s words, a hold says its own line', () => {
    const save = review.slice(review.indexOf('const save = async (inBook: boolean)'), review.indexOf('const keepRecordingOnly = async'));
    expect(save).toMatch(/keepWriting\.current = true;\s*writer\.flush\(\);\s*keepWriting\.current = false;/);
    expect(review.match(/keepWriting\.current = true;/g)).toHaveLength(1);
  });

  it('one announcement path: "Not saved yet" is said only in showNotSaved, and the line is set true only there', () => {
    expect(review.match(/announce\(copy\.write\.notSaved\)/g)).toHaveLength(1);
    expect(review.match(/setNotSaved\(true\)/g)).toHaveLength(1);
  });

  it('the line\'s comment names every way it shows: a failed write, Close, Android\'s back and Keep', () => {
    const at = review.indexOf('{notSaved ? (');
    const comment = review.slice(review.lastIndexOf('{/*', at), at);
    expect(comment).toMatch(/a write fails/);
    expect(comment).toMatch(/Close/);
    expect(comment).toMatch(/Android's back/);
    expect(comment).toMatch(/Keep/);
  });
});

describe('[BL-2382] once Review has gone, a write that fails in its last flush shows and says nothing', () => {
  const show = review.slice(review.indexOf('const showNotSaved = useCallback('), review.indexOf('const [writer] = useState('));
  const flushes = review.slice(review.indexOf("AppState.addEventListener('change'") - 200, review.indexOf('// Every change of the person'));

  it('showNotSaved stops first when Review has gone: no line set, nothing said', () => {
    expect(show).toMatch(/^const showNotSaved = useCallback\(\(\) => \{\s*if \(gone\.current\) return;\s*setNotSaved\(true\);/);
    expect(show.indexOf('if (gone.current) return;')).toBeLessThan(show.indexOf('announce(copy.write.notSaved)'));
  });

  it('Review marks itself gone just before its last flush, and not gone again when the effect runs', () => {
    expect(flushes).toMatch(/useEffect\(\(\) => \{\s*gone\.current = false;\s*const sub = AppState\.addEventListener\('change'/);
    expect(flushes).toMatch(/return \(\) => \{\s*sub\.remove\(\);\s*gone\.current = true;\s*writer\.flush\(\);\s*\};/);
  });

  it('only the unmount marks Review gone: a flush when the app goes to the background still shows the line', () => {
    expect(review.match(/gone\.current = true;/g)).toHaveLength(1);
    expect(flushes).toMatch(/if \(s !== 'active'\) writer\.flush\(\);/);
  });
});
