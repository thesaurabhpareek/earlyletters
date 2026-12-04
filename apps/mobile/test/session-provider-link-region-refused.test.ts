/// <reference types="node" />
/**
 * BL-2345 (BL-1945, CR-246; FP-6, NS-40-R9, NS-40-R10): the real SessionProvider's email link handler (`verifyEmailLink`)
 * passes the sign-up hook's refusal on as `region_refused`, in the shape auth-js really throws
 * (AuthApiError('signup_unavailable_region', 403, 'unknown')), both in what the link returns and in the auth state.
 * test/verify-link-region-refused.test.ts proves the link screen keeps the refusal it is given; this file proves the
 * handler gives it, so a handler edit that maps and then drops the refusal (found by Review A of #2364) fails here.
 * Mutants this file was written to catch, each made in session-provider.tsx and shown to fail (PR body): the link
 * handler turning `region_refused` into `unknown` after mapping; mapping in the 'send' context; the FAILED dispatch
 * losing the kind; the returned outcome losing it; the refusal turned into `other_phone_spent`.
 * The provider runs on the hook stand-in (test/helpers/mini-react.ts), as in session-provider-region-refused.test.ts,
 * launched signed out with this phone's email request pending. Fictional family "Asha" only. No entry text.
 */
import { AuthApiError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { phoneHoldsAnyRow } from '../src/lib/auth/account-claim.logic';
import { SIGNUP_REGION_REFUSED } from '../src/lib/auth/errors.logic';
import type { EmailLinkType } from '../src/lib/auth/links.logic';
import type { AuthApi } from '../src/lib/auth/session-provider';
import { nodeDb } from './helpers/node-db';

const NOW = '2026-11-21T09:00:00.000Z';
let n = 0;
const id7 = () => `0199a000-0000-7000-8000-${String(++n).padStart(12, '0')}`;

const h = vi.hoisted(() => ({
  /** Every my_sync_gate read the provider has started; this file never answers them (no one signs in). */
  gateReads: [] as Array<{ ok: (v: unknown) => void; fail: (e: unknown) => void }>,
  /** The link's PKCE exchange, set by each test to throw what the server sent. */
  pkce: vi.fn(),
  /** This phone's pending email request, as the Keychain answers it: Asha asked for the email a minute ago. */
  pending: null as { at: number } | null,
  signOut: vi.fn(async () => ({ error: null })),
  rpc: vi.fn(),
}));

vi.mock('react', async () => {
  const { reactStandIn } = await import('./helpers/mini-react');
  return { ...reactStandIn, createContext: () => ({ Provider: 'AuthContext.Provider' }), useContext: () => null };
});
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (event: string, handler: (s: string) => void) => {
      void event;
      void handler;
      return { remove: () => {} };
    },
  },
  Platform: { OS: 'ios' },
}));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.0.0' } } }));
vi.mock('expo-crypto', async () => {
  const { randomBytes } = await import('node:crypto');
  return { getRandomBytes: (k: number) => new Uint8Array(randomBytes(k)) };
});
vi.mock('../src/lib/supabase/secure-storage', () => ({ secureStorage: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() } }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));
vi.mock('../src/lib/supabase/client', () => ({
  SESSION_STORAGE_KEY: 'session',
  startAutoRefreshWhileActive: () => () => {},
  getSupabaseOrNull: () => ({
    rpc: (...a: unknown[]) => h.rpc(...a),
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      getSession: async () => ({ data: { session: null } }),
      signOut: h.signOut,
      startAutoRefresh: () => {},
      stopAutoRefresh: () => {},
    },
  }),
}));
vi.mock('../src/lib/auth/stored-session.logic', async (orig) => ({
  ...(await orig<object>()),
  readStoredSession: async () => ({ kind: 'unavailable' }),
}));
vi.mock('../src/lib/auth/consent', () => ({
  loadSyncGate: () => new Promise((ok, fail) => h.gateReads.push({ ok, fail })),
  recordConsent: vi.fn(),
}));
vi.mock('../src/lib/auth/apple', () => ({
  appleCredentialRevoked: async () => false,
  watchAppleRevocation: () => () => {},
  forgetAppleUser: async () => {},
  clearPendingAppleName: () => {},
  signInWithApple: vi.fn(),
}));
vi.mock('../src/lib/auth/pending', () => ({
  clearPendingEmailRequest: async () => {},
  clearWrongCodes: () => {},
  notePendingEmailRequest: async () => {},
  noteWrongCode: () => {},
  readPendingEmailRequest: async () => h.pending,
  sessionSavedOnPhone: async () => false,
  wrongCodeTimes: () => [],
}));
vi.mock('../src/lib/auth/email', () => ({
  RESEND_WAIT_MS: 60_000,
  sendEmailLink: vi.fn(),
  verifyEmailCode: vi.fn(),
  verifyEmailLinkPkce: (...a: unknown[]) => h.pkce(...a),
}));
vi.mock('../src/lib/auth/google', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('../src/lib/auth/passkey', () => ({ signInWithPasskey: vi.fn() }));
vi.mock('../src/lib/auth/sensitive-row-hook', () => ({ useRegisterSensitiveDataRow: () => {} }));
vi.mock('../src/lib/auth/new-device/report', () => ({ reportNewDeviceFor: async () => {} }));
vi.mock('../src/lib/remote', () => ({ useRemoteConfig: () => ({ forceReauthEpoch: 0 }) }));
vi.mock('../src/lib/reminders/session', () => ({ settleReminderSession: async () => {} }));
vi.mock('../src/lib/auth/local-claim', () => ({ bindDeviceOnlyOwners: () => () => {}, adoptDeviceOnlyLocal: async () => true })); // the device-only files (days, moments) need the phone's file system: test/local-claim.test.ts
vi.mock('../src/lib/photos/leaving', () => ({ discardPendingPhotoOnLeaving: async () => {} }));
vi.mock('../src/lib/backup/files', () => ({ deleteBackupFilesExcept: () => {}, endBackupFileFor: () => {} }));
vi.mock('../src/lib/backup/launch-migrate', () => ({ settleBackupTokens: async () => {} }));
vi.mock('../src/lib/backup/token-vault', () => ({ removeBackupTokensFor: async () => {} }));

const store = await import('../src/lib/store');
const caps = await import('../src/lib/capabilities');
const auth = await import('../src/lib/auth/auth-store');
const sync = await import('../src/lib/sync');
const { SessionProvider } = await import('../src/lib/auth/session-provider');
const { renderHook } = await import('./helpers/mini-react');
sync.setSyncKillSourceForTests({ killed: () => false, subscribe: () => () => {} });

let closeDb: () => void = () => {};
let stopSync: () => void = () => {};
let unmount: () => void = () => {};
let api: () => AuthApi = () => {
  throw new Error('not launched');
};

/** Let promises and zero-delay timers run. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
};

/** Launch with nothing stored: Asha is signed out, waiting for the email she asked for on this phone. */
async function launch(): Promise<void> {
  const run = renderHook(() => SessionProvider({ children: null }));
  unmount = run.unmount;
  api = () => run.result.current.props.value;
  await flush();
  expect(api().state.status).toBe('signedOut');
}

/** What the hook sends today, as auth-js throws it (docs/regulatory/signup-geo-block-alignment.md section 1). */
const refusal = () => new AuthApiError(SIGNUP_REGION_REFUSED, 403, 'unknown');

/** The link types that make an account or sign in (an email-change link confirms an address and is not one). */
const SIGN_IN_LINKS: EmailLinkType[] = ['email', 'magiclink', 'signup'];

describe('[BL-2345][BL-1945][NS-40-R9] the email link handler keeps the hook refusal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    h.gateReads.length = 0;
    h.pkce.mockReset();
    h.pending = { at: Date.parse(NOW) - 60_000 };
    h.signOut.mockClear();
    h.rpc.mockReset();
    h.rpc.mockImplementation(() => new Promise(() => {})); // the sync network never answers
    auth.resetAuthStoreForTests();
    store.closeStore();
    const d = nodeDb();
    closeDb = d.close;
    expect(store.openStore({ open: () => ({ db: d.db, close: () => {} }), now: () => NOW, newId: id7 }).ok).toBe(true);
    caps.setServerFeaturesForTests(true);
    auth.setClaimReaders({ owner: () => store.currentUserId(), hasLocalData: () => phoneHoldsAnyRow(store.localSqlDb()) });
    stopSync = sync.startSync();
  });
  afterEach(() => {
    unmount();
    unmount = () => {};
    stopSync();
    auth.resetAuthStoreForTests();
    caps.setServerFeaturesForTests(null);
    store.closeStore();
    closeDb();
    vi.useRealTimers();
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    delete process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  });

  for (const type of SIGN_IN_LINKS) {
    it(`[BL-2345] a ${type} link: the real 403 comes back as region_refused, and the state ends signed out with it`, async () => {
      await launch();
      h.pkce.mockRejectedValueOnce(refusal());
      const outcome = await api().verifyEmailLink('asha-token-hash', type);
      await flush();
      expect(h.pkce).toHaveBeenCalledTimes(1); // the exchange ran, so the refusal is the server's answer
      expect(outcome).toEqual({ ok: false, error: 'region_refused' }); // the handler maps, then drops the refusal
      expect(api().state).toEqual({ status: 'signedOut', error: 'region_refused' });
      expect(api().signedIn).toBe(false);
    });
  }

  it('[BL-2345] another 403, or the hook message on another status, is not the refusal (not a catch-all)', async () => {
    await launch();
    const others = [
      new AuthApiError('Signups not allowed for this instance', 403, 'unknown'),
      new AuthApiError(SIGNUP_REGION_REFUSED, 500, 'unknown'),
      new AuthApiError(`x${SIGNUP_REGION_REFUSED}x`, 403, 'unknown'),
    ];
    for (const e of others) {
      h.pkce.mockRejectedValueOnce(e);
      const outcome = await api().verifyEmailLink('asha-token-hash', 'magiclink');
      await flush();
      expect(outcome, e.message).toMatchObject({ ok: false });
      expect(outcome, e.message).not.toEqual({ ok: false, error: 'region_refused' });
      expect(api().state, e.message).not.toMatchObject({ error: 'region_refused' });
    }
  });

  it('[BL-2345] a link this phone did not ask for is refused before any request, never as the region refusal', async () => {
    h.pending = null;
    await launch();
    h.pkce.mockRejectedValueOnce(refusal());
    const outcome = await api().verifyEmailLink('asha-token-hash', 'magiclink');
    await flush();
    expect(h.pkce).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ok: false, error: 'other_phone' });
  });
});
