/// <reference types="node" />
/**
 * Review Shoulds and Nits on #2231 (CDesO-64 follow-up): every answer the Delete account hook waits for is stamped at its
 * start with the session it was asked in (the signed-in user and the hook's count of user changes) and a sequence number
 * that only goes up. An answer whose stamp no longer matches is dropped whole, the phone's note included:
 *  - a status read (`refresh`) that lands after a sign-out, an account switch, a newer read, or a Cancel deletion press
 *    that started after it;
 *  - a Cancel deletion answer that lands after the session moved or a newer press started.
 * The session the stamps are judged against moves in a layout effect of the render that sees the new user (the commit),
 * not in a passive effect after it and not in render (React Compiler skips a hook that writes a ref in render; review A
 * Should 1 on #2258), so an answer that lands before that render's passive effects is judged against the right user.
 * The state drawn for a session (the read's status and books too) goes when the session ends (review B Must 1 on #2258).
 * Only the newest Cancel deletion press ends `busy` (review A Should 2 on #2258).
 * Fictional family "Asha" only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Auth = { client: unknown; signedIn: boolean; configured: boolean; state: { status: string; userId?: string }; signOut: () => void };

const client = { rpc: () => undefined };
const signedIn = (userId: string, c: unknown = client): Auth => ({ client: c, signedIn: true, configured: true, state: { status: 'signedIn', userId }, signOut: () => undefined });
const SIGNED_OUT: Auth = { client, signedIn: false, configured: true, state: { status: 'signedOut' }, signOut: () => undefined };

const ASHA = { state: 'scheduled', requestId: 'req-asha', scheduledFor: '2026-12-27T00:00:00Z' };
/** A book Asha's grandparent writes in, so its impact line names Asha. */
const ASHA_BOOK = [{ id: 'child-asha', name: 'Asha', role: 'contributor', members: null }];
const namesAsha = (lines: string[] | null) => !!lines && lines.some((l) => l.includes('Asha'));
const OTHER = { state: 'scheduled', requestId: 'req-other', scheduledFor: '2027-01-05T00:00:00Z' };

const h = vi.hoisted(() => ({
  cancelDeletion: vi.fn(),
  loadStatus: vi.fn(),
  loadBooks: vi.fn(),
  auth: null as unknown,
  // React runs passive effects after the commit, not at once as the test stand-in does. While `hold` is true, every passive
  // effect waits in `queue` until the test flushes it, so an answer can land in that gap. Layout effects are not held: React
  // runs them in the commit, in the same synchronous task as the render.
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
  stopAnalyticsForDeletion: () => Promise.resolve(),
  withdrawAnalytics: vi.fn(),
}));
vi.mock('@/lib/auth/machine.logic', () => ({ authUserId: (s: { userId?: string }) => s.userId ?? null }));
vi.mock('@/lib/auth/session-provider', () => ({ useAuth: () => h.auth }));
vi.mock('@/lib/billing', () => ({ usePlan: () => ({ details: { status: 'none' } }) }));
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
  forgetAnalytics: vi.fn(),
  loadBooks: (...a: unknown[]) => h.loadBooks(...a),
  loadStatus: (...a: unknown[]) => h.loadStatus(...a),
  requestDeletion: vi.fn(),
  retryForget: () => Promise.resolve(),
}));
vi.mock('../src/lib/account-deletion/note-store', () => ({ recordCancelled: vi.fn(), recordRequested: vi.fn(), recordStatus: vi.fn() }));

import { recordCancelled, recordStatus } from '../src/lib/account-deletion/note-store';
import { useAccountDeletion } from '../src/lib/account-deletion/use-account-deletion';
import { renderHook } from './helpers/mini-react';

const settled = () => new Promise((res) => setTimeout(res, 0));
/** A read or a cancel that answers only when the test says so. */
function stalled(): { promise: Promise<unknown>; answer: (v: unknown) => void } {
  let answer: (v: unknown) => void = () => undefined;
  const promise = new Promise((res) => (answer = res));
  return { promise, answer };
}

