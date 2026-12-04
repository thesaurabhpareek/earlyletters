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
/**
 * BL-2337: a file is on the window only if it imports one of the helpers that opens a window, as a value. A type-only
 * import from undo-window (`import type`, or every name marked `type`) brings no window with it, so it must not stand
 * in for the helper: that file would still hand its Undo to a toast with nothing to close it.
 */
const WINDOW_IMPORT = /import\s+(type\s+)?\{([^}]*)\}\s+from\s+'(?:@\/lib|\.\.?(?:\/\.\.)*(?:\/lib)?)\/(?:photos\/)?undo-window'/g;
const WINDOW_HELPERS = new Set(['offerUndo', 'createUndoWindow', 'createUndoTimer']);
const usesWindow = (src: string) =>
  [...src.matchAll(WINDOW_IMPORT)].some(
    ([, typeOnly, names]) =>
      !typeOnly && names.split(',').some((n) => WINDOW_HELPERS.has(n.trim().split(/\s+as\s+/)[0])),
  );
/** An Undo label handed straight to a toast's action: the toast, not a window, would then own the button. */
const HAND_MADE = /action(?::\s*|=\{)\{\s*label:\s*(?:copy|photos)\.[\w.]*[uU]ndo/;
/** A file breaks the rule when it draws an Undo and either has no window helper or hands the Undo over by hand. */
const offends = (src: string) => UNDO_LABEL.test(src) && (!usesWindow(src) || HAND_MADE.test(src));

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
      .filter((f) => offends(f.src))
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

  // BL-2337: the keys are pinned, so adding an Undo to this table is a second, visible change to this test, not a
  // quiet one-line addition the other tests accept. Shrinking it means deleting a key here too.
  it('[NS-01-R38b] the list of Undos not yet on the window is exactly these three files', () => {
    expect(Object.keys(NOT_YET).sort()).toEqual([
      'app/letter/[id].tsx',
      'app/review.tsx',
      'components/onboarding/promise-sample.tsx',
    ]);
  });

  // BL-2337: the letter-photo.tsx shape (an Undo label in a variable, handed to a toast) with only a type imported
  // from undo-window. The variable label slips past HAND_MADE, so the import is what has to catch it.
  it('[NS-01-R38b] a type-only import from undo-window does not count as using the window', () => {
    const body = [
      "import { copy } from '@/lib/copy';",
      'export function offerAshaUndo(toast: { show(o: object): void }, message: string, onUndo: () => void) {',
      '  const label = copy.common.undoButton;',
      '  toast.show({ message, action: { label, onPress: onUndo } });',
      '}',
    ].join('\n');
    expect(offends(`import type { UndoOffer } from '@/lib/undo-window';\n${body}`)).toBe(true);
    expect(offends(`import { type UndoOffer, type UndoWindow } from '../../lib/undo-window';\n${body}`)).toBe(true);
    // A value import that opens no window (the pure time maths) is no stand-in either.
    expect(offends(`import { windowOpen } from '@/lib/photos/undo-window';\n${body}`)).toBe(true);
    // Control: the same file with a window helper imported as a value is accepted, so the cases above fail on the import.
    expect(offends(`import { createUndoTimer, type UndoOffer } from '@/lib/photos/undo-window';\n${body}`)).toBe(false);
  });

  // The fixtures above import only type names, which the helper list refuses on its own, so the `import type` check and
  // the alias direction were never tested: dropping either left every test green (Reviews A and B of PR #2349).
  it('[NS-01-R38b] a helper imported only as a type, or another value renamed to a helper, does not count as using the window', () => {
    const body = [
      "import { copy } from '@/lib/copy';",
      'export function offerAshaUndo(toast: { show(o: object): void }, message: string, onUndo: () => void) {',
      '  const label = copy.common.undoButton;',
      '  toast.show({ message, action: { label, onPress: onUndo } });',
      '}',
    ].join('\n');
    // `import type` brings no window even when the name is a helper's: the file still hands its Undo to a toast.
    expect(offends(`import type { offerUndo } from '@/lib/undo-window';\n${body}`)).toBe(true);
    // The inline form too: `type` on one name brings no window for that name.
    expect(offends(`import { type createUndoWindow } from '@/lib/undo-window';\n${body}`)).toBe(true);
    // The imported name decides, not the local one: the time maths renamed to a helper's name opens no window.
    expect(offends(`import { windowOpen as offerUndo } from '@/lib/photos/undo-window';\n${body}`)).toBe(true);
    // Control: a real helper under a local alias is still on the window.
    expect(offends(`import { offerUndo as offerAsha } from '@/lib/undo-window';\n${body}`)).toBe(false);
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
