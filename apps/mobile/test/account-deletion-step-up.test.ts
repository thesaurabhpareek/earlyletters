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

/**
 * A server that answers each request_account_deletion with the next answer in line, and records every call. `open` is
 * what the status read finds (no open request unless given).
 */
function fakeServer(answers: unknown[], open: unknown[] = []) {
  const calls: string[] = [];
  const session = { user: ASHA as string | null };
  const status = () => ({
    eq: () => ({ in: () => ({ order: () => ({ limit: () => Promise.resolve({ data: open, error: null }) }) }) }),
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

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAccountChange, afterSignInAgain, canDelete, failureLine, STEP_ONE, switchedLine, type ConfirmPage } from '../src/components/settings/delete-account.logic';
import { requestDeletion, sessionUserIs, type DeletionClient } from '../src/lib/account-deletion/api';
import { freshSignInFor } from '../src/lib/account-deletion/step-up';
import { useAccountDeletion } from '../src/lib/account-deletion/use-account-deletion';
import { stepFor } from '../src/lib/account-deletion/logic';
import { signInAgainFor } from '../src/lib/auth/sign-in-again.logic';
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

  it('the shared sign-in rule asks on exactly these refusals, and on no other', () => {
    const asks = [['SCSTP', 'step_up_required'], ['SCSTP', null], ['28000', null], ['28000', 'session_ended'], ['reauth_required', null],
      ['unauthorized', null], [null, 'reauth_required'], [null, 'unauthorized'], ['XX000', 'session_ended']] as const;
    const not = [['SCRAT', null], ['XX000', null], ['P0002', 'entry'], ['PGRST301', null], ['42501', null], [null, null]] as const;
    for (const [code, detail] of asks) expect(signInAgainFor(code, detail), `${code} ${detail}`).toBe(true);
    for (const [code, detail] of not) expect(signInAgainFor(code, detail), `${code} ${detail}`).toBe(false);
  });

  it('an open request found after SCSTP is the request that went through, never a sign-in ask (the status check comes first)', async () => {
    const s = fakeServer([stepUp], [{ id: 'req-asha', status: 'scheduled', scheduled_for: SCHEDULED.scheduled_for }]);
    expect(await requestDeletion(s.client as unknown as DeletionClient, false)).toEqual({
      ok: true, value: { requestId: 'req-asha', scheduledFor: SCHEDULED.scheduled_for },
    });
    expect(s.requests()).toBe(1);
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

    expect(await run.result.current.signInAgain()).toBe('requested');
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
    expect(await run.result.current.signInAgain()).toBe('not_requested');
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
    expect(await run.result.current.signInAgain()).toBe('not_requested');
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
    expect(await run.result.current.signInAgain()).toBe('requested');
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
    expect(await run.result.current.signInAgain()).toBe('other_account');
    expect(s.requests()).toBe(1);
    run.unmount();
  });

  it('a double tap on Sign in starts one sheet and sends one request', async () => {
    const s = fakeServer([stepUp, granted, granted]);
    const sheet = appleSheet({ ok: true });
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    const press = run.result.current.signInAgain;
    expect((await Promise.all([press(), press()])).sort()).toEqual(['not_requested', 'requested']);
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(s.requests()).toBe(2);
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
    expect(await run.result.current.signInAgain()).toBe('not_requested');
    expect(sheet).not.toHaveBeenCalled();
    expect(s.requests()).toBe(1);
    run.unmount();
  });
});