beforeEach(() => {
  h.cancelDeletion.mockReset();
  h.loadStatus.mockReset();
  h.loadStatus.mockResolvedValue({ ok: true, value: ASHA });
  h.loadBooks.mockReset();
  h.loadBooks.mockResolvedValue({ ok: true, value: [] });
  h.auth = signedIn('user-asha');
  h.passive.hold = false;
  h.passive.queue = [];
  vi.mocked(recordCancelled).mockClear();
  vi.mocked(recordStatus).mockClear();
});

describe('[review Shoulds on #2231] a status read is dropped once its stamp no longer matches', () => {
  it('a read that lands after a sign-out sets nothing and writes no note', async () => {
    const read = stalled();
    h.loadStatus.mockReturnValueOnce(read.promise);
    const run = renderHook(() => useAccountDeletion());
    h.auth = SIGNED_OUT;
    run.rerender();
    read.answer({ ok: true, value: ASHA });
    await settled();
    // Without the drop, the signed-out page held Asha's request and the note was written from a session that had ended.
    expect(run.result.current.status).toBeNull();
    expect(recordStatus).not.toHaveBeenCalled();
    run.unmount();
  });

  it('a read from one account that lands after another account\'s read is not drawn or noted as the new account\'s', async () => {
    const read = stalled();
    h.loadStatus.mockReturnValueOnce(read.promise);
    const run = renderHook(() => useAccountDeletion());
    h.auth = SIGNED_OUT;
    run.rerender();
    h.loadStatus.mockResolvedValue({ ok: true, value: OTHER });
    h.auth = signedIn('user-other');
    run.rerender();
    await settled();
    expect(run.result.current.status).toEqual(OTHER);
    vi.mocked(recordStatus).mockClear();
    read.answer({ ok: true, value: ASHA });
    await settled();
    expect(run.result.current.status).toEqual(OTHER);
    expect(recordStatus).not.toHaveBeenCalled();
    run.unmount();
  });

  it('a read that lands after a newer read of the same session is dropped', async () => {
    const first = stalled();
    h.loadStatus.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ok: true, value: { state: 'none' } });
    const run = renderHook(() => useAccountDeletion());
    // A token change gives the same person a new client, so the page reads again.
    h.auth = signedIn('user-asha', { rpc: () => undefined });
    run.rerender();
    await settled();
    expect(run.result.current.status).toEqual({ state: 'none' });
    vi.mocked(recordStatus).mockClear();
    first.answer({ ok: true, value: ASHA });
    await settled();
    expect(run.result.current.status).toEqual({ state: 'none' });
    expect(recordStatus).not.toHaveBeenCalled();
    run.unmount();
  });

  it('the books of a read that lands after a newer read are dropped too', async () => {
    const first = stalled();
    h.loadStatus.mockReturnValueOnce(first.promise);
    h.loadBooks.mockResolvedValueOnce({ ok: true, value: ASHA_BOOK }).mockResolvedValueOnce({ ok: true, value: [] });
    const run = renderHook(() => useAccountDeletion());
    h.auth = signedIn('user-asha', { rpc: () => undefined });
    run.rerender();
    await settled();
    expect(namesAsha(run.result.current.lines)).toBe(false);
    first.answer({ ok: true, value: ASHA });
    await settled();
    expect(namesAsha(run.result.current.lines)).toBe(false);
    run.unmount();
  });

  it('the books of a read that started before a Cancel deletion press still land: a press does not change them', async () => {
    const read = stalled();
    h.loadStatus.mockReturnValueOnce(read.promise);
    h.loadBooks.mockResolvedValueOnce({ ok: true, value: ASHA_BOOK });
    h.cancelDeletion.mockResolvedValueOnce({ ok: false, reason: 'offline' });
    const run = renderHook(() => useAccountDeletion());
    await run.result.current.cancel();
    read.answer({ ok: true, value: ASHA });
    await settled();
    // Without them the Delete account page would wait on its list of what happens to each book until the next read.
    expect(namesAsha(run.result.current.lines)).toBe(true);
    run.unmount();
  });

  it('a read that started before a Cancel deletion press does not clear the press\'s "outcome unknown" mark (CDesO-64)', async () => {
    // The deletion screen offers Cancel deletion from the note while its mount read is still on its way.
    const read = stalled();
    h.loadStatus.mockReturnValueOnce(read.promise);
    h.cancelDeletion.mockResolvedValueOnce({ ok: false, reason: 'offline' }).mockResolvedValueOnce({ ok: false, reason: 'auth' });
    const run = renderHook(() => useAccountDeletion());
    await run.result.current.cancel();
    expect(run.result.current.outcomeUnknown).toBe(true);
    read.answer({ ok: true, value: ASHA });
    await settled();
    // The read says nothing about the press, so the press is still unsettled: without the drop, the auth refusal below
    // drew "Nothing has changed." under a date the offline press may have made untrue.
    expect(run.result.current.outcomeUnknown).toBe(true);
    expect(recordStatus).not.toHaveBeenCalled();
    await run.result.current.cancel();
    expect(run.result.current.error).toBe('auth');
    expect(run.result.current.outcomeUnknown).toBe(true);
    run.unmount();
  });

  it('a read in the session and sequence it was asked in still lands, note and all', async () => {
    const run = renderHook(() => useAccountDeletion());
    await settled();
    expect(run.result.current.status).toEqual(ASHA);
    expect(recordStatus).toHaveBeenCalledWith(ASHA, 'user-asha');
    run.unmount();
  });
});

