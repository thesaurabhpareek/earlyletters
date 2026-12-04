/**
 * [BL-1260] ER-B07: the impression hook. At least half visible for one second, once per surface per foreground
 * session, the counter in memory only. Every test runs on a fake clock; the dedupe is the real `createBasics` rule
 * (BL-2122), and the session is the real lifecycle definition (cold start, or 30 minutes or more away).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createAnalytics,
  createBasics,
  createLifecycle,
  memoryStorage,
  recordingProvider,
  SESSION_GAP_MS,
  type Analytics,
  type RouteValue,
  type SurfaceId,
  type TrackResult,
} from '@scribe/analytics';
import {
  createImpressionWatch,
  IMPRESSION_MIN_FRACTION,
  IMPRESSION_MIN_MS,
  startForegroundSession,
  visibleFraction,
  type ImpressionClock,
} from '../src/lib/analytics/impression.logic';
import { stripComments } from './helpers/strip-comments';

/** A fake clock: time moves only when the test says so, and due timers run in order. */
function fakeClock(start = 1_000_000): ImpressionClock & { advance(ms: number): void; pending(): number } {
  let t = start;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout(fn, ms) {
      const id = ++seq;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id as number);
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        timers.delete(due[0]);
        t = due[1].at;
        due[1].fn();
      }
      t = end;
    },
    pending: () => timers.size,
  };
}

type Call = [string, Record<string, unknown>];

/** A stand-in for the client: records what was asked and answers as a granted client would. */
function recorder(answer: TrackResult = 'queued') {
  const calls: Call[] = [];
  const analytics: Pick<Analytics, 'track'> = {
    track: ((name: string, props: Record<string, unknown>) => {
      calls.push([name, props]);
      return answer;
    }) as Analytics['track'],
  };
  return { analytics, calls };
}

function setup(opts: { surface?: SurfaceId; route?: RouteValue | null; answer?: TrackResult } = {}) {
  const clock = fakeClock();
  const { analytics, calls } = recorder(opts.answer);
  const basics = createBasics(analytics);
  const route = opts.route === undefined ? ('tonight' as RouteValue) : opts.route;
  const watch = (surface: SurfaceId = opts.surface ?? 'reminder_card') =>
    createImpressionWatch({ surface, route: () => route, impress: basics.impress, clock });
  return { clock, calls, basics, watch };
}

const impressions = (calls: Call[]) => calls.filter(([name]) => name === 'surface_impressed');

describe('[BL-1260] ER-B07 the half-visible boundary', () => {
  it('the threshold is half and the time is one second', () => {
    expect(IMPRESSION_MIN_FRACTION).toBe(0.5);
    expect(IMPRESSION_MIN_MS).toBe(1000);
  });

  it('49% visible never fires, however long it stays', () => {
    const { clock, calls, watch } = setup();
    watch().see(0.49);
    clock.advance(60_000);
    expect(impressions(calls)).toEqual([]);
    expect(clock.pending()).toBe(0);
  });

  it('exactly 50% visible fires after one second', () => {
    const { clock, calls, watch } = setup();
    watch().see(0.5);
    clock.advance(1000);
    expect(impressions(calls)).toHaveLength(1);
  });

  it('a measured view at exactly half inside the window counts; one pixel less does not', () => {
    const viewport = { x: 0, y: 0, width: 400, height: 800 };
    expect(visibleFraction({ x: 0, y: 700, width: 400, height: 200 }, viewport)).toBe(0.5);
    expect(visibleFraction({ x: 0, y: 701, width: 400, height: 200 }, viewport)).toBeLessThan(0.5);
    expect(visibleFraction({ x: 0, y: 100, width: 400, height: 200 }, viewport)).toBe(1);
    expect(visibleFraction({ x: 0, y: 900, width: 400, height: 200 }, viewport)).toBe(0);
    expect(visibleFraction({ x: 0, y: 0, width: 0, height: 0 }, viewport)).toBe(0);
  });

  it('a fraction that is not a number counts as hidden', () => {
    const { clock, calls, watch } = setup();
    const w = watch();
    w.see(Number.NaN);
    clock.advance(2000);
    w.see(undefined as unknown as number);
    clock.advance(2000);
    expect(impressions(calls)).toEqual([]);
  });
});

