/// <reference types="node" />
/**
 * BL-1161: three P0 rows of NS-45 (docs/product/prd/19-from-download-to-first-letter.md section 7) that had no titled
 * test. The card is the source of truth; nothing here changes a row.
 *   [NS-45-R2]  Sign out with 3 unsent letters and sync able to run: the session stays until they are sent, and the
 *               letters exist on the server afterwards.
 *   [NS-45-R3]  A session ended elsewhere (revoked refresh token, Sign out other devices, epoch raised, Apple revoked):
 *               the phone signs out once after uploads, Me shows `session_expired` once, and reading, recording and
 *               export never wait on it.
 *   [NS-45-R16] Servers off in the build (`serverFeaturesEnabled()` off): no Account, Sign out or Delete account row, and
 *               Erase everything and export work. Store builds ship with servers on (D-157, D-170), so this pins the
 *               flag, not the shipped build.
 *
 * Run through the real SessionProvider on the hook stand-in (test/helpers/mini-react.ts), the real auth store, the real
 * sync wiring (startSync, the engine, the outbox over node:sqlite) and, for the letters, the real server SQL (every
 * migration in PGlite, test/helpers/sync-server.ts) reached as Asha. Stubbed, as in
 * session-provider-early-end.test.ts: natives, the Apple credential read, the consent gate read (answered by hand) and
 * the remote config (the epoch is set by hand). Settings and Account are React Native screens that Node does not render,
 * so what they decide is read from their source and fed the same values (server-surfaces-auth-screens.test.ts does the
 * same).
 *
 * Mutants this file was written to catch, each made and shown to fail (PR body):
 *  M1 machine.logic.ts SIGN_OUT_REQUESTED never waits (`const waiting = false`): R2 fails (the session ends with the
 *     letters still queued, and the server never gets them).
 *  M2 machine.logic.ts SIGNED_OUT after a forced sign-out drops the line (`return { status: 'signedOut' }` for every
 *     reason, the code before this PR): R3 fails for the epoch and Apple cases.
 *  M3 reauth.logic.ts never notes the epoch (`record: null`): R3 fails (signing back in is signed out a second time).
 *  M4 capabilities.ts `signIn` ignores the server switch (`return true`): R16 fails.
 *  M5 app/settings/index.tsx draws Erase everything only with sign-in (`capabilities.signIn && localDeletionAllowed()`):
 *     R16 fails.
 *  M6 machine.logic.ts SIGNED_OUT from a signed-in state drops the line: R3 fails for the revoked refresh token.
 *  F  sync/engine.ts pushAll reports drained when a batch is handed to the network, before the server answers: R2, R3
 *     epoch and R3 Apple fail (at the local sign-out the queue still holds the batch).
 *  SM-A sync/index.ts ensureEngine never stops the engine when sync stops being allowed: the three R3 session-loss cases
 *     fail (a sync_push goes out after the phone is signed out).
 * Fictional family "Asha" only. No entry text beyond made-up words.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { authCopy } from '@scribe/content';
import type { SqlDb } from '../src/lib/db/sql';
import { phoneHoldsAnyRow } from '../src/lib/auth/account-claim.logic';
import type { AuthState, SyncGate } from '../src/lib/auth/machine.logic';
import type { RpcResult } from '../src/lib/sync/types';
import { createDisk, iosContainer, type Disk } from './helpers/expo-fs-standin';
import { nodeDb } from './helpers/node-db';
import { startSyncServer, type SyncServer } from './helpers/sync-server';

/** One account per test (the server keeps its rows between tests, and a pull would bring an earlier test's letters). */
const ACCOUNTS = Array.from({ length: 8 }, (_, i) => `0192f0aa-0000-7000-8000-${String(0xa1 + i).padStart(12, '0')}`);
let ASHA = ACCOUNTS[0];
const FULL: SyncGate = { termsCurrent: true, ageAttested: true, sensitiveData: true, contentAllowed: true };

