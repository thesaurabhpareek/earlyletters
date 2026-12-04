/**
 * BL-2287, rulings CPO-106 and CDesO-67 (docs/agents/exec/RULINGS.md): the signed-in Erase words. A signed-in phone
 * offers Delete your account or Erase this phone only; when something is only on this phone it offers a copy first,
 * then erases anyway behind a confirm that names what goes. Ten keys are CDesO-67's words as written; three are the
 * same lines with pictures named, for a build where pictures are on ("with pictures on" and "pictures named when on").
 * The server holds no recording and no picture (ADR 0028), so no line may say either stays in the account.
 */
import { describe, expect, it } from 'vitest';
import { en } from '../src';

const e = en.settings.erase;

const RULED = {
  signedInIntro: 'You can delete your account, or erase this phone only and keep your account. If you keep it, your letters come back when you sign in again.',
  thisPhoneOnly: 'Erase this phone only',
  signedInBody: "This removes every book, letter and recording from this iPhone, and your settings. Letters in your account stay there. Recordings aren't saved to your account, so they don't come back.",
  signedInLedgerLine: "Your free letters don't start again, because the letters in your account still count.",
  sendingLast: 'Sending your newest letters first.',
  onlyHere: "Some things on this phone aren't in your account: recordings, and any letters your account doesn't have. Erasing this phone removes them, and signing in again won't bring them back.",
  notDrained: "You're signed out, and nothing was erased. Your newest letters are still on this phone. They're sent the next time you sign in to this account.",
  thisPhoneOnlyConfirmTitle: 'Erase this phone only?',
  thisPhoneOnlyConfirmBody: 'Your letters come back when you sign in again.',
  onlyHereConfirmBody: "Recordings and any letters your account doesn't have are erased from this phone. This can't be undone.",
} as const;

const PICTURES = {
  signedInBodyPictures: "This removes every book, letter, recording and picture from this iPhone, and your settings. Letters in your account stay there. Recordings and pictures aren't saved to your account, so they don't come back.",
  onlyHerePictures: "Some things on this phone aren't in your account: recordings, pictures and any letters your account doesn't have. Erasing this phone removes them, and signing in again won't bring them back.",
  onlyHereConfirmBodyPictures: "Recordings, pictures and any letters your account doesn't have are erased from this phone. This can't be undone.",
} as const;

const ALL = { ...RULED, ...PICTURES };
const words = (s: string) => s.toLowerCase().replace(/[^a-z' ]/g, ' ').split(/\s+/).filter(Boolean);

describe('[BL-2287][CDesO-67] the signed-in Erase words', () => {
  it('the ten ruled keys are CDesO-67 word for word', () => {
    expect(Object.keys(RULED)).toHaveLength(10);
    for (const [key, line] of Object.entries(RULED)) expect(e[key as keyof typeof e], key).toBe(line);
  });

  it('the three pictures-on lines are word for word too', () => {
    for (const [key, line] of Object.entries(PICTURES)) expect(e[key as keyof typeof e], key).toBe(line);
  });

  it('each pictures-on line adds only picture words to its pictures-off line', () => {
    const pairs = [
      ['signedInBody', 'signedInBodyPictures'],
      ['onlyHere', 'onlyHerePictures'],
      ['onlyHereConfirmBody', 'onlyHereConfirmBodyPictures'],
    ] as const;
    for (const [off, on] of pairs) {
      const offWords = new Set(words(e[off]));
      const added = words(e[on]).filter((w) => !offWords.has(w));
      expect(added.length, on).toBeGreaterThan(0);
      for (const w of added) expect(w, on).toMatch(/^pictures?$/);
    }
  });

  it('the pictures-off lines never name pictures', () => {
    for (const key of Object.keys(RULED)) expect(e[key as keyof typeof e], key).not.toMatch(/picture|photo/i);
  });

  it('no line says a recording or a picture stays in or comes back from the account', () => {
    for (const [key, line] of Object.entries(ALL)) {
      for (const sentence of line.split(/(?<=[.?])\s+/)) {
        if (/recording|picture/i.test(sentence) && /account/i.test(sentence)) {
          expect(sentence, key).toMatch(/aren't|isn't|doesn't|don't|won't|erased|removes/);
        }
      }
    }
  });

  it('no signed-in line reuses a signed-out claim that is false here', () => {
    for (const [key, line] of Object.entries(ALL)) {
      expect(line, key).not.toContain('We hold no copy');
      expect(line, key).not.toContain('Nothing is sent anywhere');
      expect(line, key).not.toContain('start again.');
    }
    // The signed-out lines are unchanged and stay separate keys.
    expect(e.body).toBe('This removes every book, letter and recording from this iPhone, and your settings. We hold no copy.');
    expect(e.freeLetters).toBe('Your free letters start again.');
  });

  it('the confirm sheet reuses the existing buttons, so the default keeps everything', () => {
    expect(e.back).toBe('Keep everything');
    expect(e.confirmButton).toBe('Erase');
  });
});
