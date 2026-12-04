/// <reference types="node" />
/**
 * Write's last keystrokes are never dropped (S19; PR #545 review B). The words typed inside the 500 ms autosave pause
 * are on this phone after Close, "Add to Asha's book", "Keep private" and a swipe down (the screen unmounting), run
 * with fake timers against the real store, through the same session and the same `persist` write.tsx uses
 * (writeWords over createDraft and setDraftTyped). Fictional Asha family only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodeDb } from './helpers/node-db';

vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));
vi.mock('../src/lib/analytics/track', () => ({ track: () => {} }));

const store = await import('../src/lib/store');
const { writeWords } = await import('../src/components/capture/review-view.logic');
const { createFirstFocus, createWriteSession, leavesForeground, WRITE_AUTOSAVE_MS, WRITE_FOCUS_FALLBACK_MS } = await import('../src/components/capture/write-session.logic');
const { armKeep, consumeKeep, resetKeep } = await import('../src/lib/capture/keep-intent');

const now = () => '2026-10-03T09:00:00.000Z';
let seq = 0;
const newId = () => `0199a5b0-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
let closeDb: () => void = () => {};
let asha = '';

beforeEach(() => {
  vi.useFakeTimers();
  resetKeep();
  store.closeStore();
  const h = nodeDb();
  closeDb = h.close;
  expect(store.openStore({ open: () => ({ db: h.db, close: () => {} }), now, newId }).ok).toBe(true);
  asha = store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' }).id;
});
afterEach(() => {
  vi.useRealTimers();
  store.closeStore();
  resetKeep();
  closeDb();
});

/** Write as write.tsx wires it: its `persist` (writeWords over the store) and the session, with a draft to reopen or none. */
function openWrite(reopen: string | null = null) {
  let draftId: string | null = reopen;
  const writes: string[] = [];
  const disk = { full: false };
  const update = (id: string, v: string) => {
    if (disk.full) throw new Error('disk full');
    store.setDraftTyped(id, v);
  };
  const persist = (value: string): boolean => {
    const create = (v: string) => store.createDraft({ childId: asha, captureMode: 'typed', promptKey: null, audioUri: null, audioDurationMs: null, typedText: v }).id;
    const r = writeWords({ create, update }, draftId, value);
    draftId = r.draftId;
    if (r.ok) writes.push(value);
    return r.ok;
  };
  const initial = reopen ? (store.getDraft(reopen)?.typedText ?? '') : '';
  const session = createWriteSession(
    { persist, settled: () => {}, draftId: () => draftId, hasRecording: (id) => !!store.getDraft(id)?.audioUri, deleteDraft: store.deleteDraft },
    { initial },
  );
  /** Type the words one keystroke at a time, `gapMs` apart (fast typing: well inside the pause). */
  const type = (from: string, to: string, gapMs = 40) => {
    for (let i = from.length + 1; i <= to.length; i++) {
      session.change(to.slice(0, i));
      vi.advanceTimersByTime(gapMs);
    }
  };
  return { session, type, writes, disk, draftId: () => draftId };
}

const FIRST = 'Asha, today you sang';
const LAST = 'Asha, today you sang to the moon.';
const typed = (id: string | null) => (id ? store.getDraft(id)?.typedText : undefined);

