/// <reference types="node" />
/**
 * BL-943 remainder (NS-13 section 3a, rules 6 and the "travel across time zones" row): the hour follows the phone's
 * time zone, and no reminder of any class is planned between 21:30 and 07:00 local, whatever time is stored, whatever
 * the zone, and whatever the hour the plan is made. Pure: the planner and the clamp, with an injected clock and zone.
 * The device half of R7 (a real zone change on a phone) is DJ-N5 in docs/qa/DEVICE_TEST_PLAN.md. The spring-forward
 * hour is BL-1191's test, not this one. Fictional family: Asha. Each describe has a mutant, run by hand and listed in
 * the PR.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BIRTHDAY_TIME,
  clampReminderTime,
  DEFAULT_PREFS,
  EARLIEST_MINUTES,
  LATEST_MINUTES,
  planReminders,
  STEP_MINUTES,
  type PlannedNotification,
  type PlannerChild,
  type ReminderPrefs,
  type ReminderWindow,
} from '../src/lib/reminders/planner';
import { isoDate, parseIsoDate, zonedParts, zonedToEpoch } from '../src/lib/reminders/tz';

const LA = 'America/Los_Angeles';
const NY = 'America/New_York';
const TOKYO = 'Asia/Tokyo';
// Zones with whole, half and quarter hour offsets, both hemispheres, and either side of the date line.
const ZONES = [LA, NY, 'Europe/London', 'Asia/Kolkata', 'Asia/Kathmandu', TOKYO, 'Australia/Adelaide', 'Pacific/Auckland', 'Pacific/Chatham', 'Pacific/Honolulu'];

// Asha's first birthday (20 Oct) falls inside the 35 days of early October; with the second birth date a month note
// (8 Oct) does instead. Between them every class this card plans is planned.
const asha: PlannerChild = { id: 'child-asha', name: 'Asha', birthday: '2025-10-20', included: true };
const ashaMonths: PlannerChild = { ...asha, birthday: '2026-03-08' };

const minutesOf = (n: PlannedNotification, zone: string) => {
  const p = zonedParts(n.fireAt, zone);
  return p.hh * 60 + p.mm;
};
const localDate = (n: PlannedNotification, zone: string) => isoDate(zonedParts(n.fireAt, zone));

function plan(
  now: number,
  timeZone: string,
  prefs: Partial<ReminderPrefs> = {},
  extra: { anchorAt?: number | null; window?: ReminderWindow; child?: PlannerChild } = {},
) {
  return planReminders({
    now,
    timeZone,
    prefs: { ...DEFAULT_PREFS, enabled: true, cadence: 'everyEvening', ...prefs },
    children: [extra.child ?? asha],
    anchorAt: extra.anchorAt === undefined ? now : extra.anchorAt,
    lastSaveAt: null,
    lastForegroundAt: null,
    window: extra.window,
  });
}

/** An instant given as a wall-clock time in a zone. */
const wall = (iso: string, hh: number, mm: number, zone: string) => zonedToEpoch({ ...parseIsoDate(iso)!, hh, mm }, zone);