describe('[BL-362] step 2 belongs to the account it was opened for: another account finds no armed Delete', () => {
  /** Step 2 as the person left it: the word typed, Delete pressed once (it answered sign_in). */
  const armed: ConfirmPage = { wanted: 'confirm', typed: accountDeletionCopy.confirm.typeWord, tried: true, switched: false };

  it('a fresh sign-in that ends in another account: step 1 shows, the word is cleared, Delete is not armed, and a line says why', async () => {
    const s = fakeServer([stepUp, granted]);
    const sheet = appleSheet({ ok: true }, () => (s.session.user = OTHER));
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    expect(canDelete(armed.typed, run.result.current.busy)).toBe(true);
    const page = afterSignInAgain(armed, await run.result.current.signInAgain());
    expect(stepFor(run.result.current.status, page.wanted)).toBe('review');
    expect(page.typed).toBe('');
    expect(canDelete(page.typed, run.result.current.busy)).toBe(false);
    expect(switchedLine(page)).toBe(accountDeletionCopy.errors.failed);
    expect(s.requests()).toBe(1);
    run.unmount();
  });

  it('the signed-in user changes while step 2 is open: the hook counts a new session, and the page goes back to step 1', async () => {
    const s = fakeServer([stepUp, granted]);
    const auth = signedInWithApple(s.client, appleSheet({ ok: true }));
    h.auth = auth;
    const run = renderHook(() => useAccountDeletion());
    await settled();
    const opened = run.result.current.session;
    // The auth machine moves to another account (the in-place sheet, or any other sign-in): the page reads the new count.
    h.auth = { ...auth, state: { status: 'ready', userId: OTHER } };
    run.rerender();
    await settled();
    expect(run.result.current.session).not.toBe(opened);
    const page = afterAccountChange(armed);
    expect(page).toEqual({ ...STEP_ONE, switched: true });
    expect(canDelete(page.typed, false)).toBe(false);
    // Either order of the two news (the session change, the sign-in's answer) ends in the same page.
    expect(afterSignInAgain(page, 'other_account')).toEqual(page);
    expect(afterAccountChange(afterSignInAgain(armed, 'other_account'))).toEqual(page);
    run.unmount();
  });

  it('on step 1 a session change draws no line; a cancelled sign-in keeps step 2 with its failure; a request leaves it', () => {
    expect(afterAccountChange(STEP_ONE)).toEqual(STEP_ONE);
    expect(switchedLine(STEP_ONE)).toBeNull();
    expect(afterSignInAgain(armed, 'not_requested')).toBe(armed);
    expect(afterSignInAgain(armed, 'requested')).toEqual(STEP_ONE);
  });

  it('the page wires it: the session check during render, the Sign in outcome, the line on step 1, and Sign in waits while busy', () => {
    const page = readFileSync(join(__dirname, '..', 'src', 'app', 'settings', 'delete-account.tsx'), 'utf8');
    expect(page).toMatch(/if \(pageSession !== d\.session\) \{\s*setPageSession\(d\.session\);\s*setP\(afterAccountChange\);\s*\}/);
    expect(page).toMatch(/const outcome = await d\.signInAgain\(\);\s*setP\(\(q\) => afterSignInAgain\(q, outcome\)\);/);
    const signIn = page.slice(page.indexOf("{tried && d.error === 'sign_in' ? ("), page.indexOf('testID="deleteAccount.confirm.signIn"'));
    expect(signIn).toContain('disabled={d.busy}');
    const review = page.slice(page.indexOf('const list = whatHappens('));
    expect(review).toContain('<ErrorLine message={switchedLine(p)} />');
  });
});

