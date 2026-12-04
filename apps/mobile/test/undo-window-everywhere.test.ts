// BL-954, NS-01-R38b: every Undo in the app is offered through the one undo window (lib/undo-window.ts), so no Undo
// control can outlive the action it stands for. This reads the source: the screens need a phone to render. It imports
// nothing new, so on the old code it fails on its assertions, not on a missing module. Fictional family Asha.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
/** Source without comments, so a pin never passes on a comment that names the thing. */
const code = (abs: string) =>
  readFileSync(abs, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });

/** The words an Undo control shows. */
const UNDO_LABEL = /copy\.common\.undoButton|copy\.notMuch\.undo\b|photos\.book\.letter\.undo\b/;
const USES_WINDOW = /from '(?:@\/lib|\.\.?(?:\/\.\.)*(?:\/lib)?)\/(?:photos\/)?undo-window'/;

/**
 * Undo controls that are not on the window yet, each with why. Shrink-only: a new Undo must use the window.
 * - letter/[id].tsx: the letter page's "Letter deleted." Undo; the file is changed by open PR #2267, so it moves after.
 * - review.tsx and promise-sample.tsx: "Put back. Undo" undoes the last fix put back, as often as there are put-backs
 *   (A MA-34: no stated seconds, no window); the control is drawn from the same list the action reads, so it cannot go
 *   dead. review.tsx is also changed by open PR #2267.
 */
const NOT_YET: Record<string, string> = {
  'app/letter/[id].tsx': 'open PR #2267',
  'app/review.tsx': 'Put it back Undo (MA-34); open PR #2267',
  'components/onboarding/promise-sample.tsx': 'Put it back Undo in the sample (MA-34)',
};

describe('[NS-01-R38b] every Undo in the app is offered through the undo window', () => {
  const files = walk(SRC).map((abs) => ({ rel: relative(SRC, abs), src: code(abs) }));

  it('[NS-01-R38b] each file that draws an Undo takes it from lib/undo-window.ts, and none hands an Undo to a toast by hand', () => {
    const offenders = files
      .filter((f) => !(f.rel in NOT_YET) && !f.rel.endsWith('undo-window.ts'))
      .filter((f) => UNDO_LABEL.test(f.src))
      .filter((f) => !USES_WINDOW.test(f.src) || /action(?::\s*|=\{)\{\s*label:\s*(?:copy|photos)\.[\w.]*[uU]ndo/.test(f.src))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it('[NS-01-R38b] the list of Undos not yet on the window only shrinks: each still exists and still draws an Undo', () => {
    for (const rel of Object.keys(NOT_YET)) {
      const f = files.find((x) => x.rel === rel);
      expect(f, rel).toBeDefined();
      expect(UNDO_LABEL.test(f!.src), rel).toBe(true);
    }
  });

  it('[NS-01-R38b] no Undo toast component of its own bypasses the window', () => {
    expect(files.map((f) => f.rel)).not.toContain('components/book/undo-toast.tsx');
    expect(files.filter((f) => /\bUndoToast\b/.test(f.src)).map((f) => f.rel)).toEqual([]);
  });

  it('[NS-33-R15] the Book offers both its Undos (a deleted letter, a removed quiet-day mark) through the window, closed on leaving the Book', () => {
    const book = files.find((f) => f.rel === 'app/(tabs)/book.tsx')!.src;
    expect(book).toMatch(/offerUndo\(undoPorts, toast, \{\s*message: copy\.settings\.delete\.entryToast,[\s\S]*?seconds: null,/);
    expect(book).toMatch(/bookUndo\.current = offerUndo\(undoPorts, toast, \{ message: copy\.book\.quietDay\.removedToast, label: copy\.notMuch\.undo, seconds: null,/);
    expect(book).toMatch(/return \(\) => \{\s*bookUndo\.current\?\.leave\(\);/);
  });

  it('[NS-33-R15] the quiet-day line\'s Undo runs through its window, which closes when the line leaves', () => {
    const line = files.find((f) => f.rel === 'components/tonight/quiet-day-inline.tsx')!.src;
    expect(line).toMatch(/const w = createUndoWindow\(undoPorts, \{ seconds: null \}, \(\) => \{\}\);/);
    expect(line).toMatch(/return \(\) => void w\.moveOn\(\);/);
    expect(line).toContain('onPress={() => void undo.current?.use(onUndo)}');
  });
});
