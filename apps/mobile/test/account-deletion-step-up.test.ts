/// <reference types="node" />
/**
 * BL-362 (app half; the server half is #2406, 20261204190000_account_deletion_step_up.sql): request_account_deletion
 * refuses with SQLSTATE SCSTP, detail step_up_required, unless the caller signed in within the last 10 minutes on a live
 * session, and with 28000 when nobody is signed in. Delete account then says a fresh sign-in is needed and asks for it;
 * only after that sign-in succeeds, as the same person, is the request sent once more. Never silently, never twice per
 * sign-in, and a cancelled sign-in requests nothing and says that nothing has changed.
 *
 * The hook runs with the real api.ts against a fake server that answers as #2406's function does (refuse before any read
 * or change), and the sign-in is a stand-in for the session provider's own signInWithApple. Fictional family "Asha" only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type SignIn = () => Promise<{ ok: true } | { ok: false; error: string }>;

const ASHA = 'user-asha';
const OTHER = 'user-asha-other-account';
const SCHEDULED = { request_id: 'req-asha', scheduled_for: '2027-01-03T10:00:00Z' };
const stepUp = { data: null, error: { code: 'SCSTP', details: 'step_up_required', message: 'sign in again to delete this account' }, status: 400 };
const signedOutAnswer = { data: null, error: { code: '28000', message: 'not signed in' }, status: 401 };
const granted = { data: [SCHEDULED], error: null, status: 200 };

/** A server that answers each request_account_deletion with the next answer in line, and records every call. */
function fakeServer(answers: unknown[]) {
  const calls: string[] = [];
  const session = { user: ASHA as string | null };
  const status = () => ({
    eq: () => ({ in: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }),
  });
  const client = {
    rpc: (fn: string) => {
      calls.push(fn);
      if (fn === 'request_account_deletion') return Promise.resolve(answers.shift() ?? granted);
      if (fn === 'sync_books') return Promise.resolve({ data: { books: [] }, error: null });
      return Promise.resolve({ data: null, error: { code: 'XX000' } });
    },
    from: () => ({ select: status }),
    functions: { invoke: () => Promise.resolve({ data: { ok: true }, error: null }) },
    auth: {
      refreshSession: () => Promise.resolve({ data: { session: { user: { id: session.user } } }, error: null }),
      getSession: () => Promise.resolve({ data: { session: session.user ? { user: { id: session.user } } : null }, error: null }),
    },
  };
  return { client, session, requests: () => calls.filter((c) => c === 'request_account_deletion').length };
}

const h = vi.hoisted(() => ({ auth: null as unknown }));

vi.mock('react', async () => (await import('./helpers/mini-react')).reactStandIn);
vi.mock('@/lib/analytics', () => ({
  analytics: { track: vi.fn() },
  analyticsIdsForDeletion: () => [],
  analyticsHoldsIds: () => Promise.resolve(false),
  forgetAnalyticsIds: () => Promise.resolve(),
  forgetAnalyticsIdsSome: () => Promise.resolve(),
  // Read by the hook once #2307 lands (an answer for a session that ended); harmless before it.
  stopAnalyticsForDeletion: () => Promise.resolve(),
  withdrawAnalytics: () => Promise.resolve(),
}));
vi.mock('@/lib/auth/machine.logic', () => ({ authUserId: (s: { userId?: string }) => s.userId ?? null }));
vi.mock('@/lib/auth/session-provider', () => ({ useAuth: () => h.auth }));
vi.mock('@/lib/billing', () => ({ usePlan: () => ({ details: { status: 'none' } }) }));
vi.mock('@/lib/export/consent-copy', () => ({ clearConsentCopy: vi.fn() }));
vi.mock('@/lib/store', () => ({
  bookVisibleNow: () => true,
  currentUserId: () => ASHA,
  deleteSetting: vi.fn(),
  getSetting: () => null,
  setSetting: vi.fn(),
  listEntriesForChild: () => [],
  uuidv7: () => 'id-1',
}));
vi.mock('../src/lib/account-deletion/note-store', () => ({ recordCancelled: vi.fn(), recordRequested: vi.fn(), recordStatus: vi.fn() }));

