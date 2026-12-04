/// <reference types="node" />
/**
 * The rescue file (BL-2377; docs/privacy/proposed/bl-2377-rescue-file.md, "Size and checks"). When Write's or Review's
 * write to scribe.db throws, the words still waiting also go to one file per draft and surface in
 * Application Support/rescue; once the owner is known at a later launch, each file is applied at most once, through the
 * writes the screens use, only if the draft is still as it was, and is otherwise dropped.
 *
 * Run for real: the store over node:sqlite, the rescue module over the expo-file-system stand-in laid out as the phone
 * has it, the auth store and the claim wiring (lib/auth/local-claim.ts), and the screens' own logic (writeWords and the
 * write session for Write, reviewWriter for Review) wired as write.tsx and review.tsx wire them. A full disk is the
 * database refusing an INSERT or UPDATE on drafts (h.fail), so writeDraft's own transaction rolls back as on a phone.
 * vi.resetModules() is the process dying (a kill); the same database and disk are opened again. The days and moments
 * stores are stand-ins (their own suites run them). Fictional Asha family only.
 *
 * Mutants run by hand (each turned a test here red): the open-draft skip removed; rule 2's copy dropped, or made for a
 * letter marked erased; rule 3 without its book or letter check; rule 4's seal check made always true, its held-copy
 * branch made never, or the seal widened to the whole row; rule 5 removed; a future time not expired; the local delete at
 * a non-claim sign-in removed; the owner check removed; a throwing apply that deletes the file; the book hook without its
 * row and letter check; the draft-end hook unregistered, or run before deleteDraft's transaction; the flag read-back
 * skipped (read or write); the temp sweep removed; the apply run while the session restores; the rescue store left out
 * of setOwners or of the claim's adopt; an adopt that keeps the old owner; account deletion of every owner; Review's
 * reseal removed, or its file holding the last patch only; Write's clear without a drop; the copy without its dedupe;
 * a log line with the file name; firstFailedAt restarted on a rewrite; a write while the session restores saved as
 * local, or its pending file not taken (or taken as local) by the owner once known; the starting owner made local;
 * rule 2's copy under the pull's own `kept-<id>`; a good save that drops a file it did not write; the book hook without
 * its letter check. lib/auth/local-claim.ts, with test/local-claim.test.ts: a signed-in session that is not released
 * filed as local, never applied with sync off, dropping local files, or applied while a claim waits; the change not
 * followed, or not read at mount; a phone waiting on the claim filed under the account, or never applied with sync off,
 * or applied with sync on; the owner read once at the auth state, not at each write; the rescue files adopted before
 * days and moments, or after one of them failed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Edit } from '@scribe/core';
import { createWriteSession } from '../src/components/capture/write-session.logic';
import { writeWords } from '../src/components/capture/review-view.logic';
import { reviewWriter, wordsBase, type Timers } from '../src/lib/capture/review-persist.logic';
import type { SqlDb } from '../src/lib/db/sql';
import type { PullResponse, PulledRow } from '../src/lib/sync/types';
import { createDisk, iosContainer, put, type Disk } from './helpers/expo-fs-standin';
import { nodeDb } from './helpers/node-db';

const h = vi.hoisted(() => ({
  disk: null as unknown as Disk,
  excluded: new Set<string>(),
  /** 'stick': the flag holds; 'ignore': it reads false; 'absent': no native module; 'throw': it cannot be read. */
  mode: 'stick' as 'stick' | 'ignore' | 'absent' | 'throw',
  /** SQL the database refuses (a full disk), or null. */
  fail: null as RegExp | null,
}));
vi.mock('expo-file-system', async () => {
  const fs = (await import('./helpers/expo-fs-standin')).expoFileSystem(() => h.disk);
  const { moveSync } = fs.File.prototype;
  fs.File.prototype.moveSync = function (this: { uri: string }, to: { uri: string }, o?: { overwrite?: boolean }) {
    moveSync.call(this, to, o);
    if (h.excluded.delete(this.uri)) h.excluded.add(to.uri); // a rename keeps the backup attribute on iOS
  };
  return fs;
});
vi.mock('../modules/scribe-files', () => ({
  get ScribeFiles() {
    if (h.mode === 'absent') return null;
    return {
      setExcludedFromBackup: (uri: string, on: boolean) => h.mode !== 'ignore' && (on ? h.excluded.add(uri) : h.excluded.delete(uri)),
      isExcludedFromBackup: (uri: string) => {
        if (h.mode === 'throw') throw new Error('flag unreadable');
        return h.excluded.has(uri);
      },
    };
  },
}));
vi.mock('expo-crypto', async () => {
  const { randomBytes } = await import('node:crypto');
  return { getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) };
});
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));
// The other two owner-bound stores: run in days-store.test.ts and moments-store.test.ts.
vi.mock('../src/lib/days', () => ({ setDaysOwner: () => {}, daysStore: { adoptLocal: async () => 'none' } }));
vi.mock('../src/lib/moments', () => ({ momentsStore: { setOwner: () => {}, adoptLocal: async () => 'none' } }));

vi.setConfig({ testTimeout: 30_000 });

