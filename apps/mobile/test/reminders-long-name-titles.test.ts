/**
 * FR-NTC-10, BL-2323: a named title at most 40 characters and a body at most 110, with names up to CHILD_NAME_MAX (60).
 * CTO ruling (confirmed by CPO and CDesO, exec read 4 Dec 2026): a named line that would pass its limit uses the same note's existing
 * names-off line instead. Never cut, never new words, no lower name limit. Lengths are `String.length`, as the
 * FR-NTC-10 test in reminders-notification-words.test.ts counts. Fixtures: the fictional family Asha, with Avi.
 */
import { CHILD_NAME_MAX } from '@scribe/core';
import { en } from '@scribe/content';
import { describe, expect, it } from 'vitest';
import { reminderCopy } from '../src/lib/reminders/copy';
import { DEFAULT_PREFS, planReminders, type PlanInput, type PlannedNotification, type PlannerChild, type ReminderPrefs } from '../src/lib/reminders/planner';
import { parseIsoDate, zonedToEpoch } from '../src/lib/reminders/tz';

const LA = 'America/Los_Angeles';
const N = reminderCopy.neutral;
/** An invented name built from the Asha family, exactly CHILD_NAME_MAX long. */
const LONG = 'Asha Zoya Kiran Neelambari Avantika Ashalata Zoyamani Kirana';
const LONG_AVI = 'Avi Neel Zoya Kiranmala Ashavari Neelambari Avantika Zoyaman';

const at = (iso: string, hh: number, mm: number): number => zonedToEpoch({ ...parseIsoDate(iso)!, hh, mm }, LA);
const child = (name: string, birthday: string | null, id = 'child-asha'): PlannerChild => ({ id, name, birthday, included: true });

function plan(p: Omit<Partial<PlanInput>, 'prefs'> & { prefs?: Partial<ReminderPrefs> }): PlannedNotification[] {
  return planReminders({
    now: p.now ?? at('2026-10-05', 12, 0),
    timeZone: LA,
    children: p.children ?? [],
    horizonDays: p.horizonDays,
    monthHorizonDays: p.monthHorizonDays,
    select: p.select,
    prefs: { ...DEFAULT_PREFS, enabled: true, namesOnLockScreen: true, ...p.prefs },
  });
}

/** The first evening nudge with this catalogue variant, for one child with this name (no birth date: no month notes). */
function evening(variant: number, name: string): PlannedNotification {
  const p = plan({ children: [child(name, null)], prefs: { cadence: 'everyEvening' }, horizonDays: 3, select: () => `floor.${variant}` });
  const n = p.find((x) => x.kind === 'evening');
  expect(n?.variant).toBe(variant);
  return n!;
}

/** The birthday note for these children, all born on 2026-03-08. */
function birthday(...names: string[]): PlannedNotification {
  const children = names.map((name, i) => child(name, '2026-03-08', `child-${i}`));
  const n = plan({ now: at('2027-03-01', 12, 0), children, prefs: { cadence: 'off' }, monthHorizonDays: 20 }).find((x) => x.kind === 'birthday');
  return n!;
}

/** The month note on 2026-10-08 for these children, all born on 2026-03-08 (month 7 for each). */
function month(...names: string[]): PlannedNotification {
  const children = names.map((name, i) => child(name, '2026-03-08', `child-${i}`));
  return plan({ children, prefs: { cadence: 'off' }, monthHorizonDays: 10 }).find((x) => x.kind === 'monthAge' && x.date === '2026-10-08')!;
}