describe('the last keystrokes inside the autosave pause are kept on every way out', () => {
  it('a pause writes; keystrokes inside the pause are not on the phone yet (the case the exits must cover)', () => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    expect(typed(w.draftId())).toBe(FIRST);
    w.type(FIRST, LAST, 20);
    expect(w.session.pending()).toBe(true);
    expect(typed(w.draftId())).toBe(FIRST); // the tail is only in the session
  });

  it('Close writes the newest words now, and nothing writes again after', () => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    w.type(FIRST, LAST, 20);
    expect(w.session.close()).toBe(true);
    expect(typed(w.draftId())).toBe(LAST);
    const count = w.writes.length;
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS * 4);
    w.session.unmount();
    expect(w.writes.length).toBe(count);
    // Reopened from Tonight: every word is there.
    expect(openWrite(w.draftId()).session.latest()).toBe(LAST);
  });

  it('Close within the first pause, before any write, still keeps every word', () => {
    const w = openWrite();
    w.type('', LAST, 10);
    expect(w.draftId()).toBeNull();
    expect(w.session.close()).toBe(true);
    expect(typed(w.draftId())).toBe(LAST);
  });

  it.each([
    ['"Add to Asha\'s book"', true],
    ['"Keep private"', false],
  ])('%s writes the newest words, then hands that draft to Review with the destination', (_name, inBook) => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    w.type(FIRST, LAST, 20);
    // write.tsx `keep(inBook)`: session.keep(), then armKeep for that draft.
    const id = w.session.keep();
    expect(id).not.toBeNull();
    armKeep(id!, inBook);
    expect(typed(id)).toBe(LAST);
    expect(consumeKeep(id!)).toEqual({ inBook });
    const count = w.writes.length;
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS * 4);
    w.session.unmount();
    expect(w.writes.length).toBe(count);
  });

  it('a swipe down (the screen unmounting) inside the pause writes the newest words once', () => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    w.type(FIRST, LAST, 20);
    const before = w.writes.length;
    w.session.unmount();
    expect(typed(w.draftId())).toBe(LAST);
    expect(w.writes.length).toBe(before + 1);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS * 4);
    expect(w.writes.length).toBe(before + 1); // the disarmed pause never writes again
    expect(openWrite(w.draftId()).session.latest()).toBe(LAST);
  });

  it('a swipe down after the pause has written writes nothing more', () => {
    const w = openWrite();
    w.type('', LAST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    const before = w.writes.length;
    w.session.unmount();
    expect(w.writes.length).toBe(before);
    expect(typed(w.draftId())).toBe(LAST);
  });

  // QE-06: iOS pauses JS timers in the background and may end the app there, so the pause may never fire.
  it('the app leaving the foreground inside the pause writes the newest words now, once', () => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    w.type(FIRST, LAST, 20);
    const before = w.writes.length;
    w.session.background();
    expect(typed(w.draftId())).toBe(LAST);
    expect(w.writes.length).toBe(before + 1);
    w.session.background(); // inactive, then background: one write
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS * 4); // the disarmed pause never writes again
    w.session.unmount();
    expect(w.writes.length).toBe(before + 1);
  });

  it('the first words, typed and backgrounded before any pause, are on the phone', () => {
    const w = openWrite();
    w.type('', FIRST, 20);
    expect(w.draftId()).toBeNull();
    w.session.background();
    expect(typed(w.draftId())).toBe(FIRST);
  });

  it('leaving the foreground after the pause has written writes nothing more', () => {
    const w = openWrite();
    w.type('', LAST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    const before = w.writes.length;
    w.session.background();
    expect(w.writes.length).toBe(before);
  });

  it('a pause that could not write is tried again when the app leaves the foreground', () => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    w.disk.full = true;
    w.type(FIRST, LAST, 20);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS); // the pause fails: "Not saved yet"
    expect(typed(w.draftId())).toBe(FIRST);
    w.disk.full = false;
    w.session.background();
    expect(typed(w.draftId())).toBe(LAST);
  });

  // QE-06 review: unmount used to test only the pause, so a write that had failed (disk full) was never retried when
  // Write unmounted by a route other than Close, Android back or the swipe (a deep link, a stack reset).
  it.each([
    ['the pause could not write', false],
    ['the write when the app left the foreground could not go through', true],
  ])('words not on the phone because %s are written again when Write unmounts', (_name, leftForeground) => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    w.disk.full = true;
    w.type(FIRST, LAST, 20);
    if (leftForeground) w.session.background();
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS); // a pause that was still waiting fails too: "Not saved yet"
    expect(typed(w.draftId())).toBe(FIRST); // the newest words are only in the session
    expect(w.session.pending()).toBe(false); // so no timer is left to save them
    w.disk.full = false;
    const before = w.writes.length;
    w.session.unmount();
    expect(typed(w.draftId())).toBe(LAST);
    expect(w.writes.length).toBe(before + 1);
    w.session.unmount(); // on the phone now: nothing more to write
    expect(w.writes.length).toBe(before + 1);
  });

  it('a draft Close deleted (words cleared) is not brought back by leaving the foreground', () => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    const id = w.draftId()!;
    w.session.change('');
    expect(w.session.close()).toBe(true);
    const before = w.writes.length;
    w.session.background();
    w.session.unmount();
    expect(store.getDraft(id)).toBeNull();
    // Nothing is written at all: a write to the deleted draft's id changes no row, but it would still say "Saved on this phone".
    expect(w.writes.length).toBe(before);
  });

  it('inactive and background leave the foreground; active does not', () => {
    expect(leavesForeground('inactive')).toBe(true);
    expect(leavesForeground('background')).toBe(true);
    expect(leavesForeground('active')).toBe(false);
  });

  it('a reopened draft keeps its words and the new tail, typed inside the pause, on Close', () => {
    const first = openWrite();
    first.type('', FIRST);
    expect(first.session.close()).toBe(true);
    const again = openWrite(first.draftId());
    expect(again.session.latest()).toBe(FIRST);
    again.type(FIRST, LAST, 20);
    expect(again.session.close()).toBe(true);
    expect(typed(first.draftId())).toBe(LAST);
  });

  it('words cleared to nothing delete the typed draft on Close', () => {
    const w = openWrite();
    w.type('', 'Asha');
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    const id = w.draftId()!;
    w.session.change('');
    expect(w.session.close()).toBe(true);
    expect(store.getDraft(id)).toBeNull();
  });

  it('a recording draft (Write reached from Review with ?draftId=) is never deleted by Close, even with no words typed', () => {
    const rec = store.createDraft({ childId: asha, captureMode: 'spoken', promptKey: null, audioUri: 'file:///asha/take-1.aac', audioDurationMs: 12_000, typedText: null }).id;
    // Opened with nothing typed and closed at once.
    const untouched = openWrite(rec);
    expect(untouched.session.close()).toBe(true);
    expect(store.getDraft(rec)).not.toBeNull();
    expect(store.getDraft(rec)?.audioUri).toBe('file:///asha/take-1.aac');
    // Words typed, written by a pause, then cleared to nothing inside the next pause and closed: still kept.
    const cleared = openWrite(rec);
    cleared.type('', 'Asha');
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    expect(typed(rec)).toBe('Asha');
    cleared.session.change('');
    expect(cleared.session.close()).toBe(true);
    expect(store.getDraft(rec)).not.toBeNull();
    expect(store.getDraft(rec)?.audioUri).toBe('file:///asha/take-1.aac');
    // The same steps on a typed draft delete it (the other half of the rule, above): only the recording keeps it.
  });

  it('words that cannot be written keep Write open on Close and on a destination, and nothing is lost', () => {
    const w = openWrite();
    w.type('', FIRST);
    vi.advanceTimersByTime(WRITE_AUTOSAVE_MS);
    w.type(FIRST, LAST, 20);
    w.disk.full = true;
    expect(w.session.close()).toBe(false);
    expect(w.session.keep()).toBeNull();
    expect(w.session.latest()).toBe(LAST);
    w.disk.full = false;
    expect(w.session.close()).toBe(true);
    expect(typed(w.draftId())).toBe(LAST);
  });
});