const PHONE = iosContainer('6F0C3A2E-ASHA-4C1B-9D55-RESC00000001');
const T0 = Date.parse('2026-11-20T21:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const MAMA = '0199a5b0-0000-7000-8000-00000000a5a1'; // a user id, never in a file
const PAPA = '0199a5b0-0000-7000-8000-00000000b0b1';
const WORDS = 'Asha, you laughed at the rain on the window.';
const LATER = 'Asha, you laughed at the rain, then at the thunder.';
const QUIET: Timers = { setTimeout: () => 0, clearTimeout: () => {} }; // the debounce never fires: flush writes
const quiet = { set: () => 0, clear: () => {} };

let db: SqlDb;
let closeDb: () => void = () => {};
let seq = 0;

/** The database the store opens, refusing what h.fail names, as SQLite does on a full disk. */
function failing(real: SqlDb): SqlDb {
  return {
    exec: (sql) => real.exec(sql),
    run: (sql, ...p) => {
      if (h.fail?.test(sql)) throw new Error('database or disk is full');
      real.run(sql, ...p);
    },
    get: (sql, ...p) => real.get(sql, ...p),
    all: (sql, ...p) => real.all(sql, ...p),
    transaction: (fn) => real.transaction(fn),
  };
}

async function launch() {
  vi.resetModules();
  const store = await import('../src/lib/store');
  const opened = store.openStore({
    open: () => ({ db: failing(db), close: () => {} }),
    now: () => new Date().toISOString(),
    newId: () => `0199a5b0-0000-7000-8000-${String(++seq).padStart(12, '0')}`,
  });
  expect(opened.ok).toBe(true);
  const rescue = await import('../src/lib/rescue');
  const claim = await import('../src/lib/auth/local-claim');
  const auth = await import('../src/lib/auth/auth-store');
  const merge = await import('../src/lib/sync/merge');
  const outbox = await import('../src/lib/sync/outbox');
  const logic = await import('../src/lib/rescue/rescue.logic');
  const file = await import('../src/lib/rescue/store-file');
  return { store, rescue, claim, auth, merge, outbox, logic, file };
}
type App = Awaited<ReturnType<typeof launch>>;

/** A kill and the next launch: the same disk and database; the owner is set as the session provider sets it. */
async function relaunch(prev: App | null, owner: { signedInAs?: string } = {}): Promise<App> {
  prev?.store.closeStore();
  const app = await launch();
  app.auth.resetAuthStoreForTests();
  app.claim.bindDeviceOnlyOwners();
  if (owner.signedInAs) {
    const id = owner.signedInAs;
    app.auth.setClaimReaders({ owner: () => id, hasLocalData: () => false });
    app.auth.publishAuth({ status: 'ready', userId: id, sync: 'on' } as never);
  } else {
    app.auth.publishAuth({ status: 'signedOut' } as never);
  }
  return app;
}

const dir = () => `${h.disk.documents.replace(/Documents\/$/, '')}Library/Application%20Support/rescue`;
const names = () => [...h.disk.files.keys()].filter((u) => u.startsWith(`${dir()}/`)).map((u) => u.slice(dir().length + 1)).sort();
const text = (name: string) => new TextDecoder().decode(h.disk.files.get(`${dir()}/${name}`)!.data);
const json = (name: string) => JSON.parse(text(name));
const typed = (id: string) => db.get<{ typed_text: string | null }>('SELECT typed_text FROM drafts WHERE id = ?', id)?.typed_text;
const draftRows = (id: string) => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM drafts WHERE id = ?', id)!.n;
const copies = (app: App, id: string) => app.outbox.listConflictCopies(db, id).map((c) => ({ opId: c.opId, words: c.words.final_text }));
const queued = (id: string) => db.all<{ type: string }>('SELECT type FROM sync_outbox WHERE entity_id = ?', id).map((r) => r.type);
const FULL = /^\s*(INSERT|UPDATE)\b[\s\S]*\bdrafts\b/i;

function book(app: App, name = 'Asha'): string {
  return app.store.addChild({ name, birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' }).id;
}
function typedDraft(app: App, childId: string, words = WORDS): string {
  return app.store.createDraft({ childId, captureMode: 'typed', promptKey: null, audioUri: null, audioDurationMs: null, typedText: words }).id;
}

/** Write, as write.tsx wires it: the id made before the first save, writeWords, then the rescue; the session's io. */
function openWrite(app: App, childId: string, opts: { existing?: string; promptKey?: string | null; initial?: string } = {}) {
  const pendingId = { current: opts.existing ?? app.store.uuidv7() };
  const draftId = { current: (opts.existing ?? null) as string | null };
  const currentId = () => draftId.current ?? pendingId.current;
  const promptKey = opts.promptKey ?? null;
  const persist = (value: string) => {
    const create = (v: string) => app.store.createDraft({ childId, captureMode: 'typed', promptKey, audioUri: null, audioDurationMs: null, typedText: v }, { id: pendingId.current }).id;
    const r = writeWords({ create, update: app.store.setDraftTyped }, draftId.current, value);
    draftId.current = r.draftId;
    app.rescue.writeRescue(app.rescue.rescueStore, { id: currentId, childId, promptKey: () => promptKey }).afterWrite(r, value);
    return r.ok;
  };
  const session = createWriteSession(
    {
      persist,
      settled: () => {},
      draftId: () => draftId.current,
      hasRecording: (id) => !!app.store.getDraft(id)?.audioUri,
      deleteDraft: app.store.deleteDraft,
      cleared: () => app.rescue.rescueStore.drop('w', currentId()),
    },
    { initial: opts.initial ?? '', timers: quiet },
  );
  const release = app.rescue.rescueStore.holdOpen(currentId);
  return {
    id: currentId,
    hasRow: () => draftId.current !== null,
    /** A keystroke, then the app leaving the foreground: the words are written now (the failing path in the background). */
    type(value: string) {
      session.change(value);
      session.background();
    },
    keystroke: (value: string) => session.change(value),
    close() {
      const ok = session.close();
      if (ok) release();
      return ok;
    },
    swipe() {
      session.unmount();
      release();
    },
  };
}

/** Review, as review.tsx wires it: setDraftReview with the base of the words it shows, and the rescue. */
function openReview(app: App, id: string, words: string) {
  const base = wordsBase(words);
  const rescue = app.rescue.reviewRescue(app.rescue.rescueStore, { id, childId: app.store.getDraft(id)!.childId, base: () => base });
  const w = reviewWriter((patch) => void app.store.setDraftReview(id, base, patch), 500, QUIET, () => {}, () => {}, rescue);
  const release = app.rescue.rescueStore.holdOpen(() => id);
  return { w, base, release };
}

/**
 * Console, stdout and stderr hooked, as test/support/media-log-canary.ts CanarySinks hooks them (that harness is the media
 * pipeline's own and pinned to its one importer, so the same three sinks are hooked here).
 */
function hookSinks() {
  const logs: string[] = [];
  const show = (a: unknown) => (typeof a === 'string' ? a : a instanceof Error ? `${a.name} ${a.message} ${a.stack ?? ''}` : JSON.stringify(a) ?? String(a));
  const spies = [
    ...(['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logs.push(args.map(show).join(' ')))),
    ...[process.stdout, process.stderr].map((stream) => vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => (logs.push(show(chunk)), true)) as typeof stream.write)),
  ];
  return { logs, restore: () => spies.forEach((s) => s.mockRestore()) };
}

const fix = (n: number): Edit => ({ type: 'filler', start: n, end: n + 3, original: 'um ', replacement: '', source: 'rule' } as unknown as Edit);

/** A held Write draft of Mama's, on the server at version 800, its upload answered. */
function heldDraft(app: App, childId: string): string {
  const id = typedDraft(app, childId);
  expect(app.store.holdDraft(id, { inBookChoice: true })).toBeTruthy();
  db.run('UPDATE drafts SET held_v = ?, held_typed = typed_text WHERE id = ?', '800', id);
  db.run('DELETE FROM sync_outbox');
  return id;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  h.disk = createDisk(PHONE);
  h.excluded = new Set();
  h.mode = 'stick';
  h.fail = null;
  seq = 0;
  const n = nodeDb();
  db = n.db;
  closeDb = n.close;
});
afterEach(() => {
  vi.useRealTimers();
  closeDb();
});

/** A launch with no session (owner local), one book, and Write's first save refused: the never-written file. */
async function neverWritten(opts: { promptKey?: string | null } = {}) {
  const app = await relaunch(null);
  const asha = book(app);
  h.fail = FULL;
  const w = openWrite(app, asha, opts);
  w.type(WORDS);
  h.fail = null;
  expect(w.hasRow()).toBe(false);
  return { app, asha, w, id: w.id(), name: `w-${w.id()}.json` };
}

/** A Write draft with a row whose next write is refused: the file holds the newer words. */
async function failedWrite(opts: { signedInAs?: string; held?: boolean } = {}) {
  const app = await relaunch(null, opts);
  const asha = book(app);
  if (opts.held) {
    app.outbox.writeSetting(db, app.outbox.SYNC_SETTING.owner, MAMA);
    app.outbox.writeSetting(db, app.outbox.SYNC_SETTING.heldServer, '1');
  }
  const id = opts.held ? heldDraft(app, asha) : typedDraft(app, asha);
  const w = openWrite(app, asha, { existing: id, initial: WORDS });
  h.fail = FULL;
  w.type(LATER);
  h.fail = null;
  expect(typed(id)).toBe(WORDS); // the write rolled back
  return { app, asha, id, w, name: `w-${id}.json` };
}

describe('[BL-2377] the file is written on the failing path, synchronously, out of the backup', () => {
  it('Write: a refused write leaves one file in Application Support/rescue, excluded, with the words, the owner and the seal; a good save drops it', async () => {
    const { app, id, w, name } = await failedWrite();
    expect(names()).toEqual([name]);
    expect(h.excluded.has(`${dir()}/${name}`)).toBe(true);
    const f = json(name);
    expect(f).toMatchObject({ v: 1, owner: 'local', surface: 'w', id, hadRow: true, words: LATER, create: null, firstFailedAt: new Date(T0).toISOString() });
    expect(f.rowSeal).toBe(app.logic.rowSeal('w', app.store.draftSurfaceFields(id)));
    w.type(`${LATER} Again.`);
    expect(names()).toEqual([]);
    expect(typed(id)).toBe(`${LATER} Again.`);
  });

  it('a flag that will not hold (or no native module) writes nothing and leaves no file; the screen behaves as today', async () => {
    for (const mode of ['ignore', 'absent'] as const) {
      const app = await relaunch(null);
      const asha = book(app);
      h.mode = mode;
      h.fail = FULL;
      openWrite(app, asha).type(WORDS);
      h.fail = null;
      expect(names()).toEqual([]);
      h.mode = 'stick';
    }
  });
});

describe('[BL-2377] a simulated kill: close the store, reopen, apply once the owner is set', () => {
  it('a launch with no session and owner local: nothing applies while the session is restoring; the signed-out state applies it once', async () => {
    const { app, id, name } = await failedWrite();
    app.store.closeStore();
    const next = await launch();
    next.auth.resetAuthStoreForTests();
    next.claim.bindDeviceOnlyOwners();
    next.auth.publishAuth({ status: 'restoring' } as never);
    expect(names()).toEqual([name]); // the owner is not known yet
    expect(typed(id)).toBe(WORDS);
    next.auth.publishAuth({ status: 'signedOut' } as never);
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
    // At most once: a later launch has nothing to apply.
    const third = await relaunch(next);
    expect(typed(id)).toBe(LATER);
    expect(third.rescue.rescueStore.owner()).toBe('local');
  });

  it('signed in: the file carries the owner key, never the user id, and the released session applies it', async () => {
    const { app, id, name } = await failedWrite({ signedInAs: MAMA });
    expect(json(name).owner).toBe(app.claim.ownerKey(MAMA));
    expect(text(name)).not.toContain(MAMA);
    await relaunch(app, { signedInAs: MAMA });
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });

  it('the owner set again with no change still applies (no early return), and an owner not yet known applies nothing', async () => {
    const { app, id, name } = await failedWrite();
    // A process with no screen open: its owner starts as not known, and stays so while the session restores.
    const fresh = app.rescue.createRescueStore(() => app.file.expoRescuePort());
    expect(fresh.owner()).toBe('pending');
    fresh.setOwner(null, { apply: false });
    expect(fresh.owner()).toBe('pending');
    expect(typed(id)).toBe(WORDS);
    expect(names()).toEqual([name]);
    fresh.setOwner('local', { apply: true });
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });
  it('signed in: a write that fails while the session is still restoring carries pending, is not deleted as a local file, and the released session applies it', async () => {
    const first = await relaunch(null, { signedInAs: MAMA });
    const asha = book(first);
    const id = typedDraft(first, asha);
    first.store.closeStore();
    const app = await launch();
    app.auth.resetAuthStoreForTests();
    app.claim.bindDeviceOnlyOwners();
    app.auth.publishAuth({ status: 'restoring' } as never);
    const w = openWrite(app, asha, { existing: id, initial: WORDS });
    h.fail = FULL;
    w.type(LATER);
    h.fail = null;
    const name = `w-${id}.json`;
    expect(names()).toEqual([name]);
    expect(json(name).owner).toBe('pending');
    w.swipe();
    app.auth.setClaimReaders({ owner: () => MAMA, hasLocalData: () => false });
    app.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'on' } as never);
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });

  it('a pending file the released owner could not apply yet becomes that owner\'s, first failure unchanged, and never another owner\'s', async () => {
    const first = await relaunch(null, { signedInAs: MAMA });
    const asha = book(first);
    const id = typedDraft(first, asha);
    first.store.closeStore();
    const app = await launch();
    app.auth.resetAuthStoreForTests();
    app.claim.bindDeviceOnlyOwners();
    app.auth.publishAuth({ status: 'restoring' } as never);
    const w = openWrite(app, asha, { existing: id, initial: WORDS });
    h.fail = FULL;
    w.type(LATER);
    h.fail = null;
    const name = `w-${id}.json`;
    const at = json(name).firstFailedAt;
    // Write is still open on the draft when the session is released: the apply skips it and keeps the file, now Mama's.
    app.auth.setClaimReaders({ owner: () => MAMA, hasLocalData: () => false });
    app.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'on' } as never);
    expect(json(name)).toMatchObject({ owner: app.claim.ownerKey(MAMA), firstFailedAt: at, words: LATER });
    expect(typed(id)).toBe(WORDS);
    // A kill with Write still open, then Papa's sign-in on this phone: Mama's file is never read, nor deleted as a local file.
    await relaunch(app, { signedInAs: PAPA });
    expect(typed(id)).toBe(WORDS);
    expect(names()).toEqual([name]);
  });
  it('a write that fails while a sign-in is still consenting is the account\'s, not local: the release applies it, never deletes it', async () => {
    const app = await relaunch(null); // signed out, owner local
    const asha = book(app);
    const id = typedDraft(app, asha);
    app.auth.setClaimReaders({ owner: () => MAMA, hasLocalData: () => true });
    app.auth.publishAuth({ status: 'checkingConsent', userId: MAMA, method: null } as never);
    const w = openWrite(app, asha, { existing: id, initial: WORDS });
    h.fail = FULL;
    w.type(LATER);
    h.fail = null;
    const name = `w-${id}.json`;
    expect(json(name).owner).toBe(app.claim.ownerKey(MAMA));
    app.store.closeStore();
    const next = await launch(); // a kill, then a launch that restores Mama's session and releases it
    next.auth.resetAuthStoreForTests();
    next.claim.bindDeviceOnlyOwners();
    next.auth.publishAuth({ status: 'restoring' } as never);
    next.auth.setClaimReaders({ owner: () => MAMA, hasLocalData: () => true });
    next.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'on' } as never);
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });

  it('signed in with sync off: a restored session that is not released still takes its pending files and applies them', async () => {
    const first = await relaunch(null);
    const asha = book(first);
    const id = typedDraft(first, asha);
    first.store.closeStore();
    const app = await launch();
    app.auth.resetAuthStoreForTests();
    app.claim.bindDeviceOnlyOwners();
    app.auth.publishAuth({ status: 'restoring' } as never);
    const w = openWrite(app, asha, { existing: id, initial: WORDS });
    h.fail = FULL;
    w.type(LATER);
    h.fail = null;
    expect(json(`w-${id}.json`).owner).toBe('pending');
    app.store.closeStore();
    const next = await launch();
    next.auth.resetAuthStoreForTests();
    next.claim.bindDeviceOnlyOwners();
    next.auth.setClaimReaders({ owner: () => MAMA, hasLocalData: () => true });
    next.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'off' } as never);
    expect(next.auth.currentAuthUserId()).toBe(null); // not released
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });
  it('signed in with sync off on a phone with letters and no owner yet: a failed write is local and the next launch applies it', async () => {
    const app = await relaunch(null);
    const asha = book(app);
    const id = typedDraft(app, asha);
    const unowned = { owner: () => null, hasLocalData: () => true };
    app.auth.setClaimReaders(unowned);
    app.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'off' } as never);
    expect(app.auth.accountClaimPending()).toBe(true);
    const w = openWrite(app, asha, { existing: id, initial: WORDS });
    h.fail = FULL;
    w.type(LATER);
    h.fail = null;
    expect(json(`w-${id}.json`).owner).toBe('local');
    app.store.closeStore();
    const next = await launch();
    next.auth.resetAuthStoreForTests();
    next.claim.bindDeviceOnlyOwners();
    next.auth.publishAuth({ status: 'restoring' } as never);
    next.auth.setClaimReaders(unowned);
    next.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'off' } as never);
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });
  it('account first with sync off: the phone gains its first book after the session is set, and a failed write is still local and applied next launch', async () => {
    const app = await relaunch(null);
    let rows = false;
    const readers = { owner: () => null, hasLocalData: () => rows };
    app.auth.setClaimReaders(readers);
    app.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'off' } as never);
    expect(app.auth.accountClaimPending()).toBe(false);
    const asha = book(app);
    const id = typedDraft(app, asha);
    rows = true; // no new auth state: the claim now waits
    const w = openWrite(app, asha, { existing: id, initial: WORDS });
    h.fail = FULL;
    w.type(LATER);
    h.fail = null;
    expect(json(`w-${id}.json`).owner).toBe('local');
    app.store.closeStore();
    const next = await launch();
    next.auth.resetAuthStoreForTests();
    next.claim.bindDeviceOnlyOwners();
    next.auth.setClaimReaders({ owner: () => null, hasLocalData: () => true });
    next.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'off' } as never);
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });
});