describe('[NS-13-R7] the hour follows the parent', () => {
  it('in every zone, each evening nudge fires at the chosen wall-clock hour of that zone, on that zone\'s date', () => {
    const now = Date.parse('2026-10-05T15:00:00.000Z');
    for (const zone of ZONES) {
      const p = plan(now, zone, { time: { hour: 19, minute: 45 } });
      const evenings = p.filter((n) => n.kind === 'evening');
      expect(evenings.length, zone).toBeGreaterThan(0);
      for (const n of evenings) {
        expect(minutesOf(n, zone), `${zone} ${n.date}`).toBe(19 * 60 + 45);
        expect([n.hour, n.minute], `${zone} ${n.date}`).toEqual([19, 45]);
        expect(localDate(n, zone), zone).toBe(n.date);
      }
    }
  });

  it('a re-plan at the same instant in a new zone moves every note to the new zone\'s wall clock, the dates with it', () => {
    // Asha's parent made a letter in Los Angeles on Monday morning, then flew to Tokyo.
    const anchor = wall('2026-10-05', 9, 0, LA);
    const now = wall('2026-10-05', 17, 0, LA); // 09:00 on Tuesday in Tokyo
    const before = plan(now, LA, {}, { anchorAt: anchor });
    const after = plan(now, TOKYO, {}, { anchorAt: anchor });
    expect(before.filter((n) => n.kind === 'evening')[0]?.date).toBe('2026-10-06');
    // In Tokyo the anchor's local day is still Tuesday 6 Oct 01:00, so day 1 is Wednesday; tonight is day 0.
    expect(after.filter((n) => n.kind === 'evening')[0]?.date).toBe('2026-10-07');
    for (const n of after) {
      expect(localDate(n, TOKYO)).toBe(n.date);
      expect([n.hour, n.minute]).toEqual([zonedParts(n.fireAt, TOKYO).hh, zonedParts(n.fireAt, TOKYO).mm]);
    }
    // The two plans do not share an instant for the same chosen hour: the zone, not the instant, decides.
    const instants = new Set(before.map((n) => n.fireAt));
    expect(after.filter((n) => n.kind === 'evening').some((n) => instants.has(n.fireAt))).toBe(false);
  });

  it('flying east late in the evening: no note lands in the new zone\'s night, tonight included', () => {
    // 20:00 in Los Angeles is 23:00 in New York: a nudge planned for 20:30 tonight would be the night in New York.
    const now = wall('2026-10-05', 20, 0, LA);
    const anchor = wall('2026-10-04', 9, 0, LA);
    const inLa = plan(now, LA, { time: { hour: 20, minute: 30 } }, { anchorAt: anchor });
    expect(inLa.some((n) => n.date === '2026-10-05')).toBe(true);
    const inNy = plan(now, NY, { time: { hour: 20, minute: 30 } }, { anchorAt: anchor });
    expect(inNy.length).toBeGreaterThan(0);
    expect(inNy.some((n) => n.date === '2026-10-05')).toBe(false);
    for (const n of inNy) {
      expect(n.fireAt).toBeGreaterThan(now);
      const m = minutesOf(n, NY);
      expect(m).toBeGreaterThanOrEqual(EARLIEST_MINUTES);
      expect(m).toBeLessThanOrEqual(LATEST_MINUTES);
    }
  });
});

