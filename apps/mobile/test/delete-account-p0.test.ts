/// <reference types="node" />
/**
 * NS-45 (card 19, "Account life after first run"), the five Delete account rows of BL-1162: R6 the request and its
 * limits, R7 deletion without agreeing to new Terms, R9 the scheduled screen on any phone, R10 Cancel within the 30 days,
 * R15 the offline line. docs/product/prd/19-from-download-to-first-letter.md section 7 is the source of truth.
 *
 * How it is proved. The server is the real one: every file in supabase/migrations in PGlite (helpers/sync-server.ts),
 * called as the signed-in person, so request_account_deletion and cancel_account_deletion are the functions a project
 * runs. The phone's side is its own code: the calls are api.ts's requestDeletion, cancelDeletion and loadStatus over a
 * small PostgREST stand-in (`pgClient` below, the same rows and error shapes supabase-js hands back), the phones are
 * real stores over node:sqlite with the sync engine, and what a screen shows is what its own pure modules decide
 * (open-request.ts, first-run-gate.logic.ts, logic.ts, delete-account.logic.ts, first-run/gate.logic.ts and
 * settings-home.logic.ts for the Settings row), with each page's use of them pinned in its source. Nothing here renders
 * React Native and nothing mocks the Delete account hook or the first-run gate hook: their own tests
 * (account-deletion-gate-hook.test.ts and the use-account-deletion files) hold their effects and session rules, and
 * these hold whatever they call. Where a row rests on one of those files, its test says so.
 *
 * Not proved here: a real Supabase project or a store build (PGlite and node:sqlite stand in), and the screens on a
 * device. Fictional family "Asha" only (CLAUDE.md).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountDeletionCopy as c } from '@scribe/content';
import { failureLine, scheduledDay } from '@/components/settings/delete-account.logic';
import { youTabView } from '@/components/settings/settings-home.logic';
import { cancelDeletion, loadStatus, requestDeletion, type DeletionClient } from '../src/lib/account-deletion/api';
import { decideGate } from '../src/lib/account-deletion/first-run-gate.logic';
import { GRACE_DAYS, localDay, stepFor, type ServerStatus } from '../src/lib/account-deletion/logic';
import { deletionView, noteAfterCancel, noteAfterRead, OPEN_REQUEST_KEY, parseOpenRequest, type OpenRequest } from '../src/lib/account-deletion/open-request';
import { bookVisibleTo } from '../src/lib/auth/account-scope.logic';
import { authReducer, isSignedIn, type AuthState } from '../src/lib/auth/machine.logic';
import { fill } from '../src/lib/copy';
import { firstRunGate } from '../src/lib/first-run/gate.logic';
import { longDate } from '../src/lib/dates';
import type { SqlDb } from '../src/lib/db/sql';
import type { SupabaseLike } from '../src/lib/sync/types';
import { nodeDb } from './helpers/node-db';
import { startSyncServer, type SyncServer } from './helpers/sync-server';

vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));

// Asha's family, one account per row so no row's requests count against another's limits.
const MAMA = '45450000-0000-4000-8000-000000000001'; // sole parent of Asha's book: R9 and R10
const DATED = '45450000-0000-4000-8000-000000000002'; // R6: the request and its date
const ONCE = '45450000-0000-4000-8000-000000000007'; // R6: one open request per account
const CAPPED = '45450000-0000-4000-8000-000000000003'; // R6: the daily limit
const QUIET = '45450000-0000-4000-8000-000000000004'; // R15: offline
const NEVER = '45450000-0000-4000-8000-000000000005'; // R7: has agreed to nothing
const STALE = '45450000-0000-4000-8000-000000000006'; // R7: agreed to Terms 1.0.0, then 2.0.0 needs a new yes

const DAY_MS = 86_400_000;
const SRC = join(__dirname, '..', 'src');
/** A source file without comments, so a pin is on code and never on a sentence about it. */
const code = (rel: string) =>
  readFileSync(join(SRC, rel), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

let server: SyncServer;

const iso = (v: unknown): unknown => (v instanceof Date ? v.toISOString() : v);
const row = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]));
type Result = { data: unknown; error: { code?: string; message?: string } | null; status?: number };

/**
 * The slice of supabase-js that api.ts calls (DeletionClient), answered by the real SQL as `uid`: an RPC that returns a
 * table comes back as an array of rows (as PostgREST sends it), timestamps as ISO strings, and a refusal as its SQLSTATE
 * in `error.code`. `calls` records every RPC, by name.
 */
