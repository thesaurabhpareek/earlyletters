/// <reference types="node" />
/**
 * BL-489 points 1 and 3 (P8a critics' pass L5).
 * Point 1: four notes on the sign-in code step and on Account were drawn only in a polite live region, which iOS does not
 * read, so VoiceOver heard nothing: "A new email is on its way.", the Trouble signing in help, "Passkey added." and "Other
 * devices are signed out.". Each is now spoken with announce() as it is set, and keeps its live region for Android, where
 * announce() does nothing (lib/a11y.ts). Source pins: React Native is not rendered in Node.
 * Point 3: "Your letters are still on this phone." showed only with a book in the list, and the list leaves hidden books
 * out, so a phone whose only books are hidden showed nothing. #2273 made the signal count hidden books. Since BL-2372 the
 * line needs a letter in the active book, and a hidden book is never active, so that phone draws no line again; the test
 * below pins that on a real store (test/bl-2372-letters-line.test.ts).
 * Fixtures: the fictional family Asha.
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

const store = await import('../src/lib/store');
const { holdsALetter } = await import('../src/components/child/use-children');
const { letter } = await import('./helpers/store-fixture');

const SRC = join(__dirname, '..', 'src');
/** Source without comments, so a pin is checked against code, not against what a comment says. */
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const read = (...p: string[]) => code(readFileSync(join(SRC, ...p), 'utf8'));
const codeStep = read('app', '(auth)', 'sign-in', 'code.tsx');
const account = read('app', 'settings', 'account.tsx');

/**
 * Every `setNote(x)` with a note to show (not null) is spoken: `announce(x` comes before it in the same block, within the
 * three statements above it. Returns the notes set and not spoken; empty when the rule holds.
 */
function unspokenNotes(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/setNote\(([^)]*)\)/g)) {
    const arg = m[1].trim();
    if (arg === 'null' || arg === 'message') continue;
    const before = src.slice(0, m.index).split(/[;{}]/).slice(-4).join(';');
    if (!before.includes(`announce(${arg}`)) out.push(arg);
  }
  return out;
}

describe('[BL-489 point 1] a note VoiceOver could not hear is spoken when it is set', () => {
  it('the code step speaks every note it sets, "A new email is on its way." and the pause end alike', () => {
    expect(codeStep).toMatch(/setNote\(k\.resent\)/);
    expect(unspokenNotes(codeStep)).toEqual([]);
  });

  it('mutant: a note set with no announce is caught', () => {
    const planted = codeStep.replace(/announce\(k\.resent, \{ queue: true \}\);/, '');
    expect(planted).not.toBe(codeStep);
    expect(unspokenNotes(planted)).toEqual(['k.resent']);
  });

  it('the Trouble signing in help is spoken when it opens, not when it closes, and keeps its live region', () => {
    expect(codeStep).toMatch(/const open = !helpOpen;\s*setHelpOpen\(open\);\s*if \(open\) announce\(copy\.auth\.noEmailHelp, \{ queue: true \}\);/);
    expect(codeStep).not.toMatch(/setHelpOpen\(\(v\) => !v\)/);
    expect(codeStep).toMatch(/\{helpOpen \? \(\s*<Text variant="subhead" tone="muted" accessibilityLiveRegion="polite">\s*\{copy\.auth\.noEmailHelp\}/);
  });

  it('the code step keeps the note in its polite live region for Android', () => {
    expect(codeStep).toMatch(/accessibilityLiveRegion="polite"[^>]*>\s*\{note\}/);
  });

  it('Account speaks each note it shows: "Passkey added." and "Other devices are signed out." go through say(), which announces', () => {
    const say = account.slice(account.indexOf('const say = '), account.indexOf('};', account.indexOf('const say = ')));
    expect(say).toMatch(/if \(message\) announce\(message, \{ queue: true \}\);\s*setNote\(message\);/);
    // The notes are set only through say(), so none skips the announce.
    expect(account.match(/setNote\(/g)).toHaveLength(1);
    expect(account).toMatch(/say\(a\.passkeyAdded\)/);
    expect(account).toMatch(/say\(a\.signOutOthersDone\)/);
    expect(account).toMatch(/accessibilityLiveRegion="polite"/);
  });
});

describe('[BL-489 point 3] "still on this phone" and a hidden book: no line, the book in front of the person decides (BL-2372)', () => {
  let close: () => void = () => {};
  let seq = 0;
  const newId = () => `0199a5b0-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
  beforeEach(() => {
    store.closeStore();
    const h = nodeDb();
    close = h.close;
    expect(store.openStore({ open: () => ({ db: h.db, close: () => {} }), now: () => '2026-12-04T11:30:00.000Z', newId }).ok).toBe(true);
  });
  afterEach(() => {
    store.closeStore();
    close();
  });

  it('a fresh install holds no letter; the active book with a letter holds; a phone whose only book is hidden does not (BL-2372)', () => {
    expect(holdsALetter()).toBe(false);
    const asha = store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' });
    expect(store.saveEntry(letter({ id: newId(), childId: asha.id }))).toBe(true);
    expect(holdsALetter()).toBe(true);
    store.hideChild(asha.id);
    // No active book once the only book is hidden: no book is in front of the person, so no line (BL-2372).
    expect(store.getActiveChild()).toBeNull();
    expect(store.listHiddenChildren().map((c) => c.name)).toEqual(['Asha']);
    expect(holdsALetter()).toBe(false);
    store.unhideChild(asha.id);
    expect(holdsALetter()).toBe(true);
  });

  it('the code step reads the letter signal (a letter in the active book), not useChildren()', () => {
    expect(codeStep).toMatch(/const letterHere = useHoldsALetter\(\);/);
    expect(codeStep).not.toMatch(/useChildren\(\)/);
  });
});