describe('[NS-13-R30] quiet hours hold', () => {
  it('every stored minute of the day clamps inside 07:00 to 21:30 on a 15-minute step; a time already there is kept', () => {
    for (let minuteOfDay = 0; minuteOfDay < 24 * 60; minuteOfDay++) {
      const asked = { hour: Math.floor(minuteOfDay / 60), minute: minuteOfDay % 60 };
      const { time, clamped } = clampReminderTime(asked);
      const m = time.hour * 60 + time.minute;
      expect(m, `${asked.hour}:${asked.minute}`).toBeGreaterThanOrEqual(EARLIEST_MINUTES);
      expect(m, `${asked.hour}:${asked.minute}`).toBeLessThanOrEqual(LATEST_MINUTES);
      expect(m % STEP_MINUTES, `${asked.hour}:${asked.minute}`).toBe(0);
      expect(clamped, `${asked.hour}:${asked.minute}`).toBe(minuteOfDay < EARLIEST_MINUTES || minuteOfDay > LATEST_MINUTES);
      if (!clamped && minuteOfDay % STEP_MINUTES === 0) expect(m).toBe(minuteOfDay);
    }
  });

  it('a stored time outside the window puts every evening at the nearest edge, in every zone, and no note outside it', () => {
    const now = Date.parse('2026-10-05T15:00:00.000Z');
    const cases: [{ hour: number; minute: number }, number][] = [
      [{ hour: 23, minute: 45 }, LATEST_MINUTES],
      [{ hour: 21, minute: 31 }, LATEST_MINUTES],
      [{ hour: 2, minute: 0 }, EARLIEST_MINUTES],
      [{ hour: 6, minute: 59 }, EARLIEST_MINUTES],
    ];
    for (const zone of ZONES) {
      for (const [time, edge] of cases) {
        const p = plan(now, zone, { time });
        const evenings = p.filter((n) => n.kind === 'evening');
        expect(evenings.length, `${zone} ${time.hour}:${time.minute}`).toBeGreaterThan(0);
        for (const n of evenings) expect(minutesOf(n, zone), `${zone} ${time.hour}:${time.minute}`).toBe(edge);
        for (const n of p) {
          const m = minutesOf(n, zone);
          expect(m, `${zone} ${n.kind} ${n.date}`).toBeGreaterThanOrEqual(EARLIEST_MINUTES);
          expect(m, `${zone} ${n.kind} ${n.date}`).toBeLessThanOrEqual(LATEST_MINUTES);
        }
      }
    }
  });

  it('a plan made at any hour of the day, in any zone, holds nothing in the night, month and birthday notes included', () => {
    const kinds = new Set<string>();
    for (const zone of ZONES) {
      for (let hour = 0; hour < 24; hour += 1) {
        const now = wall('2026-10-05', hour, 10, zone);
        const anchorAt = wall('2026-10-03', 9, 0, zone);
        const notes = [asha, ashaMonths].flatMap((child) => plan(now, zone, { time: { hour: 21, minute: 30 } }, { anchorAt, child }));
        for (const n of notes) {
          kinds.add(n.kind);
          const m = minutesOf(n, zone);
          expect(m, `${zone} ${hour}h ${n.kind} ${n.date}`).toBeGreaterThanOrEqual(EARLIEST_MINUTES);
          expect(m, `${zone} ${hour}h ${n.kind} ${n.date}`).toBeLessThanOrEqual(LATEST_MINUTES);
          expect(m % STEP_MINUTES).toBe(0);
          expect(n.fireAt).toBeGreaterThan(now);
        }
      }
    }
    // The sweep reached every class this card plans, so the bound is not vacuous.
    expect([...kinds].sort()).toEqual(['birthday', 'evening', 'monthAge']);
  });

  it('a narrower window narrows every class: the birthday note moves to the window\'s first slot', () => {
    const window = { earliest: 10 * 60, latest: 20 * 60 };
    expect(BIRTHDAY_TIME.hour * 60 + BIRTHDAY_TIME.minute).toBeLessThan(window.earliest);
    const now = wall('2026-10-05', 8, 0, LA);
    const p = plan(now, LA, { time: { hour: 21, minute: 0 } }, { anchorAt: wall('2026-10-05', 7, 0, LA), window });
    const birthday = p.find((n) => n.kind === 'birthday');
    expect(birthday?.date).toBe('2026-10-20');
    expect(minutesOf(birthday!, LA)).toBe(window.earliest);
    for (const n of p) {
      expect(minutesOf(n, LA)).toBeGreaterThanOrEqual(window.earliest);
      expect(minutesOf(n, LA)).toBeLessThanOrEqual(window.latest);
    }
  });

  it('both time pickers offer only 07:00 to 21:30 in 15-minute steps, and clamp what they return', () => {
    // A source check: what the picker shows is the platform's; this pins the bounds and the clamp each screen passes it.
    const files = ['../src/app/settings/reminders.tsx', '../src/components/asks/reminder-prime-ask.tsx'];
    for (const f of files) {
      const src = readFileSync(join(__dirname, f), 'utf8');
      expect(src, f).toMatch(/minuteInterval=\{15\}/);
      expect(src, f).toMatch(/minimumDate=\{\w+\((\{ hour: )?7(, minute: |, )0( \})?\)\}/);
      expect(src, f).toMatch(/maximumDate=\{\w+\((\{ hour: )?21(, minute: |, )30( \})?\)\}/);
      expect(src, f).toMatch(/clampReminderTime\(\{ hour: d\.getHours\(\), minute: d\.getMinutes\(\) \}\)/);
    }
  });
});