describe('[BL-2377] rule 4: the row must still match the seal', () => {
  it('a stale file after a later good write is dropped, and the newer words stay', async () => {
    const { app, id, name } = await failedWrite();
    app.store.setDraftTyped(id, 'Asha, the newest words.'); // a good write landed, then a kill before the file went
    expect(names()).toEqual([name]);
    await relaunch(app);
    expect(typed(id)).toBe('Asha, the newest words.');
    expect(names()).toEqual([]);
  });

  it('a held_v change (a push ack) and a child_id change (a pull) between the failure and the apply still apply', async () => {
    const { app, id } = await failedWrite({ held: true });
    const second = book(app);
    db.run('UPDATE drafts SET held_v = ?, child_id = ? WHERE id = ?', '801', second, id);
    await relaunch(app);
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });

  it('on a held Write draft, a pull that changes typed_text (and held_typed with it) keeps the rescued words as a held conflict copy', async () => {
    const { app, id } = await failedWrite({ held: true });
    db.run('UPDATE drafts SET typed_text = ?, held_typed = ?, held_v = ? WHERE id = ?', 'Asha, words from the other phone.', 'Asha, words from the other phone.', '900', id);
    const next = await relaunch(app);
    expect(typed(id)).toBe('Asha, words from the other phone.'); // the draft keeps the server's words
    const c = copies(next, id);
    expect(c.map((x) => x.words)).toEqual([LATER]);
    expect(c[0].opId).not.toBe(`kept-${id}`);
    expect(names()).toEqual([]);
    // Once only: a second file with the same words makes no second copy.
    expect(next.store.keepTypedWordsAsCopy(id, LATER, typed(id)!, 'another-op', '900')).toBe(false);
  });

  it('on a held Write draft, a local good write in that gap drops the file and makes no copy', async () => {
    const { app, id } = await failedWrite({ held: true });
    app.store.setDraftTyped(id, 'Asha, the newest words.');
    const next = await relaunch(app);
    expect(typed(id)).toBe('Asha, the newest words.');
    expect(copies(next, id)).toEqual([]);
    expect(names()).toEqual([]);
  });
});