describe('[review Shoulds on #2231] a Cancel deletion answer is dropped once a newer press started', () => {
  it('an earlier press that answers after a later one sets nothing and writes no note', async () => {
    const first = stalled();
    h.cancelDeletion.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ok: false, reason: 'failed' });
    const run = renderHook(() => useAccountDeletion());
    await settled();
    const pressed = run.result.current.cancel();
    await run.result.current.cancel();
    expect(run.result.current.error).toBe('failed');
    first.answer({ ok: true, value: true });
    expect(await pressed).toBe(false);
    // The later press is the one the page shows; the earlier answer does not turn its line into a cancel that went through.
    expect(run.result.current.cancelled).toBe(false);
    expect(run.result.current.error).toBe('failed');
    expect(run.result.current.busy).toBe(false);
    expect(recordCancelled).not.toHaveBeenCalled();
    run.unmount();
  });

  it('[review A Should 2 on #2258] an older press that answers while a newer one is still out leaves the page busy', async () => {
    const first = stalled();
    const second = stalled();
    h.cancelDeletion.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    const older = run.result.current.cancel();
    const newer = run.result.current.cancel();
    expect(run.result.current.busy).toBe(true);
    first.answer({ ok: true, value: true });
    expect(await older).toBe(false);
    // Without the check, the dropped answer ended the wait: Cancel deletion stopped spinning and the buttons came back
    // while the newer press was still out.
    expect(run.result.current.busy).toBe(true);
    expect(run.result.current.cancelled).toBe(false);
    second.answer({ ok: false, reason: 'failed' });
    expect(await newer).toBe(false);
    expect(run.result.current.busy).toBe(false);
    expect(run.result.current.error).toBe('failed');
    run.unmount();
  });
});

