/// <reference types="node" />
/**
 * Review B Should 1 and review A Should 1 at bc716fdd on #2258 (CDesO-64 follow-up):
 *  - A Delete account press (`request`) is stamped at its start with the session it was asked in, as a read and a Cancel
 *    deletion press are. Its answer is dropped whole once the session moved: no status on the next account's page and no
 *    note written under it.
 *  - `busy` goes with the session that ended, and only the newest press ends it, so an old session's answer never ends
 *    the new session's own press.
 *  - Review A Nit 2: `live.current` is written only in its layout effect, never in render.
 * Fictional family "Asha" only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Auth = { client: unknown; signedIn: boolean; configured: boolean; state: { status: string; userId?: string }; signOut: () => void };

const client = { rpc: () => undefined };
const signedIn = (userId: string): Auth => ({ client, signedIn: true, configured: true, state: { status: 'signedIn', userId }, signOut: () => undefined });
const SIGNED_OUT: Auth = { client, signedIn: false, configured: true, state: { status: 'signedOut' }, signOut: () => undefined };

const NONE = { state: 'none' };
const ASHA_REQUEST = { requestId: 'req-asha', scheduledFor: '2026-12-27T00:00:00Z' };
const ASHA = { state: 'scheduled', ...ASHA_REQUEST };
const OTHER = { state: 'scheduled', requestId: 'req-other', scheduledFor: '2027-01-05T00:00:00Z' };

const h = vi.hoisted(() => ({
  cancelDeletion: vi.fn(),
  requestDeletion: vi.fn(),
  forgetAnalytics: vi.fn(),
  loadStatus: vi.fn(),
  loadBooks: vi.fn(),
  auth: null as unknown,
  // As in account-deletion-late-answers.test.ts: while `hold` is true, passive effects wait until the test flushes them,
  // so an answer can land between a render's commit (layout effects) and its passive effects.
  passive: { hold: false, queue: [] as Array<() => void> },
}));

vi.mock('react', async () => {
  const { reactStandIn } = await import('./helpers/mini-react');
  return {
    ...reactStandIn,
    useEffect(fn: () => void | (() => void), deps?: readonly unknown[]): void {
      reactStandIn.useEffect(() => {
        if (!h.passive.hold) return fn();
        let cleanup: void | (() => void);
        h.passive.queue.push(() => {
          cleanup = fn();
        });
        return () => {
          if (typeof cleanup === 'function') cleanup();
        };
      }, deps);
    },
  };
});
vi.mock('@/lib/analytics', () => ({
  analytics: { track: vi.fn() },
  analyticsIdsForDeletion: vi.fn(),
  forgetAnalyticsIds: vi.fn(),
  forgetAnalyticsIdsSome: vi.fn(),
  withdrawAnalytics: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/lib/auth/machine.logic', () => ({ authUserId: (s: { userId?: string }) => s.userId ?? null }));
vi.mock('@/lib/auth/session-provider', () => ({ useAuth: () => h.auth }));
vi.mock('@/lib/billing', () => ({ usePlan: () => ({ details: { status: 'none' } }) }));
vi.mock('@/lib/export/consent-copy', () => ({ clearConsentCopy: vi.fn() }));
vi.mock('@/lib/store', () => ({
  bookVisibleNow: () => true,
  currentUserId: () => 'user-asha',
  deleteSetting: vi.fn(),
  getSetting: () => null,
  setSetting: vi.fn(),
  listEntriesForChild: () => [],
  uuidv7: () => 'id-1',
}));
vi.mock('../src/lib/account-deletion/api', () => ({
  cancelDeletion: (...a: unknown[]) => h.cancelDeletion(...a),
  forgetAnalytics: (...a: unknown[]) => h.forgetAnalytics(...a),
  loadBooks: (...a: unknown[]) => h.loadBooks(...a),
  loadStatus: (...a: unknown[]) => h.loadStatus(...a),
  requestDeletion: (...a: unknown[]) => h.requestDeletion(...a),
  retryForget: () => Promise.resolve(),
}));
vi.mock('../src/lib/account-deletion/note-store', () => ({ recordCancelled: vi.fn(), recordRequested: vi.fn(), recordStatus: vi.fn() }));

import { withdrawAnalytics } from '@/lib/analytics';
import { clearConsentCopy } from '@/lib/export/consent-copy';
import { recordCancelled, recordRequested, recordStatus } from '../src/lib/account-deletion/note-store';
import { useAccountDeletion } from '../src/lib/account-deletion/use-account-deletion';
import { renderHook } from './helpers/mini-react';

const settled = () => new Promise((res) => setTimeout(res, 0));
function stalled(): { promise: Promise<unknown>; answer: (v: unknown) => void } {
  let answer: (v: unknown) => void = () => undefined;
  const promise = new Promise((res) => (answer = res));
  return { promise, answer };
}
const never = () => new Promise(() => undefined);

beforeEach(() => {
  h.cancelDeletion.mockReset();
  h.requestDeletion.mockReset();
  h.forgetAnalytics.mockReset();
  h.forgetAnalytics.mockResolvedValue('done');
  h.loadStatus.mockReset();
  h.loadStatus.mockResolvedValue({ ok: true, value: NONE });
  h.loadBooks.mockReset();
  h.loadBooks.mockResolvedValue({ ok: true, value: [] });
  h.auth = signedIn('user-asha');
  h.passive.hold = false;
  h.passive.queue = [];
  for (const f of [recordCancelled, recordRequested, recordStatus, clearConsentCopy, withdrawAnalytics]) vi.mocked(f).mockClear();
});

/** Asha's page has read her status ("none") and is on the confirm step; the other account's reads never answer. */
async function ashaOnTheConfirmStep() {
  const run = renderHook(() => useAccountDeletion());
  await settled();
  expect(run.result.current.status).toEqual(NONE);
  vi.mocked(recordStatus).mockClear();
  return run;
}