describe('[BL-2377] rule 2: a held Write draft kept on another phone and adopted by a pull', () => {
  const pulled = (app: App, id: string, childId: string): PullResponse => {
    const now = new Date().toISOString();
    const row: PulledRow = {
      id, child_id: childId, author_id: MAMA, author_signs_as: 'Mama', kind: 'letter', occurred_on: '2026-11-20',
      captured_at: now, capture_mode: 'typed', edit_level: 'verbatim', prompt_key: null, final_text: 'Asha, kept on the other phone.', in_book: true,
      sounds_like_me: null, approval: 'approved', audio_kept_on_device: false, created_at: now, updated_at: now, deleted_at: null,
      own: true, v: '950', raw_transcript: WORDS,
    };
    return {
      reset: false, epoch: 1, epoch_started_at: now, gone: [],
      books: [{
        id: childId, access: 'parent', repull: false, meta_hash: 'h1', rows: [row], cursor: '950:00000000-0000-0000-0000-000000000000', more: false,
        meta: {
          role: 'parent', name: 'Asha', nickname: null, date_of_birth: '2026-03-01', birthday_md: '03-01', due_date: null, family_can_read: false,
          created_by_me: true, my_signs_as: 'Mama', include_in_reminders: true,
          members: [{ profile_id: MAMA, role: 'parent', is_me: true, joined_at: now, signs_as: null }],
        },
      }],
    } as PullResponse;
  };

  it('keeps the rescued words as a conflict copy of the letter, under a new op id, and the file goes', async () => {
    const { app, asha, id, name } = await failedWrite({ held: true });
    db.transaction(() => void app.merge.applyPullPage(db, pulled(app, id, asha), new Date().toISOString()));
    expect(draftRows(id)).toBe(0);
    expect(names()).toEqual([name]); // a pull runs no draft-end hook
    const next = await relaunch(app);
    expect(next.store.getEntry(id)?.finalText).toBe('Asha, kept on the other phone.');
    const made = copies(next, id);
    expect(made.map((c) => c.words)).toEqual([LATER]);
    expect(made[0]!.opId).not.toBe(`kept-${id}`); // the pull's own copy id stays the pull's
    expect(names()).toEqual([]);
    expect(draftRows(id)).toBe(0); // no draft brought back
  });

  it('never replaces the copy the pull made of newer words that landed after the failure', async () => {
    const { app, asha, id, name } = await failedWrite({ held: true });
    const NEWEST = 'Asha, the newest words before the other phone kept it.';
    app.store.setDraftTyped(id, NEWEST); // a good write the file never saw (a kill before the screen could drop it)
    expect(names()).toEqual([name]);
    db.transaction(() => void app.merge.applyPullPage(db, pulled(app, id, asha), new Date().toISOString()));
    const pulledCopies = copies(app, id);
    expect(pulledCopies).toEqual([{ opId: `kept-${id}`, words: NEWEST }]);
    const next = await relaunch(app);
    const after = copies(next, id);
    expect(after).toContainEqual({ opId: `kept-${id}`, words: NEWEST });
    expect(after.map((c) => c.words).sort()).toEqual([NEWEST, LATER].sort());
    expect(names()).toEqual([]);
  });

  it('a Keep on this phone writes the screen\'s words first: its file goes and no copy is made, even if a kill left the file', async () => {
    const { app, asha, id, name } = await failedWrite({ held: true });
    const bytes = h.disk.files.get(`${dir()}/${name}`)!;
    app.store.saveLetterFromDraft(id, {
      id, kind: 'letter', occurredOn: '2026-11-20', capturedAt: new Date().toISOString(), captureMode: 'typed', editLevel: 'verbatim', promptKey: null,
      engineVersion: 5, rawTranscript: LATER, machineEdits: [], finalText: LATER, inBook: true, soundsLikeMe: null, childId: asha, authorSignsAs: 'Mama', audioUri: null,
    });
    expect(names()).toEqual([]);
    h.disk.files.set(`${dir()}/${name}`, bytes); // a kill before the delete
    const next = await relaunch(app);
    expect(copies(next, id)).toEqual([]);
    expect(names()).toEqual([]);
  });

  it('a letter that waits for an erase from elsewhere gets no copy', async () => {
    const { app, asha, id } = await failedWrite({ held: true });
    db.transaction(() => void app.merge.applyPullPage(db, pulled(app, id, asha), new Date().toISOString()));
    db.run("UPDATE entries SET sync_state = 'erased' WHERE id = ?", id);
    const next = await relaunch(app);
    expect(copies(next, id)).toEqual([]);
    expect(names()).toEqual([]);
  });
});

