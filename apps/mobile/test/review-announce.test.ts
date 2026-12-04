/// <reference types="node" />
/**
 * BL-138 (NS-09-R4b): Review says when a recording is not gone yet. A Let it go the phone would not finish puts the
 * existing line on screen (BL-926) and says it once through announceAfter, after the confirm has closed, so VoiceOver's
 * own focus move does not cut it off. Nothing is said on mount. The timing runs for real with fake timers and a fake
 * announce; Node cannot load React Native, so the screen and a11y.ts are read as source, as in
 * review-let-it-go-failed.test.ts. The real VoiceOver read is device row DJ-A2 step 6 (docs/qa/DEVICE_TEST_PLAN.md).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANNOUNCE_SETTLE_MS, announceLater } from '../src/lib/a11y.logic';

const src = (...p: string[]) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const screen = strip(src('app', 'review.tsx'));
const a11y = strip(src('lib', 'a11y.ts'));

describe('[NS-09-R4b] Review says when a recording is not gone yet', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('[NS-09-R4b] Review says when a recording is not gone yet', () => {
    const said: string[] = [];
    announceLater('Not gone yet, Asha', ANNOUNCE_SETTLE_MS, (m) => said.push(m));
    // None on mount: nothing is said when the effect runs.
    expect(said).toEqual([]);
    vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS - 1);
    expect(said).toEqual([]);
    // One call after the delay, with the words as given.
    vi.advanceTimersByTime(1);
    expect(said).toEqual(['Not gone yet, Asha']);
    // And never again.
    vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS * 10);
    expect(said).toHaveLength(1);
  });

  it('a cancel before the delay says nothing; a cancel after it changes nothing', () => {
    const said: string[] = [];
    const cancel = announceLater('Not gone yet', 350, (m) => said.push(m));
    vi.advanceTimersByTime(349);
    cancel();
    vi.advanceTimersByTime(1000);
    expect(said).toEqual([]);

    const late = announceLater('Not gone yet', 350, (m) => said.push(m));
    vi.advanceTimersByTime(350);
    late();
    expect(said).toEqual(['Not gone yet']);
  });

  it('the wait is the settle wait focus already uses, long enough for a sheet to close and short enough to follow it', () => {
    expect(ANNOUNCE_SETTLE_MS).toBe(350);
    // useFocusOnMount waits the same 350 ms for a sheet or screen transition to settle.
    expect(a11y).toMatch(/\}, 350\);/);
  });

  it('announceAfter reuses announce(): its default speaker is announce, and it adds no second port', () => {
    expect(a11y).toMatch(
      /export function announceAfter\(text: string, delayMs: number, announceFn: \(message: string\) => void = announce\): \(\) => void \{\s*return announceLater\(text, delayMs, announceFn\);\s*\}/,
    );
    // The only native speakers stay inside a11y.ts's one speak(): no new AccessibilityInfo call.
    expect(a11y.match(/AccessibilityInfo\.announceForAccessibility(WithOptions)?\(/g)).toHaveLength(2);
  });

  it("Review's line is said through announceAfter once, after the settle wait, with a cleanup, and never straight away", () => {
    const effect = screen.match(
      /useEffect\(\(\) => \{\s*if \(!letGoPending \|\| letGoTold\.current === draft\?\.id\) return;\s*letGoTold\.current = draft\?\.id \?\? null;\s*return announceAfter\(fill\(r\.letGoPending, \{ app: brand\.name \}\), ANNOUNCE_SETTLE_MS\);\s*\}, \[letGoPending, draft\?\.id, r\.letGoPending\]\);/g,
    );
    expect(effect).toHaveLength(1);
    expect(screen.match(/\bannounceAfter\(/g)).toHaveLength(1);
    // The words go nowhere else as a spoken status, at once or later.
    expect(screen).not.toMatch(/\bannounce\(\s*fill\(\s*r\.letGoPending/);
    expect(screen).not.toMatch(/setTimeout\([^)]*letGoPending/);
  });
});
