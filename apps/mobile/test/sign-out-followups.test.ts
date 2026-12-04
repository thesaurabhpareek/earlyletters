/// <reference types="node" />
/**
 * Follow-up checks the reviews of #2332 (BL-1161) asked for, kept out of sign-out-p0.test.ts so that reviewed file
 * stays as it was. The card is the source of truth (docs/product/prd/19-from-download-to-first-letter.md section 7);
 * nothing here changes a row.
 *   [NS-45-R2]  Sign out with letters queued and an upload that fails during the wait: the session stays while a letter
 *               is still queued, and once a retry gets through, the sign-out finishes with every letter on the server
 *               (Review A 7413777528, Should 1, mutant H). A letter saved in the finishing window (the local sign-out
 *               call to SIGNED_OUT, made slower than the save debounce) is never sent and stays queued (Review B
 *               7414791574 on #2348, Should 1, mutant B4).
 *   [NS-45-R3]  "Not my account" (`switch_account`) is a sign-out the person asked for: it ends with no
 *               `session_expired` line (Review A 7413777528, Should 2, mutant J).
 *   [NS-45-R3]  A refresh token revoked elsewhere while a real upload is out: the answer to that upload is never used,
 *               and nothing is sent once the session has ended (Review B 7413665126, Should 1 and the counting nit,
 *               mutant SM-B).
 *
 * Same harness as sign-out-p0.test.ts (the real SessionProvider on the hook stand-in, the real auth store, the real sync
 * wiring and engine over node:sqlite, and every migration in PGlite reached as Asha), with two changes to the network
 * stand-in, both from Review B: a call is refused when it is SENT after the session ended (a call sent while the session
 * was live is answered normally, as revoking a refresh token leaves an unexpired access token working), and the network
 * can be down (every call fails as a lost connection does).
 *
 * Mutants this file was written to catch, each made and shown to fail (PR body):
 *  H    sync/engine.ts cycle reports drained after every cycle, even one that ends with letters still queued: the
 *       failed-upload R2 test fails (the session ends with 3 letters queued).
 *  J    machine.logic.ts SIGNED_OUT gives `switch_account` the line too: both switch_account tests fail.
 *  SM-B sync/engine.ts pushAll uses a push answer that arrives after the engine stopped (`if (stopped) return 'stop';`
 *       after sync_push removed): the in-flight revoked-token test fails (the answer is applied and a sync_pull goes
 *       out after the session ended), also when the held answer comes back 2.5 s after the server took it, because
 *       the answers are counted from a mark taken just before the network is let through (Review A 7414898355 on
 *       #2348, Should 1).
 *  B4   machine.logic.ts canSync for `signingOut` ignores `waitingForUploads`, so sync stays allowed in the finishing
 *       window: the failed-upload R2 test fails (the letter saved in the window is sent after the local sign-out call).
 * Fictional family "Asha" only. No entry text beyond made-up words.
 */
import { randomBytes } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqlDb } from '../src/lib/db/sql';
import { phoneHoldsAnyRow } from '../src/lib/auth/account-claim.logic';
import { authReducer, type AuthState, type SignOutReason, type SyncGate } from '../src/lib/auth/machine.logic';
import { nodeDb } from './helpers/node-db';
import { createDisk, iosContainer, type Disk } from './helpers/expo-fs-standin';
import { startSyncServer, type SyncServer } from './helpers/sync-server';

/** One account per test (the server keeps its rows between tests, and a pull would bring an earlier test's letters). */
const ACCOUNTS = Array.from({ length: 6 }, (_, i) => `0192f0aa-0000-7000-8000-${String(0xc1 + i).padStart(12, '0')}`);
let ASHA = ACCOUNTS[0];
const FULL: SyncGate = { termsCurrent: true, ageAttested: true, sensitiveData: true, contentAllowed: true };