const h = vi.hoisted(() => ({
  /** Every my_sync_gate read the provider has started, in order; the test answers them. */
  gateReads: [] as Array<{ ok: (v: unknown) => void; fail: (e: unknown) => void }>,
  /** Every Apple credential read, in order; the test answers them (true: revoked). */
  credentialReads: [] as Array<(revoked: boolean) => void>,
  /** Supabase's auth listener, so a test can end the session the way supabase-js does. */
  onAuth: null as null | ((event: string, session: unknown) => void),
  /** Asha's account id in this test. */
  user: '',
  /** The stored session at launch: an Apple one for the Apple case. */
  provider: 'email' as 'email' | 'apple',
  /** forceReauthEpoch in the signed remote config. */
  epoch: 0,
  /** The network: the server's RPC for Asha, or held (each call waits until the test lets it through). */
  serverRpc: null as null | ((fn: string, args?: Record<string, unknown>) => PromiseLike<unknown>),
  held: false,
  waiting: [] as Array<() => void>,
  /** Every RPC the phone made, by name. */
  calls: [] as string[],
  /** The session is gone (the local sign-out ran, or supabase-js ended it): the server refuses every call answered now. */
  sessionGone: false,
  /** Run at the moment the local sign-out is called, before it does anything (the test reads the phone and server there). */
  atSignOut: null as null | (() => void),
  disk: null as unknown as Disk,
  signOut: vi.fn(async (_o?: unknown) => ({ error: null })),
  createClient: vi.fn(),
  addEventListener: vi.fn(() => ({ remove: vi.fn() })),
}));

