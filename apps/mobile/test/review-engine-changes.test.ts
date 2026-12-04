/// <reference types="node" />
/**
 * [FR-AIS-56] (BL-1348) Review shows only what the engine changed: a struck word where words were taken out, a dotted
 * word where one was changed. The words exactly as said are one tap away ("Exactly as said"), every fix is put back by
 * one tap on its own "Put it back", and no screen offers a control that keeps every fix at once and hides the
 * originals. The word "cleaned" is not used for a result (README Appendix A).
 *
 * The engine and the view decisions are pure and run here; `app/review.tsx` and `transcript.tsx` are read as source,
 * as review-quiet-default.test.ts does, since a screen cannot load in Node. Nothing here ran on a device.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as content from '@scribe/content';
import { faithfulClean, finalText, segments, withoutEdit, type DictionaryTerm, type Edit } from '@scribe/core';
import { fixesInForce, rowShows } from '@/components/capture/review-view.logic';
import { copy } from '@/lib/copy';

const SRC = join(__dirname, '..', 'src');
const REVIEW = readFileSync(join(SRC, 'app', 'review.tsx'), 'utf8');
const TRANSCRIPT = readFileSync(join(SRC, 'components', 'capture', 'transcript.tsx'), 'utf8');

const DICT: DictionaryTerm[] = [{ term: 'Asha', kind: 'child', heardAs: ['Usher'] }];
const RAW = 'Um, Usher laughed at the the dog today, you know.';
const cleaned = () => faithfulClean(RAW, { level: 'clean', dictionary: DICT });

/** The body of a function or arrow declared in review.tsx, by name, up to the next declaration at the same indent. */
function body(name: string): string {
  const at = REVIEW.indexOf(`const ${name} = (`);
  expect(at, name).toBeGreaterThan(0);
  const end = REVIEW.indexOf('\n  };', at);
  expect(end, `the end of ${name}`).toBeGreaterThan(at);
  const found = REVIEW.slice(at, end + 4);
  expect(found.length, name).toBeGreaterThan(`const ${name} = (`.length);
  return found;
}

/** Every string in a value, with its dotted path. */
function strings(value: unknown, path = '', seen = new Set<unknown>()): { path: string; text: string }[] {
  if (typeof value === 'string') return [{ path, text: value }];
  if (!value || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k, seen));
}