const h = vi.hoisted(() => ({
  /** Every my_sync_gate read the provider has started, in order; the test answers them. */
  gateReads: [] as Array<{ ok: (v: unknown) => void; fail: (e: unknown) => void }>,
  /** Supabase's auth listener, so a test can end the session the way supabase-js does. */
  onAuth: null as null | ((event: string, session: unknown) => void),
  /** Asha's account id in this test. */
  user: '',
  /** The network: the server's RPC for Asha, or held (each call waits until the test lets it through). */
  serverRpc: null as null | ((fn: string, args?: Record<string, unknown>) => PromiseLike<unknown>),
  held: false,
  waiting: [] as Array<() => void>,
  /** The network is down: a call answered now fails as a lost connection does. */
  offline: false,
  /** Every RPC the phone made, by name, counted when it is sent. */
  calls: [] as string[],
  /** RPCs that failed because the network was down, by name. */
  failed: [] as string[],
  /** RPCs the server answered (applied), by name. */
  answered: [] as string[],
  /** The session is gone (the local sign-out ran, or supabase-js ended it): a call SENT from now on is refused. */
  sessionGone: false,
  /** Run at the moment the local sign-out is called, before it does anything (the test reads the phone and server there). */
  atSignOut: null as null | (() => void),
  /** How long the local sign-out takes before it answers and SIGNED_OUT arrives (the finishing window), in ms. */
  signOutTakesMs: 0,
  disk: null as unknown as Disk,
  signOut: vi.fn(async (_o?: unknown) => ({ error: null })),
}));