describe('[BL-2377] the draft\'s end and its book\'s erase', () => {
  it('Keep, Let it go and deleteDraft each remove the file after their transaction commits; a rolled-back one leaves it', async () => {
    const ends: [string, (app: App, id: string, asha: string) => void, RegExp][] = [
      ['Keep', (app, id, asha) => void app.store.saveLetterFromDraft(id, {
        id, kind: 'letter', occurredOn: '2026-11-20', capturedAt: new Date().toISOString(), captureMode: 'typed', editLevel: 'verbatim', promptKey: null,
        engineVersion: 5, rawTranscript: LATER, machineEdits: [], finalText: LATER, inBook: true, soundsLikeMe: null, childId: asha, authorSignsAs: 'Mama', audioUri: null,
      }), /DELETE FROM drafts WHERE id/],
      ['Let it go', (app, id) => {
        expect(app.store.beginDiscard(id)).toBe(true);
        expect(app.store.finishDiscard(id)).toBe(true);
      }, /SET state = 'discarding'/],
      ['deleteDraft', (app, id) => app.store.deleteDraft(id), /DELETE FROM drafts WHERE id/],
    ];
    for (const [what, end, refuse] of ends) {
      const { app, asha, id, name } = await failedWrite();
      h.fail = refuse;
      expect(() => end(app, id, asha), what).toThrow();
      h.fail = null;
      expect(names(), `${what} rolled back`).toEqual([name]);
      expect(draftRows(id)).toBe(1);
      end(app, id, asha);
      expect(names(), what).toEqual([]);
    }
  });

  it('the hook runs after the commit: inside the transaction the file is still there', async () => {
    const { app, id, name } = await failedWrite();
    const seen: string[][] = [];
    const real = db.transaction;
    db.transaction = (fn) => real(() => {
      fn();
      seen.push(names());
    });
    app.store.deleteDraft(id);
    db.transaction = real;
    expect(seen).toEqual([[name]]);
    expect(names()).toEqual([]);
  });

  it('a kept, let-go or deleted draft is not brought back, even when a kill left its file', async () => {
    for (const what of ['keep', 'letgo', 'delete', 'discarding'] as const) {
      const { app, asha, id, name } = await failedWrite();
      const bytes = h.disk.files.get(`${dir()}/${name}`)!;
      if (what === 'keep') {
        app.store.saveLetterFromDraft(id, {
          id, kind: 'letter', occurredOn: '2026-11-20', capturedAt: new Date().toISOString(), captureMode: 'typed', editLevel: 'verbatim', promptKey: null,
          engineVersion: 5, rawTranscript: LATER, machineEdits: [], finalText: LATER, inBook: true, soundsLikeMe: null, childId: asha, authorSignsAs: 'Mama', audioUri: null,
        });
      } else if (what === 'letgo') {
        app.store.beginDiscard(id);
        app.store.finishDiscard(id);
      } else if (what === 'delete') app.store.deleteDraft(id);
      else app.store.beginDiscard(id); // rule 5: being let go, the kill before finishDiscard
      h.disk.files.set(`${dir()}/${name}`, bytes);
      const next = await relaunch(app);
      expect(names(), what).toEqual([]);
      expect(copies(next, id), what).toEqual([]);
      if (what === 'discarding') {
        expect(db.get<{ state: string }>('SELECT state FROM drafts WHERE id = ?', id)?.state).toBe('discarding');
        expect(typed(id)).toBe(WORDS); // rule 5: nothing written to a draft being let go
      }
      else expect(draftRows(id), what).toBe(0);
    }
  });

  it('deleting a book removes every rescue file that names it, of any owner, a never-saved Write file included', async () => {
    const { app, asha, id: never, name: neverName } = await neverWritten();
    const saved = typedDraft(app, asha);
    const r = openReview(app, saved, WORDS);
    h.fail = FULL;
    r.w.view('exact');
    h.fail = null;
    // Another owner's file for a draft of the same book that no longer has a row.
    const other = app.store.uuidv7();
    const port = app.file.expoRescuePort()!;
    expect(app.file.writeRescueFile(port, `w-${other}.json`, JSON.stringify({ v: 1, owner: app.claim.ownerKey(PAPA), surface: 'w', id: other, childId: asha, hadRow: false, firstFailedAt: new Date(T0).toISOString(), rowSeal: null, words: WORDS, create: { promptKey: null, captureMode: 'typed', createdAt: new Date(T0).toISOString() } }))).toBe(true);
    expect(names()).toEqual([neverName, `r-${saved}.json`, `w-${other}.json`].sort());
    expect(app.store.deleteBook(asha)).toBe(true);
    expect(names()).toHaveLength(3); // deleted is not erased: Restore brings it back
    expect(app.store.eraseBook(asha, () => {})).toBe(true);
    expect(names()).toEqual([]);
    expect(draftRows(never)).toBe(0);
  });

  it('deleting a book leaves the file of a draft that moved to another book', async () => {
    const { app, asha, id, name } = await failedWrite();
    const second = book(app);
    app.store.setDraftChild(id, second);
    app.store.deleteBook(asha);
    app.store.eraseBook(asha, () => {});
    expect(names()).toEqual([name]);
    await relaunch(app);
    expect(typed(id)).toBe(LATER);
  });

  it('deleting a book leaves the file of a draft that is now a letter in another book (rule 2 decides it)', async () => {
    const { app, asha, id, name } = await failedWrite();
    const bytes = h.disk.files.get(`${dir()}/${name}`)!;
    const second = book(app);
    app.store.setDraftChild(id, second);
    app.store.saveLetterFromDraft(id, {
      id, kind: 'letter', occurredOn: '2026-11-20', capturedAt: new Date().toISOString(), captureMode: 'typed', editLevel: 'verbatim', promptKey: null,
      engineVersion: 5, rawTranscript: WORDS, machineEdits: [], finalText: WORDS, inBook: true, soundsLikeMe: null, childId: second, authorSignsAs: 'Mama', audioUri: null,
    });
    h.disk.files.set(`${dir()}/${name}`, bytes); // a kill before the Keep's delete: the file still names the first book
    app.store.deleteBook(asha);
    expect(app.store.eraseBook(asha, () => {})).toBe(true);
    expect(names()).toEqual([name]);
  });

  it('a book erase that rolls back leaves its files', async () => {
    const { app, asha, name } = await neverWritten();
    app.store.deleteBook(asha);
    h.fail = /DELETE FROM drafts WHERE child_id/;
    expect(() => app.store.eraseBook(asha, () => {})).toThrow();
    h.fail = null;
    expect(names()).toEqual([name]);
  });
});