describe('[BL-2390] a session that cannot be read after the in-place sign-in fails closed: nothing is sent, and step 2 closes', () => {
  type GetSession = NonNullable<NonNullable<DeletionClient['auth']>['getSession']>;
  const asha = { data: { session: { user: { id: ASHA } } }, error: null };
  /** Each way the read can fail. `error` comes with Asha's own session beside it, so only the error says "unreadable". */
  const unreadable: Array<[string, GetSession | undefined]> = [
    ['getSession rejects', () => Promise.reject(new Error('storage locked'))],
    ['getSession throws before answering', () => {
      throw new Error('storage locked');
    }],
    ['getSession answers an error', () => Promise.resolve({ ...asha, error: new Error('refresh failed') })],
    ['no data', () => Promise.resolve({ data: null, error: null })],
    ['no session', () => Promise.resolve({ data: { session: null }, error: null })],
    ['a session with no user', () => Promise.resolve({ data: { session: { user: null } }, error: null })],
    ['a user with no id', () => Promise.resolve({ data: { session: { user: {} } }, error: null })],
    ['the client has no getSession', undefined],
  ];
  const withRead = (getSession: GetSession | undefined) =>
    ({ auth: getSession ? { refreshSession: vi.fn(), getSession } : { refreshSession: vi.fn() } }) as unknown as DeletionClient;

  it('sessionUserIs is false for every unreadable session, and for no user to compare with; true only for the same user', async () => {
    for (const [why, read] of unreadable) expect(await sessionUserIs(withRead(read), ASHA), why).toBe(false);
    expect(await sessionUserIs({ auth: undefined } as unknown as DeletionClient, ASHA), 'no auth at all').toBe(false);
    expect(await sessionUserIs(withRead(() => Promise.resolve(asha)), null), 'nobody pressed').toBe(false);
    // Controls: a readable session decides by its user.
    expect(await sessionUserIs(withRead(() => Promise.resolve(asha)), ASHA)).toBe(true);
    expect(await sessionUserIs(withRead(() => Promise.resolve({ data: { session: { user: { id: OTHER } } }, error: null })), ASHA)).toBe(false);
  });

  it('Delete account: the sign-in succeeds but its session cannot be read, so no second request goes out and the page resets', async () => {
    const armed: ConfirmPage = { wanted: 'confirm', typed: accountDeletionCopy.confirm.typeWord, tried: true, switched: false };
    for (const [why, read] of unreadable) {
      const s = fakeServer([stepUp, granted]);
      const sheet = appleSheet({ ok: true }, () => {
        if (read) s.client.auth.getSession = read as typeof s.client.auth.getSession;
        else delete (s.client.auth as { getSession?: unknown }).getSession;
      });
      h.auth = signedInWithApple(s.client, sheet);
      const run = renderHook(() => useAccountDeletion());
      await settled();
      await run.result.current.request();
      const outcome = await run.result.current.signInAgain();
      await settled();
      expect(outcome, why).toBe('other_account');
      expect(sheet, why).toHaveBeenCalledTimes(1);
      expect(s.requests(), why).toBe(1);
      expect(run.result.current.busy, why).toBe(false);
      expect(run.result.current.status, why).toEqual({ state: 'none' });
      const page = afterSignInAgain(armed, outcome);
      expect(page, why).toEqual({ ...STEP_ONE, switched: true });
      expect(canDelete(page.typed, run.result.current.busy), why).toBe(false);
      run.unmount();
    }
  });
});