describe('[BL-1260] ER-B07 the one-second boundary', () => {
  it('999 ms does not fire; 1000 ms does', () => {
    const { clock, calls, watch } = setup();
    watch().see(0.8);
    clock.advance(999);
    expect(impressions(calls)).toEqual([]);
    clock.advance(1);
    expect(impressions(calls)).toHaveLength(1);
  });

  it('dropping below half clears the pending timer, not only ignores it', () => {
    const { clock, calls, watch } = setup();
    const w = watch();
    w.see(1);
    expect(clock.pending()).toBe(1);
    w.see(0.2);
    expect(clock.pending()).toBe(0);
    w.see(1);
    w.see(0.9);
    expect(clock.pending()).toBe(1);
    clock.advance(1000);
    expect(clock.pending()).toBe(0);
    expect(impressions(calls)).toHaveLength(1);
  });

  it('dropping below half resets the timer', () => {
    const { clock, calls, watch } = setup();
    const w = watch();
    w.see(0.9);
    clock.advance(900);
    w.see(0.3);
    clock.advance(50);
    w.see(0.9);
    clock.advance(999);
    expect(impressions(calls)).toEqual([]);
    clock.advance(1);
    expect(impressions(calls)).toHaveLength(1);
  });

  it('moving between visible fractions at or above half does not restart the second', () => {
    const { clock, calls, watch } = setup();
    const w = watch();
    w.see(0.6);
    clock.advance(500);
    w.see(1);
    clock.advance(500);
    expect(impressions(calls)).toHaveLength(1);
  });

  it('leaving the foreground stops the second, and coming back starts it from zero', () => {
    const { clock, calls, watch } = setup();
    const w = watch();
    w.see(1);
    clock.advance(800);
    w.setActive(false);
    expect(clock.pending()).toBe(0);
    clock.advance(5000);
    expect(impressions(calls)).toEqual([]);
    w.setActive(true);
    clock.advance(999);
    expect(impressions(calls)).toEqual([]);
    clock.advance(1);
    expect(impressions(calls)).toHaveLength(1);
  });

  it('unmounting stops the timer and nothing fires after', () => {
    const { clock, calls, watch } = setup();
    const w = watch();
    w.see(1);
    clock.advance(500);
    w.dispose();
    w.see(1);
    clock.advance(5000);
    expect(impressions(calls)).toEqual([]);
    expect(clock.pending()).toBe(0);
  });

  it('a screen with no route sends nothing', () => {
    const { clock, calls, watch } = setup({ route: null });
    watch().see(1);
    clock.advance(2000);
    expect(calls).toEqual([]);
  });
});