describe('[review Should 2 and Nit 1 on #2231; review A Should 1 on #2258] the session moves in the commit of the render that sees the new user, not in a passive effect', () => {
  it('a cancel answer that lands after the switch\'s render but before its effects is dropped', async () => {
    for (const late of [
      { ok: true, value: true },
      { ok: false, reason: 'executing', status: { state: 'executing', requestId: 'req-asha' } },
      { ok: false, reason: 'failed' },
    ]) {
      const press = stalled();
      h.cancelDeletion.mockReturnValueOnce(press.promise);
      h.auth = signedIn('user-asha');
      h.loadStatus.mockResolvedValue({ ok: true, value: ASHA });
      const run = renderHook(() => useAccountDeletion());
      await settled();
      const pressed = run.result.current.cancel();
      vi.mocked(recordCancelled).mockClear();
      vi.mocked(recordStatus).mockClear();
      h.passive.hold = true;
      h.loadStatus.mockResolvedValue({ ok: true, value: OTHER });
      h.auth = signedIn('user-other');
      run.rerender();
      // The render for the other account is done; its effects have not run yet.
      press.answer(late);
      expect(await pressed, JSON.stringify(late)).toBe(false);
      expect(run.result.current.cancelled, JSON.stringify(late)).toBe(false);
      expect(run.result.current.error, JSON.stringify(late)).toBeNull();
      expect(run.result.current.outcomeUnknown, JSON.stringify(late)).toBe(false);
      // Asha's request went with her session (review B Must 1 on #2258), and the dropped answer does not bring it back.
      expect(run.result.current.status, JSON.stringify(late)).toBeNull();
      // The dropped answer was the newest press's, so the wait ends: Cancel deletion does not spin on in the other
      // account's session (review A Should 2 on #2258).
      expect(run.result.current.busy, JSON.stringify(late)).toBe(false);
      expect(recordCancelled, JSON.stringify(late)).not.toHaveBeenCalled();
      expect(recordStatus, JSON.stringify(late)).not.toHaveBeenCalled();
      h.passive.hold = false;
      for (const fn of h.passive.queue.splice(0)) fn();
      await settled();
      expect(run.result.current.status).toEqual(OTHER);
      run.unmount();
    }
  });

  it('an answer already in when the switch renders resumes only after that render\'s layout effect, so it is dropped', async () => {
    // An awaited answer resumes in a microtask, never inside the synchronous render and commit, so the layout effect has
    // always moved the session by the time it is judged.
    const press = stalled();
    h.cancelDeletion.mockReturnValueOnce(press.promise);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    const pressed = run.result.current.cancel();
    vi.mocked(recordCancelled).mockClear();
    h.passive.hold = true;
    h.auth = signedIn('user-other');
    press.answer({ ok: true, value: true });
    run.rerender();
    expect(await pressed).toBe(false);
    expect(run.result.current.cancelled).toBe(false);
    expect(run.result.current.status).toBeNull();
    expect(recordCancelled).not.toHaveBeenCalled();
    run.unmount();
  });

  it('a status read that lands in the same gap is dropped too', async () => {
    const read = stalled();
    h.loadStatus.mockReturnValueOnce(read.promise);
    const run = renderHook(() => useAccountDeletion());
    h.passive.hold = true;
    h.loadStatus.mockResolvedValue({ ok: true, value: OTHER });
    h.auth = signedIn('user-other');
    run.rerender();
    read.answer({ ok: true, value: ASHA });
    await settled();
    expect(run.result.current.status).toBeNull();
    expect(recordStatus).not.toHaveBeenCalled();
    h.passive.hold = false;
    for (const fn of h.passive.queue.splice(0)) fn();
    await settled();
    expect(run.result.current.status).toEqual(OTHER);
    run.unmount();
  });
});

describe('[review B Must 1 on #2258] another account that signs in on the open page never sees the first account\'s request or books', () => {
  const reads: Array<[string, () => Promise<unknown>]> = [
    ['still on its way', () => new Promise(() => undefined)],
    ['offline', () => Promise.resolve({ ok: false, reason: 'offline' })],
  ];
  for (const [name, read] of reads) {
    it(`while the other account's own read is ${name}`, async () => {
      h.loadBooks.mockResolvedValueOnce({ ok: true, value: ASHA_BOOK });
      const run = renderHook(() => useAccountDeletion());
      await settled();
      expect(run.result.current.status).toEqual(ASHA);
      expect(namesAsha(run.result.current.lines)).toBe(true);
      // The signed-out view sends the person to /settings/account, so the Delete account page stays mounted.
      h.auth = SIGNED_OUT;
      run.rerender();
      expect(run.result.current.status).toBeNull();
      expect(run.result.current.lines).toBeNull();
      h.loadStatus.mockImplementation(read);
      h.loadBooks.mockImplementation(read);
      h.auth = signedIn('user-other');
      run.rerender();
      await settled();
      // Without the reset, the other account saw Asha's deletion date, Cancel deletion and the line naming her book until
      // a read of its own went through.
      expect(run.result.current.status).toBeNull();
      expect(run.result.current.lines).toBeNull();
      run.unmount();
    });
  }
});