describe('the keyboard comes up once, after the sheet has measured itself (PR #545 review A)', () => {
  it('not before the height is known; once it is, at once and only once', () => {
    const focus = vi.fn();
    const f = createFirstFocus(focus);
    f.measured(0); // the first render: not measured yet
    expect(focus).not.toHaveBeenCalled();
    f.measured(793);
    expect(focus).toHaveBeenCalledTimes(1);
    f.measured(560); // a later layout (the keyboard rising, a text size change) never refocuses
    vi.advanceTimersByTime(WRITE_FOCUS_FALLBACK_MS * 4);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('when layout never reports, the keyboard still comes up after the fallback, once', () => {
    const focus = vi.fn();
    const f = createFirstFocus(focus);
    vi.advanceTimersByTime(WRITE_FOCUS_FALLBACK_MS - 1);
    expect(focus).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(focus).toHaveBeenCalledTimes(1);
    f.measured(793);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('a screen that goes away first never focuses', () => {
    const focus = vi.fn();
    const f = createFirstFocus(focus);
    f.dispose();
    vi.advanceTimersByTime(WRITE_FOCUS_FALLBACK_MS * 4);
    f.measured(793);
    expect(focus).not.toHaveBeenCalled();
  });

  it('the fallback is short: the keyboard is never noticeably late', () => {
    expect(WRITE_FOCUS_FALLBACK_MS).toBeGreaterThan(0);
    expect(WRITE_FOCUS_FALLBACK_MS).toBeLessThanOrEqual(500);
  });
});

describe('write.tsx uses the session on every way out', () => {
  const code = readFileSync(join(__dirname, '..', 'src', 'app', 'write.tsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('keystrokes, Close, both destinations, unmount and leaving the foreground all go through it', () => {
    expect(code).toMatch(/createWriteSession\(\s*\{\s*persist: \(value, quiet\) => persistRef\.current\(value, quiet\),\s*settled: \(value\) => settledRef\.current\(value\),\s*draftId: \(\) => draftId\.current,\s*hasRecording: \(id\) => !!getDraft\(id\)\?\.audioUri,\s*deleteDraft,\s*cleared: \(\) => rescueStore\.drop\('w', currentId\(\)\),\s*\},\s*\{ initial: initialText \},\s*\)/);
    expect(code).toMatch(/session\.change\(value\);/);
    expect(code).toMatch(/const close = \(\) => \{\s*if \(session\.close\(\)\) router\.back\(\);\s*\};/);
    expect(code).toMatch(/const keep = \(inBook: boolean\) => \{\s*const id = session\.keep\(\);\s*if \(!id\) return;\s*armKeep\(id, inBook\);\s*router\.replace\(\{ pathname: '\/review', params: \{ draftId: id \} \}\);\s*\};/);
    expect(code).toMatch(/useEffect\(\(\) => \(\) => session\.unmount\(\), \[session\]\);/);
    // QE-06: leaving the foreground writes the newest words now.
    expect(code).toMatch(/AppState\.addEventListener\('change', \(state\) => \{\s*if \(leavesForeground\(state\)\) session\.background\(\);\s*\}\);\s*return \(\) => sub\.remove\(\);\s*\}, \[session\]\);/);
    expect(code).toMatch(/onPress=\{\(\) => keep\(true\)\}/);
    expect(code).toMatch(/onPress=\{\(\) => keep\(false\)\}/);
    // The keyboard: no autoFocus; the field is focused through its ref after the commit that carries the sheet's height.
    expect(code).not.toMatch(/autoFocus/);
    expect(code).toMatch(/<TextField\s+ref=\{field\}/);
    expect(code).toMatch(/const \[firstFocus\] = useState\(\(\) => createFirstFocus\(\(\) => field\.current\?\.focus\(\)\)\);/);
    expect(code).toMatch(/useEffect\(\(\) => \(\) => firstFocus\.dispose\(\), \[firstFocus\]\);/);
    expect(code).toMatch(/useEffect\(\(\) => firstFocus\.measured\(sheetHeight\), \[firstFocus, sheetHeight\]\);/);
    // One timer, in the session: the screen keeps none of its own.
    expect(code).not.toMatch(/setTimeout\(|clearTimeout\(/);
  });
});