vi.mock('react', async () => {
  const { reactStandIn } = await import('./helpers/mini-react');
  return { ...reactStandIn, createContext: () => ({ Provider: 'AuthContext.Provider' }), useContext: () => null };
});
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: h.addEventListener }, Platform: { OS: 'ios' } }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: h.createClient }));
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
// The client exists only in a build with servers on, as lib/supabase/client.ts decides (the real one is read in R16).
vi.mock('../src/lib/supabase/client', async () => {
  const { serverFeaturesEnabled } = await import('../src/lib/capabilities');
  const client = {
    rpc: (fn: string, args?: Record<string, unknown>) => {
      h.calls.push(fn);
      // Answered after the session is gone (held, or sent after the sign-out): refused, as the server refuses an old token.
      const go = () => (h.sessionGone ? Promise.resolve({ data: null, error: { code: 'PGRST301', message: 'JWT expired' }, status: 401 }) : h.serverRpc!(fn, args));
      if (!h.held) return go();
      return new Promise((resolve) => h.waiting.push(() => resolve(go())));
    },
    auth: {
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        h.onAuth = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      getSession: async () => ({ data: { session: { user: { id: h.user, app_metadata: { provider: h.provider } } } } }),
      // supabase-js removes the session and tells its listener before signOut answers (auth-js _removeSession).
      signOut: async (o?: unknown) => {
        h.atSignOut?.();
        h.sessionGone = true;
        const r = await h.signOut(o);
        h.onAuth?.('SIGNED_OUT', null);
        return r;
      },
      startAutoRefresh: () => {},
      stopAutoRefresh: () => {},
    },
  };
  return {
    SESSION_STORAGE_KEY: 'session',
    startAutoRefreshWhileActive: () => () => {},
    getSupabaseOrNull: () => (serverFeaturesEnabled() ? client : null),
  };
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
  appleCredentialRevoked: () => new Promise<boolean>((ok) => h.credentialReads.push(ok)),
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
vi.mock('../src/lib/remote', () => ({ useRemoteConfig: () => ({ forceReauthEpoch: h.epoch }) }));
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
const { REAUTH_EPOCH_KEY } = await import('../src/lib/auth/reauth.logic');
const { headerCard, youTabView } = await import('../src/components/settings/settings-home.logic');
const { SessionProvider } = await import('../src/lib/auth/session-provider');
type AuthApi = import('../src/lib/auth/session-provider').AuthApi;
const { renderHook } = await import('./helpers/mini-react');
type HookRun<T> = import('./helpers/mini-react').HookRun<T>;
sync.setSyncKillSourceForTests({ killed: () => false, subscribe: () => () => {} });

const SRC = join(__dirname, '..', 'src');
/** Source without comments, so a rule is checked against code, not against what a comment says. */
const code = (...p: string[]) =>
  readFileSync(join(SRC, ...p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

let server: SyncServer;
let raw: SqlDb;
let closeDb: () => void = () => {};
let stopSync: () => void = () => {};
let providerRun: HookRun<{ props: { value: AuthApi } }> | null = null;
/** Every state the provider published, in order (what the screens and the sync engine read). */
let published: AuthState[] = [];
/** How many RPCs the phone had made when each of those states was published (same index). */
let callsAt: number[] = [];
let stopWatching: () => void = () => {};
let used = 0;

// Real ids (the server checks them): version 7, a fresh random tail each run, so rows never collide across tests.
let clockMs = Date.parse('2026-12-01T09:00:00.000Z');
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

/** What the provider publishes now (its rendered value, as useAuth() would return it). */
const api = (): AuthApi => providerRun!.result.current.props.value;
const queued = () => raw.get<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox')!.n;
const letterIds = (childId: string) => store.listEntriesForChild(childId).map((e) => e.id).sort();
async function onServer(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const r = await server.sys('select id::text as id from entries where author_id = $1 and id = any($2::uuid[]) order by id', [ASHA, ids]);
  return r.rows.map((x) => String(x.id)).sort();
}

/** Real time passes (PGlite answers on its own clock) until `done` holds, or the test fails with `what`. */
async function until(done: () => boolean, what: string, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 50));

/** The network stops answering: each call waits. */
function holdNetwork(): void {
  h.held = true;
}
/** The network answers again, the waiting calls first. */
function releaseNetwork(): void {
  h.held = false;
  for (const go of h.waiting.splice(0)) go();
}

/** What the phone and the server held at the moment the local sign-out was called, before it did anything. */
interface AtSignOut {
  queued: number;
  /** The query is sent at that moment; the server answers it in order after anything sent before. */
  onServer: Promise<string[]>;
}
function watchLocalSignOut(ids: string[]): AtSignOut[] {
  const seen: AtSignOut[] = [];
  h.atSignOut = () => {
    seen.push({ queued: queued(), onServer: onServer(ids) });
  };
  return seen;
}

/** Another phone pressed Sign out other devices: the refresh token is revoked and supabase-js removes the session itself. */
function sessionEndsElsewhere(): void {
  h.sessionGone = true;
  h.onAuth!('SIGNED_OUT', null);
}

/** RPCs the phone had made when it last became signed out (the first state of the trailing signed-out run). */
function callsWhenSignedOut(): number {
  let i = published.length - 1;
  while (i > 0 && published[i - 1].status === 'signedOut') i--;
  expect(published[i]?.status).toBe('signedOut');
  return callsAt[i];
}

/**
 * Nothing reaches a server after the phone is signed out: real time passes, the network answers anything still held, a
 * letter is written (the outbox asks for a sync) and the sync loop is asked to run twice; not one new RPC is made.
 */
async function nothingSentAfter(n: number, childId: string): Promise<void> {
  releaseNetwork();
  writeLetter(childId, 'Asha drew a circle');
  await new Promise((r) => setTimeout(r, 300));
  await sync.syncNow();
  await new Promise((r) => setTimeout(r, 300));
  await sync.syncNow();
  expect(h.calls.slice(n)).toEqual([]);
}

/** A book on this phone (before any account), as first run makes it. */
function bookOnPhone(): string {
  return store.addChild({ name: 'Asha', birthday: '2026-03-08', dueDate: null, signsAs: 'Mama' }).id;
}

/** One typed letter, saved as Keep saves it: the store queues it for upload when an account owns the phone. */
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

/** Launch with Asha's stored session; the consent gate answers with sync on; Keep in this account; the engine claims the phone. */
async function launchSignedIn(): Promise<void> {
  providerRun = renderHook(() => SessionProvider({ children: null }) as unknown as { props: { value: AuthApi } });
  await until(() => h.gateReads.length === 1, 'the launch gate read');
  h.gateReads[0].ok({ gate: FULL, sensitiveDeclined: false });
  await until(() => api().state.status === 'ready', 'ready');
  expect(api().state).toEqual({ status: 'ready', userId: ASHA, sync: 'on' });
  // The book was made before the account: the claim screen asks first (BL-347), and the person keeps it here.
  expect(api().claimPending).toBe(true);
  api().keepLettersHere();
  await until(() => store.currentUserId() === ASHA, 'the phone is claimed for Asha');
}

/** Everything the book needs on the phone still works: read, record (a new letter is kept), export. */
function bookStillWorks(childId: string, expected: string[]): void {
  expect(letterIds(childId)).toEqual([...expected].sort()); // reading
  const extra = writeLetter(childId, 'Asha found the spoon again');
  expect(letterIds(childId)).toContain(extra); // recording and keeping
  const snapshot = exportSnapshot();
  expect(snapshot.entries.map((e) => e.id).sort()).toEqual([...expected, extra].sort()); // export holds every letter
  expect(snapshot.children.map((c) => c.name)).toEqual(['Asha']);
}

/** The line Settings > Account shows when signed out (account.tsx, read below): session_expired, or none. */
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
  h.credentialReads.length = 0;
  h.onAuth = null;
  h.provider = 'email';
  h.epoch = 0;
  h.held = false;
  h.waiting.length = 0;
  h.calls.length = 0;
  h.sessionGone = false;
  h.atSignOut = null;
  h.signOut.mockClear();
  h.createClient.mockClear();
  h.disk = createDisk(iosContainer('A5A1A5A1-0000-4000-8000-000000001161'));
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
  callsAt = [];
  stopWatching = auth.subscribeAuth(() => {
    published.push(auth.getAuthSnapshot());
    callsAt.push(h.calls.length);
  });
  stopSync = sync.startSync();
});

afterEach(() => {
  releaseNetwork();
  providerRun?.unmount();
  providerRun = null;
  stopWatching();
  stopSync();
  auth.resetAuthStoreForTests();
  caps.setServerFeaturesForTests(null);
  caps.setBuildFlagForTests('accountDeletion', null);
  store.closeStore();
  closeDb();
  delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  delete process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
});

describe('[NS-45-R2] sign-out never drops a letter', () => {
  it('[NS-45-R2] sign-out never drops a letter: 3 unsent letters keep the session until they are sent, then they are on the server', async () => {
    const book = bookOnPhone();
    await launchSignedIn();
    await until(() => queued() === 0, 'the book uploads at sign-in');

    holdNetwork(); // the 3 letters are written while nothing reaches the server
    const letters = [writeLetter(book, 'Asha laughed at the rain'), writeLetter(book, 'Asha said moon'), writeLetter(book, 'Asha waved at the bus')];
    await settle();
    expect(queued()).toBe(3);
    expect(await onServer(letters)).toEqual([]); // control: unsent

    expect(await api().signOut()).toBe('waiting');
    expect(api().state).toMatchObject({ status: 'signingOut', userId: ASHA, reason: 'user', waitingForUploads: true, sync: 'on' });
    await new Promise((r) => setTimeout(r, 300));
    // The session stays while the letters are unsent: no local sign-out, still Asha's, still queued.
    expect(h.signOut).not.toHaveBeenCalled();
    expect(api().signedIn).toBe(true);
    expect(api().canSync).toBe(true); // sync may still run for them
    expect(queued()).toBe(3);

    const atCall = watchLocalSignOut(letters);
    releaseNetwork(); // the network answers: the letters go up, and only then does the session end
    await until(() => api().state.status === 'signedOut', 'the sign-out finishes after the upload');
    expect(queued()).toBe(0);
    expect(await onServer(letters)).toEqual([...letters].sort()); // the letters exist on the server afterwards
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    // At the moment the local sign-out was called, the queue was already empty and every letter was on the server: the
    // sign-out came after the upload was answered, not after it was only sent.
    expect(atCall).toHaveLength(1);
    expect(atCall[0].queued).toBe(0);
    expect(await atCall[0].onServer).toEqual([...letters].sort());
    expect(api().state).toEqual({ status: 'signedOut' }); // asked for: no expired line
    expect(letterIds(book)).toEqual([...letters].sort()); // and the book stays on the phone (D1)
  }, 30_000);
});

describe('[NS-45-R3] a lost session never locks the book', () => {
  it('[NS-45-R3] a lost session never locks the book: the epoch raised, the letters go up, one sign-out, session_expired once', async () => {
    const book = bookOnPhone();
    await launchSignedIn();
    await until(() => queued() === 0, 'the book uploads at sign-in');
    holdNetwork();
    const letters = [writeLetter(book, 'Asha clapped'), writeLetter(book, 'Asha found a leaf')];
    await settle();
    expect(queued()).toBe(2);

    h.epoch = 1; // the founder raises forceReauthEpoch; the config reaches the phone
    providerRun!.rerender();
    await settle();
    expect(api().state).toMatchObject({ status: 'signingOut', reason: 'force_reauth', waitingForUploads: true });
    expect(h.signOut).not.toHaveBeenCalled(); // after uploads, not before
    bookStillWorks(book, letters); // the wait never blocks reading, recording or export
    const all = letterIds(book);

    const atCall = watchLocalSignOut(all);
    releaseNetwork();
    await until(() => api().state.status === 'signedOut', 'the forced sign-out finishes');
    // After uploads: at the moment the local sign-out was called, the queue was empty and every letter (the one written
    // during the wait too) was on the server.
    expect(atCall).toHaveLength(1);
    expect(atCall[0].queued).toBe(0);
    expect(await atCall[0].onServer).toEqual(all);
    expect(queued()).toBe(0);
    expect(await onServer(all)).toEqual(all);
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(api().state).toEqual({ status: 'signedOut', error: 'session_expired' });
    expect(published.filter(expiredLineShown)).toHaveLength(1); // said once: one state carries it
    expect(store.getSetting(REAUTH_EPOCH_KEY)).toBe('1');
    const sent = callsWhenSignedOut();
    bookStillWorks(book, all); // signed out: the book stays and still works (D1)
    await nothingSentAfter(sent, book); // and nothing reaches a server under the old session

    // Once: signing back in with the same epoch is not signed out again, and the line goes.
    h.sessionGone = false;
    h.onAuth!('SIGNED_IN', { user: { id: ASHA, email: null, app_metadata: { provider: 'email' } } });
    await until(() => h.gateReads.length === 2, 'the gate read after signing back in');
    h.gateReads[1].ok({ gate: FULL, sensitiveDeclined: false });
    await until(() => api().state.status === 'ready', 'ready again');
    providerRun!.rerender();
    await settle();
    expect(api().state).toMatchObject({ status: 'ready', userId: ASHA });
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(published.filter(expiredLineShown)).toHaveLength(1);
  }, 30_000);

  it('[NS-45-R3] a lost session never locks the book: Apple revoked, the letters go up, one sign-out, session_expired once', async () => {
    h.provider = 'apple';
    const book = bookOnPhone();
    await launchSignedIn();
    await until(() => queued() === 0, 'the book uploads at sign-in');
    holdNetwork();
    const letters = [writeLetter(book, 'Asha hummed'), writeLetter(book, 'Asha pointed at the cat')];
    await settle();

    await until(() => h.credentialReads.length >= 1, 'the Apple credential read');
    h.credentialReads[0](true); // Apple says the sign-in was revoked on this Apple ID
    await until(() => api().state.status === 'signingOut', 'the revocation wait');
    expect(api().state).toMatchObject({ status: 'signingOut', reason: 'apple_revoked', waitingForUploads: true });
    expect(h.signOut).not.toHaveBeenCalled();
    bookStillWorks(book, letters);
    const all = letterIds(book);

    const atCall = watchLocalSignOut(all);
    releaseNetwork();
    await until(() => api().state.status === 'signedOut', 'the revocation sign-out finishes');
    expect(atCall).toHaveLength(1); // after uploads: at the local sign-out, nothing queued and every letter on the server
    expect(atCall[0].queued).toBe(0);
    expect(await atCall[0].onServer).toEqual(all);
    expect(queued()).toBe(0);
    expect(await onServer(all)).toEqual(all);
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(api().state).toEqual({ status: 'signedOut', error: 'session_expired' });
    expect(published.filter(expiredLineShown)).toHaveLength(1);
    const sent = callsWhenSignedOut();
    bookStillWorks(book, all);
    await nothingSentAfter(sent, book);
  }, 30_000);

  it('[NS-45-R3] a lost session never locks the book: a refresh token revoked elsewhere (Sign out other devices) ends it once, the queue kept', async () => {
    const book = bookOnPhone();
    await launchSignedIn();
    await until(() => queued() === 0, 'the book uploads at sign-in');
    holdNetwork(); // the refresh fails; nothing can go up without a session
    const letters = [writeLetter(book, 'Asha stacked the cups'), writeLetter(book, 'Asha said again')];
    await settle();
    expect(queued()).toBe(2);

    // Another phone pressed Sign out other devices: this phone's refresh token is revoked, and supabase-js removes the
    // session itself (SIGNED_OUT). Twice, as a foreground refresh can repeat it.
    sessionEndsElsewhere();
    sessionEndsElsewhere();
    await settle();
    expect(api().state).toEqual({ status: 'signedOut', error: 'session_expired' });
    expect(published.filter(expiredLineShown)).toHaveLength(1); // once
    expect(h.signOut).not.toHaveBeenCalled(); // supabase-js already ended it: the phone asks for nothing more
    expect(queued()).toBe(2); // the letters wait on the phone for the next sign-in, never dropped
    const sent = callsWhenSignedOut();
    bookStillWorks(book, letters);
    // The held upload is answered now (refused: the session is gone), and nothing more is sent under the old session.
    await nothingSentAfter(sent, book);
    expect(queued()).toBe(4); // every letter still waits on the phone, the two written after the sign-out too
    expect(await onServer(letterIds(book))).toEqual([]);
  }, 30_000);

  it('[NS-45-R3] a lost session never locks the book: Me shows the session_expired line, and only for a signed-out state that carries it', () => {
    const account = code('app', 'settings', 'account.tsx');
    // The one rule Account uses, the same predicate this file counts with.
    expect(account).toContain("const expired = s.status === 'signedOut' && s.error === 'session_expired';");
    expect(account).toContain('{expired ? <ErrorLine message={authCopy.errors.session_expired} /> : null}');
    expect(account.match(/authCopy\.errors\.session_expired/g)).toHaveLength(1); // one line, drawn in one place
    // The line is drawn in the signed-out page itself, above the book's cover, and nowhere else on Account.
    const out = account.slice(account.indexOf('if (!auth.signedIn) {'), account.indexOf('if (!auth.signedIn) {') + 2000);
    expect(out).toMatch(/key="signedOut"[^]*\{expired \? <ErrorLine message=\{authCopy\.errors\.session_expired\} \/> : null\}\s*\{active \? <BookCover /);
    expect(authCopy.errors.session_expired.trim()).not.toBe('');
    // The page never moves the person away by itself: no replace, the one Redirect is the servers-off one (R16), and
    // every push sits in a button's onPress (Sign in, Finish setup, the sensitive consent row).
    expect(account).not.toMatch(/router\.(replace|navigate|back|dismiss)/);
    expect(account.match(/<Redirect /g)).toHaveLength(1);
    const pushes = account.match(/router\.push\(/g) ?? [];
    expect(pushes.length).toBeGreaterThan(0);
    expect(account.match(/onPress=\{\(\) => router\.push\(/g)).toHaveLength(pushes.length);
  });
});

describe('[NS-45-R16] servers-off has no account rows', () => {
  it('[NS-45-R16] servers-off has no account rows: no Account, Sign out or Delete account, even with the deletion flag on', async () => {
    caps.setServerFeaturesForTests(false);
    caps.setBuildFlagForTests('accountDeletion', true); // a build flag can never bring the server back
    expect(caps.serverFeaturesEnabled()).toBe(false);
    expect(caps.capabilities.signIn).toBe(false);
    expect(caps.capabilities.accountDeletion).toBe(false);

    // No client is ever made (the real lib/supabase/client.ts), so the provider has nothing to restore or sign out.
    const real = await vi.importActual<typeof import('../src/lib/supabase/client')>('../src/lib/supabase/client');
    expect(real.getSupabaseOrNull()).toBeNull();
    expect(h.createClient).not.toHaveBeenCalled();
    stopSync();
    stopSync = sync.startSync(); // the servers-off boot: wires nothing
    providerRun = renderHook(() => SessionProvider({ children: null }) as unknown as { props: { value: AuthApi } });
    await settle();
    expect(api().configured).toBe(false);
    expect(api().signedIn).toBe(false);
    expect(api().state).toEqual({ status: 'signedOut' });

    // Settings home, with the values it reads (app/settings/index.tsx below): the header card opens nothing, the
    // You state is "no sign-in", and the Delete account row's own condition is false.
    const card = headerCard({ signIn: caps.capabilities.signIn, status: api().state.status, provider: api().account.provider, signsAs: 'Mama' });
    expect(card.route).toBeNull();
    const you = youTabView({ signIn: caps.capabilities.signIn, status: api().state.status, owner: store.currentUserId() });
    expect(you).toEqual({ state: 'noSignIn', signedOutCard: false, localStartLine: false, accountReady: false });
    expect(caps.capabilities.accountDeletion && api().signedIn && you.accountReady).toBe(false);

    const settings = code('app', 'settings', 'index.tsx');
    expect(settings).toContain('onPress={card.route ? go(ROUTES.account) : undefined}');
    expect(settings).toContain('{capabilities.accountDeletion && auth.signedIn && you.accountReady ? (');
    expect(settings.match(/go\(ROUTES\.account\)/g)).toHaveLength(1); // the card is the only way to Account
    expect(settings.match(/ROUTES\.deleteAccount/g)).toHaveLength(1); // the gated row is the only way to Delete account
    expect(settings).toContain('const card = headerCard({\n    signIn: capabilities.signIn,');
    expect(settings).toContain('const you = youTabView({ signIn: capabilities.signIn,');
    // Sign out lives on Account and on the scheduled-deletion page; each sends a servers-off build back to Settings.
    expect(code('app', 'settings', 'account.tsx')).toContain('return capabilities.signIn ? <AccountSettings /> : <Redirect href="/settings" />;');
    expect(code('app', 'settings', 'delete-account.tsx')).toContain('return capabilities.accountDeletion ? <DeleteAccount /> : <Redirect href="/settings" />;');

    // Control: the same reads with servers on draw the Account card.
    caps.setServerFeaturesForTests(true);
    expect(headerCard({ signIn: caps.capabilities.signIn, status: 'signedOut', provider: null, signsAs: 'Mama' }).route).toBe('account');
    expect(caps.capabilities.accountDeletion).toBe(true);
  });

  it('[NS-45-R16] servers-off has no account rows: Erase everything and export work on the phone, and nothing is sent', async () => {
    caps.setServerFeaturesForTests(false);
    stopSync();
    stopSync = sync.startSync();
    const book = bookOnPhone();
    const letters = [writeLetter(book, 'Asha sang to the dog'), writeLetter(book, 'Asha took three steps')];
    expect(queued()).toBe(0); // no account: nothing is queued for a server

    // Export: every letter of the book, on the phone, with no server.
    const snapshot = exportSnapshot();
    expect(snapshot.signedIn).toBe(false);
    expect(snapshot.entries.map((e) => e.id).sort()).toEqual([...letters].sort());

    // Erase everything: the Settings row's one condition holds, and the store's erase removes every row.
    expect(code('app', 'settings', 'index.tsx')).toMatch(/\{localDeletionAllowed\(\) \? \(\s*<ListRow title=\{copy\.settings\.erase\.rowLabel\}/);
    expect(store.localDeletionAllowed()).toBe(true);
    expect(store.eraseEverythingLocal(() => {}, () => {})).toBe('erased');
    store.finishEraseEverything();
    expect(store.listChildren()).toEqual([]);
    expect(raw.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')!.n).toBe(0);
    expect(h.calls).toEqual([]); // nothing reached a server
  });
});