import { failureLine } from '../src/components/settings/delete-account.logic';
import { requestDeletion, type DeletionClient } from '../src/lib/account-deletion/api';
import { freshSignInFor } from '../src/lib/account-deletion/step-up';
import { useAccountDeletion } from '../src/lib/account-deletion/use-account-deletion';
import { signInAgainFor } from '../src/lib/auth/sign-in-again.logic';
import { BackupServerError, needsSignIn } from '../src/lib/backup/contract';
import { accountDeletionCopy, familyCopy } from '@scribe/content';
import { renderHook } from './helpers/mini-react';

const settled = async () => {
  for (let i = 0; i < 5; i++) await new Promise((res) => setTimeout(res, 0));
};

function signedInWithApple(client: unknown, signIn: SignIn) {
  return {
    client, signedIn: true, configured: true, state: { status: 'ready', userId: ASHA }, signOut: () => undefined,
    lastMethod: 'apple', account: { provider: 'apple' },
    signInWithApple: signIn, signInWithGoogle: signIn, signInWithPasskey: signIn,
  };
}

let order: string[];
beforeEach(() => {
  order = [];
});

/** A sign-in that records when it ran, so a request after it is known to follow it. */
const appleSheet = (outcome: { ok: true } | { ok: false; error: string }, then?: () => void): SignIn & { mock: { calls: unknown[] } } =>
  vi.fn(async () => {
    order.push('sign_in');
    then?.();
    return outcome;
  });

describe('[BL-362] the request answers sign_in, and is never resent from api.ts', () => {
  it('SCSTP (step_up_required) is `sign_in`, after exactly one request and the status check', async () => {
    const s = fakeServer([stepUp]);
    expect(await requestDeletion(s.client as unknown as DeletionClient, false)).toEqual({ ok: false, reason: 'sign_in' });
    expect(s.requests()).toBe(1);
  });

  it('28000 (nobody signed in, as the backup code reads it) is `sign_in` too', async () => {
    const s = fakeServer([signedOutAnswer]);
    expect(await requestDeletion(s.client as unknown as DeletionClient, false)).toEqual({ ok: false, reason: 'sign_in' });
    expect(s.requests()).toBe(1);
  });

  it('right after a sign-in, a second ask for one is a plain failure, so the page does not ask again', async () => {
    const s = fakeServer([stepUp]);
    expect(await requestDeletion(s.client as unknown as DeletionClient, false, true)).toEqual({ ok: false, reason: 'failed' });
    expect(s.requests()).toBe(1);
  });

  it('is the backup rule itself: signInAgainFor and needsSignIn agree on every code the backup acts on', () => {
    for (const [code, detail] of [['SCSTP', 'step_up_required'], ['28000', null], ['28000', 'session_ended'], ['SCRAT', null], ['XX000', null], ['P0002', 'entry']] as const) {
      expect(signInAgainFor(code, detail)).toBe(needsSignIn(new BackupServerError(code, false, null, detail)));
    }
    expect(signInAgainFor('SCSTP', 'step_up_required')).toBe(true);
    expect(signInAgainFor('SCRAT', null)).toBe(false);
  });

  it('the line asks for the sign-in; a cancelled one says that nothing has changed', () => {
    expect(failureLine('sign_in')).toBe(familyCopy.errors.signed_out);
    expect(failureLine('failed')).toBe(accountDeletionCopy.errors.failed);
    expect(accountDeletionCopy.errors.failed).toContain('Nothing has changed');
  });
});

