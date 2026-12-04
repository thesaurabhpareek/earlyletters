/**
 * BL-943 remainder, the wiring half (NS-13 section 3a rule 9, R7 and R8): the real scheduler runs against a fake phone,
 * with the real planner. A letter made today is a store write; the re-plan it starts removes today's pending nudge and
 * keeps tomorrow's (R8). Coming back to the app after the phone's time zone changed re-plans in the new zone: iOS gets
 * calendar triggers with no time zone, so they float with the phone, and Android gets the new zone's instants (R7).
 * The planner half is reminders-zone-and-quiet-hours.test.ts and reminders-backoff.test.ts. Fictional family: Asha.
 * No content is logged. Each describe has a mutant, run by hand and listed in the PR.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Trigger = { type: string; year?: number; month?: number; day?: number; hour?: number; minute?: number; repeats?: boolean; date?: number; timezone?: string; channelId?: string };
type Pending = { identifier: string; content: { title?: string; data?: unknown }; trigger: Trigger };
const h = vi.hoisted(() => ({
  pending: new Map<string, Pending>(),
  os: 'ios' as 'ios' | 'android',
  zone: 'America/Los_Angeles',
  anchor: null as number | null,
  lastSave: null as number | null,
  appState: null as null | ((s: string) => void),
  storeListener: null as null | (() => void),
}));

vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_: string, fn: (s: string) => void) => {
      h.appState = fn;
      return { remove: () => {} };
    },
  },
  Platform: {
    get OS() {
      return h.os;
    },
  },
}));
vi.mock('expo-router', () => ({ router: { navigate: () => {} } }));
vi.mock('expo-notifications', () => ({
  IosAuthorizationStatus: { NOT_DETERMINED: 0, DENIED: 1, AUTHORIZED: 2, PROVISIONAL: 3, EPHEMERAL: 4 },
  IosAlertStyle: { NONE: 0, BANNER: 1, ALERT: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date', CALENDAR: 'calendar' },
  AndroidImportance: { DEFAULT: 3 },
  getPermissionsAsync: async () => ({ granted: true, status: 'granted', canAskAgain: true, ios: { status: 2, alertStyle: 1 } }),
  getAllScheduledNotificationsAsync: async () => [...h.pending.values()].map((p) => ({ ...p })),
  getPresentedNotificationsAsync: async () => [],
  cancelScheduledNotificationAsync: async (id: string) => void h.pending.delete(id),
  scheduleNotificationAsync: async (r: Pending) => {
    h.pending.set(r.identifier, { identifier: r.identifier, content: r.content, trigger: r.trigger });
    return r.identifier;
  },
  setNotificationChannelAsync: async () => {},
  setNotificationCategoryAsync: async () => {},
  setNotificationHandler: () => {},
  getLastNotificationResponse: () => null,
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
}));
vi.mock('../src/lib/store', () => ({
  subscribe: (fn: () => void) => {
    h.storeListener = fn;
    return () => {};
  },
  getSetting: () => null,
  setSetting: () => {},
  deleteSetting: () => {},
}));
vi.mock('../src/lib/app-lock/prefs', () => ({ appLockOn: () => false }));
vi.mock('../src/lib/reminders/prefs', async () => {
  const { DEFAULT_PREFS } = await import('../src/lib/reminders/planner');
  return {
    // Names on and day names on, so no apply reads Notification Center; Asha has no birth date, so only evenings.
    readPrefs: () => ({ ...DEFAULT_PREFS, enabled: true, cadence: 'everyEvening', time: { hour: 20, minute: 30 }, namesOnLockScreen: true }),
    plannerChildren: () => [{ id: 'child-asha', name: 'Asha', birthday: null, included: true }],
    lastOwnSaveAt: () => h.lastSave,
    lastMadeLetter: () => null,
    anchorAt: () => h.anchor,
    dayNamesOn: () => true,
    readOnSince: () => 0,
    writeOnSince: () => {},
    writePrefs: () => {},
  };
});

const { startReminders, setLibraryDaysReaderForTest } = await import('../src/lib/reminders/scheduler');
const { zonedParts, zonedToEpoch, parseIsoDate, isoDate } = await import('../src/lib/reminders/tz');

const LA = 'America/Los_Angeles';
const TOKYO = 'Asia/Tokyo';
const DEBOUNCE = 1200;
const wall = (iso: string, hh: number, mm: number, zone: string) => zonedToEpoch({ ...parseIsoDate(iso)!, hh, mm }, zone);
const NOW = wall('2026-10-05', 12, 0, LA); // Monday noon in Los Angeles
const eveningDates = () => [...h.pending.keys()].filter((id) => id.startsWith('el.evening.')).map((id) => id.slice('el.evening.'.length)).sort();

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0);
}

let stop: () => void = () => {};
const realResolved = Intl.DateTimeFormat.prototype.resolvedOptions;
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  // The phone's zone, as the scheduler reads it (deviceTimeZone reads resolvedOptions().timeZone). The spy answers for
  // every formatter, but tz.ts never calls resolvedOptions, so the explicit-zone maths the test uses is untouched.
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...realResolved.call(this), timeZone: h.zone };
  });
  setLibraryDaysReaderForTest(null);
  Object.assign(h, { os: 'ios', zone: LA, anchor: wall('2026-10-04', 18, 0, LA), lastSave: wall('2026-10-04', 18, 0, LA) });
  h.pending.clear();
  stop = startReminders();
  await settle();
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('[NS-13-R8] no reminder after a made letter, through the store write and the re-plan', () => {
  it('a letter made at noon removes tonight\'s pending nudge and keeps tomorrow\'s, after the store debounce', async () => {
    expect(eveningDates()[0]).toBe('2026-10-05'); // yesterday's letter: tonight is day 1
    h.anchor = NOW;
    h.lastSave = NOW;
    h.storeListener?.();
    await settle();
    expect(eveningDates()[0]).toBe('2026-10-05'); // still inside the quiet time after the write
    await vi.advanceTimersByTimeAsync(DEBOUNCE);
    await settle();
    expect(eveningDates()).not.toContain('2026-10-05');
    expect(eveningDates()[0]).toBe('2026-10-06');
  });

  // A letter made today moves both rules at once (the anchor's day 0 and smart quiet), so the test above passes if either
  // one survives. The two below hold one still and move the other, so each rule is pinned on its own.
  it('smart quiet alone hides tonight: a save at 11:30 today, the anchor left on yesterday (tonight is day 1)', async () => {
    h.lastSave = wall('2026-10-05', 11, 30, LA);
    h.storeListener?.();
    await vi.advanceTimersByTimeAsync(DEBOUNCE);
    await settle();
    expect(eveningDates().length).toBeGreaterThan(0);
    expect(eveningDates()).not.toContain('2026-10-05');
    expect(eveningDates()[0]).toBe('2026-10-06');
  });

  it('the anchor alone hides tonight: reminders turned on again at noon, the last save long past its quiet time', async () => {
    // Yesterday's 18:00 save went quiet until 14:00 today, so smart quiet would allow 20:30; day 0 does not.
    h.anchor = NOW;
    h.storeListener?.();
    await vi.advanceTimersByTimeAsync(DEBOUNCE);
    await settle();
    expect(eveningDates().length).toBeGreaterThan(0);
    expect(eveningDates()).not.toContain('2026-10-05');
    expect(eveningDates()[0]).toBe('2026-10-06');
  });
});

describe('[NS-13-R7] the hour follows the parent, through the scheduler', () => {
  it('iOS: every note is a one-off calendar trigger with no time zone, at the chosen wall-clock hour', () => {
    const notes = [...h.pending.values()];
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) {
      expect(n.trigger.type).toBe('calendar');
      expect(n.trigger.repeats).toBe(false);
      expect(n.trigger).not.toHaveProperty('timezone');
      expect([n.trigger.hour, n.trigger.minute]).toEqual([20, 30]);
    }
  });

  it('iOS: back in the app after flying to Tokyo, the plan follows Tokyo\'s days', async () => {
    // The last letter was Sunday morning, so in Los Angeles (or UTC) Monday 20:30 is still ahead and planned; in Tokyo
    // it is already Tuesday 04:00, so the first evening must be Tuesday's. A plan left in the old zone fails here.
    h.anchor = wall('2026-10-04', 8, 0, LA);
    h.lastSave = h.anchor;
    h.storeListener?.();
    await vi.advanceTimersByTimeAsync(DEBOUNCE);
    await settle();
    expect(eveningDates()[0]).toBe('2026-10-05');
    h.zone = TOKYO;
    h.appState?.('active');
    await settle();
    const today = isoDate(zonedParts(Date.now(), TOKYO));
    expect(today).toBe('2026-10-06');
    const notes = [...h.pending.values()];
    expect(notes.length).toBeGreaterThan(0);
    const dates = notes.map((n) => `${n.trigger.year}-${String(n.trigger.month).padStart(2, '0')}-${String(n.trigger.day).padStart(2, '0')}`).sort();
    expect(dates[0]).toBe('2026-10-06');
    expect(eveningDates()[0]).toBe('2026-10-06');
    for (const n of notes) {
      expect(n.trigger.type).toBe('calendar');
      expect([n.trigger.hour, n.trigger.minute]).toEqual([20, 30]);
    }
  });

  it('Android: date triggers move to the new zone\'s instant at the next foreground, never into its night', async () => {
    stop();
    h.os = 'android';
    h.pending.clear();
    stop = startReminders();
    await settle();
    const before = [...h.pending.values()].map((n) => n.trigger.date!);
    expect(before.length).toBeGreaterThan(0);
    for (const t of before) expect(zonedParts(t, LA).hh * 60 + zonedParts(t, LA).mm).toBe(20 * 60 + 30);
    h.zone = TOKYO;
    h.appState?.('active');
    await settle();
    const after = [...h.pending.values()].map((n) => n.trigger.date!);
    expect(after.length).toBeGreaterThan(0);
    for (const t of after) {
      const p = zonedParts(t, TOKYO);
      expect(p.hh * 60 + p.mm).toBe(20 * 60 + 30);
      expect(before).not.toContain(t);
    }
  });
});