function switchToOther(run: { rerender: () => void }) {
  h.loadStatus.mockImplementation(never);
  h.loadBooks.mockImplementation(never);
  h.auth = SIGNED_OUT;
  run.rerender();
  h.auth = signedIn('user-other');
  run.rerender();
}

describe('[review B Should 1 at bc716fdd on #2258] a Delete account answer for a session that has ended is dropped', () => {
  it('Asha presses Delete account, another account signs in before the answer: its page shows no Asha date and no note is written for it', async () => {
    const press = stalled();
    h.requestDeletion.mockReturnValueOnce(press.promise);
    const run = await ashaOnTheConfirmStep();
    const pressed = run.result.current.request();
    switchToOther(run);
    press.answer({ ok: true, value: ASHA_REQUEST });
    expect(await pressed).toBe(false);
    await settled();
    // Without the drop, the other account's page drew Asha's deletion date with Cancel deletion, and the note under the
    // other account held Asha's request.
    expect(run.result.current.status).toBeNull();
    expect(recordRequested).not.toHaveBeenCalled();
    expect(recordStatus).not.toHaveBeenCalled();
    // The consent copy went with Asha's sign-out, and the phone's analytics consent is now the other account's.
    expect(clearConsentCopy).not.toHaveBeenCalled();
    expect(withdrawAnalytics).not.toHaveBeenCalled();
    // The request went through, so the phone's analytics ids are still forgotten.
    expect(h.forgetAnalytics).toHaveBeenCalledTimes(1);
    expect(run.result.current.busy).toBe(false);
    run.unmount();
  });

  it('a failed answer for the ended session draws no failure line on the next account\'s page', async () => {
    const press = stalled();
    h.requestDeletion.mockReturnValueOnce(press.promise);
    const run = await ashaOnTheConfirmStep();
    const pressed = run.result.current.request();
    switchToOther(run);
    press.answer({ ok: false, reason: 'failed' });
    expect(await pressed).toBe(false);
    expect(run.result.current.error).toBeNull();
    expect(h.forgetAnalytics).not.toHaveBeenCalled();
    run.unmount();
  });

  it('an answer that lands after the other account\'s own read leaves that read on the page', async () => {
    const press = stalled();
    h.requestDeletion.mockReturnValueOnce(press.promise);
    const run = await ashaOnTheConfirmStep();
    const pressed = run.result.current.request();
    h.auth = SIGNED_OUT;
    run.rerender();
    h.loadStatus.mockResolvedValue({ ok: true, value: OTHER });
    h.auth = signedIn('user-other');
    run.rerender();
    await settled();
    expect(run.result.current.status).toEqual(OTHER);
    press.answer({ ok: true, value: ASHA_REQUEST });
    expect(await pressed).toBe(false);
    expect(run.result.current.status).toEqual(OTHER);
    expect(recordRequested).not.toHaveBeenCalled();
    run.unmount();
  });

  it('an answer that lands after the switch\'s render but before its passive effects is dropped', async () => {
    const press = stalled();
    h.requestDeletion.mockReturnValueOnce(press.promise);
    const run = await ashaOnTheConfirmStep();
    const pressed = run.result.current.request();
    h.passive.hold = true;
    h.loadStatus.mockImplementation(never);
    h.auth = signedIn('user-other');
    run.rerender();
    press.answer({ ok: true, value: ASHA_REQUEST });
    expect(await pressed).toBe(false);
    expect(run.result.current.status).toBeNull();
    expect(recordRequested).not.toHaveBeenCalled();
    run.unmount();
  });

  it('a session that ends while the request\'s own steps still wait on the network gets no date either', async () => {
    const forget = stalled();
    h.requestDeletion.mockResolvedValueOnce({ ok: true, value: ASHA_REQUEST });
    h.forgetAnalytics.mockReturnValueOnce(forget.promise);
    const run = await ashaOnTheConfirmStep();
    const pressed = run.result.current.request();
    await settled();
    // Answered in Asha's session, so her note is written; the date is drawn only once the steps are done.
    expect(recordRequested).toHaveBeenCalledWith(ASHA_REQUEST);
    switchToOther(run);
    expect(run.result.current.busy).toBe(false);
    // The other account's own press is out when Asha's steps finish: they neither draw her date nor end that press.
    h.cancelDeletion.mockReturnValueOnce(never());
    void run.result.current.cancel();
    forget.answer('done');
    expect(await pressed).toBe(false);
    expect(run.result.current.status).toBeNull();
    expect(run.result.current.busy).toBe(true);
    run.unmount();
  });

  it('an answer in the session it was asked in still lands, note and all', async () => {
    h.requestDeletion.mockResolvedValueOnce({ ok: true, value: ASHA_REQUEST });
    const run = await ashaOnTheConfirmStep();
    expect(await run.result.current.request()).toBe(true);
    expect(run.result.current.status).toEqual(ASHA);
    expect(run.result.current.busy).toBe(false);
    expect(recordRequested).toHaveBeenCalledWith(ASHA_REQUEST);
    expect(clearConsentCopy).toHaveBeenCalledTimes(1);
    expect(withdrawAnalytics).toHaveBeenCalledTimes(1);
    run.unmount();
  });
});