function pgClient(uid: string): DeletionClient & { calls: string[] } {
  const calls: string[] = [];
  const answer = async (run: () => Promise<{ rows: Record<string, unknown>[] }>, read: (rows: Record<string, unknown>[]) => unknown): Promise<Result> => {
    try {
      return { data: read((await run()).rows.map(row)), error: null, status: 200 };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return { data: null, error: { code: err.code ?? 'XX000', message: err.message }, status: 400 };
    }
  };
  return {
    calls,
    rpc(fn, args = {}) {
      calls.push(fn);
      if (fn === 'request_account_deletion') {
        return answer(() => server.userSql(uid, 'select * from public.request_account_deletion($1::text, $2::boolean)', [args.p_source, args.p_had_active_subscription]), (rows) => rows);
      }
      if (fn === 'cancel_account_deletion') return answer(() => server.userSql(uid, 'select public.cancel_account_deletion() as r'), (rows) => rows[0].r);
      if (fn === 'sync_books') return answer(() => server.userSql(uid, 'select public.sync_books() as r'), (rows) => rows[0].r);
      return Promise.resolve({ data: null, error: { code: '42883', message: `no stand-in for ${fn}` }, status: 404 });
    },
    from(table) {
      return {
        select: (columns) => ({
          eq: (col, value) => ({
            in: (inCol, values) => ({
              order: (orderCol, opts) => ({
                limit: (n) =>
                  answer(
                    () => server.userSql(uid, `select ${columns} from public.${table} where ${col} = $1 and ${inCol} = any($2::text[]) order by ${orderCol} ${opts.ascending ? 'asc' : 'desc'} limit ${n}`, [value, values]),
                    (rows) => rows,
                  ),
              }),
            }),
          }),
        }),
      };
    },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
}

/** A phone with no connection: every call fails before it reaches the server, as supabase-js reports a failed fetch. */
function offlineClient(): DeletionClient & { calls: string[] } {
  const calls: string[] = [];
  const lost = (fn: string): Promise<Result> => {
    calls.push(fn);
    return Promise.resolve({ data: null, error: { message: 'TypeError: Network request failed' }, status: 0 });
  };
  return {
    calls,
    rpc: (fn) => lost(fn),
    from: (table) => ({
      select: () => ({ eq: () => ({ in: () => ({ order: () => ({ limit: () => lost(`select ${table}`) }) }) }) }),
    }),
    functions: { invoke: async () => ({ data: null, error: new Error('TypeError: Network request failed') }) },
  };
}

/** The person's open account requests, as the server holds them (no RLS). */
const openRequests = async (uid: string) =>
  (await server.sys(`select id, status, scheduled_for from deletion_requests where profile_id = $1 and kind = 'account' and status in ('scheduled', 'held', 'executing')`, [uid])).rows.map(row);
const allRequests = async (uid: string) => (await server.sys(`select count(*)::int as n from deletion_requests where profile_id = $1 and kind = 'account'`, [uid])).rows[0].n as number;

// ---- a phone: a real store over node:sqlite, and the sync engine talking to the server (as account-deletion-two-phone) ----
const clock = { t: Date.now() };
const nowIso = () => new Date(clock.t).toISOString();
const tick = (ms = 60_000) => {
  clock.t += ms;
};
function uuid7(ms = clock.t): string {
  const b = randomBytes(16);
  let t = BigInt(ms);
  for (let i = 5; i >= 0; i--) {
    b[i] = Number(t & 0xffn);
    t >>= 8n;
  }
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

type Store = typeof import('../src/lib/store');
interface Phone {
  store: Store;
  db: SqlDb;
  sync: () => Promise<unknown>;
  signIn: () => Promise<void>;
  hasDeletedBook: () => boolean;
  note: () => OpenRequest | null;
}

async function phone(uid: string): Promise<Phone> {
  vi.resetModules();
  const store = (await import('../src/lib/store')) as Store;
  const caps = await import('../src/lib/capabilities');
  caps.setServerFeaturesForTests(true);
  const { createSyncEngine } = await import('../src/lib/sync/engine');
  const handle = nodeDb();
  expect(store.openStore({ open: () => ({ db: handle.db, close: () => {} }), now: nowIso, newId: (at?: number) => uuid7(at ?? clock.t) }).ok).toBe(true);
  const engine = (s: SupabaseLike) =>
    createSyncEngine({
      db: store.localSqlDb(), supabase: s, userId: uid, newId: () => uuid7(), now: () => clock.t, random: () => 1,
      setTimer: () => 0, clearTimer: () => {}, isActive: () => false,
      afterPull: () => store.finishServerErased(() => {}),
    });
  return {
    store,
    db: handle.db,
    sync: () => engine(server.serverFor(uid)).sync(),
    signIn: async () => {
      const e = engine(server.serverFor(uid));
      expect(e.start()).not.toBeNull();
      await e.sync();
    },
    hasDeletedBook: () => store.localSqlDb().get("SELECT 1 AS x FROM children WHERE server_state = 'deleted' LIMIT 1") !== null,
    note: () => parseOpenRequest(store.getSetting(OPEN_REQUEST_KEY)),
  };
}

function writeLetter(p: Phone, childId: string, text: string): string {
  tick(5_000);
  const d = p.store.createDraft({ childId, captureMode: 'typed', promptKey: null, audioUri: null, audioDurationMs: null, typedText: text });
  const child = p.store.getChild(childId)!;
  p.store.saveLetterFromDraft(d.id, {
    id: d.id, kind: 'letter', occurredOn: nowIso().slice(0, 10), capturedAt: d.createdAt, captureMode: 'typed', editLevel: 'verbatim',
    promptKey: null, engineVersion: 5, rawTranscript: text, machineEdits: [], finalText: text, inBook: true,
    soundsLikeMe: null, childId, authorSignsAs: child.signsAs, audioUri: null,
  });
  return d.id;
}

/** What the first-run gate decides for a phone (use-first-run-gate.ts passes these same inputs). */
const gateOf = (p: Phone, o: { userId: string | null; checked: boolean; confirmed: boolean }) =>
  decideGate({
    hasBook: p.store.listChildren().length > 0, hasDeletedBook: p.hasDeletedBook(), note: p.note(), nowMs: Date.now(),
    signedIn: o.userId !== null, userId: o.userId, checked: o.checked, confirmed: o.confirmed, wasDeletion: false, pathname: '/onboarding',
  });

/** The day the scheduled page and the deletion screen write for a request's date. */
const shownDate = (scheduledFor: string) => longDate(localDay(scheduledFor));

beforeAll(async () => {
  server = await startSyncServer({ users: [MAMA, DATED, ONCE, CAPPED, QUIET, NEVER, STALE], protocol: 'v1' });
  await server.consent(MAMA, DATED, ONCE, CAPPED, QUIET, STALE);
}, 180_000);

beforeEach(async () => {
  if (server) await server.sys('delete from sync_rate_windows');
});

afterAll(async () => {
  await server?.pg.close();
});

describe('[NS-45-R6] deletion is scheduled with a date', () => {
  it('[NS-45-R6] deletion is scheduled with a date: the phone\'s request is 30 days out on the server, and the scheduled page writes that day', async () => {
    const client = pgClient(DATED);
    const before = Date.now();
    const r = await requestDeletion(client, false);
    const after = Date.now();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(client.calls).toEqual(['request_account_deletion']);

    // 30 days out, by the server's clock, and the date the phone holds is the server's own.
    const at = Date.parse(r.value.scheduledFor);
    expect(GRACE_DAYS).toBe(30);
    expect(at).toBeGreaterThanOrEqual(before + 30 * DAY_MS - 5_000);
    expect(at).toBeLessThanOrEqual(after + 30 * DAY_MS + 5_000);
    const open = await openRequests(DATED);
    expect(open).toEqual([{ id: r.value.requestId, status: 'scheduled', scheduled_for: r.value.scheduledFor }]);

    // The page: the hook sets this status from the answer, stepFor turns it into the scheduled page, and the page writes
    // the request's local day (delete-account.tsx: `longDate(scheduledDay(d.status))`) in its heading and its body.
    const status: ServerStatus = { state: 'scheduled', requestId: r.value.requestId, scheduledFor: r.value.scheduledFor };
    expect(stepFor(status, 'confirm')).toBe('scheduled');
    const date = longDate(scheduledDay(status));
    expect(date).toBe(shownDate(r.value.scheduledFor));
    expect(date).toMatch(/\d{4}/);
    expect(fill(c.scheduled.body, { date })).toContain(date);
    const page = code('app/settings/delete-account.tsx');
    const scheduled = page.slice(page.indexOf("if (step === 'scheduled'"), page.indexOf("if (step === 'confirm')"));
    expect(scheduled).toContain('const date = longDate(scheduledDay(d.status));');
    expect(scheduled).toContain('<Text variant="title2">{date}</Text>');
    expect(scheduled).toContain('fill(c.scheduled.body, { date })');

    // A later open of the page reads the same date back (loadStatus, the caller's own row by RLS).
    const read = await loadStatus(client);
    expect(read).toEqual({ ok: true, value: status });
  });

  it('[NS-45-R6] one open request per account: a second Delete account answers the same request with the same date, and opens no second one', async () => {
    // Its own account and its own first request, so this test passes alone (`-t`) as well as after the one above.
    expect(await allRequests(ONCE)).toBe(0);
    const made = await requestDeletion(pgClient(ONCE), false);
    expect(made.ok).toBe(true);
    const first = (await openRequests(ONCE))[0];
    expect(first).toBeDefined();
    expect(made).toEqual({ ok: true, value: { requestId: first.id, scheduledFor: first.scheduled_for } });

    const client = pgClient(ONCE);
    const again = await requestDeletion(client, false);
    expect(again).toEqual({ ok: true, value: { requestId: first.id, scheduledFor: first.scheduled_for } });
    // The server's own answer to the repeat is the open request (no refusal the phone had to recover from by reading).
    expect(client.calls).toEqual(['request_account_deletion']);
    const direct = (await server.userSql(ONCE, `select * from public.request_account_deletion('ios', false)`)).rows.map(row);
    expect(direct).toEqual([{ request_id: first.id, scheduled_for: first.scheduled_for }]);
    expect(await openRequests(ONCE)).toHaveLength(1);
    expect(await allRequests(ONCE)).toBe(1);
  });

  it('[NS-45-R6] at most 5 new requests a day: the sixth is refused, schedules nothing, and the page says nothing has changed', async () => {
    const client = pgClient(CAPPED);
    for (let i = 0; i < 5; i++) {
      const r = await requestDeletion(client, false);
      expect(r.ok, `request ${i + 1}`).toBe(true);
      expect(await cancelDeletion(client, CAPPED), `cancel ${i + 1}`).toEqual({ ok: true, value: true });
    }
    expect(await allRequests(CAPPED)).toBe(5);

    const sixth = await requestDeletion(client, false);
    expect(sixth).toEqual({ ok: false, reason: 'failed' });
    // Refused by the server's own limit (SCRAT), and nothing was scheduled: no sixth row and nothing open. (CAPPED has no
    // letters, so whether a refused request closes any is not this test's to say; R15 holds that with letters.)
    const refused = await server.userSql(CAPPED, `select * from public.request_account_deletion('ios', false)`).then(() => 'ok', (e: { code?: string }) => e.code);
    expect(refused).toBe('SCRAT');
    expect(await allRequests(CAPPED)).toBe(5);
    expect(await openRequests(CAPPED)).toEqual([]);
    expect(failureLine(sixth.ok ? null : sixth.reason)).toBe(c.errors.failed);
    expect(c.errors.failed).toMatch(/Nothing has changed\./);

    // The day is 24 hours, held from both sides. At 23 hours old the five still count: the sixth is still refused, so a
    // window shorter than a day (an hour, say) fails here.
    await server.sys(`update deletion_requests set requested_at = now() - interval '23 hours' where profile_id = $1`, [CAPPED]);
    expect(await requestDeletion(client, false)).toEqual({ ok: false, reason: 'failed' });
    const stillRefused = await server.userSql(CAPPED, `select * from public.request_account_deletion('ios', false)`).then(() => 'ok', (e: { code?: string }) => e.code);
    expect(stillRefused).toBe('SCRAT');
    expect(await allRequests(CAPPED)).toBe(5);
    expect(await openRequests(CAPPED)).toEqual([]);
    // And the day rolls: once the five are older than 24 hours, a request goes through again.
    await server.sys(`update deletion_requests set requested_at = now() - interval '25 hours' where profile_id = $1`, [CAPPED]);
    expect((await requestDeletion(client, false)).ok).toBe(true);
    expect(await openRequests(CAPPED)).toHaveLength(1);
  });

  it.todo(
    '[NS-45-R6] the sixth request in a day shows system.waitAMoment.line (card section 5, SCRAT): requestDeletion in api.ts drops the SQLSTATE, so the page says "That did not go through. Nothing has changed." instead, and no system.waitAMoment line exists in packages/content; both files are held by other streams (BL-1162 report)',
  );
});

describe('[NS-45-R9] a pending deletion can be cancelled anywhere', () => {
  let first: Phone;
  let ASHA = '';
  let request: { requestId: string; scheduledFor: string };

  beforeAll(async () => {
    first = await phone(MAMA);
    ASHA = first.store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' }).id;
    writeLetter(first, ASHA, 'You clapped for the rain.');
    await first.signIn();
    const r = await requestDeletion(pgClient(MAMA), false);
    expect(r.ok).toBe(true);
    if (r.ok) request = r.value;
  }, 120_000);

  it('[NS-45-R9] a pending deletion can be cancelled anywhere: a phone that has never seen the account signs in, lists no book, and the gate\'s read puts the scheduled screen up with the date and Cancel deletion', async () => {
    const second = await phone(MAMA);
    await second.signIn();
    expect(second.store.listChildren()).toEqual([]); // the sole parent's book went with the request
    expect(second.note()).toBeNull(); // nothing on this phone knew of it
    // The gate asks the server for this account (its with-no-book read runs for the account's own book or a new phone).
    // This test composes the gate's steps by hand (loadStatus, then noteAfterRead, then decideGate) and does not run the
    // hook. That use-first-run-gate.ts really makes the read for a signed-in phone with no book, as this account, is held
    // by test/account-deletion-gate-hook.test.ts, which runs the hook: a no-book effect that never asks is caught there
    // and not here (Review A's mutant 3 on #2329). This row rests on both files.
    expect(bookVisibleTo({ owner: second.store.getSetting('sync.ownerId'), sessionUser: MAMA })).toBe(true);

    const status = await loadStatus(pgClient(MAMA));
    expect(status).toEqual({ ok: true, value: { state: 'scheduled', requestId: request.requestId, scheduledFor: request.scheduledFor } });
    if (!status.ok) return;
    // What recordStatus writes for that answer, and what the gate then decides.
    const note = noteAfterRead(second.note(), status.value, { hasBook: false, hasDeletedBook: second.hasDeletedBook(), nowIso: new Date().toISOString(), userId: MAMA });
    second.store.setSetting(OPEN_REQUEST_KEY, JSON.stringify(note));
    const gate = gateOf(second, { userId: MAMA, checked: true, confirmed: true });
    expect(gate.screen).toBe('deletion');
    expect(gate.request).toMatchObject({ state: 'scheduled', requestId: request.requestId, scheduledFor: request.scheduledFor, userId: MAMA });

    // The deletion screen (open-deletion.tsx draws deletionView with `longDate(localDay(request.scheduledFor))`).
    const date = shownDate(request.scheduledFor);
    const view = deletionView(gate.request!, { signedIn: true, date, tryAgainLabel: 'Try again' });
    expect(view.title).toBe(c.scheduled.heading);
    expect(view.body).toBe(fill(c.scheduled.body, { date }));
    expect(view.actions[0]).toBe('cancel');
    expect(view.labels.cancel).toBe(c.scheduled.cancelButton);
    expect(c.scheduled.cancelButton).toBe('Cancel deletion');
    expect(code('components/settings/open-deletion.tsx')).toContain('longDate(localDay(request.scheduledFor))');
  }, 60_000);

  it('[NS-45-R9] a phone that still lists the book opens Delete account on the scheduled page, with Cancel deletion', async () => {
    // The first phone has not pulled since the request: it still lists Asha's book, so the app is up and Settings leads to
    // the Delete account page, whose read finds the request.
    expect(first.store.listChildren().map((b) => b.id)).toEqual([ASHA]);
    const status = await loadStatus(pgClient(MAMA));
    expect(status.ok && stepFor(status.value, 'review')).toBe('scheduled');
    const page = code('app/settings/delete-account.tsx');
    const scheduled = page.slice(page.indexOf("if (step === 'scheduled'"), page.indexOf("if (step === 'confirm')"));
    expect(scheduled).toContain('label={c.scheduled.cancelButton}');
    expect(scheduled).toContain('testID="deleteAccount.cancel"');
    expect(scheduled).toContain('await d.cancel()');
  });

  it('[NS-45-R9] signed out on that phone, the screen keeps the date and offers Sign in to cancel', () => {
    const note = parseOpenRequest(JSON.stringify({ state: 'scheduled', requestId: request.requestId, scheduledFor: request.scheduledFor, userId: MAMA }))!;
    const date = shownDate(request.scheduledFor);
    const view = deletionView(note, { signedIn: false, date, tryAgainLabel: 'Try again' });
    expect(view.body).toBe(fill(c.signedOut.scheduledBody, { date }));
    expect(view.actions).toEqual(['signIn']);
  });

  it('[NS-45-R9] Cancel deletion on the phone that never asked goes through: the request is closed for every phone', async () => {
    expect(await cancelDeletion(pgClient(MAMA), MAMA)).toEqual({ ok: true, value: true });
    expect(await openRequests(MAMA)).toEqual([]);
    expect(await loadStatus(pgClient(MAMA))).toEqual({ ok: true, value: { state: 'none' } });
    await first.sync();
    expect(first.store.listChildren().map((b) => b.id)).toEqual([ASHA]);
  }, 60_000);
});

describe('[NS-45-R10] cancel restores everything', () => {
  // Two more sole parents of their own Asha books, so R9's cancel does not stand in for this one: Papa cancels, and Nani,
  // a second account with its own open request, shows that Papa's cancel reaches nothing of Nani's (Review B on #2329).
  const ASHA_PAPA = '45450000-0000-4000-8000-000000000010';
  const ASHA_NANI = '45450000-0000-4000-8000-000000000011';
  let papa: Phone;
  let BOOK = '';
  const kept: string[] = [];
  let gone = '';
  let NANI_BOOK = '';
  const naniLetters: string[] = [];

  /**
   * Papa's book and letters as the server holds them, every column but the sync bookkeeping a cancel is meant to move:
   * the row's change stamp (`sync_xid`, `updated_at`), which is how the next pull brings it back, and the stamps of when
   * a letter last left a reader's view (`left_parents_xid`, `left_family_xid`), which by design keep their latest value.
   */
  const BOOKKEEPING = /^(updated_at|sync_xid|left_parents_xid|left_family_xid)$/;
  const serverCopy = async () => {
    const strip = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(row(r)).filter(([k]) => !BOOKKEEPING.test(k)));
    const book = (await server.sys('select * from children where id = $1', [BOOK])).rows.map(strip);
    const letters = (await server.sys('select * from entries where child_id = $1 order by id', [BOOK])).rows.map(strip);
    return { book, letters };
  };
  const phoneCopy = (p: Phone) => ({
    books: p.store.listChildren().map((b) => ({ id: b.id, name: b.name, birthday: b.birthday, signsAs: b.signsAs })),
    letters: p.store.listEntriesForChild(BOOK).map((e) => ({ id: e.id, text: e.finalText, inBook: e.inBook, on: e.occurredOn })),
    recentlyDeleted: p.store.listDeleted().map((e) => e.id).sort(),
  });
  /** Nani's side on the server: the open requests, the letters the request closed, and whether the book is closed. */
  const naniOnServer = async () => ({
    open: (await openRequests(ASHA_NANI)).map((r) => ({ id: r.id, status: r.status })),
    closedLetters: (await server.sys(`select count(*)::int as n from entries where id = any($1::uuid[]) and deleted_at is not null and deleted_reason = 'account_deletion'`, [naniLetters])).rows[0].n as number,
    book: (await server.sys('select deleted_at is not null as closed, deletion_request_id from children where id = $1', [NANI_BOOK])).rows.map(row),
  });

  beforeAll(async () => {
    await server.sys(`insert into auth.users values ('${ASHA_PAPA}'), ('${ASHA_NANI}')`);
    await server.consent(ASHA_PAPA, ASHA_NANI);
    papa = await phone(ASHA_PAPA);
    BOOK = papa.store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Papa' }).id;
    kept.push(writeLetter(papa, BOOK, 'You found your feet today.'));
    kept.push(writeLetter(papa, BOOK, 'Bath time, and you splashed us both.'));
    gone = writeLetter(papa, BOOK, 'A letter I let go of.');
    await papa.signIn();
    // One letter Papa deleted before the request: it stays deleted after the cancel ("as they were").
    expect(papa.store.deleteEntry(gone)).toBe(true);
    await papa.sync();

    const nani = await phone(ASHA_NANI);
    NANI_BOOK = nani.store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Nani' }).id;
    naniLetters.push(writeLetter(nani, NANI_BOOK, 'You fell asleep on my shoulder.'));
    naniLetters.push(writeLetter(nani, NANI_BOOK, 'We sang the mango song twice.'));
    await nani.signIn();
  }, 120_000);

  it('[NS-45-R10] cancel restores everything: after Cancel within the 30 days, the book and Papa\'s letters are on the server exactly as before the request, and Papa\'s phone lists them again', async () => {
    const serverBefore = await serverCopy();
    const phoneBefore = phoneCopy(papa);
    expect(phoneBefore.books).toHaveLength(1);
    expect(phoneBefore.letters.map((l) => l.id).sort()).toEqual([...kept].sort());
    expect(phoneBefore.recentlyDeleted).toEqual([gone]);
    expect(serverBefore.letters.find((l) => l.id === gone)).toMatchObject({ deleted_reason: 'user' });

    const client = pgClient(ASHA_PAPA);
    const r = await requestDeletion(client, false);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Arrange: the request closed the book and Papa's letters on the server, and Papa's phone's pull stopped listing them.
    expect((await server.sys('select deleted_at from children where id = $1', [BOOK])).rows[0].deleted_at).not.toBeNull();
    const closed = (await server.sys(`select count(*)::int as n from entries where id = any($1::uuid[]) and deleted_reason = 'account_deletion'`, [kept])).rows[0].n;
    expect(closed).toBe(2);
    papa.store.setSetting(OPEN_REQUEST_KEY, JSON.stringify({ state: 'scheduled', requestId: r.value.requestId, scheduledFor: r.value.scheduledFor, userId: ASHA_PAPA }));
    tick();
    await papa.sync();
    expect(papa.store.listChildren()).toEqual([]);

    // Cancel within the 30 days (the server's request is still scheduled).
    expect(Date.parse(r.value.scheduledFor)).toBeGreaterThan(Date.now());
    expect(await cancelDeletion(client, ASHA_PAPA)).toEqual({ ok: true, value: true });
    expect(await openRequests(ASHA_PAPA)).toEqual([]);
    expect(await serverCopy()).toEqual(serverBefore);

    // The phone: the note waits for the book, the next pull brings it back as it was, and the page's toast says so.
    papa.store.setSetting(OPEN_REQUEST_KEY, JSON.stringify(noteAfterCancel({ hasBook: papa.store.listChildren().length > 0, userId: ASHA_PAPA }, nowIso())));
    tick();
    await papa.sync();
    expect(phoneCopy(papa)).toEqual(phoneBefore);
    expect(c.scheduled.cancelled).toBe('Deletion cancelled. Your letters and books are back, just as they were.');
  }, 120_000);

  it('[NS-45-R10] cancel restores only the caller\'s own account: another account\'s open request stays open, and its letters and book stay closed', async () => {
    // Papa asks first and Nani second, so Nani's is the newest open request on the server when Papa cancels.
    const papaClient = pgClient(ASHA_PAPA);
    const papaReq = await requestDeletion(papaClient, false);
    expect(papaReq.ok).toBe(true);
    tick();
    const naniReq = await requestDeletion(pgClient(ASHA_NANI), false);
    expect(naniReq.ok).toBe(true);
    if (!naniReq.ok) return;
    const naniBefore = await naniOnServer();
    expect(naniBefore).toEqual({ open: [{ id: naniReq.value.requestId, status: 'scheduled' }], closedLetters: 2, book: [{ closed: true, deletion_request_id: naniReq.value.requestId }] });

    // Papa's Cancel deletion. Nani's side is exactly as it was: the request still scheduled, both letters and the book
    // still closed by it, and Nani's own read still finds the request.
    expect(await cancelDeletion(papaClient, ASHA_PAPA)).toEqual({ ok: true, value: true });
    expect(await naniOnServer()).toEqual(naniBefore);
    expect(await loadStatus(pgClient(ASHA_NANI))).toEqual({ ok: true, value: { state: 'scheduled', requestId: naniReq.value.requestId, scheduledFor: naniReq.value.scheduledFor } });
    // And the cancel did reach Papa's own: Papa's request is closed and Papa's letters are back.
    expect(await openRequests(ASHA_PAPA)).toEqual([]);
    const papaClosed = await server.sys(`select count(*)::int as n from entries where id = any($1::uuid[]) and deleted_at is not null`, [kept]);
    expect(papaClosed.rows[0].n).toBe(0);
  }, 120_000);
});

describe('[NS-45-R15] deletion offline is clear', () => {
  /** QUIET's letters on the server that are still open (not deleted for any reason). */
  const openLetters = async () => (await server.sys(`select count(*)::int as n from entries where author_id = $1 and deleted_at is null`, [QUIET])).rows[0].n as number;

  beforeAll(async () => {
    // A book with a letter on the server, so "nothing has changed" is checked against something a request would close.
    const p = await phone(QUIET);
    const book = p.store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' }).id;
    writeLetter(p, book, 'You waved at the moon.');
    await p.signIn();
  }, 120_000);

  it('[NS-45-R15] deletion offline is clear: with no connection the line says nothing has changed and a connection is needed, and the server holds no request', async () => {
    expect(await openLetters()).toBe(1);
    const client = offlineClient();
    const r = await requestDeletion(client, false);
    expect(r).toEqual({ ok: false, reason: 'offline' });
    // One try at the request, then one read to check no request was made after all; neither reached the server.
    expect(client.calls).toEqual(['request_account_deletion', 'select deletion_requests']);
    expect(await allRequests(QUIET)).toBe(0);
    expect(await openLetters()).toBe(1);

    // The line, word for word as the card's section 5 gives it, under the Delete account button on step 2.
    expect(failureLine('offline')).toBe('Nothing has changed. Deleting an account needs a connection.');
    expect(c.errors.offline).toBe('Nothing has changed. Deleting an account needs a connection.');
    const page = code('app/settings/delete-account.tsx');
    expect(page).toContain('const failure = <ErrorLine message={failureLine(d.error)} />;');
    const confirm = page.slice(page.indexOf("if (step === 'confirm')"), page.indexOf('const list = whatHappens('));
    expect(confirm).toContain('{tried ? failure : null}');
  });

  it('[NS-45-R15] nothing is half-requested: the phone writes no note and stays on step 2, and a request whose answer was lost is found, never reported as nothing changed', async () => {
    // The hook writes the phone's note and stops analytics only after an answer that went through: a failed request
    // returns false from its own branch, and every write (recordRequested, clearConsentCopy, withdrawAnalytics, the
    // scheduled status) comes after that branch has closed. This is a pin on the hook's source, not a run of it: running
    // the hook needs `react` replaced by test/helpers/mini-react.ts and the store, analytics and note-store modules mocked
    // for the whole file, which would take away the real store and sync engine every other row here runs on.
    // test/export-consent-copy-account-deletion.test.ts runs the hook and holds one of those writes for a refused
    // request (the consent copy is kept).
    const hook = code('lib/account-deletion/use-account-deletion.ts');
    const req = hook.slice(hook.indexOf('const request = useCallback('), hook.indexOf('const cancel = useCallback('));
    const branch = /const r = await requestDeletion\([^;]*\);\s*if \(!r\.ok\) \{(?<body>[^{}]*)\}/.exec(req);
    expect(branch, 'the failed-request branch right after requestDeletion').not.toBeNull();
    expect(branch!.groups!.body).toMatch(/return false;\s*$/);
    expect(branch!.groups!.body).not.toMatch(/recordRequested|clearConsentCopy|withdrawAnalytics|forgetAnalytics|setStatus/);
    const afterBranch = branch!.index + branch![0].length;
    for (const later of ['recordRequested(', 'clearConsentCopy(', 'withdrawAnalytics(', 'forgetAnalytics(', 'setStatus(']) {
      expect(req.indexOf(later), later).toBeGreaterThanOrEqual(afterBranch);
    }
    // With no status the page stays where it was: step 2, the typed word kept, the line under the button.
    expect(stepFor({ state: 'none' }, 'confirm')).toBe('confirm');

    // The connection drops after the server took the request: the phone checks, finds it, and shows its date.
    const real = pgClient(QUIET);
    const dropped: DeletionClient = {
      ...real,
      rpc: (fn, args) => Promise.resolve(real.rpc(fn, args)).then((): Result => ({ data: null, error: { message: 'TypeError: Network request failed' }, status: 0 })),
    };
    const r = await requestDeletion(dropped, false);
    const open = await openRequests(QUIET);
    expect(open).toHaveLength(1);
    expect(r).toEqual({ ok: true, value: { requestId: open[0].id, scheduledFor: open[0].scheduled_for } });
    expect(await cancelDeletion(real, QUIET)).toEqual({ ok: true, value: true });
  });
});

// Last on purpose: a newer Terms version that needs a fresh yes is published here, and it would hold every account's
// letters back from the other rows' syncs.
describe('[NS-45-R7] deletion without agreeing', () => {
  beforeAll(async () => {
    await server.sys(`insert into policy_versions (document, version, change_class, requires_reconsent, published_at, new_users_from, effective_at, content_sha256, url, summary)
      values ('terms', '2.0.0', 'major', true, now() - interval '40 days', now() - interval '40 days', now() - interval '5 days',
        sha256(convert_to('terms-2', 'UTF8')), 'https://example.invalid/terms/2.0.0', 'Second version')`);
  });

  const owesTerms = async (uid: string) =>
    (await server.userSql(uid, `select document from public.policy_actions_needed()`)).rows.some((r) => r.document === 'terms');

  it('[NS-45-R7] deletion without agreeing: with a Terms version outstanding, the phone\'s request and Cancel deletion both go through on the server', async () => {
    expect(await owesTerms(NEVER)).toBe(true);
    expect(await owesTerms(STALE)).toBe(true);
    for (const uid of [NEVER, STALE]) {
      const client = pgClient(uid);
      const r = await requestDeletion(client, null);
      expect(r.ok, uid).toBe(true);
      // Only the request was sent: no policy act, no consent read, nothing to agree to first.
      expect(client.calls).toEqual(['request_account_deletion']);
      expect(await openRequests(uid)).toHaveLength(1);
      expect(await loadStatus(client)).toMatchObject({ ok: true, value: { state: 'scheduled' } });
      expect(await cancelDeletion(client, uid)).toEqual({ ok: true, value: true });
      expect(await openRequests(uid)).toEqual([]);
      // And still nothing was agreed to.
      expect(await owesTerms(uid)).toBe(true);
    }
  });

  it('[NS-45-R7] deletion without agreeing: the phone with Terms outstanding is signed in to the Delete account page, which reads no consent state', () => {
    const checking: AuthState = { status: 'checkingConsent', userId: STALE, method: null };
    const owes = authReducer(checking, { type: 'GATE_LOADED', gate: { termsCurrent: false, ageAttested: true, sensitiveData: true, contentAllowed: false }, sensitiveDeclined: false });
    expect(owes).toMatchObject({ status: 'needsConsent', steps: ['terms'] });
    // The page's signed-out branch is `!d.signedIn`, and the hook's signedIn is the provider's isSignedIn(state).
    expect(isSignedIn(owes)).toBe(true);
    expect(code('lib/auth/session-provider.tsx')).toContain('signedIn: isSignedIn(state),');
    const page = code('app/settings/delete-account.tsx');
    expect(page).toContain('if (!d.configured || !d.signedIn)');
    expect(page).not.toMatch(/needsConsent|termsCurrent|policy_actions_needed|\/sign-in\/consent|useAccountGate|consentHandoff/);
    expect(code('lib/account-deletion/api.ts')).not.toMatch(/policy|consent|terms/i);
  });

  it('[NS-45-R7] deletion without agreeing: a phone that still holds the book, signed in with Terms owed, shows Delete account in Settings and the row opens the page', async () => {
    // Review A Must on #2329 (QA FR-92, "Hide Delete behind agree"): the held screen's Delete account link is drawn only on
    // a phone with no book, so on a phone with the book the Settings row is the one way in, and it has to be there while
    // the Terms are owed.
    const p = await phone(STALE);
    p.store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' });
    const owes = authReducer({ status: 'checkingConsent', userId: STALE, method: null }, { type: 'GATE_LOADED', gate: { termsCurrent: false, ageAttested: true, sensitiveData: true, contentAllowed: false }, sensitiveDeclined: false });
    expect(owes.status).toBe('needsConsent');

    // The app opens on the book (no held screen), even when the account itself says consent is owed.
    const gate = firstRunGate({ serverFeatures: true, ageAnswered: 'yes', hasSession: true, hasLocalBook: p.store.listChildren().length > 0, online: true, signInFailed: false, newPhone: 'consent' });
    expect(gate.step).toBe('openTonight');

    // Settings home: the Delete account row, by its own condition in settings/index.tsx, with the build switch on and the
    // You tab's view for this session (index.tsx passes auth.state.status and the sync owner).
    const home = code('app/settings/index.tsx');
    expect(home).toContain('youTabView({ signIn: capabilities.signIn, status: auth.state.status, owner: currentUserId() })');
    const deleteRow = /\{([^{}?]+)\?\s*\(\s*<ListSection>\s*<ListRow title=\{h\.deleteAccountLabel\} variant="destructive" trailing="chevron" onPress=\{go\(ROUTES\.deleteAccount\)\} \/>/.exec(home);
    expect(deleteRow, 'the Delete account row, its condition and where it goes').not.toBeNull();
    const shown = new Function('capabilities', 'auth', 'you', `return Boolean(${deleteRow![1]});`) as (c: unknown, a: unknown, y: unknown) => boolean;
    const you = youTabView({ signIn: true, status: owes.status, owner: STALE });
    expect(shown({ accountDeletion: true }, { signedIn: isSignedIn(owes) }, you)).toBe(true);
    expect(shown({ accountDeletion: false }, { signedIn: isSignedIn(owes) }, you)).toBe(false); // the build switch still rules

    // The row goes to the Delete account page, whose route asks only for the build switch.
    expect(home).toContain("deleteAccount: '/settings/delete-account',");
    expect(code('app/settings/delete-account.tsx')).toMatch(/return capabilities\.accountDeletion \? <DeleteAccount \/> : <Redirect href="\/settings" \/>;/);
  });
});