describe('[BL-2390] the one-sheet guard is released when a press ends: the next press opens a sheet again', () => {
  async function pressTwice(first: { ok: true } | { ok: false; error: string }, answers: unknown[], then?: (s: ReturnType<typeof fakeServer>) => void) {
    const s = fakeServer(answers);
    let n = 0;
    const sheet = vi.fn(async () => {
      n += 1;
      if (n === 1) then?.(s);
      return n === 1 ? first : ({ ok: false, error: 'cancelled' } as const);
    });
    h.auth = signedInWithApple(s.client, sheet);
    const run = renderHook(() => useAccountDeletion());
    await settled();
    await run.result.current.request();
    const outcomes = [await run.result.current.signInAgain()];
    await settled();
    outcomes.push(await run.result.current.signInAgain());
    run.unmount();
    return { sheet, outcomes, s };
  }

  it('after a cancelled sheet: Sign in again opens a second sheet', async () => {
    const r = await pressTwice({ ok: false, error: 'cancelled' }, [stepUp, granted]);
    expect(r.sheet).toHaveBeenCalledTimes(2);
    expect(r.outcomes).toEqual(['not_requested', 'not_requested']);
  });

  it('after a failed sign-in: Sign in again opens a second sheet', async () => {
    const r = await pressTwice({ ok: false, error: 'provider_error' }, [stepUp, granted]);
    expect(r.sheet).toHaveBeenCalledTimes(2);
  });

  it('after a sign-in whose request went through: a later press opens a sheet again', async () => {
    const r = await pressTwice({ ok: true }, [stepUp, granted]);
    expect(r.outcomes[0]).toBe('requested');
    expect(r.sheet).toHaveBeenCalledTimes(2);
  });

  it('after a sign-in whose request failed: Sign in again opens a second sheet', async () => {
    const r = await pressTwice({ ok: true }, [stepUp, { data: null, error: { code: 'XX000', message: 'boom' }, status: 500 }]);
    expect(r.outcomes[0]).toBe('not_requested');
    expect(r.sheet).toHaveBeenCalledTimes(2);
  });

  it('after a sign-in that ended in another account: a later press opens a sheet again', async () => {
    const r = await pressTwice({ ok: true }, [stepUp, granted], (s) => (s.session.user = OTHER));
    expect(r.outcomes[0]).toBe('other_account');
    expect(r.sheet).toHaveBeenCalledTimes(2);
  });
});

describe('[BL-2390] each in-place sheet asks for the signed-in account where the platform allows it', () => {
  it('Google is asked for the same account; Apple and passkey take no option (Apple is the phone Apple ID; a passkey request cannot be scoped)', () => {
    const fns = { signInWithApple: vi.fn(), signInWithGoogle: vi.fn(), signInWithPasskey: vi.fn() };
    void freshSignInFor({ ...fns, lastMethod: 'google', account: { provider: 'google' } })?.();
    void freshSignInFor({ ...fns, lastMethod: null, account: { provider: 'google' } })?.();
    expect(fns.signInWithGoogle).toHaveBeenCalledTimes(2);
    for (const call of fns.signInWithGoogle.mock.calls) expect(call).toEqual([{ sameAccount: true }]);
    void freshSignInFor({ ...fns, lastMethod: 'apple', account: { provider: 'apple' } })?.();
    void freshSignInFor({ ...fns, lastMethod: 'passkey', account: { provider: 'apple' } })?.();
    expect(fns.signInWithApple.mock.calls).toEqual([[]]);
    expect(fns.signInWithPasskey.mock.calls).toEqual([[]]);
  });

  it('the session provider hands the option to google.ts, and the sign-in screen still opens the plain sheet', () => {
    const provider = readFileSync(join(__dirname, '..', 'src', 'lib', 'auth', 'session-provider.tsx'), 'utf8');
    expect(provider).toContain("signInWithGoogle: (opts) => providerSignIn('google', (c) => signInWithGoogle(c, opts)),");
    const screen = readFileSync(join(__dirname, '..', 'src', 'app', '(auth)', 'sign-in', 'index.tsx'), 'utf8');
    expect(screen).toContain("run('google', auth.signInWithGoogle)");
    expect(screen).toMatch(/r = await go\(\);/);
  });
});