vi.mock('react', async () => {
  const { reactStandIn } = await import('./helpers/mini-react');
  return { ...reactStandIn, createContext: () => ({ Provider: 'AuthContext.Provider' }), useContext: () => null };
});
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) }, Platform: { OS: 'ios' } }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.0.0' } } }));
vi.mock('expo-crypto', async () => {
  const { createHash } = await import('node:crypto');
  return {
    getRandomBytes: (k: number) => new Uint8Array(randomBytes(k)),
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: async (_alg: string, data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest()).buffer,
  };
});
vi.mock('expo-file-system', async () => (await import('./helpers/expo-fs-standin')).expoFileSystem(() => h.disk));
vi.mock('expo-print', () => ({ printToFileAsync: async () => ({ uri: '' }) }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => false, shareAsync: async () => {} }));
vi.mock('../src/lib/billing', () => ({ hasPlus: () => false }));
vi.mock('@/lib/a11y', () => ({ announce: () => {} }));
vi.mock('../src/lib/supabase/secure-storage', () => ({ secureStorage: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}), removeItem: vi.fn(async () => {}) } }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));
vi.mock('../src/lib/supabase/client', () => {
  const client = {
    rpc: (fn: string, args?: Record<string, unknown>) => {
      h.calls.push(fn);
      // Decided when the call is SENT (Review B 7413665126): a call sent under a live session is answered normally even
      // if the session ends while it is out; a call sent after the session ended is refused, as the server refuses it.
      const refused = h.sessionGone;
      const go = (): Promise<unknown> => {
        if (refused) return Promise.resolve({ data: null, error: { code: 'PGRST301', message: 'JWT expired' }, status: 401 });
        if (h.offline) {
          h.failed.push(fn);
          return Promise.reject(new TypeError('Network request failed'));
        }
        return Promise.resolve(h.serverRpc!(fn, args)).then((r) => {
          h.answered.push(fn);
          return r;
        });
      };
      if (!h.held) return go();
      return new Promise((resolve, reject) => h.waiting.push(() => void go().then(resolve, reject)));
    },
    auth: {
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        h.onAuth = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      getSession: async () => ({ data: { session: { user: { id: h.user, app_metadata: { provider: 'email' } } } } }),
      // supabase-js removes the session and tells its listener before signOut answers (auth-js _removeSession).
      signOut: async (o?: unknown) => {
        h.atSignOut?.();
        h.sessionGone = true;
        if (h.signOutTakesMs > 0) await new Promise((ok) => setTimeout(ok, h.signOutTakesMs));
        const r = await h.signOut(o);
        h.onAuth?.('SIGNED_OUT', null);
        return r;
      },
      startAutoRefresh: () => {},
      stopAutoRefresh: () => {},
    },
  };
  return { SESSION_STORAGE_KEY: 'session', startAutoRefreshWhileActive: () => () => {}, getSupabaseOrNull: () => client };
});
vi.mock('../src/lib/auth/stored-session.logic', async (orig) => ({
  ...(await orig<object>()),
  readStoredSession: async () => ({ kind: 'found', userId: h.user }),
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
  APPLE_USER_KEY: 'apple.user',
  PENDING_NAME_KEY: 'apple.pendingName',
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
vi.mock('../src/lib/auth/local-claim', () => ({ bindDeviceOnlyOwners: () => () => {}, adoptDeviceOnlyLocal: async () => true }));
vi.mock('../src/lib/photos/leaving', () => ({ discardPendingPhotoOnLeaving: async () => {} }));
vi.mock('../src/lib/backup/files', () => ({ deleteBackupFilesExcept: () => {}, endBackupFileFor: () => {} }));
vi.mock('../src/lib/backup/launch-migrate', () => ({ settleBackupTokens: async () => {} }));
vi.mock('../src/lib/backup/token-vault', () => ({ removeBackupTokensFor: async () => {} }));

const store = await import('../src/lib/store');
const caps = await import('../src/lib/capabilities');
const auth = await import('../src/lib/auth/auth-store');
const sync = await import('../src/lib/sync');
const { exportSnapshot } = await import('../src/lib/export/device');
const { SessionProvider } = await import('../src/lib/auth/session-provider');
type AuthApi = import('../src/lib/auth/session-provider').AuthApi;
const { renderHook } = await import('./helpers/mini-react');
type HookRun<T> = import('./helpers/mini-react').HookRun<T>;
sync.setSyncKillSourceForTests({ killed: () => false, subscribe: () => () => {} });

/** The engine's delay between a save and its push (engine.ts saveDebounceMs default). */
const SAVE_DEBOUNCE_MS = 1_500;

let server: SyncServer;
let raw: SqlDb;
let closeDb: () => void = () => {};
let stopSync: () => void = () => {};
let providerRun: HookRun<{ props: { value: AuthApi } }> | null = null;
/** Every state the provider published, in order. */
let published: AuthState[] = [];
let stopWatching: () => void = () => {};
let used = 0;

let clockMs = Date.parse('2026-12-02T09:00:00.000Z');
function uuid7(): string {
  const b = randomBytes(16);
  let t = BigInt(++clockMs);
  for (let i = 5; i >= 0; i--) {
    b[i] = Number(t & 0xffn);
    t >>= 8n;
  }
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = b.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
const iso = () => new Date(clockMs).toISOString();

const api = (): AuthApi => providerRun!.result.current.props.value;
const queued = () => raw.get<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox')!.n;
const letterIds = (childId: string) => store.listEntriesForChild(childId).map((e) => e.id).sort();
async function onServer(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const r = await server.sys('select id::text as id from entries where author_id = $1 and id = any($2::uuid[]) order by id', [ASHA, ids]);
  return r.rows.map((x) => String(x.id)).sort();
}
const sorted = (ids: string[]) => [...ids].sort();

async function until(done: () => boolean, what: string, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = () => wait(50);

function holdNetwork(): void {
  h.held = true;
}
function releaseNetwork(): void {
  h.held = false;
  for (const go of h.waiting.splice(0)) go();
}

/** What the phone held, and how many RPCs it had made, at the moment the local sign-out was called. */
interface AtSignOut {
  queued: number;
  calls: number;
  onServer: Promise<string[]>;
}
function watchLocalSignOut(ids: string[]): AtSignOut[] {
  const seen: AtSignOut[] = [];
  h.atSignOut = () => {
    seen.push({ queued: queued(), calls: h.calls.length, onServer: onServer(ids) });
  };
  return seen;
}

/** Another phone pressed Sign out other devices: the refresh token is revoked and supabase-js removes the session itself. */
function sessionEndsElsewhere(): void {
  h.sessionGone = true;
  h.onAuth!('SIGNED_OUT', null);
}

/**
 * Nothing reaches a server after call `n`: the network answers anything still held, a letter is written and real time
 * passes beyond the engine's save debounce (so a save could trigger a send inside the window), and the sync loop is asked
 * to run twice; not one RPC after `n`.
 */
async function nothingSentAfter(n: number, childId: string): Promise<void> {
  releaseNetwork();
  writeLetter(childId, 'Asha drew a circle');
  await wait(SAVE_DEBOUNCE_MS + 200);
  await sync.syncNow();
  await settle();
  await sync.syncNow();
  expect(h.calls.slice(n)).toEqual([]);
}

function bookOnPhone(): string {
  return store.addChild({ name: 'Asha', birthday: '2026-03-08', dueDate: null, signsAs: 'Mama' }).id;
}

function writeLetter(childId: string, words: string): string {
  clockMs += 1000;
  const d = store.createDraft({ childId, captureMode: 'typed', promptKey: null, audioUri: null, audioDurationMs: null, typedText: words });
  const ok = store.saveLetterFromDraft(d.id, {
    id: d.id, kind: 'letter', occurredOn: iso().slice(0, 10), capturedAt: d.createdAt, captureMode: 'typed', editLevel: 'verbatim',
    promptKey: null, engineVersion: 5, rawTranscript: words, machineEdits: [], finalText: words, inBook: true,
    soundsLikeMe: null, childId, authorSignsAs: 'Mama', audioUri: null,
  } as never);
  expect(ok).toBe(true);
  return d.id;
}

/** Launch with Asha's stored session; the consent gate answers with sync on. The book made before the account waits on the claim. */
async function launchReady(): Promise<void> {
  providerRun = renderHook(() => SessionProvider({ children: null }) as unknown as { props: { value: AuthApi } });
  await until(() => h.gateReads.length === 1, 'the launch gate read');
  h.gateReads[0].ok({ gate: FULL, sensitiveDeclined: false });
  await until(() => api().state.status === 'ready', 'ready');
  expect(api().state).toEqual({ status: 'ready', userId: ASHA, sync: 'on' });
  expect(api().claimPending).toBe(true);
}

/** launchReady, then Keep in this account: the engine claims the phone and the book uploads. */
async function launchSignedIn(): Promise<void> {
  await launchReady();
  api().keepLettersHere();
  await until(() => store.currentUserId() === ASHA, 'the phone is claimed for Asha');
}

function bookStillWorks(childId: string, expected: string[]): void {
  expect(letterIds(childId)).toEqual(sorted(expected));
  const extra = writeLetter(childId, 'Asha found the spoon again');
  expect(letterIds(childId)).toContain(extra);
  const snapshot = exportSnapshot();
  expect(snapshot.entries.map((e) => e.id).sort()).toEqual(sorted([...expected, extra]));
}

const expiredLineShown = (s: AuthState) => s.status === 'signedOut' && s.error === 'session_expired';

beforeAll(async () => {
  server = await startSyncServer({ users: ACCOUNTS, protocol: 'v1' });
  await server.consent(...ACCOUNTS);
}, 180_000);

beforeEach(async () => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  await server.sys('delete from sync_rate_windows');
  ASHA = ACCOUNTS[used++];
  h.user = ASHA;
  h.gateReads.length = 0;
  h.onAuth = null;
  h.held = false;
  h.waiting.length = 0;
  h.offline = false;
  h.calls.length = 0;
  h.failed.length = 0;
  h.answered.length = 0;
  h.sessionGone = false;
  h.atSignOut = null;
  h.signOutTakesMs = 0;
  h.signOut.mockClear();
  h.disk = createDisk(iosContainer('A5A1A5A1-0000-4000-8000-000000001162'));
  const asha = server.serverFor(ASHA);
  h.serverRpc = (fn, args) => asha.rpc(fn, args);
  auth.resetAuthStoreForTests();
  store.closeStore();
  const d = nodeDb();
  raw = d.db;
  closeDb = d.close;
  expect(store.openStore({ open: () => ({ db: d.db, close: () => {} }), now: iso, newId: () => uuid7() }).ok).toBe(true);
  caps.setServerFeaturesForTests(true);
  auth.setClaimReaders({ owner: () => store.currentUserId(), hasLocalData: () => phoneHoldsAnyRow(store.localSqlDb()) });
  published = [];
  stopWatching = auth.subscribeAuth(() => {
    published.push(auth.getAuthSnapshot());
  });
  stopSync = sync.startSync();
});

afterEach(() => {
  h.offline = false;
  releaseNetwork();
  providerRun?.unmount();
  providerRun = null;
  stopWatching();
  stopSync();
  auth.resetAuthStoreForTests();
  caps.setServerFeaturesForTests(null);
  store.closeStore();
  closeDb();
  delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  delete process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
});

describe('[NS-45-R2] sign-out never drops a letter', () => {
  it('[NS-45-R2] sign-out never drops a letter: an upload that fails during the wait keeps the session, and a retry that gets through ends it with every letter on the server', async () => {
    const book = bookOnPhone();
    await launchSignedIn();
    await until(() => queued() === 0, 'the book uploads at sign-in');

    h.offline = true; // the network goes down: every call fails as a lost connection does
    const letters = [writeLetter(book, 'Asha laughed at the rain'), writeLetter(book, 'Asha said moon'), writeLetter(book, 'Asha waved at the bus')];
    await settle();
    expect(queued()).toBe(3);
    expect(h.failed).toEqual([]); // control: nothing has tried to go up yet (the save debounce has not run)

    expect(await api().signOut()).toBe('waiting');
    expect(api().state).toMatchObject({ status: 'signingOut', userId: ASHA, reason: 'user', waitingForUploads: true, sync: 'on' });

    // During the wait the upload is tried and fails (the save debounce sends it; the retry timer may try again).
    await until(() => h.failed.includes('sync_push'), 'an upload is tried during the wait and fails', 5_000);
    await wait(500);
    // A failed upload is not a drained queue: the session stays, still Asha's, with every letter queued.
    expect(h.signOut).not.toHaveBeenCalled();
    expect(api().state).toMatchObject({ status: 'signingOut', userId: ASHA, reason: 'user', waitingForUploads: true });
    expect(api().signedIn).toBe(true);
    expect(queued()).toBe(3);
    expect(await onServer(letters)).toEqual([]);
    expect(published.some((s) => s.status === 'signedOut')).toBe(false);

    const atCall = watchLocalSignOut(letters);
    // The finishing window, between the local sign-out call and SIGNED_OUT (Review B 7414791574, Should 1): a letter is
    // saved at the call, and the local sign-out takes longer than the save debounce, so a sync still allowed in that
    // window would send the letter before the session ends.
    let inWindow = '';
    const readAtCall = h.atSignOut!;
    h.atSignOut = () => {
      readAtCall();
      inWindow = writeLetter(book, 'Asha hummed to the cat');
    };
    h.signOutTakesMs = SAVE_DEBOUNCE_MS + 400;
    // Counted from here: the sign-in upload already put a sync_push in h.answered (Review A 7414898355, Should 1).
    const answeredBefore = h.answered.length;
    h.offline = false; // the network comes back: the engine's retry timer sends the letters, and only then does the session end
    await until(() => api().state.status === 'signedOut', 'the sign-out finishes after a retry gets through', 20_000);
    expect(h.answered.slice(answeredBefore)).toContain('sync_push'); // a retry really got through
    expect(inWindow).not.toBe('');
    expect(h.calls.slice(atCall[0].calls)).toEqual([]); // nothing was sent in the finishing window
    expect(queued()).toBe(1); // only the letter saved in the window, still queued, never dropped
    expect(await onServer(letters)).toEqual(sorted(letters)); // every letter exists on the server afterwards
    expect(await onServer([inWindow])).toEqual([]);
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    // At the local sign-out call the queue was already empty and every letter was on the server.
    expect(atCall).toHaveLength(1);
    expect(atCall[0].queued).toBe(0);
    expect(await atCall[0].onServer).toEqual(sorted(letters));
    expect(api().state).toEqual({ status: 'signedOut' }); // asked for: no expired line
    expect(letterIds(book)).toEqual(sorted([...letters, inWindow])); // and the book stays on the phone (D1)
    // Counted from the local sign-out call (Review B's nit): nothing is sent from then on.
    await nothingSentAfter(atCall[0].calls, book);
  }, 45_000);
});

describe('[NS-45-R3] only a sign-out nobody asked for shows session_expired', () => {
  it('[NS-45-R3] only a sign-out nobody asked for shows session_expired: switch_account (Not my account) ends with no line, as user does', () => {
    const signingOut = (reason: SignOutReason): AuthState => ({ status: 'signingOut', userId: ASHA, reason, waitingForUploads: false, sync: 'on' });
    expect(authReducer(signingOut('switch_account'), { type: 'SIGNED_OUT' })).toEqual({ status: 'signedOut' });
    expect(authReducer(signingOut('user'), { type: 'SIGNED_OUT' })).toEqual({ status: 'signedOut' });
    // Control: the two reasons nobody on this phone asked for do carry the line.
    expect(authReducer(signingOut('force_reauth'), { type: 'SIGNED_OUT' })).toEqual({ status: 'signedOut', error: 'session_expired' });
    expect(authReducer(signingOut('apple_revoked'), { type: 'SIGNED_OUT' })).toEqual({ status: 'signedOut', error: 'session_expired' });
  });

  it('[NS-45-R3] only a sign-out nobody asked for shows session_expired: Not my account, through the provider, never publishes the line', async () => {
    bookOnPhone();
    await launchReady(); // the claim screen is up: this book was made before the account
    await api().notMyAccount();
    await until(() => api().state.status === 'signedOut', 'Not my account signs out');
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(api().state).toEqual({ status: 'signedOut' });
    expect(published.some((s) => s.status === 'signingOut' && s.reason === 'switch_account')).toBe(true); // the path under test
    expect(published.filter(expiredLineShown)).toHaveLength(0); // no state ever carried the line
  }, 30_000);
});

describe('[NS-45-R3] a lost session never locks the book', () => {
  it('[NS-45-R3] a lost session never locks the book: a refresh token revoked while an upload is out, the answer is never used and nothing is sent after', async () => {
    const book = bookOnPhone();
    await launchSignedIn();
    await until(() => queued() === 0, 'the book uploads at sign-in');

    holdNetwork();
    const held = [writeLetter(book, 'Asha stacked the cups'), writeLetter(book, 'Asha said again')];
    // A real upload goes out (the save debounce sends it) and is held on the way, under the live session.
    await until(() => h.waiting.length > 0, 'the upload is sent and held', 5_000);
    expect(h.calls.at(-1)).toBe('sync_push');
    expect(h.waiting).toHaveLength(1);
    expect(queued()).toBe(2);

    // Another phone pressed Sign out other devices: supabase-js removes the session itself (twice, as a foreground
    // refresh can repeat it). The count starts here, at the session's end.
    const n = h.calls.length;
    sessionEndsElsewhere();
    sessionEndsElsewhere();
    await settle();
    expect(api().state).toEqual({ status: 'signedOut', error: 'session_expired' });
    expect(published.filter(expiredLineShown)).toHaveLength(1);
    expect(h.signOut).not.toHaveBeenCalled(); // supabase-js already ended it

    // The held upload is answered now, normally: it was sent while the session was live, so the server takes it.
    // Counted from here: the sign-in upload already put a sync_push in h.answered (Review A 7414898355, Should 1), so
    // only an answer after this mark is the held one.
    const answeredBefore = h.answered.length;
    releaseNetwork();
    await until(() => h.answered.length > answeredBefore, 'the held upload is answered');
    expect(h.answered.slice(answeredBefore)).toEqual(['sync_push']);
    await wait(300);
    expect(await onServer(held)).toEqual(sorted(held)); // the server has the two letters
    // The answer arrived after the engine stopped, so it is not used: the two letters stay queued on the phone (they go
    // again under the same op ids at the next sign-in, and the server answers that repeat from its receipt).
    expect(queued()).toBe(2);
    expect(h.calls.slice(n)).toEqual([]); // and nothing followed it (no pull, no second push)

    bookStillWorks(book, held);
    await nothingSentAfter(n, book);
    expect(queued()).toBe(4); // the two written after the session ended wait too, never dropped
    const after = letterIds(book).filter((id) => !held.includes(id));
    expect(after).toHaveLength(2);
    expect(await onServer(after)).toEqual([]);
  }, 30_000);
});