describe('[BL-1260] ER-B07 once per surface per foreground session, the basics.ts rule', () => {
  it('a surface seen again in the same session is not sent again, from the same mount or a new one', () => {
    const { clock, calls, watch } = setup();
    const w = watch();
    w.see(1);
    clock.advance(1000);
    w.see(0);
    w.see(1);
    clock.advance(5000);
    const again = watch();
    again.see(1);
    clock.advance(5000);
    expect(impressions(calls)).toHaveLength(1);
  });

  it('one unbroken run asks once, even while the client keeps dropping it', () => {
    const { clock, calls, watch } = setup({ answer: 'dropped_no_consent' });
    watch().see(1);
    clock.advance(10_000);
    expect(impressions(calls)).toHaveLength(1);
  });

  it('a new foreground session allows the surface again', () => {
    const { clock, calls, basics, watch } = setup();
    const w = watch();
    w.see(1);
    clock.advance(1000);
    basics.newSession();
    w.see(0);
    w.see(1);
    clock.advance(1000);
    expect(impressions(calls)).toHaveLength(2);
  });

  it('different surfaces are independent', () => {
    const { clock, calls, watch } = setup();
    const a = watch('reminder_card');
    const b = watch('invite_card');
    a.see(1);
    clock.advance(600);
    b.see(1);
    clock.advance(400);
    expect(impressions(calls).map(([, p]) => p.surface)).toEqual(['reminder_card']);
    clock.advance(600);
    expect(impressions(calls).map(([, p]) => p.surface)).toEqual(['reminder_card', 'invite_card']);
    a.see(0);
    a.see(1);
    clock.advance(2000);
    expect(impressions(calls)).toHaveLength(2);
  });

  it('the session follows the lifecycle: back within 30 minutes keeps the dedupe, 30 minutes or more away resets it', async () => {
    const clock = fakeClock();
    const { analytics, calls } = recorder();
    const basics = createBasics(analytics);
    const lifecycle = createLifecycle({ analytics: { ...analytics, flush: async () => {} }, storage: memoryStorage(), now: clock.now });
    await lifecycle.launch();
    const w = createImpressionWatch({ surface: 'keep_sheet', route: () => 'review', impress: basics.impress, clock });
    const visit = () => {
      w.setActive(true);
      w.see(1);
      clock.advance(1000);
      w.setActive(false);
    };
    visit();
    await lifecycle.background();
    clock.advance(SESSION_GAP_MS - 1);
    expect(await startForegroundSession(lifecycle, basics)).toBe(false);
    visit();
    expect(impressions(calls)).toHaveLength(1);
    await lifecycle.background();
    clock.advance(SESSION_GAP_MS);
    expect(await startForegroundSession(lifecycle, basics)).toBe(true);
    visit();
    expect(impressions(calls)).toHaveLength(2);
  });
});