describe('[BL-2395] the same-user check holds after a Google sheet too, not only after Apple\'s', () => {
  // Every other hook test signs in with Apple. Google's sheet only suggests the signed-in account (loginHint), so the
  // person can still pick another Google account: the check after the sheet is the safeguard, and it must hold for
  // Google as it does for Apple. The Apple and passkey stand-ins fail the test if the hook opens one of them instead.
  type GoogleSheet = (opts?: { sameAccount?: boolean }) => Promise<{ ok: true }>;
  function signedInWithGoogle(client: unknown, sheet: GoogleSheet, lastMethod: 'google' | null) {
    const wrong = vi.fn(async () => ({ ok: false as const, error: 'wrong_sheet' }));
    return {
      auth: {
        client, signedIn: true, configured: true, state: { status: 'ready', userId: ASHA }, signOut: () => undefined,
        lastMethod, account: { provider: 'google' },
        signInWithApple: wrong, signInWithGoogle: sheet, signInWithPasskey: wrong,
      },
      wrong,
    };
  }

  it('a Google sheet that ends in another account sends nothing for it, by either Google route; ending in the same account sends one request', async () => {
    for (const lastMethod of ['google', null] as const) {
      for (const endsAs of [OTHER, ASHA]) {
        const why = `lastMethod ${lastMethod}, the sheet ends as ${endsAs}`;
        const s = fakeServer([stepUp, granted]);
        const sheet = vi.fn<GoogleSheet>(async () => {
          s.session.user = endsAs;
          return { ok: true };
        });
        const g = signedInWithGoogle(s.client, sheet, lastMethod);
        h.auth = g.auth;
        const run = renderHook(() => useAccountDeletion());
        await settled();
        await run.result.current.request();
        expect(run.result.current.error, why).toBe('sign_in');
        const outcome = await run.result.current.signInAgain();
        await settled();
        expect(sheet.mock.calls, why).toEqual([[{ sameAccount: true }]]);
        expect(g.wrong, why).not.toHaveBeenCalled();
        if (endsAs === OTHER) {
          expect(outcome, why).toBe('other_account');
          expect(s.requests(), why).toBe(1);
          expect(run.result.current.status, why).toEqual({ state: 'none' });
        } else {
          // Control: the Google route does reach the request, so the case above is the check and not a dead route.
          expect(outcome, why).toBe('requested');
          expect(s.requests(), why).toBe(2);
        }
        run.unmount();
      }
    }
  });
});

describe('[BL-2395] the same-user check holds after a passkey sheet too', () => {
  // The passkey request cannot be scoped to one account (step-up.ts), so the sheet shows every passkey the phone holds
  // for the site and the person can pick another account's. The check after the sheet is the only safeguard on this
  // route. The Apple and Google stand-ins fail the test if the hook opens one of them instead.
  type PasskeySheet = () => Promise<{ ok: true }>;
  function signedInWithPasskey(client: unknown, sheet: PasskeySheet) {
    const wrong = vi.fn(async () => ({ ok: false as const, error: 'wrong_sheet' }));
    return {
      auth: {
        client, signedIn: true, configured: true, state: { status: 'ready', userId: ASHA }, signOut: () => undefined,
        lastMethod: 'passkey', account: { provider: 'email' },
        signInWithApple: wrong, signInWithGoogle: wrong, signInWithPasskey: sheet,
      },
      wrong,
    };
  }

  it('a passkey sheet that ends in another account sends nothing for it; ending in the same account sends one request', async () => {
    for (const endsAs of [OTHER, ASHA]) {
      const why = `the passkey sheet ends as ${endsAs}`;
      const s = fakeServer([stepUp, granted]);
      const sheet = vi.fn<PasskeySheet>(async () => {
        s.session.user = endsAs;
        return { ok: true };
      });
      const p = signedInWithPasskey(s.client, sheet);
      h.auth = p.auth;
      const run = renderHook(() => useAccountDeletion());
      await settled();
      await run.result.current.request();
      expect(run.result.current.error, why).toBe('sign_in');
      const outcome = await run.result.current.signInAgain();
      await settled();
      expect(sheet.mock.calls, why).toEqual([[]]);
      expect(p.wrong, why).not.toHaveBeenCalled();
      if (endsAs === OTHER) {
        expect(outcome, why).toBe('other_account');
        expect(s.requests(), why).toBe(1);
        expect(run.result.current.status, why).toEqual({ state: 'none' });
      } else {
        // Control: the passkey route does reach the request, so the case above is the check and not a dead route.
        expect(outcome, why).toBe('requested');
        expect(s.requests(), why).toBe(2);
      }
      run.unmount();
    }
  });
});
