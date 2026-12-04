/// <reference types="node" />
/**
 * The listing's REMINDERS paragraph and the day reminder's time (BL-1322; NS-46-R46; FR-DAY-08; Q-FD-19). A ticked day
 * arrives in the morning (09:00, clamped into the parent's window), so once a store build turns days on, no public line
 * may say the parent picks the time of every reminder. Today no store profile turns days on, so today's words are true.
 * The new words are the founder's and the CMO's (Q-FD-19): this test does not write them, it only fails until they land.
 * Mutants run by hand (see the PR): turn EXPO_PUBLIC_DAYS on in production; drop the morning check; drop a source.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { storeListing } from '../../../packages/content/src/store.en';
import { supportCopy } from '../../web/src/lib/support/copy';
import { parseDaysFlag } from '../src/lib/reminders/library-days';

const APP = join(__dirname, '..');
const CLAIMS = join(__dirname, '..', '..', '..', 'packages', 'content', 'src', 'store-claims.en.json');

type Line = { where: string; text: string };
function leaves(value: unknown, where: string): Line[] {
  if (typeof value === 'string') return [{ where, text: value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${where}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => leaves(v, `${where}.${k}`));
  return [];
}
const sentences = (lines: readonly Line[]): Line[] =>
  lines.flatMap((l) => l.text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean).map((text) => ({ where: l.where, text })));

/** Every public line about the app: the listing, its metadata file, the claims register and the support page. */
const PUBLIC: Line[] = [
  ...leaves(storeListing, 'storeListing'),
  ...leaves(JSON.parse(readFileSync(join(APP, 'store.config.json'), 'utf8')), 'store.config.json'),
  ...leaves(JSON.parse(readFileSync(CLAIMS, 'utf8')), 'store-claims.en.json'),
  ...leaves(supportCopy, 'supportCopy'),
];

/** The store profiles (what reaches people), and whether each turns library days on. */
const eas = JSON.parse(readFileSync(join(APP, 'eas.json'), 'utf8')) as { build: Record<string, { distribution?: string; env?: Record<string, string> }> };
const STORE_PROFILES = Object.entries(eas.build).filter(([name, p]) => name === 'production' || p.distribution === 'store');
const daysOnInStore = (profiles = STORE_PROFILES) => profiles.some(([, p]) => parseDaysFlag(p.env?.EXPO_PUBLIC_DAYS));

/** The paragraph under REMINDERS in a listing description, or '' when there is none. */
const remindersParagraph = (description: string) => /REMINDERS[^\n]*\n([^\n]+)/.exec(description)?.[1] ?? '';

/**
 * What NS-46-R46 forbids once days are on: a sentence where the parent picks or sets a time that is not scoped to the
 * evening reminder, and a REMINDERS paragraph that does not say a ticked day arrives in the morning.
 */
function misstatements(lines: readonly Line[], description: string, daysOn: boolean): string[] {
  if (!daysOn) return [];
  const out = sentences(lines)
    .filter((s) => /\b(you|parents?)\b[^.]*\b(pick|picks|choose|chooses|set|sets)\b[^.]*\btimes?\b/i.test(s.text) && !/\bevening\b/i.test(s.text))
    .map((s) => `${s.where}: ${s.text}`);
  const para = remindersParagraph(description);
  if (para && !/\bmorning\b/i.test(para)) out.push(`REMINDERS paragraph never says a day you mark arrives in the morning: ${para}`);
  return out;
}

describe('[NS-46-R46] no public line misstates the day reminder time', () => {
  it('reads every public source and the REMINDERS paragraph', () => {
    expect(STORE_PROFILES.map(([n]) => n).sort()).toEqual(expect.arrayContaining(['preview', 'production']));
    expect(remindersParagraph(storeListing.description)).toMatch(/Reminders are off until you turn them on/);
    expect(PUBLIC.some((l) => l.where.startsWith('supportCopy'))).toBe(true);
    expect(PUBLIC.some((l) => l.where.startsWith('store-claims'))).toBe(true);
  });

  it('holds for the store builds as they are: a release that turns days on fails until the words change', () => {
    expect(misstatements(PUBLIC, storeListing.description, daysOnInStore())).toEqual([]);
  });

  it('today no store profile turns library days on, so "You pick the days and the time" is still true', () => {
    expect(daysOnInStore()).toBe(false);
  });

  it('with days on, today\'s words fail on the listing and on the claims register', () => {
    const found = misstatements(PUBLIC, storeListing.description, true);
    expect(found.some((f) => f.startsWith('storeListing.description: You pick the days and the time'))).toBe(true);
    expect(found.some((f) => f.startsWith('store-claims.en.json') && /You pick the days and the time/.test(f))).toBe(true);
    expect(found.some((f) => f.startsWith('REMINDERS paragraph'))).toBe(true);
  });

  it('with days on, words that keep the time to the evening and send a day in the morning pass', () => {
    // A fixture to prove the rule, not proposed listing words (those are Q-FD-19).
    const description = 'REMINDERS, ONLY IF YOU WANT THEM\nReminders are off until you turn them on. You pick the evening reminder\'s days and time. A day you mark arrives in the morning.\n';
    expect(misstatements([{ where: 'fixture', text: description }], description, true)).toEqual([]);
  });

  it('a profile that turns days on is seen as on', () => {
    expect(daysOnInStore([['production', { env: { EXPO_PUBLIC_DAYS: 'on' } }]])).toBe(true);
    expect(daysOnInStore([['production', { env: { EXPO_PUBLIC_DAYS: 'off' } }]])).toBe(false);
  });
});