/** Tracked source files under a folder (`git ls-files`; tests and type declarations aside). An untracked file is never read. */
function sources(dir: string): string[] {
  return execFileSync('git', ['ls-files', '-z', '--', '.'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((n) => /\.(ts|tsx)$/.test(n) && !/\.(test|spec)\.|\.d\.ts$/.test(n))
    .map((n) => join(dir, n))
    .filter((p) => existsSync(p));
}

/**
 * A control that keeps, accepts or applies every fix at once: in code, a handler or test id named so (read as one
 * name split into words, so `keepAll` and `review.keep_all` match and `keepAllowed` does not); in words, a label that
 * says so, with "all", "every" or "everything", or about the fixes as a group ("Use these fixes", "Keep the fixes"). A status line
 * ("Every fix put back.") and one fix's own control ("Put it back") are not keep-all controls and do not match.
 */
const KEEP_ALL_NAME = /\b(?:keep|accept|apply|approve|confirm) all\b|\ball fixes\b/;
const KEEP_ALL_WORDS =
  /\b(?:keep|accept|apply|approve|use|confirm)\s+(?:all|every)\b|\b(?:keep|accept|apply|approve|use|confirm)\s+(?:(?:the|these|those|my|your|our|both)\s+)?(?:\w+\s+)?(?:fixes|changes|edits|corrections)\b|\ball (?:the )?(?:small )?fixes\b/i;
/** "Keep everything", "Accept everything", "Use everything": a keep-all label anywhere but the keys below. */
const KEEP_EVERYTHING = /\b(?:keep|accept|apply|approve|use|confirm)\s+everything\b/i;
/** Keys where "keep everything" means something other than fixes, each with its reason. Pinned to today's words below. */
export const KEEP_EVERYTHING_ALLOWED: Record<string, { text: string; reason: string }> = {
  'en.settings.erase.back': { text: 'Keep everything', reason: "the erase screen's way back: keeps the letters on the phone, not a fix" },
  'billingEmails.plus-quiet.body.0': {
    text: 'You have {planName} at {price} {billingPeriod}. If you are not using it right now, you can cancel and keep everything you made.',
    reason: 'a billing email: keeps what the family made after cancelling, not a fix',
  },
};
const keepAllLabel = (w: { path: string; text: string }) =>
  KEEP_ALL_WORDS.test(w.text) || (KEEP_EVERYTHING.test(w.text) && !Object.hasOwn(KEEP_EVERYTHING_ALLOWED, w.path));
const nameWords = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .toLowerCase();
const keepAllName = (code: string) => (code.match(/[A-Za-z_$][\w$.-]*/g) ?? []).some((t) => KEEP_ALL_NAME.test(nameWords(t)));
export function keepAllFindings(files: readonly { path: string; text: string }[], words: readonly { path: string; text: string }[]): string[] {
  return [
    ...files.filter((f) => keepAllName(f.text)).map((f) => `${f.path}: a keep-all control in the code`),
    ...words.filter(keepAllLabel).map((w) => `${w.path}: a keep-all label`),
  ];
}

describe('[FR-AIS-56] Review shows only what the engine changed, with the original one tap away', () => {
  it('[FR-AIS-56] every marked run of the letter is an applied fix, and every other run is the words as said', () => {
    const { applied } = cleaned();
    expect(applied.length).toBeGreaterThanOrEqual(3);
    const segs = segments(RAW, applied);
    const marked = segs.filter((s) => s.edit !== null).map((s) => s.edit);
    expect([...marked].sort((a, b) => Number(a) - Number(b))).toEqual(applied.map((_, i) => i));
    for (const s of segs.filter((x) => x.edit === null)) expect(RAW.toLowerCase(), s.text).toContain(s.text.trim().toLowerCase());
    // A taken-out word is struck in the row; a changed word shows what it was and what it is now.
    const kinds = applied.map((e) => rowShows(e).kind);
    expect(kinds).toContain('struck');
    expect(kinds).toContain('change');
  });

  it('[FR-AIS-56] the letter is drawn with the fixes marked only in "With small fixes": struck through and dotted', () => {
    expect(REVIEW).toMatch(/edits=\{view === 'fixes' \? applied : undefined\}/);
    expect(TRANSCRIPT).toMatch(/textDecorationLine: 'line-through'/);
    expect(TRANSCRIPT).toMatch(/textDecorationStyle: 'dotted'/);
  });

  it('[FR-AIS-56] the one view control is "With small fixes" or "Exactly as said", each one tap', () => {
    expect([copy.review.view.fixes, copy.review.view.exact]).toEqual(['With small fixes', 'Exactly as said']);
    const control = REVIEW.slice(REVIEW.indexOf('function ViewControl('), REVIEW.indexOf('function FixRow('));
    expect(control.match(/\{ value: '(\w+)', label: r\.view\.(\w+) \}/g)).toEqual(["{ value: 'fixes', label: r.view.fixes }", "{ value: 'exact', label: r.view.exact }"]);
    expect(control).toMatch(/<Pressable\s+key=\{o\.value\}\s+onPress=\{\(\) => onChange\(o\.value\)\}/);
  });

  it('[FR-AIS-56] "Exactly as said" keeps no fix in force and reads as said; choosing it throws no fix away', () => {
    const { applied } = cleaned();
    expect(fixesInForce('exact', applied)).toEqual([]);
    expect(finalText(RAW, fixesInForce('exact', applied))).toBe(RAW);
    expect(fixesInForce('fixes', applied)).toEqual(applied);
    // The view is a choice, not a discard: chooseView never touches the fixes it holds.
    expect(body('chooseView')).not.toMatch(/setApplied|withoutEdit/);
  });
});

describe('[FR-AIS-56] every fix undoes by one tap', () => {
  it('[FR-AIS-56] putting a fix back takes that fix alone out, for every fix', () => {
    const { applied } = cleaned();
    applied.forEach((e: Edit, i) => {
      const next = withoutEdit(RAW, applied, i);
      expect(next.applied, `fix ${i}`).toEqual(applied.filter((_, j) => j !== i));
      expect(next.text).toBe(finalText(RAW, next.applied));
      expect(next.applied).not.toContain(e);
    });
  });

  it('[FR-AIS-56] "Put it back" is one button that runs the put-back at once, with no confirmation, and Undo is one tap too', () => {
    expect(copy.review.undoEditButton).toBe('Put it back');
    expect(REVIEW).toMatch(/<Button size="sm" onPress=\{\(\) => putBack\(openEdit!\)\} testID="review\.card\.putBack">\s*<Text>\{r\.undoEditButton\}<\/Text>/);
    const putBack = body('putBack');
    expect(putBack).toMatch(/withoutEdit\(raw, applied, index, rules\)/);
    expect(putBack).toMatch(/setApplied\(next\.applied\)/);
    expect(putBack).not.toMatch(/Alert\.|confirm/i);
    // No way out before the fix is taken out of force (read as source: no harness presses the screen's own button).
    expect(putBack).not.toMatch(/\breturn\b/);
    expect(putBack.indexOf('setApplied(next.applied)')).toBeGreaterThan(putBack.indexOf('withoutEdit(raw, applied, index, rules)'));
    expect(REVIEW).toMatch(/<Button size="sm" variant="quiet" onPress=\{undoPutBack\}>/);
  });
});

describe('[FR-AIS-56] no screen offers a keep-all control that hides the originals', () => {
  it('[FR-AIS-56] the keep-all check fails on a planted keep-all button, handler or label', () => {
    const planted = keepAllFindings(
      [
        { path: 'app/review.tsx', text: '<Button label={r.keepAllFixes} onPress={keepAll} testID="review.keepAll" />' },
        { path: 'app/other.tsx', text: 'const acceptAllFixes = () => setApplied(proposed);' },
        { path: 'app/fine.tsx', text: '<Button label={r.undoEditButton} onPress={() => putBack(i)} />' },
        { path: 'app/third.tsx', text: '<Pressable testID="review.keep_all" />' },
        { path: 'lib/allowed.ts', text: 'const keepAllowed = acceptAllowance(useAllChildren()); // keep all of it' },
      ],
      [
        { path: 'review.keepAllFixes', text: 'Keep all fixes' },
        { path: 'review.applyEvery', text: 'Apply every small fix' },
        { path: 'review.allFixes', text: 'All the small fixes' },
        { path: 'review.useThese', text: 'Use these fixes' },
        { path: 'review.keepThese', text: 'Keep these fixes' },
        { path: 'review.keepThe', text: 'Keep the fixes' },
        { path: 'review.acceptSmall', text: 'Accept the small fixes' },
        { path: 'review.keepEverything', text: 'Keep everything' },
        { path: 'review.acceptEverything', text: 'Accept everything' },
        { path: 'review.useEverything', text: 'Use everything' },
        { path: 'review.noChangesAfterUndo', text: 'Every fix put back.' },
        { path: 'review.undoEditButton', text: 'Put it back' },
        { path: 'review.oneFix', text: 'Keep this fix' },
      ],
    );
    expect(planted).toEqual([
      'app/review.tsx: a keep-all control in the code',
      'app/other.tsx: a keep-all control in the code',
      'app/third.tsx: a keep-all control in the code',
      'review.keepAllFixes: a keep-all label',
      'review.applyEvery: a keep-all label',
      'review.allFixes: a keep-all label',
      'review.useThese: a keep-all label',
      'review.keepThese: a keep-all label',
      'review.keepThe: a keep-all label',
      'review.acceptSmall: a keep-all label',
      'review.keepEverything: a keep-all label',
      'review.acceptEverything: a keep-all label',
      'review.useEverything: a keep-all label',
    ]);
  });

  it('[FR-AIS-56] the Review screen test has no keep-all control: not in review.tsx, any app source, or any word', () => {
    const files = sources(SRC).map((p) => ({ path: relative(SRC, p), text: readFileSync(p, 'utf8') }));
    expect(files.some((f) => f.path === join('app', 'review.tsx'))).toBe(true);
    expect(files.length).toBeGreaterThan(300);
    const words = strings(content);
    expect(words.length).toBeGreaterThan(2000);
    expect(keepAllFindings(files, words)).toEqual([]);
  });

  it('[FR-AIS-56] each "keep everything" allowance still names today\'s words, so a reworded key is read again', () => {
    const words = new Map(strings(content).map((w) => [w.path, w.text]));
    for (const [key, { text }] of Object.entries(KEEP_EVERYTHING_ALLOWED)) expect(words.get(key), key).toBe(text);
  });

  it('[FR-AIS-56] no Review word calls the result "cleaned"', () => {
    for (const s of strings(copy.review, 'review')) expect(s.text, s.path).not.toMatch(/\bclean(?:ed|s|ing)?\b/i);
  });
});