describe('[review A Should 1 at bc716fdd on #2258] busy goes with the session that ended', () => {
  it('a Cancel deletion press still out when another account signs in does not keep the new page busy', async () => {
    h.loadStatus.mockResolvedValue({ ok: true, value: ASHA });
    h.cancelDeletion.mockReturnValueOnce(new Promise(() => undefined));
    const run = renderHook(() => useAccountDeletion());
    await settled();
    void run.result.current.cancel();
    expect(run.result.current.busy).toBe(true);
    switchToOther(run);
    // Without the reset, the other account's Delete account page spun with Sign out, the typed confirm and Back disabled
    // until Asha's press answered.
    expect(run.result.current.busy).toBe(false);
    run.unmount();
  });

  it('an old session\'s Cancel deletion answer does not end the new session\'s own Delete account press', async () => {
    const old = stalled();
    const mine = stalled();
    h.loadStatus.mockResolvedValue({ ok: true, value: ASHA });
    h.cancelDeletion.mockReturnValueOnce(old.promise);
    h.requestDeletion.mockReturnValueOnce(mine.promise);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    const oldPress = run.result.current.cancel();
    switchToOther(run);
    const myPress = run.result.current.request();
    expect(run.result.current.busy).toBe(true);
    old.answer({ ok: true, value: true });
    expect(await oldPress).toBe(false);
    expect(run.result.current.busy).toBe(true);
    expect(recordCancelled).not.toHaveBeenCalled();
    mine.answer({ ok: false, reason: 'offline' });
    expect(await myPress).toBe(false);
    expect(run.result.current.busy).toBe(false);
    expect(run.result.current.error).toBe('offline');
    run.unmount();
  });

  it('an old session\'s Delete account answer does not end the new session\'s own Cancel deletion press', async () => {
    const old = stalled();
    const mine = stalled();
    h.requestDeletion.mockReturnValueOnce(old.promise);
    h.cancelDeletion.mockReturnValueOnce(mine.promise);
    const run = await ashaOnTheConfirmStep();
    const oldPress = run.result.current.request();
    switchToOther(run);
    const myPress = run.result.current.cancel();
    old.answer({ ok: true, value: ASHA_REQUEST });
    expect(await oldPress).toBe(false);
    expect(run.result.current.busy).toBe(true);
    expect(run.result.current.status).toBeNull();
    mine.answer({ ok: false, reason: 'failed' });
    expect(await myPress).toBe(false);
    expect(run.result.current.busy).toBe(false);
    run.unmount();
  });
});

describe('[review A Nit 2 at bc716fdd on #2258] the session ref is written only in its layout effect', () => {
  it('`live.current` is assigned once, inside useLayoutEffect, never in render', () => {
    // Writing it in render made React Compiler skip the hook ("Cannot access refs during render", review A Should 1 on
    // #2258), and the stand-in cannot show that, so the source is held here.
    const src = readFileSync(join(__dirname, '../src/lib/account-deletion/use-account-deletion.ts'), 'utf8');
    const writes = src.match(/\blive\.current\s*=(?!=)/g) ?? [];
    expect(writes).toHaveLength(1);
    expect(src).toMatch(/useLayoutEffect\(\(\) => \{\s*live\.current = session;\s*\}, \[session\]\);/);
  });
});