describe('[BL-362] which sign-in runs in place', () => {
  const fns = { signInWithApple: vi.fn(), signInWithGoogle: vi.fn(), signInWithPasskey: vi.fn() };
  it('the way this phone signed in last, else the account provider; none for an email account', () => {
    expect(freshSignInFor({ ...fns, lastMethod: 'apple', account: { provider: 'apple' } })).not.toBeNull();
    expect(freshSignInFor({ ...fns, lastMethod: 'passkey', account: { provider: 'email' } })).not.toBeNull();
    expect(freshSignInFor({ ...fns, lastMethod: null, account: { provider: 'google' } })).not.toBeNull();
    expect(freshSignInFor({ ...fns, lastMethod: 'email', account: { provider: 'email' } })).toBeNull();
    void freshSignInFor({ ...fns, lastMethod: 'google', account: { provider: 'apple' } })?.();
    expect(fns.signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(fns.signInWithApple).not.toHaveBeenCalled();
  });
});

describe('[BL-362] Delete account: SCSTP asks for a fresh sign-in, then one request', () => {
  it('SCSTP leads to the sign-in ask; after the sign-in one more request goes out, and it is scheduled', async () => {
    const s = fakeServer([stepUp, granted]);
    const sheet = appleSheet({ ok: true });
    const rpc = s.client.rpc;
    s.client.rpc = (fn: string) => {
      if (fn === 'request_account_deletion') order.push('request');
      return rpc(fn);
    };
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();

    expect(await run.result.current.request()).toBe(false);
    expect(run.result.current.error).toBe('sign_in');
    expect(run.result.current.signInHere).toBe(true);
    expect(sheet).not.toHaveBeenCalled();

    expect(await run.result.current.signInAgain()).toBe(true);
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['request', 'sign_in', 'request']);
    expect(run.result.current.error).toBeNull();
    expect(run.result.current.status).toEqual({ state: 'scheduled', requestId: 'req-asha', scheduledFor: SCHEDULED.scheduled_for });
    run.unmount();
  });

  it('a cancelled sign-in sends no second request, and the page says that nothing has changed', async () => {
    const s = fakeServer([stepUp, granted]);
    const sheet = appleSheet({ ok: false, error: 'cancelled' });
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    expect(await run.result.current.signInAgain()).toBe(false);
    await settled();
    expect(s.requests()).toBe(1);
    expect(run.result.current.error).toBe('failed');
    expect(failureLine(run.result.current.error)).toBe(accountDeletionCopy.errors.failed);
    expect(run.result.current.status).toEqual({ state: 'none' });
    run.unmount();
  });

  it('a second SCSTP after the sign-in does not loop: two requests, one sign-in, then a plain failure', async () => {
    const s = fakeServer([stepUp, stepUp, stepUp, stepUp]);
    const sheet = appleSheet({ ok: true });
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    expect(await run.result.current.signInAgain()).toBe(false);
    await settled();
    expect(s.requests()).toBe(2);
    expect(sheet).toHaveBeenCalledTimes(1);
    // Not `sign_in`: the page does not ask again on its own, and shows no Sign in button for this press.
    expect(run.result.current.error).toBe('failed');
    run.unmount();
  });

  it('28000 is handled as the backup handles it: the same ask, then one request after the sign-in', async () => {
    const s = fakeServer([signedOutAnswer, granted]);
    const sheet = appleSheet({ ok: true });
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    expect(run.result.current.error).toBe('sign_in');
    expect(await run.result.current.signInAgain()).toBe(true);
    expect(s.requests()).toBe(2);
    expect(sheet).toHaveBeenCalledTimes(1);
    run.unmount();
  });

  it('no silent retry: after SCSTP nothing more is sent, and no sign-in starts, until the person presses Sign in', async () => {
    const s = fakeServer([stepUp, granted]);
    const sheet = appleSheet({ ok: true });
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    await settled();
    run.rerender();
    await settled();
    expect(s.requests()).toBe(1);
    expect(sheet).not.toHaveBeenCalled();
    expect(run.result.current.status).toEqual({ state: 'none' });
    run.unmount();
  });

  it('a sign-in that ends in another account sends nothing for it', async () => {
    const s = fakeServer([stepUp, granted]);
    const sheet = appleSheet({ ok: true }, () => (s.session.user = OTHER));
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    expect(await run.result.current.signInAgain()).toBe(false);
    expect(s.requests()).toBe(1);
    run.unmount();
  });

  it('an email account has no in-place sign-in: signInAgain starts nothing and sends nothing', async () => {
    const s = fakeServer([stepUp, granted]);
    const sheet = appleSheet({ ok: true });
    h.auth = { ...signedInWithApple(s.client, sheet), lastMethod: 'email', account: { provider: 'email' } };
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    expect(run.result.current.signInHere).toBe(false);
    expect(await run.result.current.signInAgain()).toBe(false);
    expect(sheet).not.toHaveBeenCalled();
    expect(s.requests()).toBe(1);
    run.unmount();
  });
});
