/// <reference types="node" />
/**
 * [FU-13g][BL-528] The phone's consent copy ends with the account that read it, on every sign-out path. A sign-out that
 * Supabase makes itself (session-provider.tsx, SIGNED_OUT) deletes the copy before the signed-out state is published,
 * and an export whose server read ends in between could write it back; the publish deletes it again (auth-store.ts),
 * after which no export writes it (export/consent-copy.logic.ts copyStoreFor checks the session). Fictional family
 * "Asha" only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ cleared: 0 }));
vi.mock('@/lib/export/consent-copy', () => ({ clearConsentCopy: () => void (h.cleared += 1) }));
vi.mock('@/lib/family/pending-invite', () => ({ clearReadPendingInvite: async () => {} }));

import { publishAuth, resetAuthStoreForTests } from '../src/lib/auth/auth-store';
import { authReducer, initialAuthState, type AuthEvent, type AuthState } from '../src/lib/auth/machine.logic';

const flush = () => new Promise((r) => setTimeout(r, 20));
const run = (from: AuthState, events: AuthEvent[]): AuthState =>
  events.reduce((s, e) => {
    const n = authReducer(s, e);
    publishAuth(n);
    return n;
  }, from);
const signedInAs = (userId: string): AuthEvent[] => [
  { type: 'SIGNED_IN', userId, method: 'email' },
  { type: 'GATE_LOADED', gate: { termsCurrent: true, ageAttested: true, sensitiveData: true, contentAllowed: true }, sensitiveDeclined: false },
];

beforeEach(() => {
  h.cleared = 0;
  resetAuthStoreForTests();
});
afterEach(() => resetAuthStoreForTests());

describe('[FU-13g][BL-528] publishing a sign-out deletes the consent copy', () => {
  it('a sign-out Supabase makes itself, and one the person asks for: deleted at the publish', async () => {
    const s = run(initialAuthState, signedInAs('user-asha-mama'));
    await flush();
    expect(h.cleared).toBe(0);
    run(s, [{ type: 'SIGNED_OUT' }]);
    await flush();
    expect(h.cleared).toBe(1);
    const again = run(initialAuthState, signedInAs('user-asha-mama'));
    run(again, [{ type: 'SIGN_OUT_REQUESTED', reason: 'user', pendingUploads: 0 }, { type: 'SIGNED_OUT' }]);
    await flush();
    expect(h.cleared).toBe(2);
  });

  it('a switch to another account with no signed-out step: deleted too', async () => {
    run(initialAuthState, signedInAs('user-asha-mama'));
    publishAuth(authReducer(authReducer(initialAuthState, signedInAs('user-asha-papa')[0]!), signedInAs('user-asha-papa')[1]!));
    await flush();
    expect(h.cleared).toBe(1);
  });

  it('the same account staying signed in, and a relaunch with nobody signed in yet: kept', async () => {
    const s = run(initialAuthState, signedInAs('user-asha-mama'));
    publishAuth(s);
    await flush();
    expect(h.cleared).toBe(0);
    resetAuthStoreForTests();
    publishAuth(initialAuthState); // relaunch: 'restoring' has no user, and nobody was signed in before it
    await flush();
    expect(h.cleared).toBe(0);
  });
});