describe('[BL-2377] rule 3: a never-written Write draft', () => {
  it('is created once, with the id made up front, its words, prompt and created time, in its book', async () => {
    const { app, asha, id, name } = await neverWritten({ promptKey: 'first-laugh' });
    expect(json(name)).toMatchObject({ hadRow: false, rowSeal: null, words: WORDS, childId: asha, create: { promptKey: 'first-laugh', captureMode: 'typed', createdAt: new Date(T0).toISOString() } });
    vi.setSystemTime(T0 + 60_000);
    const next = await relaunch(app);
    const d = next.store.getDraft(id)!;
    expect(d).toMatchObject({ id, childId: asha, typedText: WORDS, promptKey: 'first-laugh', captureMode: 'typed', createdAt: new Date(T0).toISOString() });
    expect(names()).toEqual([]);
    const third = await relaunch(next);
    expect(draftRows(id)).toBe(1);
    expect(third.store.listDrafts(asha).map((x) => x.id)).toEqual([id]);
  });

  it('its file goes when Write closes with no row (the field emptied), and nothing is created', async () => {
    const { app, w, id } = await neverWritten();
    w.keystroke('');
    expect(names()).toEqual([]);
    expect(w.close()).toBe(true);
    await relaunch(app);
    expect(draftRows(id)).toBe(0);
  });

  it('a later good save with the id made up front makes the one row; the file goes', async () => {
    const { w, id } = await neverWritten();
    w.type(LATER);
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });

  it('is not created when the id is now a letter, or when its book is gone, deleted or erasing', async () => {
    for (const what of ['gone', 'deleted', 'erasing', 'letter'] as const) {
      const { app, asha, id } = await neverWritten();
      if (what === 'deleted') app.store.deleteBook(asha);
      if (what === 'erasing') db.run("INSERT INTO settings (key, value) VALUES (?, '2026-11-20T21:00:00.000Z')", `book.erasing.${asha}`);
      if (what === 'gone') {
        // The file names a book that is not on this phone (erased, and a kill came before the book's hook).
        const name = `w-${id}.json`;
        const f = json(name);
        expect(app.file.writeRescueFile(app.file.expoRescuePort()!, name, JSON.stringify({ ...f, childId: app.store.uuidv7() }))).toBe(true);
      }
      if (what === 'letter') {
        app.store.saveEntry({
          id, kind: 'letter', occurredOn: '2026-11-20', capturedAt: new Date().toISOString(), captureMode: 'typed', editLevel: 'verbatim', promptKey: null,
          engineVersion: 5, rawTranscript: 'Asha, another letter.', machineEdits: [], finalText: 'Asha, another letter.', inBook: true, soundsLikeMe: null, childId: asha, authorSignsAs: 'Mama', audioUri: null,
        } as never);
      }
      await relaunch(app);
      expect(draftRows(id), what).toBe(0);
      expect(names(), what).toEqual([]);
    }
  });
});

describe('[BL-2377] clearing Write\'s words with no row', () => {
  it('then a kill leaves no file; then a swipe leaves no file; a kill with words still waiting keeps it', async () => {
    const a = await neverWritten();
    a.w.keystroke('');
    expect(names()).toEqual([]);
    await relaunch(a.app);
    expect(draftRows(a.id)).toBe(0);

    const b = await neverWritten();
    b.w.keystroke('   ');
    b.w.swipe();
    expect(names()).toEqual([]);

    const c = await neverWritten();
    expect(names()).toEqual([c.name]);
    await relaunch(c.app); // killed with the words waiting
    expect(typed(c.id)).toBe(WORDS);
  });

  it('a swipe with words waiting and the disk still full keeps the file', async () => {
    const { w, name } = await neverWritten();
    h.fail = FULL;
    w.keystroke(LATER);
    w.swipe();
    h.fail = null;
    expect(names()).toEqual([name]);
    expect(json(name).words).toBe(LATER);
  });
});