describe('[FR-NTC-10] [BL-2323] a named line that would pass its limit uses the names-off line', () => {
  it('the fixture name is the longest a child may have', () => {
    expect(LONG.length).toBe(CHILD_NAME_MAX);
    expect(LONG_AVI.length).toBe(CHILD_NAME_MAX);
  });

  it('evening variant 0 ("A minute for {child}?") with a 60-character name: the names-off title, the named body kept', () => {
    const n = evening(0, LONG);
    expect(n.title).toBe(N.evening[0].title);
    expect(n.title.length).toBeLessThanOrEqual(40);
    // The body fits (108) so it keeps the name: only the line that would pass its limit changes.
    expect(n.body).toBe(en.notifications.evening[0].body.replace('{child}', LONG));
    expect(n.body.length).toBeLessThanOrEqual(110);
  });

  it("evening variant 2 (\"A minute for {child}'s book?\") with a 60-character name: the names-off title", () => {
    const n = evening(2, LONG);
    expect(n.title).toBe(N.evening[2].title);
    expect(n.body).toBe(en.notifications.evening[2].body);
  });

  it('evening variant 5 ("Say a few words to {child}") with a 60-character name: the names-off title', () => {
    const n = evening(5, LONG);
    expect(n.title).toBe(N.evening[5].title);
    expect(n.body).toBe(en.notifications.evening[5].body);
  });

  it('a birthday ("Happy birthday to {child}") with a 60-character name: the names-off birthday title', () => {
    const n = birthday(LONG);
    expect(n.title).toBe(N.birthday.title);
    expect(n.body).toBe(en.notifications.birthday.body);
  });

  it('a shared birthday whose joined names pass 40: the names-off title for two or more books', () => {
    const n = birthday('Asha Zoyamani', 'Avi Neelambari');
    expect(`Happy birthday to Asha Zoyamani and Avi Neelambari`.length).toBeGreaterThan(40);
    expect(n.title).toBe(N.birthdays.title);
  });

  it('a shared month whose joined names pass 110 in the body: the names-off body, the month title kept', () => {
    const n = month(LONG, LONG_AVI);
    expect(n.title).toBe(en.notifications.monthOpen.title.replace('{month}', '7'));
    expect(n.body).toBe(N.lockBody);
  });

  it('every planned line stays inside the limits with 60-character names, across all eight evening variants', () => {
    for (let v = 0; v < 8; v++) {
      const n = evening(v, LONG);
      expect(n.title.length, `variant ${v}`).toBeLessThanOrEqual(40);
      expect(n.body.length, `variant ${v}`).toBeLessThanOrEqual(110);
    }
    for (const n of [birthday(LONG), birthday(LONG, LONG_AVI), month(LONG), month(LONG, LONG_AVI)]) {
      expect(n.title.length, n.kind).toBeLessThanOrEqual(40);
      expect(n.body.length, n.kind).toBeLessThanOrEqual(110);
    }
  });
});

describe('[FR-NTC-10] [BL-2323] a name that fits still shows', () => {
  it('Asha is named in every title and body that names a child', () => {
    expect(evening(0, 'Asha').title).toBe('A minute for Asha?');
    expect(evening(2, 'Asha').title).toBe("A minute for Asha's book?");
    expect(evening(5, 'Asha').title).toBe('Say a few words to Asha');
    expect(evening(0, 'Asha').body).toContain('Asha');
    expect(birthday('Asha').title).toBe('Happy birthday to Asha');
    expect(birthday('Asha', 'Avi').title).toBe('Happy birthday to Asha and Avi');
    expect(month('Asha').body).toBe("A new month in Asha's book is open.");
    expect(month('Asha', 'Avi').body).toBe('A new month is open for Asha and Avi.');
  });

  it('at exactly 40 the name stays; one character more and the names-off title is used', () => {
    // "A minute for " and "?" leave 26 characters for the name; "Happy birthday to " leaves 22.
    const fits = 'Asha Zoya Kiran Neel Avika'; // 26
    expect(fits.length).toBe(26);
    expect(evening(0, fits).title).toBe(`A minute for ${fits}?`);
    expect(evening(0, `${fits}a`).title).toBe(N.evening[0].title);
    const fitsBirthday = 'Asha Zoya Kiran Neelam'; // 22
    expect(fitsBirthday.length).toBe(22);
    expect(birthday(fitsBirthday).title).toBe(`Happy birthday to ${fitsBirthday}`);
    expect(birthday(`${fitsBirthday}a`).title).toBe(N.birthday.title);
  });

  it('at exactly 110 the named body stays; one character more and the names-off body is used', () => {
    // "A new month is open for ", " and " and "." leave 80 characters for the two names.
    const first = 'Asha Zoya Kiran Neelambari Avantika Asha'; // 40
    const second = 'Avi Neel Zoya Kiranmala Ashavari Neelamb'; // 40
    expect(first.length + second.length).toBe(80);
    const exact = month(first, second);
    expect(exact.body).toBe(`A new month is open for ${first} and ${second}.`);
    expect(exact.body.length).toBe(110);
    const over = month(first, `${second}a`);
    expect(over.body).toBe(N.lockBody);
    expect(over.title).toBe(en.notifications.monthOpen.title.replace('{month}', '7'));
  });

  it('names off is unchanged: the names-off lines, whatever the name length', () => {
    const p = plan({ children: [child(LONG, null)], prefs: { cadence: 'everyEvening', namesOnLockScreen: false }, horizonDays: 3, select: () => 'floor.0' });
    const n = p.find((x) => x.kind === 'evening')!;
    expect(n.title).toBe(N.evening[0].title);
    expect(n.body).toBe(N.evening[0].body);
  });
});