describe('[BL-1260] ER-B07 the counter lives in memory only', () => {
  it('a new process (a fresh basics) counts the surface again: nothing was kept between them', () => {
    const clock = fakeClock();
    const { analytics, calls } = recorder();
    for (let run = 0; run < 2; run++) {
      const basics = createBasics(analytics);
      createImpressionWatch({ surface: 'tonight_prompt', route: () => 'tonight', impress: basics.impress, clock }).see(1);
      clock.advance(1000);
    }
    expect(impressions(calls)).toHaveLength(2);
  });

  it('impressions write nothing to device storage', async () => {
    const clock = fakeClock();
    const storage = memoryStorage();
    const provider = recordingProvider();
    const analytics = createAnalytics({ provider, storage, randomId: () => 'a1b2c3d4-0000-4000-8000-000000000001', flushIntervalMs: 0 });
    await analytics.init();
    // Granted first, so the impression is really sent; the consent write happens before the snapshot.
    await analytics.grant();
    const before = JSON.stringify(storage.dump());
    const basics = createBasics(analytics);
    const w = createImpressionWatch({ surface: 'invite_card', route: () => 'family', impress: basics.impress, clock });
    w.see(1);
    clock.advance(1000);
    w.see(0);
    w.see(1);
    clock.advance(1000);
    await analytics.flush();
    expect(provider.captured().filter((c) => c.event === 'surface_impressed')).toHaveLength(1);
    expect(JSON.stringify(storage.dump())).toBe(before);
  });

  it('the hook stops the second on a screen that is not focused, and makes its watch inside the effect', () => {
    const src = stripComments(readFileSync(join(__dirname, '../src/lib/analytics/use-impression.ts'), 'utf8'));
    expect(src).toMatch(/useIsFocused\(\)/);
    expect(src).toMatch(/setActive\(foreground\.current && focused/);
    expect(src).not.toMatch(/useMemo/);
  });

  it('the hook and its core import no store, settings, file or SDK module, and name no autocapture or replay', () => {
    for (const f of ['impression.logic.ts', 'use-impression.ts']) {
      const src = stripComments(readFileSync(join(__dirname, '../src/lib/analytics', f), 'utf8'));
      expect(src, f).not.toMatch(/@\/lib\/(store|db)|settingsStorage|setSetting|AsyncStorage|SecureStore|expo-file-system|expo-sqlite|mmkv|posthog/i);
      expect(src, f).not.toMatch(/autocapture|captureTouches|captureScreens|replay/i);
    }
  });
});

describe('[BL-1260] ER-B07 what is sent', () => {
  it('the hook asks for the surface id and its screen only: no text, name or audio', () => {
    const { clock, calls, watch } = setup({ surface: 'tonight_prompt' });
    watch().see(1);
    clock.advance(1000);
    expect(calls).toEqual([['surface_impressed', { surface: 'tonight_prompt', route: 'tonight' }]]);
    expect(JSON.stringify(calls)).not.toMatch(/Asha|Avi|Zoya|transcript|audio|text/i);
  });

  it('a forced id that is not registered is dropped whole by the validator, never sent', async () => {
    const clock = fakeClock();
    const provider = recordingProvider();
    const analytics = createAnalytics({ provider, randomId: () => 'a1b2c3d4-0000-4000-8000-000000000002', flushIntervalMs: 0 });
    await analytics.init();
    await analytics.grant();
    const basics = createBasics(analytics);
    let result: unknown;
    createImpressionWatch({
      surface: 'Asha said her first word' as SurfaceId,
      route: () => 'tonight',
      impress: (s, r) => (result = basics.impress(s, r)),
      clock,
    }).see(1);
    clock.advance(1000);
    await analytics.flush();
    expect(result).toBe('dropped_invalid');
    expect(JSON.stringify(provider.calls)).not.toMatch(/Asha/);
  });

  it('nothing is sent before a yes, and a dropped impression does not hide a later one', async () => {
    const clock = fakeClock();
    const provider = recordingProvider();
    const analytics = createAnalytics({ provider, randomId: () => 'a1b2c3d4-0000-4000-8000-000000000003', flushIntervalMs: 0 });
    await analytics.init();
    const basics = createBasics(analytics);
    const results: unknown[] = [];
    const w = createImpressionWatch({
      surface: 'reminder_card',
      route: () => 'tonight',
      impress: (s, r) => {
        const out = basics.impress(s, r);
        results.push(out);
        return out;
      },
      clock,
    });
    w.see(1);
    clock.advance(1000);
    await analytics.flush();
    expect(results).toEqual(['dropped_no_consent']);
    expect(provider.calls.filter((c) => c.method === 'capture')).toEqual([]);
    await analytics.grant();
    w.see(0);
    w.see(1);
    clock.advance(1000);
    await analytics.flush();
    expect(results).toEqual(['dropped_no_consent', 'queued']);
    const sent = provider.captured().filter((c) => c.event === 'surface_impressed');
    expect(sent).toHaveLength(1);
    expect(sent[0].properties).toMatchObject({ surface: 'reminder_card', route: 'tonight' });
    expect(Object.keys(sent[0].properties)).not.toContain('rank');
  });

  it('the app wires the dedupe reset to the lifecycle and keeps one basics helper', () => {
    const src = stripComments(readFileSync(join(__dirname, '../src/lib/analytics/index.ts'), 'utf8'));
    expect(src).toMatch(/export const basics = createBasics\(analytics\);/);
    expect(src).toMatch(/else if \(state === 'active'\) void startForegroundSession\(lifecycle, basics\);/);
    expect(src).not.toMatch(/lifecycle\.foreground\(/);
    const hook = stripComments(readFileSync(join(__dirname, '../src/lib/analytics/use-impression.ts'), 'utf8'));
    expect(hook).toMatch(/impress: basics\.impress/);
    expect(hook).not.toMatch(/createBasics/);
  });
});