describe('[BL-2377] Review', () => {
  async function reviewDraft() {
    const app = await relaunch(null);
    const asha = book(app);
    const id = typedDraft(app, asha);
    return { app, asha, id, r: openReview(app, id, WORDS), name: `r-${id}.json` };
  }

  it('partial writes leave the full waiting state in the file, not the last patch', async () => {
    const { r, name } = await reviewDraft();
    h.fail = FULL;
    r.w.text('Asha, the words Mama typed.');
    r.w.flush();
    expect(json(name).waiting).toEqual({ text: 'Asha, the words Mama typed.' });
    r.w.putBack([fix(0)]);
    expect(json(name).waiting).toEqual({ text: 'Asha, the words Mama typed.', putBack: [fix(0)] });
    r.w.view('exact');
    expect(json(name).waiting).toEqual({ text: 'Asha, the words Mama typed.', putBack: [fix(0)], view: 'exact' });
    expect(json(name).base).toBe(r.base);
  });

  it('a put-back written while words wait reseals the file, keeps firstFailedAt, and the waiting words still apply', async () => {
    const { app, id, r, name } = await reviewDraft();
    h.fail = FULL;
    r.w.text('Asha, the words Mama typed.');
    r.w.flush();
    const first = json(name);
    h.fail = null;
    vi.setSystemTime(T0 + 5 * 60_000);
    r.w.putBack([fix(0)]); // written; the typed words still wait
    const second = json(name);
    expect(second.waiting).toEqual({ text: 'Asha, the words Mama typed.' });
    expect(second.firstFailedAt).toBe(first.firstFailedAt);
    expect(second.rowSeal).not.toBe(first.rowSeal);
    expect(second.rowSeal).toBe(app.logic.rowSeal('r', app.store.draftSurfaceFields(id)));
    r.release();
    await relaunch(app); // killed with the words waiting
    const saved = db.get<{ review_text: string | null; review_put_back: string | null }>('SELECT review_text, review_put_back FROM drafts WHERE id = ?', id)!;
    expect(saved.review_text).toBe('Asha, the words Mama typed.');
    expect(JSON.parse(saved.review_put_back!)).toEqual([fix(0)]);
    expect(names()).toEqual([]);
  });

  it('settled drops the file; a later Review write of its own drops a stale one at the next pass', async () => {
    const { app, id, r, name } = await reviewDraft();
    h.fail = FULL;
    r.w.view('exact');
    h.fail = null;
    expect(names()).toEqual([name]);
    r.w.flush();
    expect(names()).toEqual([]);
    // A stale file: good writes landed after it (a kill before its delete).
    h.fail = FULL;
    r.w.text('Asha, the older words.');
    r.w.flush();
    h.fail = null;
    const bytes = h.disk.files.get(`${dir()}/${name}`)!;
    r.w.flush();
    app.store.setDraftReview(id, r.base, { text: 'Asha, the newer words.' });
    h.disk.files.set(`${dir()}/${name}`, bytes);
    r.release();
    await relaunch(app);
    expect(db.get<{ review_text: string }>('SELECT review_text FROM drafts WHERE id = ?', id)!.review_text).toBe('Asha, the newer words.');
    expect(names()).toEqual([]);
  });
});

describe('[BL-2377] rule 6: through the writes the screens use', () => {
  it('a held Write draft\'s apply queues its upload in the same transaction, and a throwing apply keeps the file', async () => {
    const { app, id, name } = await failedWrite({ held: true });
    expect(queued(id)).toEqual([]);
    // The upload cannot be queued: the transaction rolls back, the words are not written and the file stays.
    h.fail = /INTO sync_outbox/;
    const next = await relaunch(app);
    h.fail = null;
    expect(typed(id)).toBe(WORDS);
    expect(queued(id)).toEqual([]);
    expect(names()).toEqual([name]);
    await relaunch(next);
    expect(typed(id)).toBe(LATER);
    expect(queued(id)).toEqual(['held.upsert']);
    expect(names()).toEqual([]);
  });

  it('a draft open on a screen is skipped at apply and keeps its file; that screen\'s own good write then drops it', async () => {
    const { app, id, w, name } = await failedWrite();
    app.rescue.rescueStore.applyNow();
    expect(typed(id)).toBe(WORDS);
    expect(names()).toEqual([name]);
    w.type('Asha, the screen saved again.');
    expect(names()).toEqual([]);
  });

  it('once the screen has gone (its last write refused too), the next pass applies the file', async () => {
    const { app, id, w, name } = await failedWrite();
    h.fail = FULL;
    expect(w.close()).toBe(false); // Close is refused while the words are not saved, as today
    w.swipe(); // the sheet goes; its unmount writes the words, refused again
    h.fail = null;
    expect(json(name).firstFailedAt).toBe(new Date(T0).toISOString());
    expect(typed(id)).toBe(WORDS);
    app.rescue.rescueStore.applyNow();
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });
});

describe('[BL-2377] the backup flag is read back before the file is applied', () => {
  it('a file whose backup flag reads false is deleted, never applied', async () => {
    const { app, id } = await failedWrite();
    h.excluded.clear(); // restored onto this phone from a backup, or the flag lost
    await relaunch(app);
    expect(typed(id)).toBe(WORDS);
    expect(names()).toEqual([]);
  });

  it('a flag that cannot be read keeps the file and never reads it', async () => {
    const { app, id, name } = await failedWrite();
    h.mode = 'throw';
    await relaunch(app);
    expect(typed(id)).toBe(WORDS);
    expect(names()).toEqual([name]);
  });
});

describe('[BL-2377] owners', () => {
  it('another owner\'s file is left alone, byte for byte, and its draft is not touched', async () => {
    const { app, id, name } = await failedWrite({ signedInAs: PAPA });
    const before = text(name);
    const next = await relaunch(app, { signedInAs: MAMA });
    expect(typed(id)).toBe(WORDS);
    expect(text(name)).toBe(before);
    next.store.closeStore();
    await relaunch(null, { signedInAs: PAPA });
    expect(typed(id)).toBe(LATER);
  });

  it('a local file is adopted at the claim step, then applied under the account', async () => {
    const { app, id, name } = await failedWrite();
    app.store.closeStore();
    const next = await launch();
    next.auth.resetAuthStoreForTests();
    next.claim.bindDeviceOnlyOwners();
    next.auth.setClaimReaders({ owner: () => null, hasLocalData: () => true });
    next.auth.publishAuth({ status: 'ready', userId: MAMA, sync: 'on' } as never);
    expect(names()).toEqual([name]); // waiting on the choice
    expect(typed(id)).toBe(WORDS);
    expect(await next.claim.adoptDeviceOnlyLocal(MAMA)).toBe(true);
    expect(json(name).owner).toBe(next.claim.ownerKey(MAMA));
    next.auth.confirmAccountClaim(MAMA);
    expect(typed(id)).toBe(LATER);
    expect(names()).toEqual([]);
  });

  it('a local file is deleted, before any apply, at a first sign-in that is not a claim; one that will not go is emptied and never read', async () => {
    for (const stuck of [false, true]) {
      const { app, id, name } = await failedWrite();
      if (stuck) h.disk.undeletable.add(`${dir()}/${name}`);
      await relaunch(app, { signedInAs: MAMA });
      expect(typed(id)).toBe(WORDS);
      if (stuck) expect(text(name)).toBe('');
      else expect(names()).toEqual([]);
      h.disk.undeletable.clear();
    }
  });

  it('a good save on this phone never drops another owner\'s file it did not write', async () => {
    const { app, asha, id, name } = await failedWrite({ signedInAs: MAMA });
    const next = await relaunch(app); // signed out: Mama's file is not read here
    const w = openWrite(next, asha, { existing: id, initial: WORDS });
    w.type('Asha, words typed while signed out.');
    expect(typed(id)).toBe('Asha, words typed while signed out.');
    expect(names()).toEqual([name]);
  });

  it('sign-out keeps it: a signed-in owner\'s file stays through the sign-out and is applied when that owner is back', async () => {
    const { app, id, name } = await failedWrite({ signedInAs: MAMA });
    app.auth.publishAuth({ status: 'signedOut' } as never);
    expect(names()).toEqual([name]);
    expect(typed(id)).toBe(WORDS);
    await relaunch(app, { signedInAs: MAMA });
    expect(typed(id)).toBe(LATER);
  });

  it('account deletion removes that owner\'s files only (eraseRescueFilesOf, the DATA-REQ-023 hook)', async () => {
    const a = await failedWrite({ signedInAs: MAMA });
    const b = await neverWritten();
    expect(names()).toEqual([a.name, b.name].sort());
    expect(b.app.rescue.eraseRescueFilesOf(b.app.claim.ownerKey(MAMA))).toBe(true);
    expect(names()).toEqual([b.name]);
  });
});

