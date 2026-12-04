/// <reference types="node" />
/**
 * BL-1195 (NS-45-R4, A-REQ-033): the Apple revocation watch is wired in the real SessionProvider. The watch's own logic
 * is tested in test/auth-apple-fp9.test.ts; this file proves session-provider.tsx hands it the two triggers:
 *   1. Apple's notification: `onAppleRevoked: watchAppleRevocation` (apple.ts, AppleAuthentication.addRevokeListener).
 *      Calling the listener the provider registered signs the Apple session out (here nothing waits to upload).
 *   2. The foreground: `onAppActive` through `onAppBecameActive` and AppState 'change'. Coming back to the foreground
 *      reads the credential again (after the gate's one-minute gap), and a state other than 'active' does not.
 * Mutants this file was written to catch, each made in session-provider.tsx and shown to fail (PR body): the
 * `onAppleRevoked` entry replaced with a listener that registers nothing; the `onAppActive` entry replaced with one that
 * subscribes to nothing; the whole startAppleRevocationWatch effect removed.
 * The provider runs on the hook stand-in (test/helpers/mini-react.ts), as in session-provider-apple-revocation-wait.test.ts,
 * whose mocks this file copies. Fictional family "Asha" only. No entry text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { phoneHoldsAnyRow } from '../src/lib/auth/account-claim.logic';
import { REVOCATION_MIN_GAP_MS } from '../src/lib/auth/apple-revocation.logic';
import { nodeDb } from './helpers/node-db';

const ASHA = '0192f0aa-0000-7000-8000-0000000000a1';
const NOW = '2026-11-21T09:00:00.000Z';
let n = 0;
const id7 = () => `0199a000-0000-7000-8000-${String(++n).padStart(12, '0')}`;

const h = vi.hoisted(() => ({
  /** Every my_sync_gate read the provider has started, in order; this file never answers them. */
  gateReads: [] as Array<{ ok: (v: unknown) => void; fail: (e: unknown) => void }>,
  /** Every Apple credential read the revocation gate makes, answered "not revoked" at once. */
  credentialReads: 0,
  /** What the provider passed to Apple's notification listener (apple.ts watchAppleRevocation), and what is still on. */
  revokeListeners: [] as Array<() => void>,
  revokeOff: 0,
  /** Every AppState 'change' handler the provider added (the consent recheck and the revocation gate). */
  appStateHandlers: [] as Array<(s: string) => void>,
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
      if (event === 'change') h.appStateHandlers.push(handler);
      return { remove: () => void h.appStateHandlers.splice(h.appStateHandlers.indexOf(handler), 1) };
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
      getSession: async () => ({ data: { session: { user: { id: '0192f0aa-0000-7000-8000-0000000000a1', app_metadata: { provider: 'apple' } } } } }),
      signOut: h.signOut,
      startAutoRefresh: () => {},
      stopAutoRefresh: () => {},
    },
  }),
}));
vi.mock('../src/lib/auth/stored-session.logic', async (orig) => ({
  ...(await orig<object>()),
  readStoredSession: async () => ({ kind: 'found', userId: '0192f0aa-0000-7000-8000-0000000000a1' }),
}));
vi.mock('../src/lib/auth/consent', () => ({
  loadSyncGate: () => new Promise((ok, fail) => h.gateReads.push({ ok, fail })),
  recordConsent: vi.fn(),
}));
vi.mock('../src/lib/auth/apple', () => ({
  appleCredentialRevoked: async () => (h.credentialReads++, false),
  watchAppleRevocation: (l: () => void) => {
    h.revokeListeners.push(l);
    return () => (h.revokeOff++, void h.revokeListeners.splice(h.revokeListeners.indexOf(l), 1));
  },
  forgetAppleUser: async () => {},
  clearPendingAppleName: () => {},
  signInWithApple: vi.fn(),
}));
vi.mock('../src/lib/auth/pending', () => ({
  clearPendingEmailRequest: async () => {},
  clearWrongCodes: () => {},
  notePendingEmailRequest: async () => {},
  noteWrongCode: () => {},
  readPendingEmailRequest: async () => null,
  sessionSavedOnPhone: async () => false,
  wrongCodeTimes: () => [],
}));
vi.mock('../src/lib/auth/email', () => ({ RESEND_WAIT_MS: 60_000, sendEmailLink: vi.fn(), verifyEmailCode: vi.fn(), verifyEmailLinkPkce: vi.fn() }));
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

/** Let promises and zero-delay timers run. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
};

/** Launch with a stored Apple session for Asha; the watch starts and makes its one read at start. */
async function launch(): Promise<void> {
  const run = renderHook(() => SessionProvider({ children: null }));
  unmount = run.unmount;
  await flush();
  expect(auth.getAuthSnapshot()).toMatchObject({ userId: ASHA });
  expect(h.credentialReads).toBe(1);
}

describe('[NS-45-R4][BL-1195] the provider wires the Apple revocation watch to both triggers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    h.gateReads.length = 0;
    h.credentialReads = 0;
    h.revokeListeners.length = 0;
    h.revokeOff = 0;
    h.appStateHandlers.length = 0;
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

  it("Apple's revocation notification: the provider registers one listener, and calling it signs out the Apple session", async () => {
    await launch();
    expect(h.revokeListeners).toHaveLength(1); // mutant: onAppleRevoked registers nothing
    expect(h.signOut).not.toHaveBeenCalled();
    h.revokeListeners[0]();
    await flush();
    // Nothing waits to upload, so the Apple sign-out goes straight through (the R3 wait is tested elsewhere).
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(auth.getAuthSnapshot()).toMatchObject({ status: 'signedOut' });
  });

  it('the foreground: coming back to the app reads the credential again after the gap, and only on "active"', async () => {
    await launch();
    expect(h.appStateHandlers.length).toBeGreaterThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(REVOCATION_MIN_GAP_MS + 1);
    for (const handler of [...h.appStateHandlers]) handler('background');
    await flush();
    expect(h.credentialReads).toBe(1); // not 'active': no read
    for (const handler of [...h.appStateHandlers]) handler('active');
    await flush();
    expect(h.credentialReads).toBe(2); // mutant: onAppActive subscribes to nothing
  });

  it('leaving the signed-in state removes the Apple listener', async () => {
    await launch();
    expect(h.revokeListeners).toHaveLength(1);
    unmount();
    unmount = () => {};
    expect(h.revokeOff).toBe(1);
    expect(h.revokeListeners).toHaveLength(0);
  });
});