describe('[BL-2377] the launch sweep', () => {
  const file = (app: App, owner: string, firstFailedAt: number) => {
    const id = app.store.uuidv7();
    const port = app.file.expoRescuePort()!;
    const name = `w-${id}.json`;
    expect(app.file.writeRescueFile(port, name, JSON.stringify({ v: 1, owner, surface: 'w', id, childId: 'none', hadRow: true, firstFailedAt: new Date(firstFailedAt).toISOString(), rowSeal: 'x', words: WORDS, create: null }))).toBe(true);
    return name;
  };

  it('a file older than 30 days and a file dated in the future are deleted at launch for every owner', async () => {
    const app = await launch();
    const a = app.claim.ownerKey(MAMA);
    const b = app.claim.ownerKey(PAPA);
    const old = [file(app, 'local', T0 - 31 * DAY), file(app, a, T0 - 31 * DAY), file(app, b, T0 - 30 * DAY - 1)];
    const future = [file(app, b, T0 + DAY), file(app, a, T0 + 1)];
    const kept = file(app, b, T0 - 29 * DAY);
    expect(names()).toHaveLength(6);
    await relaunch(app, { signedInAs: MAMA });
    expect(names()).toEqual([kept]);
    expect(old.concat(future).some((n) => names().includes(n))).toBe(false);
  });

  it('a leftover temp file is swept at launch', async () => {
    const app = await launch();
    put(h.disk, `${dir()}/w-${app.store.uuidv7()}.json.tmp`, 40);
    expect(names()).toHaveLength(1);
    await relaunch(app);
    expect(names()).toEqual([]);
  });

  it('a corrupt file is deleted; a newer version\'s file is left as it is', async () => {
    const app = await launch();
    const port = app.file.expoRescuePort()!;
    const bad = `w-${app.store.uuidv7()}.json`;
    const newer = `w-${app.store.uuidv7()}.json`;
    app.file.writeRescueFile(port, bad, '{not json');
    app.file.writeRescueFile(port, newer, JSON.stringify({ v: 2, owner: 'local' }));
    await relaunch(app);
    expect(names()).toEqual([newer]);
  });
});

describe('[BL-2377][PRIV-R10] the Asha canary: nothing of the file in any log or console sink', () => {
  it('every failing path logs the one fixed code and nothing else', async () => {
    const app = await relaunch(null, { signedInAs: MAMA });
    const asha = book(app);
    const id = typedDraft(app, asha);
    const key = app.claim.ownerKey(MAMA);
    const SECRET = 'Asha, you whispered the word canary-pomegranate-0042.';
    const sinks = hookSinks();
    try {
      const rs = app.rescue.rescueStore;
      // a flag that will not hold: the write fails
      h.mode = 'ignore';
      rs.saveWrite({ id, childId: asha, words: SECRET, promptKey: null });
      rs.saveReview({ id, childId: asha, base: wordsBase(SECRET), waiting: { text: SECRET } });
      h.mode = 'stick';
      // a file that will not go, on a good save
      expect(rs.saveWrite({ id, childId: asha, words: SECRET, promptKey: null })).toBe(true);
      h.disk.undeletable.add(`${dir()}/w-${id}.json`);
      rs.drop('w', id);
      h.disk.undeletable.clear();
      // an apply that throws, with the words in the error
      const port = app.file.expoRescuePort()!;
      app.file.writeRescueFile(port, `w-${id}.json`, JSON.stringify({ v: 1, owner: key, surface: 'w', id, childId: asha, hadRow: true, firstFailedAt: new Date(T0).toISOString(), rowSeal: app.logic.rowSeal('w', app.store.draftSurfaceFields(id)), words: SECRET, create: null }));
      const throwing = app.rescue.createRescueStore(() => app.file.expoRescuePort(), {
        draftSurfaceFields: app.store.draftSurfaceFields,
        letterAtId: app.store.letterAtId,
        bookTakesNewDrafts: app.store.bookTakesNewDrafts,
        createDraft: app.store.createDraft,
        setDraftTyped: () => { throw new Error(`could not write ${SECRET} for ${key} at ${dir()}/w-${id}.json`); },
        setDraftReview: app.store.setDraftReview,
        keepTypedWordsAsCopy: app.store.keepTypedWordsAsCopy,
        newOpId: () => 'op',
      }, () => Date.now(), key);
      throwing.applyNow();
      // a port that throws, an adopt that cannot write, an erase that cannot remove the folder
      const broken = app.rescue.createRescueStore(() => { throw new Error(`${dir()} ${SECRET}`); });
      broken.saveWrite({ id, childId: asha, words: SECRET, promptKey: null });
      app.file.writeRescueFile(port, `w-${id}.json`, JSON.stringify({ v: 1, owner: 'local', surface: 'w', id, childId: asha, hadRow: true, firstFailedAt: new Date(T0).toISOString(), rowSeal: null, words: SECRET, create: null }));
      h.mode = 'ignore';
      expect(rs.adoptLocal(key)).toBe('failed');
      h.mode = 'stick';
      const noErase = app.rescue.createRescueStore(() => ({ ...app.file.expoRescuePort()!, removeAll: () => { throw new Error(SECRET); } }));
      expect(noErase.eraseAll()).toBe(false);
    } finally {
      sinks.restore();
    }
    expect(sinks.logs.length).toBeGreaterThan(4);
    expect(new Set(sinks.logs)).toEqual(new Set(['rescue_file_error']));
    const all = sinks.logs.join('\n');
    for (const needle of [SECRET, 'pomegranate', key, MAMA, id, wordsBase(SECRET), 'rescue/', 'w-', String(SECRET.length)]) expect(all).not.toContain(needle);
  });
});
