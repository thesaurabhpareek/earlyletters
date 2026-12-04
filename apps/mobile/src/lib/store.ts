/**
 * Local-first store (PRD P0: nothing is ever lost). The facade screens use.
 *
 * Every entry is written to SQLite on the phone before anything else
 * happens. After the first sign-in, every write here also queues its upload
 * in the same transaction (src/lib/sync: outbox push and cursor pull, D-023).
 * Sign-in and sync are off in v1.0 (lib/capabilities.ts), so the queue stays
 * empty there.
 *
 * Layout (MOB-04): this file owns the one connection, resolves defaults
 * (active child, the signature at save time) and emits change events. The
 * SQL and the write rules live in `db/repos/*`, which are engine-neutral
 * (`SqlDb`) and tested in Node against a real SQLite engine. This file never
 * imports expo-sqlite; `db/repos/open-native.ts` opens the file.
 *
 * Boot: call `openStore()` once and branch on its result (WS-07). Any other
 * call opens lazily and throws the open error, as before.
 *
 * Multi-child: `children` holds one row per book; the active child lives in
 * `settings` under `activeChildId`. Every entry and draft carries `child_id`.
 * API for other screens: src/lib/README.md.
 */
import * as Crypto from 'expo-crypto';
import { AVOID_RECENT, type AuthorEdit, type DictionaryTerm, type Edit, type EditLevel } from '@scribe/core';
import { keychainFloor, type LedgerDb } from './billing/letter-ledger';
import { decideGate } from './age-gate.logic';
import { bookVisibleTo } from './auth/account-scope.logic';
import { getAuthSnapshot } from './auth/auth-store';
import { authUserId } from './auth/machine.logic';
import { parsePutBack, parseView, type ReviewPatch, type ReviewSaved } from './capture/review-persist.logic';
import type { SweepDraft, SweepEntry } from './capture/sweep.logic';
import { MigrationError, migrate, sweepTakeoverKeys, userVersion, type MigrationResult } from './db/migrations';
import type { SqlDb } from './db/sql';
import type { AgreementDocument, AgreementRow } from './agreements.logic';
import { AGE_GATE_PASSED_KEY, AGE_GATE_STOPPED_KEY } from './age-gate.logic';
import {
  agreements,
  children,
  createChangeBus,
  drafts,
  entries,
  ledger,
  letters,
  orphans,
  settings,
  uuidv7From,
  wipe,
  type BaseDirection,
  type Child,
  type Draft,
  type DraftKind,
  type DraftState,
  type Entry,
  type Family,
  type Member,
  type NewChild,
  type OccurredPrecision,
  type OrphanAudio,
  type RepoContext,
  type Table,
} from './db/repos';
import type { NewDraft } from './db/repos/drafts';
import { openNativeDb, type OpenedDb } from './db/repos/open-native';
import { capabilities } from './capabilities';
import { findBuildEnabled, findSurface } from './find/flag';
import { dropSearchIndex, SEARCH_TABLE, searchIndexExists, setIndexableBooks, type EnsureResult } from './find/lifecycle';
import { rebuildSearchIndex } from './find/rebuild';
import { searchLetters, type FindResult } from './find/search';
import { dropSearchView, SEARCH_VIEW } from './find/sources';
import { SHELF_DAYS } from './shelf-days';
import {
  SYNC_SETTING,
  enqueueBookCreate,
  enqueueBookUpdate,
  enqueueEntryDelete,
  enqueueEntryErase,
  enqueueEntryRestore,
  everSent,
  heldEverSent,
  getDraftRow,
  getEntryRow,
  pendingCount,
  syncOwner,
  enqueueEntryUpsert,
  enqueuePrefs,
  dropHeldConflictCopies,
  dropQueuedHeldUpsert,
  enqueueHeldDiscard,
  enqueueHeldDraft,
  listConflictCopies,
  addHeldConflictCopy,
  removeConflictCopy,
  type ConflictCopy,
  type EnqueueContext,
} from './sync/outbox';
import { claimRestoredBook } from './sync/ownership';
import { signalOutbox } from './sync/signal';
import { ALL_GROUPS, type FieldGroup } from './sync/types';

export type {
  BaseDirection,
  CaptureMode,
  Child,
  Draft,
  DraftKind,
  DraftState,
  Entry,
  EntryKind,
  Family,
  Member,
  NewChild,
  OccurredPrecision,
  OrphanAudio,
  TranscriptStatus,
} from './db/repos';
export type { ConflictCopy } from './sync/outbox';
export type { Table as StoreTable } from './db/repos';
export { AudioMissingError } from './db/repos/letters';
export { EntryTombstonedError } from './db/repos/entries';
export type { AuthorLayer, DeletedEntry } from './db/repos/entries';
export type { DeletedBook } from './db/repos/wipe';

// ── Connection ───────────────────────────────────────────────────────────
export const DB_FILE_NAME = 'scribe.db';

/** Opening failed before or during migration. Code only: SQLite text can quote values. */
export class StoreOpenError extends Error {
  constructor() {
    super('local_db_open_failed');
    this.name = 'StoreOpenError';
  }
}

/**
 * What `openStore()` reports to boot (WS-07):
 * - `{ ok: true, newer: false, error: null }`: migrated to the latest version; use the app.
 * - `{ ok: false, newer: true, error: null }`: the file was written by a newer build
 *   (an update rolled back). It is left untouched; show "update the app".
 * - `{ ok: false, newer: false, error }`: open or migration failed and rolled back.
 *   `error` is a MigrationError (`local_db_migration_failed:<n>`) or a
 *   StoreOpenError (`local_db_open_failed`). Show recovery; `openStore()` may be called again.
 */
export interface OpenStoreResult {
  ok: boolean;
  newer: boolean;
  error: Error | null;
  /** Versions before and after this open; null when the file could not be opened. */
  migration: MigrationResult | null;
}

export interface OpenStoreOptions {
  /** Opens the database. Defaults to expo-sqlite on `scribe.db`; tests pass a node:sqlite opener. */
  open?: () => OpenedDb;
  /** Clock for stamps. Defaults to the device clock. */
  now?: () => string;
  /** Row id maker. Defaults to `uuidv7`. */
  newId?: (atMs?: number) => string;
}

let conn: { opened: OpenedDb; ctx: RepoContext; result: OpenStoreResult } | null = null;
const bus = createChangeBus();

/**
 * Opens the database, sets the durability pragmas and runs the versioned
 * migrator. Idempotent once it has succeeded (later calls return the same
 * result, options ignored); after a failure the next call tries again.
 * Never throws.
 *
 * A newer file stays open, so the lazy calls below keep working as they did
 * before this facade (MOB-09 makes boot stop on `newer`; WS-07).
 */
export function openStore(options: OpenStoreOptions = {}): OpenStoreResult {
  if (conn) return conn.result;
  const now = options.now ?? (() => new Date().toISOString());
  const newId = options.newId ?? ((atMs?: number) => uuidv7(atMs));
  let opened: OpenedDb;
  try {
    opened = (options.open ?? (() => openNativeDb(DB_FILE_NAME)))();
  } catch (e) {
    return { ok: false, newer: false, error: new StoreOpenError(), migration: null };
  }
  let migration: MigrationResult;
  try {
    migration = migrate(opened.db, { now: now(), newId: () => newId() });
  } catch (e) {
    try {
      opened.close();
    } catch {
      // already failing; the migration error is the one to report
    }
    return { ok: false, newer: false, error: e instanceof MigrationError ? e : new StoreOpenError(), migration: null };
  }
  const result: OpenStoreResult = { ok: !migration.newer, newer: migration.newer, error: null, migration };
  // Stale guard-window keys (BL-412, BL-1497) are cleared here: after migrations, before any pull can run. A newer file is left untouched.
  if (!migration.newer) sweepTakeoverKeys(opened.db);
  conn = { opened, ctx: { db: opened.db, now, newId }, result };
  // The account seam of Find's index (NS-02-R24, [X4-R1]): another account's book on this phone is never indexed.
  setIndexableBooks(() => (bookVisibleNow() ? null : []));
  if (result.ok) vacuumOnceForSecureDelete(conn.ctx);
  return result;
}

// -- Find (NS-02; ADR 0028 D4) ------------------------------------------------------------
/** Whether this file holds anything of Find: its index or its view. */
const findObjectsExist = (db: SqlDb): boolean =>
  db.get<{ n: number }>(`SELECT 1 AS n FROM sqlite_master WHERE name IN ('${SEARCH_TABLE}', '${SEARCH_VIEW}')`) !== null;

/**
 * The launch catch-up of Find's index (NS-02-R35, R43). With Find off in this build, what an earlier build made (the
 * index, its map, its settings and the view) is dropped: derived data nobody can reach. With it on, the index is made
 * or checked and caught up in batches of 200 letters, never while a take is recording, and merged at the end when a
 * removal waits (lib/find/rebuild.ts). Never throws.
 */
export async function ensureFindIndex(): Promise<EnsureResult | 'off'> {
  try {
    const { db } = ctx();
    // [X4-R1]: while another account is signed in over this owner's book, nothing is indexed, dropped or moved.
    if (!bookVisibleNow()) return 'unavailable';
    if (findBuildEnabled()) return await rebuildSearchIndex(db);
    if (findObjectsExist(db)) {
      dropSearchIndex(db);
      dropSearchView(db);
    }
    return 'off';
  } catch {
    return 'unavailable'; // the scan still answers; the next launch tries again
  }
}

let findCatchUpFor: unknown = null;

/**
 * Find's launch catch-up, once per open store, after the first frame (NS-02-R35, R43): the root layout calls it beside
 * startPacks() and startRemote(), never on the path to the first frame. Returns at once; the work runs in batches.
 * Does nothing with Find off and nothing of Find on the phone.
 */
export function startFindCatchUp(): void {
  if (!conn?.result.ok || findCatchUpFor === conn) return;
  if (!bookVisibleNow()) return; // [X4-R1]: not marked done, so a later call, once this book is shown again, still runs
  findCatchUpFor = conn;
  if (!findBuildEnabled() && !findObjectsExist(conn.ctx.db)) return;
  void ensureFindIndex();
}

/**
 * Account A returned (B signed out, or A signed in again): the seam skipped whatever was written into A's book meanwhile
 * (NS-02-R24, [X4-R1]), so the once-per-store catch-up runs again now, not at the next launch. Find off: nothing.
 */
export function resumeFindCatchUp(): void {
  findCatchUpFor = null;
  startFindCatchUp();
}

/**
 * The one gate of Find's screen (BL-952 slice 8): the build switch on, the remote pause off, a kept letter to find, and
 * this phone's book shown to the signed-in account. False anywhere else: the Find action is absent, not greyed (R1).
 */
export function findAvailableNow(input: { paused: boolean; hasLetters: boolean }): boolean {
  return bookVisibleNow() && findSurface({ build: findBuildEnabled(), paused: input.paused, hasLetters: input.hasLetters });
}

/** Whether Find's fast index is there and trusted (false while it is being made, or where FTS5 is missing). */
export function findIndexReady(): boolean {
  return searchIndexExists(ctx().db);
}

/** Find in one book: the parent's own words, newest first. Reads this phone only. Throws if even the scan cannot read. */
export function findLetters(raw: string, childId: string): FindResult {
  // Dark unless the build says 'on', and never another account's book ([X4-R1]): nothing asked, nothing found.
  if (!findBuildEnabled() || !bookVisibleNow()) return { status: 'idle' };
  return searchLetters(ctx().db, raw, childId);
}

/** Set once the database file was rebuilt with secure_delete on (BL-387, #520). An ISO time, L2. */
/** The 18+ stop record (age-gate.ts, D-026). Read here only so Erase everything keeps a stop still running. */
const AGE_STOPPED_AT = 'ageGate.stoppedAt';

export const SECURE_DELETE_VACUUM_SETTING = 'db.secureDeleteVacuumAt';

/**
 * Once, on the first open of a build with secure_delete (expo-adapter.ts OPEN_PRAGMAS), after the migrations and
 * before any screen reads the store: VACUUM rebuilds the file, so words of letters erased by an earlier build no
 * longer sit in free pages, then the WAL is truncated. The mark is written only after both, so a kill part way
 * (VACUUM is atomic) simply runs it again at the next open. Erase everything removes the mark with every setting,
 * so one more VACUUM runs on the next open; that is harmless. Never throws: a failure is retried next open.
 */
function vacuumOnceForSecureDelete(c: RepoContext): void {
  try {
    if (settings.getSetting(c, SECURE_DELETE_VACUUM_SETTING) !== null) return;
    c.db.exec('VACUUM');
    c.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    settings.setSetting(c, SECURE_DELETE_VACUUM_SETTING, c.now());
  } catch {
    // Disk full or busy: the app runs as before, and the next open tries again.
  }
}

/** Closes the connection; the next call opens again. For tests and a future "reset this phone". */
export function closeStore(): void {
  const c = conn;
  conn = null;
  c?.opened.close();
}

/** The repository context, opening on first use. Throws the open error, as before. */
function ctx(): RepoContext {
  if (conn) return conn.ctx;
  const r = openStore();
  const c = conn as { ctx: RepoContext } | null; // openStore sets it on success
  if (!c) throw r.error ?? new StoreOpenError();
  return c.ctx;
}

/** What the outbox needs to queue an upload in the same transaction as the write. */
function enqueueContext(c: RepoContext): EnqueueContext {
  return { now: c.now(), newId: () => c.newId() };
}

/** The local database for the sync engine (same connection as the store). */
export function localSqlDb(): SqlDb {
  return ctx().db;
}

/** Lets the sync engine re-render screens after it merged server changes. */
export function notifyStoreChanged(): void {
  bus.emit('settings', 'children', 'entries', 'drafts', 'orphan_audio');
}

// ── Change events (MOB-05) ───────────────────────────────────────────────
/** Subscribe to any store change (child switch, save, delete). Returns an unsubscribe. */
export function subscribe(listener: () => void): () => void {
  return bus.subscribe(listener);
}

/**
 * Subscribe to changes of some tables only, for example `subscribeTo('entries', read)`
 * on a screen that lists letters. The listener receives the tables that changed.
 */
export function subscribeTo(tables: Table | readonly Table[], listener: (changed: readonly Table[]) => void): () => void {
  return bus.subscribeTo(tables, listener);
}

/** The schema version on this phone (`PRAGMA user_version`), for diagnostics. */
export function localSchemaVersion(): number {
  return userVersion(ctx().db);
}

/** UUIDv7: time-ordered, generated on the device, so offline saves sync idempotently. */
export function uuidv7(now = Date.now()): string {
  return uuidv7From(Crypto.getRandomBytes(16), now);
}

export function todayISO(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Device settings ──────────────────────────────────────────────────────
export function getSetting(key: string): string | null {
  return settings.getSetting(ctx(), key);
}

/**
 * A saved setting only if the store is already open; null otherwise. Never opens it and never throws, so a screen that
 * draws after a failed open (the launch recovery screen) can read the appearance without running the update steps again.
 */
export function getSettingIfOpen(key: string): string | null {
  if (!conn) return null;
  try {
    return settings.getSetting(conn.ctx, key);
  } catch {
    return null;
  }
}

export function setSetting(key: string, value: string): void {
  settings.setSetting(ctx(), key, value);
  bus.emit('settings');
}

export function deleteSetting(key: string): void {
  settings.deleteSetting(ctx(), key);
  bus.emit('settings');
}

/** The setting keys that start with `prefix` (repos/settings.ts `settingKeysWithPrefix`). Keys only. */
export function settingKeysWithPrefix(prefix: string): string[] {
  return settings.settingKeysWithPrefix(ctx(), prefix);
}

/** Deletes several settings in one transaction and tells listeners once. */
export function deleteSettings(keys: readonly string[]): void {
  if (keys.length === 0) return;
  const c = ctx();
  c.db.transaction(() => {
    for (const key of keys) settings.deleteSetting(c, key);
  });
  bus.emit('settings');
}

// ── Agreements (Before you begin; lib/agreements.logic.ts) ───────────────
/** True when this phone holds an accept of `document`. Never logged. */
export function hasAgreement(document: AgreementDocument): boolean {
  return agreements.hasAccepted(ctx(), document);
}

/**
 * Records an accept made on Before you begin: the agreement rows, and with `passAge` the age boolean
 * (`ageGate.passed`, D-026) in the same transaction, so a kill never leaves one without the other. Rows already
 * recorded for the same document, version and action are kept as they were (written once).
 */
export function recordAgreement(rows: readonly AgreementRow[], passAge: boolean): void {
  const c = ctx();
  c.db.transaction(() => {
    agreements.insertOnce(c, rows);
    if (passAge) {
      settings.setSetting(c, AGE_GATE_PASSED_KEY, '1');
      settings.deleteSetting(c, AGE_GATE_STOPPED_KEY);
    }
  });
  bus.emit('settings');
}

// ── Children ─────────────────────────────────────────────────────────────
/** Visible children, oldest book first. */
export function listChildren(): Child[] {
  return shown(() => children.listVisible(ctx()));
}

export function getChild(id: string): Child | null {
  return children.get(ctx(), id);
}

/** The active child's id, falling back to the first visible child. */
export function getActiveChildId(): string | null {
  const id = getSetting('activeChildId');
  const all = listChildren();
  return all.find((c) => c.id === id)?.id ?? all[0]?.id ?? null;
}

export function getActiveChild(): Child | null {
  const id = getActiveChildId();
  return id ? getChild(id) : null;
}

export function setActiveChildId(id: string): void {
  setSetting('activeChildId', id);
}

export function addChild(input: NewChild): Child {
  const c = ctx();
  const id = c.newId();
  const tables: Table[] = ['children'];
  c.db.transaction(() => {
    children.insert(c, id, input);
    if (!settings.getSetting(c, 'activeChildId')) {
      settings.setSetting(c, 'activeChildId', id);
      tables.push('settings');
    }
    // After the first sign-in a new book is queued for the server (before it, ownership.ts sends every book at once).
    enqueueBookCreate(c.db, id, enqueueContext(c));
  });
  bus.emit(...tables);
  signalOutbox();
  return children.get(c, id)!;
}

/**
 * First run's finish with twins or more (NS-43-R9): every book is made in one transaction, so a kill, a full disk or a
 * throw on the second leaves no first book behind: all of them or none. The first becomes the active book when none is
 * set. The changes are announced and the outbox is woken once, after the commit, never for a book that was rolled back.
 * An empty list makes nothing. Reads nothing of the words (names stay out of logs and errors).
 */
export function addChildren(inputs: NewChild[]): Child[] {
  if (inputs.length === 0) return [];
  const c = ctx();
  const ids = inputs.map(() => c.newId());
  const tables: Table[] = ['children'];
  c.db.transaction(() => {
    inputs.forEach((input, i) => {
      children.insert(c, ids[i], input);
      // After the first sign-in a new book is queued for the server (before it, ownership.ts sends every book at once).
      enqueueBookCreate(c.db, ids[i], enqueueContext(c));
    });
    if (!settings.getSetting(c, 'activeChildId')) {
      settings.setSetting(c, 'activeChildId', ids[0]);
      tables.push('settings');
    }
  });
  bus.emit(...tables);
  signalOutbox();
  return ids.map((id) => children.get(c, id)!);
}

export function updateChild(id: string, patch: Partial<Omit<Child, 'id'>>): void {
  const c = ctx();
  const before = children.get(c, id);
  if (!before) return;
  const n = { ...before, ...patch };
  c.db.transaction(() => {
    children.update(c, id, patch);
    // Book settings (parents, per field) and my per-book preferences travel separately.
    const book: Record<string, unknown> = {};
    if (n.name !== before.name) book.name = n.name;
    if (n.birthday !== before.birthday) book.date_of_birth = n.birthday;
    if (n.dueDate !== before.dueDate) book.due_date = n.dueDate;
    if (n.familyCanRead !== before.familyCanRead) book.family_can_read = n.familyCanRead;
    const prefs: Record<string, unknown> = {};
    if (n.signsAs !== before.signsAs) prefs.signs_as = n.signsAs;
    if (n.remindersOn !== before.remindersOn) prefs.include_in_reminders = n.remindersOn;
    enqueueBookUpdate(c.db, id, book, enqueueContext(c));
    enqueuePrefs(c.db, id, prefs, enqueueContext(c));
  });
  bus.emit('children');
  signalOutbox();
}

/**
 * "Hide this book" for the person on this phone (PRD B F2.4; F12-REQ-005 Rev, per person since
 * local schema v7): stops prompts for this child; restorable. The other parent sees no change.
 * Stays on this phone until the server holds the per-person flag (S02, WP-F12-09).
 */
export function hideChild(id: string): void {
  children.hide(ctx(), id);
  bus.emit('children');
}

/**
 * "Quiet this book" for the person on this phone (F12-REQ-011): no prompts, reminders, month or
 * birthday notes for this child; letters untouched; reversible. The planner reads `Child.quiet`.
 */
export function setChildQuiet(id: string, quiet: boolean): void {
  children.setQuiet(ctx(), id, quiet);
  bus.emit('children');
}

export function unhideChild(id: string): void {
  children.unhide(ctx(), id);
  bus.emit('children');
}

export function listHiddenChildren(): Child[] {
  return shown(() => children.listHidden(ctx()));
}

// ── Family view of the active child (stable, single-child API) ───────────
export function getFamily(): Family | null {
  const c = getActiveChild();
  return c ? { childName: c.name, childBirthday: c.birthday, signsAs: c.signsAs, childDueDate: c.dueDate } : null;
}

/** Updates the active child, or creates the first child. */
export function saveFamily(f: Family): void {
  const c = getActiveChild();
  const patch = { name: f.childName, birthday: f.childBirthday, dueDate: f.childDueDate ?? null, signsAs: f.signsAs };
  if (c) updateChild(c.id, patch);
  else setActiveChildId(addChild(patch).id);
}

/** The child's name and what they call you are always spelled your way. */
export function dictionaryFor(f: Family): DictionaryTerm[] {
  return [
    { term: f.childName, kind: 'child', heardAs: [] },
    { term: f.signsAs, kind: 'self', heardAs: [] },
  ].filter((d) => d.term.trim().length > 0) as DictionaryTerm[];
}

// ── Accounts and family members (sync/ownership.ts, sync_books) ──────────
/**
 * The account that owns this phone's letters: set once, at the first sign-in,
 * when sync claims the local data (sync/ownership.ts). Null before that, when
 * every local entry is this phone's user's.
 */
export function currentUserId(): string | null {
  return getSetting(SYNC_SETTING.owner);
}

/**
 * BL-961 (`[X4-R1]`, NS-10-R3; ADR 0031): may this phone's book be shown now? False only while another account is
 * signed in on a phone that holds this owner's book (lib/auth/account-scope.logic.ts). The one check: the screen cover,
 * the first-run gate and every read for display ask it. Reads the owner only while a session exists, so a signed-out
 * phone and a build with server features off read nothing more than before. An owner that cannot be read hides the
 * book (the safe side); nothing is deleted either way.
 */
export function bookVisibleNow(): boolean {
  const sessionUser = authUserId(getAuthSnapshot());
  if (!sessionUser) return true;
  try {
    return bookVisibleTo({ owner: currentUserId(), sessionUser });
  } catch {
    return false;
  }
}

/**
 * Every list of books, letters and drafts a screen, an export or a planner reads goes through here: empty while another
 * account is signed in (`[X4-R1]`, security.md NSC-03), so no surface (Book, Home, Recently deleted, export, the
 * reminder planner's books) can list the owner's book. Reads by id (getEntry, getDraft, getChild) stay open on purpose:
 * the listening-copy sweep (audio-enhance) and the launch sweep must still find the owner's rows, or they would treat
 * them as gone. Writes and sync are unchanged; nothing is deleted or moved.
 */
function shown<T>(rows: () => T[]): T[] {
  return bookVisibleNow() ? rows() : [];
}

// Plus (hasPlus, isJoinedBook, newChildNeedsPlus) lives in lib/billing: StoreKit 2
// on this phone through the plan engine (ADR 0013). This file stays free of it.

/** The other members of a book, as the server last listed them (sync_books.members). Empty for a book only on this phone. */
export function listMembers(childId: string): Member[] {
  const r = ctx().db.get<{ members: string | null }>('SELECT members FROM sync_books WHERE child_id = ?', childId);
  if (!r?.members) return [];
  try {
    const list = JSON.parse(r.members) as { profile_id: string; role: string; is_me: boolean; signs_as: string | null }[];
    return list
      .filter((m) => !m.is_me)
      .map((m): Member => ({ id: m.profile_id, signsAs: m.signs_as ?? '', role: m.role === 'contributor' ? 'contributor' : 'parent', status: 'active' }));
  } catch {
    return [];
  }
}

/** This phone user's role in a book, as the server last listed it (sync_books.members). A book only on this phone is theirs: parent. */
export function myRoleIn(childId: string): 'parent' | 'contributor' {
  const r = ctx().db.get<{ members: string | null }>('SELECT members FROM sync_books WHERE child_id = ?', childId);
  if (!r?.members) return 'parent';
  try {
    const list = JSON.parse(r.members) as { role: string; is_me: boolean }[];
    return list.find((m) => m.is_me)?.role === 'contributor' ? 'contributor' : 'parent';
  } catch {
    return 'parent';
  }
}

// ── Entries ──────────────────────────────────────────────────────────────
/**
 * Defaults for a first insert, resolved here (not in the repository): the
 * book is the active child, the signature is what that child calls you now.
 * Ignored by the database when the row already exists.
 */
function insertDefaults(e: Entry): entries.InsertDefaults {
  const childId = e.childId ?? getActiveChildId();
  const authorSignsAs = e.authorSignsAs ?? (childId ? (getChild(childId)?.signsAs ?? null) : null);
  return { childId, authorSignsAs };
}

/**
 * Insert or update an entry that has no draft (typed "not much" lines, dev
 * seed). raw_transcript, captured_at, the audio file and, once synced,
 * child_id are never changed after the first insert (DATA-REQ-040). An
 * update without `childId` keeps the stored book. Throws
 * EntryTombstonedError for a deleted letter. Capture screens use
 * saveLetterFromDraft instead.
 */
export function saveEntry(e: Entry): boolean {
  const c = ctx();
  // A left book is read only (BL-1959): an existing letter in one, or a new one aimed at one, is refused with no op.
  if (entryBookLeft(c, e.id) || (e.childId != null && bookLeft(c, e.childId))) return false;
  c.db.transaction(() => {
    entries.upsert(c, e, insertDefaults(e));
    enqueueEntryUpsert(c.db, e.id, ALL_GROUPS, enqueueContext(c));
  });
  bus.emit('entries');
  signalOutbox();
  return true;
}

/**
 * Review's save (DATA-REQ-048): the letter is inserted and its draft removed
 * in one transaction, so a kill leaves either the full letter or the intact
 * draft, never both and never neither. The audio must already be closed and
 * hashed (`e.audioSha256`, see capture/recorder.ts `ensureAudioHash`); a
 * spoken letter whose file is gone is refused rather than saved pointing at
 * nothing (`audioExists` is checked by the caller just before). False, with nothing written and the draft intact,
 * when the letter is aimed at a left book (BL-1959): the caller must say the save did not work.
 */
export function saveLetterFromDraft(draftId: string, e: Entry, audioExists = true): boolean {
  const c = ctx();
  if (e.childId != null && bookLeft(c, e.childId)) return false;
  // A held draft (v8): its Keep names the held row's last version this phone knew ('0' when none came back),
  // so the server compares the Keep with held words this phone never saw (review K blocking 1).
  const held = drafts.isHeld(c, draftId) ? (getDraftRow(c.db, draftId)?.held_v ?? '0') : null;
  // Held while waiting for its words (outbox.ts): the raw transcript is set once, later.
  letters.saveFromDraft(c, draftId, e, insertDefaults(e), audioExists, () => {
    if (held !== null) c.db.run('UPDATE entries SET held_v = ? WHERE id = ?', held, draftId);
    // The draft's picture (entry_media, ADR 0028) becomes the letter's in the same transaction: same id, new owner.
    c.db.run('UPDATE entry_media SET entry_id = draft_id, draft_id = NULL WHERE draft_id = ?', draftId);
    // The letter ledger counts a kept letter in the same transaction (D-082, D-083): the letter and its
    // count are written together or not at all. M17 (D-103): only this person's own letter, only with its
    // words; a voice-only letter, a quiet-day mark or another author's row never counts (ledger.recordKept).
    // A kept note counts like a letter (D-133); only a quiet-day mark is never asked.
    if (e.kind !== 'not_much') ledger.recordKept(c, draftId, keychainFloor());
    // A held draft kept at last (Keep after Plus): the letter replaces its held row on the server (same id).
    dropQueuedHeldUpsert(c.db, draftId);
    enqueueEntryUpsert(c.db, draftId, ALL_GROUPS, enqueueContext(c));
  });
  bus.emit('entries', 'drafts');
  signalOutbox();
  tellDraftEnded(draftId); // after the commit: a kept letter leaves nothing that could bring its draft back
  return true;
}

/**
 * The database side of the letter ledger for lib/billing/letter-ledger.ts
 * (lettersKept, syncLedger, clearLedger). Opens the store on first use.
 */
export function ledgerDb(): LedgerDb {
  return {
    counts: () => {
      const c = ctx();
      return { recorded: ledger.readState(c).n, present: ledger.countPresent(c) };
    },
    raiseTo: (n) => ledger.raiseTo(ctx(), n),
    clear: () => ledger.clear(ctx()),
  };
}

/**
 * Keep a spoken letter without words (TDD 03 FM-9, TDD 01 3.6): the
 * recording is the true original; words are set once later
 * (setWordsForWaitingEntry). Saved private unless the parent chose the book.
 * It never counts toward the free letters (M17, F14-REQ-037): it counts when
 * its words are kept from Review (keepReviewedWords).
 */
export function saveVoiceOnlyFromDraft(
  draft: Draft,
  opts: { childId: string; authorSignsAs: string; inBook: boolean; engineVersion: number; audioExists?: boolean },
): Entry {
  if (opts.audioExists === false) throw new letters.AudioMissingError();
  const entry = letters.voiceOnlyEntry(draft, { ...opts, occurredOn: todayISO(new Date(draft.createdAt)) });
  if (!saveLetterFromDraft(draft.id, entry)) throw new Error('book_left'); // BL-1959: the draft stays, Review says it did not save
  return entry;
}

/** Spoken letters still waiting for their words, oldest first (the transcription queue reads this). */
export function listWaitingForWords(childId: string): Entry[] {
  return shown(() => entries.listWaiting(ctx(), childId));
}

/**
 * Sets the words of a voice-only letter, once. raw_transcript is written
 * only while it is still '' and the letter is waiting: the first transcript
 * that exists becomes the immutable raw (TDD 03 FM-9). Returns false if the
 * letter already had words or was deleted. The words wait for the author's
 * review (Entry.wordsUnreviewed): the letter counts toward the free letters
 * only when the author keeps them (keepReviewedWords, M17).
 */
export function setWordsForWaitingEntry(
  id: string,
  w: { rawTranscript: string; machineEdits: Edit[]; finalText: string; editLevel: EditLevel; engineVersion: number },
): boolean {
  const c = ctx();
  if (entryBookLeft(c, id)) return false;
  let done = false;
  c.db.transaction(() => {
    done = entries.setWordsOnce(c, id, w);
    // The words exist now: the letter's first upload (it was held while waiting).
    if (done) enqueueEntryUpsert(c.db, id, ALL_GROUPS, enqueueContext(c));
  });
  if (done) {
    bus.emit('entries');
    signalOutbox();
  }
  return done;
}

/**
 * "Write the words" on a letter still waiting for its words (D-086), or on a spoken letter whose words came
 * back empty and that the server does not have yet (S28): the parent's typing becomes the words, once, kept
 * and sent at once so they are never lost. It never counts (M17, F14-REQ-037): the words wait for the author's
 * review, and the letter page hands the keep to Review, whose Keep step asks the gate and counts them
 * (keepReviewedWords; F14 6.1 :129). False when the letter already had words, was deleted, is on the server,
 * or the text is empty.
 */
export function setTypedWordsForWaitingEntry(id: string, text: string): boolean {
  const c = ctx();
  if (entryBookLeft(c, id)) return false;
  let done = false;
  c.db.transaction(() => {
    done = entries.setTypedWordsOnce(c, id, text);
    if (done) enqueueEntryUpsert(c.db, id, ALL_GROUPS, enqueueContext(c));
  });
  if (done) {
    bus.emit('entries');
    signalOutbox();
  }
  return done;
}

/**
 * Whether "Write the words" can take words for this letter now: a letter still waiting, or a recording whose words
 * came back empty and that the server does not have yet. Read only; the same rows `setTypedWordsForWaitingEntry` writes.
 */
export function canTypeWordsFor(id: string): boolean {
  return entries.canTypeWords(ctx(), id);
}

/**
 * The author kept words that arrived later (the machine's, or typed on the letter page), with them on screen in
 * Review (M17: the counting moment, F14 6.2 B2). The review mark, the count and, when given, the place the
 * author chose (`inBook`) are written in one transaction. The words are not changed here (an edit is a
 * separate save). False when the letter has no words waiting for review. The Keep gate decision comes first,
 * in Review (keepNeedsPlus, lib/billing/keep-step.ts keepSheetFor).
 */
export function keepReviewedWords(id: string, inBook?: boolean): boolean {
  const c = ctx();
  if (entryBookLeft(c, id)) return false;
  let done = false;
  let moved = false;
  c.db.transaction(() => {
    done = entries.markWordsReviewed(c, id);
    if (!done) return;
    ledger.recordKept(c, id, keychainFloor());
    if (inBook !== undefined) moved = entries.setInBook(c, id, inBook);
    if (moved) enqueueEntryUpsert(c.db, id, IN_BOOK, enqueueContext(c));
  });
  if (done) bus.emit('entries');
  if (moved) signalOutbox();
  return done;
}

/** Letters whose machine-written words wait for the author's review, oldest first. */
export function listWordsToReview(childId: string): Entry[] {
  return shown(() => entries.listWordsToReview(ctx(), childId));
}

/** A quiet-day mark already exists for this book on this day (one per day, D-084). */
export function hasNotMuchOn(childId: string, isoDate: string): boolean {
  return entries.hasNotMuchOn(ctx(), childId, isoDate);
}

// ── Word conflicts (F16 6.2 E; WP-F16-15) ────────────────────────────────
/**
 * Letters whose words changed on the author's other phone while this phone had
 * its own: the letter follows the other phone's words and this phone's version
 * is kept here, never uploaded, until the author picks (F16-REQ-010). Newest
 * first; for one letter when `entryId` is given. Empty in a build without sync.
 */
export function listConflicts(entryId?: string): ConflictCopy[] {
  return shown(() => listConflictCopies(ctx().db, entryId));
}

/**
 * The author's choice on the conflict note: 'mine' ("Use this phone's version")
 * makes this phone's words the letter's words again and sends them (the server
 * keeps the other words in entry_versions); 'theirs' ("Keep the other one")
 * lets this phone's copy go. One transaction each. False when the copy is gone,
 * or for 'mine' when the letter is deleted (restore it first). A held draft's copy
 * (v8, `copy.draft`) works the same way on the draft's typed words.
 */
export function resolveConflict(opId: string, choice: 'mine' | 'theirs'): boolean {
  const c = ctx();
  let done = false;
  c.db.transaction(() => {
    const copy = listConflictCopies(c.db).find((x) => x.opId === opId);
    if (!copy) return;
    if (choice === 'mine' && copy.draft && drafts.isHeld(c, copy.entryId)) {
      // A held draft's typed words (v8): they become the draft's again and its held row goes up.
      drafts.setTyped(c, copy.entryId, copy.words.final_text);
      enqueueHeldDraft(c.db, copy.entryId, enqueueContext(c));
    } else if (choice === 'mine') {
      if (entryBookLeft(c, copy.entryId) || !entries.replaceWords(c, copy.entryId, copy.words)) return;
      enqueueEntryUpsert(c.db, copy.entryId, ['text'], enqueueContext(c));
    }
    done = removeConflictCopy(c.db, opId);
  });
  if (done) {
    bus.emit('entries', 'drafts');
    signalOutbox();
  }
  return done;
}

/** Entries for the active child (unchanged signature). */
export function listEntries(): Entry[] {
  const id = getActiveChildId();
  return id ? listEntriesForChild(id) : [];
}

export function listEntriesForChild(childId: string): Entry[] {
  return shown(() => entries.listForChild(ctx(), childId));
}

/** The newest letter this phone's user made across the visible books: date and enums only (NS-48-R27, reminders). */
export function newestMadeLetter(childIds: readonly string[], owner: string | null): entries.MadeLetter | null {
  return bookVisibleNow() ? entries.newestMadeLetter(ctx(), childIds, owner) : null;
}

/** When the newest draft waiting across the given visible books was made: a date only (BL-1648, reminders). */
export function newestWaitingDraftAt(childIds: readonly string[]): string | null {
  return bookVisibleNow() ? drafts.newestWaitingAt(ctx(), childIds) : null;
}

/** One book's whole read: its letters newest first, without their edit lists (BL-434). The Book pages through listBookRange (BL-2225). */
export function listBookEntries(childId: string): Entry[] {
  return shown(() => entries.listForBook(ctx(), childId));
}

/** The Book's paged read: one book's letters in a range of days, newest first, without edit lists (BL-2225). */
export function listBookRange(childId: string, range: entries.BookRange): Entry[] {
  return shown(() => entries.listBookRange(ctx(), childId, range));
}

/** What the Book knows of the letters it has not read yet: dates and a flag, never words (BL-2225). */
export function bookOutline(childId: string): entries.BookOutline {
  return bookVisibleNow() ? entries.bookOutline(ctx(), childId) : { firstLetterOn: null, lastLetterOn: null, readable: false };
}

/** The setting that keeps one book's wash mark, next to the Book's seen list: a book id in the key, a row number as the value. */
export const BOOK_READ_MARK_PREFIX = 'book.readMark.';

/**
 * Which of one book's rows came into the store since this phone last read that book (BL-2225, CTO ruling on #2147):
 * the other parent's letter synced in below the pages held, at launch or while another book was on screen, washes
 * once when its page is read. `mark` is the newest row now; `kept` and `keep` are the book's mark across launches
 * (book.tsx keeps it in the first-seen effect, after the seen list). Marks are row numbers, never words, so they are
 * read whether or not the book may be shown; the arrivals are not.
 */
export const bookArrivals = {
  mark: (): number => entries.rowMark(ctx()),
  since: (childId: string, mark: number): entries.RowArrival[] => shown(() => entries.arrivalsSince(ctx(), childId, mark)),
  /** The book's kept mark, or null when none is kept or it is not a row number. */
  kept: (childId: string): number | null => {
    const n = Number(settings.getSetting(ctx(), BOOK_READ_MARK_PREFIX + childId));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  },
  /**
   * Keeps the book's mark. Written without a change event: no screen shows it, and an event would send every store
   * listener (the Book's own reread among them) round again for a number. Erasing the book takes it with the book's
   * other keys (wipe.ts), and Erase everything with every setting.
   */
  keep: (childId: string, mark: number): void => {
    if (!Number.isSafeInteger(mark) || mark <= 0 || bookArrivals.kept(childId) === mark) return;
    settings.setSetting(ctx(), BOOK_READ_MARK_PREFIX + childId, String(mark));
  },
};

/** How many letters one book holds (quiet-day marks not counted), counted in SQL (BL-434). */
export function countBookLetters(childId: string): number {
  return bookVisibleNow() ? entries.countLetters(ctx(), childId) : 0;
}

/** How many people wrote one book's live letters, counted in SQL (BL-421; `entries.countWriters`). */
export function countBookWriters(childId: string): number {
  return bookVisibleNow() ? entries.countWriters(ctx(), childId, currentUserId()) : 0;
}

/** What Tonight reads from the entries, and nothing more (BL-434). */
export interface TonightRead {
  /** The prompt keys of the newest letters that came from a prompt, newest first (at most `AVOID_RECENT`). */
  recentKeys: string[];
  /** The newest `occurred_on` in the book, or null when it is empty. */
  lastOccurredOn: string | null;
  /** Letters dated in the "A month ago" window around today (a day wider each side; the card still decides). */
  window: Entry[];
  /** Whether a quiet-day mark is already kept for today. */
  markToday: boolean;
}

const dayShift = (iso: string, days: number): string => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

export function readTonight(childId: string | null, today: string): TonightRead {
  if (!childId || !bookVisibleNow()) return { recentKeys: [], lastOccurredOn: null, window: [], markToday: false };
  const c = ctx();
  return {
    recentKeys: entries.recentPromptKeys(c, childId, AVOID_RECENT),
    lastOccurredOn: entries.latestOccurredOn(c, childId),
    // "A month ago" looks 28 to 35 days back; one day more each side covers a day-boundary rounding.
    window: entries.listOccurredBetween(c, childId, dayShift(today, -36), dayShift(today, -27)),
    markToday: entries.hasNotMuchOn(c, childId, today),
  };
}

/** Export while an account-deletion request is open: books the server closed, and letters in Recently deleted (BL-446). */
export function listClosedBooks(): Child[] {
  return shown(() => children.listClosedByServer(ctx()));
}
/** Books this person left, with their own letters still here (D-113, BL-444). Read-only; the screen is a later slice. */
export function listLeftBooks(): Child[] {
  return shown(() => children.listLeft(ctx()));
}
/** The live letters of a book this person left. Empty for any book that is not left, so it cannot read a listed book by id. */
export function listLeftBookEntries(childId: string): Entry[] {
  return shown(() => (children.listLeft(ctx()).some((c) => c.id === childId) ? entries.listForBook(ctx(), childId) : []));
}
export function listDeletedEntriesForChild(childId: string): Entry[] {
  return shown(() => entries.listDeletedForChild(ctx(), childId));
}

export function getEntry(id: string): Entry | null {
  return entries.get(ctx(), id);
}

/**
 * Whether this person left the book: `children.server_state = 'left'` and nothing else (BL-1959). It has no hidden,
 * signed-in-account or has-a-letter filter, unlike `listLeftBooks` (a display list), so a support-hidden book and a
 * book seen from a second account still answer true. Failure mode if it filtered: a letter there renders editable and
 * its edit or restore queues an op for a book this person no longer writes to (BL-1959 keeps the book read only).
 */
function bookLeft(c: RepoContext, childId: string): boolean {
  return c.db.get<{ n: number }>("SELECT 1 AS n FROM children WHERE id = ? AND server_state = 'left'", childId) != null;
}
/** The same, for the book a letter is filed in (a deleted letter too: its restore is a write as well). */
function entryBookLeft(c: RepoContext, entryId: string): boolean {
  return (
    c.db.get<{ n: number }>(
      "SELECT 1 AS n FROM entries e JOIN children c ON c.id = e.child_id WHERE e.id = ? AND c.server_state = 'left'",
      entryId,
    ) != null
  );
}
export function isBookLeft(childId: string): boolean {
  return bookLeft(ctx(), childId);
}

/** The pull closed the book as deleted (closeBook, `server_state = 'deleted'`): listed nowhere, so no restore into it (CPrivO-56). */
function entryBookClosed(c: RepoContext, entryId: string): boolean {
  return (
    c.db.get<{ n: number }>(
      "SELECT 1 AS n FROM entries e JOIN children c ON c.id = e.child_id WHERE e.id = ? AND c.server_state = 'deleted'",
      entryId,
    ) != null
  );
}
export function isBookClosed(childId: string): boolean {
  return ctx().db.get<{ n: number }>("SELECT 1 AS n FROM children WHERE id = ? AND server_state = 'deleted'", childId) != null;
}

const IN_BOOK: FieldGroup[] = ['in_book'];

/** Add to book / make private. Never touches text. Returns false for a missing or deleted letter. */
export function setEntryInBook(id: string, inBook: boolean): boolean {
  const c = ctx();
  if (entryBookLeft(c, id)) return false; // BL-1959
  let done = false;
  c.db.transaction(() => {
    done = entries.setInBook(c, id, inBook);
    if (done) enqueueEntryUpsert(c.db, id, IN_BOOK, enqueueContext(c));
  });
  if (done) {
    bus.emit('entries');
    signalOutbox();
  }
  return done;
}

const OCCURRED: FieldGroup[] = ['occurred_on'];

/**
 * Change the date of one's own letter (F09-REQ-004; F04-REQ-015 rules, components/book/date-change.logic.ts). One local
 * transaction (F09-U03: the letter is in one chapter, never two or none): the date and its precision, and with sync on
 * the `occurred_on` field group in the outbox, which also carries the precision (wire contract 20261015030000). The
 * words, raw_transcript and the free-letter ledger are never touched. False for a missing, deleted or quiet-day row,
 * or a letter someone else wrote.
 */
export function setEntryDate(id: string, occurredOn: string, precision: OccurredPrecision): boolean {
  const c = ctx();
  if (entryBookLeft(c, id)) return false; // BL-1959
  let done = false;
  c.db.transaction(() => {
    done = entries.setOccurred(c, id, occurredOn, precision, syncOwner(c.db));
    if (done) enqueueEntryUpsert(c.db, id, OCCURRED, enqueueContext(c));
  });
  if (done) {
    bus.emit('entries');
    signalOutbox();
  }
  return done;
}

const TEXT: FieldGroup[] = ['text'];

/**
 * "Change words" on a saved letter's page, and its put back (BL-413; the constitution: every edit is stored and
 * reversible). One local transaction each: the words, and with sync on the words group in the outbox (the server
 * keeps each earlier final_text in entry_versions). raw_transcript, machine_edits and the free-letter ledger are never
 * touched. False for a left book (BL-1959), and for a letter the repository refuses (entries.ts WORDS_CHANGEABLE).
 */
function writeWords(id: string, write: (c: RepoContext, owner: string | null) => boolean): boolean {
  const c = ctx();
  if (entryBookLeft(c, id)) return false;
  let done = false;
  c.db.transaction(() => {
    done = write(c, syncOwner(c.db));
    if (done) enqueueEntryUpsert(c.db, id, TEXT, enqueueContext(c));
  });
  if (done) {
    bus.emit('entries');
    signalOutbox();
  }
  return done;
}

/** The person's own words for a saved letter (entries.ts changeWords). */
export function changeLetterWords(id: string, text: string): boolean {
  return writeWords(id, (c, owner) => entries.changeWords(c, id, text, owner));
}

/** Put back one of the person's changes to a saved letter (entries.ts putBackEdit). */
export function putBackLetterEdit(id: string, edit: AuthorEdit): boolean {
  return writeWords(id, (c, owner) => entries.putBackEdit(c, id, edit, owner));
}

/** The person's changes to a saved letter, against its words as kept; null when there are none. */
export function letterAuthorEdits(id: string): entries.AuthorLayer | null {
  return entries.authorLayer(ctx(), id);
}

/** Whether the letter page offers "Change words" for this letter: the same rows changeLetterWords writes. */
export function canChangeLetterWords(id: string): boolean {
  const c = ctx();
  return !entryBookLeft(c, id) && entries.canChangeWords(c, id, syncOwner(c.db));
}

/**
 * Tombstone, never a hard delete (matches the server schema). The server clock sets the real deleted_at. False when
 * nothing was deleted: a missing letter, or one in a left book (BL-1959; those letters go through `deleteLeftBookLetter`).
 */
export function deleteEntry(id: string): boolean {
  const c = ctx();
  if (entryBookLeft(c, id)) return false;
  let done = false;
  c.db.transaction(() => {
    done = entries.tombstone(c, id);
    if (done) enqueueEntryDelete(c.db, id, enqueueContext(c));
  });
  if (done) {
    bus.emit('entries');
    signalOutbox();
  }
  return done;
}

/**
 * The delete rule's own door for a letter in a book this person left (BL-1960, F11-REQ-011, DATA-REQ-016). `deleteEntry`
 * refuses such a letter on purpose (BL-1959: a left book is read only, and a delete is not an accident to make by a
 * generic path). This is the explicit way in: a local tombstone and one `entry.delete`, because the server accepts a
 * delete from the author who left (`delete_entry` checks only author_id) and the remaining parent's book must lose
 * the letter within one sync. The letter then waits 30 days on the Recently deleted shelf like any other. Returns false for a letter that is not in a left book, one that is
 * missing or already deleted, and a letter someone else wrote (a left book holds only the person's own after merge, so
 * that last case is belt and braces). It cannot be used to delete from a book that is still joined.
 * It does not restore: `undeleteEntry` still refuses a left book's letter (BL-1959).
 */
export function deleteLeftBookLetter(id: string): boolean {
  const c = ctx();
  if (!entryBookLeft(c, id)) return false;
  const me = syncOwner(c.db);
  const row = getEntryRow(c.db, id);
  if (!row || (me && row.author_id !== null && row.author_id !== me)) return false;
  let done = false;
  c.db.transaction(() => {
    done = entries.tombstone(c, id);
    if (done) enqueueEntryDelete(c.db, id, enqueueContext(c));
  });
  if (done) {
    bus.emit('entries');
    signalOutbox();
  }
  return done;
}

/**
 * Restore from Recently deleted: live here at once; on the server through
 * restore_entry() (never by clearing deleted_at, which the server refuses).
 */
export function undeleteEntry(id: string): boolean {
  const c = ctx();
  if (entryBookLeft(c, id)) return false; // BL-1959: a restore is a write too (entry.restore)
  if (entryBookClosed(c, id)) return false; // CPrivO-56: its book is closed by the pull and listed nowhere
  let done = false;
  c.db.transaction(() => {
    done = entries.undelete(c, id);
    if (done) enqueueEntryRestore(c.db, id, enqueueContext(c));
  });
  if (done) {
    bus.emit('entries');
    signalOutbox();
  }
  return done;
}

// ── Recently deleted (D-085) ─────────────────────────────────────────────
const SHELF_MS = SHELF_DAYS * 24 * 60 * 60 * 1000;
/** Settings key: the latest launch time seen, so a phone clock moved back never purges early. */
export { SHELF_DAYS };
export const LAST_LAUNCH_SETTING = 'lastLaunchAt';

/**
 * Removes a letter's recording from the phone. Must return normally when the
 * file is already gone (erase is idempotent) and throw when the file exists
 * and could not be removed, so the row is kept and the erase can be retried.
 * The native one (lib/capture/erase.ts) also removes the listening copy and
 * its sidecar.
 */
export type AudioEraser = (uri: string | null, entryId: string) => void;

/** The shelf: deleted letters of every book, newest deletion first. Each has `deletedAt`. */
export function listDeleted(): entries.DeletedEntry[] {
  if (!bookVisibleNow()) return [];
  const c = ctx();
  // A deleted book's letters wait inside it (Restore the book brings them all back), not one by one.
  const gone = new Set(wipe.deletedIds(c));
  return entries.listDeleted(c).filter((e) => !e.childId || !gone.has(e.childId));
}

/** The ISO time after which a letter deleted at `deletedAt` is erased by the launch purge. */
export function erasesAt(deletedAt: string): string {
  return new Date(Date.parse(deletedAt) + SHELF_MS).toISOString();
}

/**
 * Erase a deleted letter for good, from the shelf ("Erase now") or by the
 * launch purge. Order matters: the recording file first, then the row. If
 * the app is killed in between, the row stays on the shelf pointing at a file
 * that is gone, and the next erase or purge finishes the job; the other order
 * would leave a file with no row, which the sweep re-attaches as a draft.
 * Only a deleted letter can be erased (a live letter is refused). Returns true
 * when the letter is gone, false when it was not on the shelf, it is another
 * person's letter, or the file could not be removed.
 *
 * With sync on (WP-F16-13, F16-REQ-024): when the server may hold the letter,
 * the row's removal and one `entry.erase` are one transaction; the server then
 * erases its copy for good, and the author's other phones drop theirs after their
 * next pull. The erase never carries words.
 */
export function eraseEntry(id: string, eraseAudio: AudioEraser): boolean {
  const c = ctx();
  const uri = entries.deletedAudioUri(c, id);
  if (uri === undefined) return false;
  let serverMayHold = false;
  let heldOnServer = false;
  let bookId: string | null = null;
  // BL-1960: a letter in a book this person left queues its entry.erase like any other: the server checks only
  // author_id (sync_private.erase_entry), so the remaining parent's copy goes too. The local erase never waits on the
  // answer (missing, deferred under a legal hold, or offline). Read before the row goes, to drop the book row after.
  const leftBook = entryBookLeft(c, id);
  const leftBookId = leftBook ? (c.db.get<{ child_id: string | null }>('SELECT child_id FROM entries WHERE id = ?', id)?.child_id ?? '') : '';
  let bookGone = false;
  // Queueing is local, as every other upload is: a phone that signed in under a server-on build keeps
  // its queue in an off build, so the erase goes when sync returns (final review A-M2).
  const owner = syncOwner(c.db);
  if (owner) {
    const row = getEntryRow(c.db, id);
    if (!row) return false;
    if (row.author_id !== null && row.author_id !== owner) return false; // only the author erases
    bookId = row.child_id;
    serverMayHold = row.sync_state !== 'gone' && row.sync_state !== 'erased'
      && (row.server_version !== null || everSent(c.db, id));
    // A voice-only letter waiting for its words lives on the server as a held row (v8): that row goes too.
    // Once let go there, only its marker is left, which this phone no longer tracks: a waiting letter always
    // sends the erase (idempotent: the server answers missing when it holds nothing), so every phone erases it.
    heldOnServer = row.held_v != null || heldEverSent(c.db, id) || row.transcript_status === 'waiting';
  }
  try {
    eraseAudio(uri, id);
  } catch {
    return false; // keep the row; the file may still be there
  }
  let done = false;
  c.db.transaction(() => {
    // D-103: a deleted letter still counts. Raise the mirror to every letter that counts before this one's row goes.
    ledger.raiseTo(c, ledger.countPresent(c));
    done = entries.eraseRow(c, id);
    // One erase for the letter and for a waiting letter's held row alike: the server erases whichever it
    // holds, and the author's other phones erase their copy (never restorable there).
    if (done && (serverMayHold || heldOnServer)) enqueueEntryErase(c.db, id, bookId, enqueueContext(c));
    // BL-1960: the book row goes when its last letter goes and no op for the book still waits (same transaction, so a
    // kill never leaves a half state).
    if (done && leftBook) bookGone = dropEmptyLeftBook(c, leftBookId);
  });
  if (done) compactAfterErase(c);
  if (done) bus.emit('entries');
  if (done && bookGone) tellBookErased(leftBookId);
  if (done && (serverMayHold || heldOnServer)) signalOutbox();
  return done;
}

/**
 * Letters the server erased for good while they waited in Recently deleted here
 * (Erase now on another phone of this author, or the purge; `sync_state` 'erased'):
 * the file first, then the row, with nothing sent. Runs after every pull and at
 * launch. Returns how many were erased.
 */
export function finishServerErased(eraseAudio: AudioEraser): number {
  const c = ctx();
  let n = 0;
  ledger.raiseTo(c, ledger.countPresent(c)); // D-103: the rows below still counted; the count stays
  for (const r of c.db.all<{ id: string; audio_uri: string | null }>(
    "SELECT id, audio_uri FROM entries WHERE sync_state = 'erased' AND deleted_at IS NOT NULL ORDER BY id",
  )) {
    try {
      eraseAudio(r.audio_uri, r.id);
    } catch {
      continue; // the next run tries again
    }
    if (entries.eraseRow(c, r.id)) n++;
  }
  if (n > 0) compactAfterErase(c);
  if (n > 0) bus.emit('entries');
  return n;
}

/**
 * Launch purge: erases letters that have waited SHELF_DAYS or more. Deleting
 * is a promise ("Kept here until <day>"), so the phone clock is never trusted
 * further than it has been seen before (QE-05):
 *
 * - The purge counts time by the latest recorded launch, not by the clock now.
 *   A clock that jumped ahead (a wrong date, a manual change, a restore onto
 *   another phone) erases nothing more at that launch than the previous
 *   launch would have; a letter is erased only once two launches agree it has
 *   waited its 30 days. Failing toward keeping costs at most one launch of
 *   delay.
 * - With no readable record of an earlier launch (a first launch, or a damaged
 *   setting) nothing is erased at that launch, because the clock has not been
 *   seen before. The launch is recorded after the purge, so the next launch
 *   purges as usual.
 * - A clock earlier than the latest recorded launch (moved back) purges
 *   nothing at that launch (DL-04). `recordLaunch` then stores that earlier
 *   time, so a clock corrected after running ahead resumes purging at the next
 *   launch instead of waiting for real time to pass the stored future date.
 *
 * When the build syncs, the server's clock rules every letter it holds (spec
 * 2.2 step 7), so only letters it never held, or no longer holds, with nothing
 * queued for them, are erased here, with nothing sent; otherwise they would
 * wait in Recently deleted forever. Returns how many letters were erased.
 */
export function purgeExpired(nowMs: number, eraseAudio: AudioEraser): number {
  const c = ctx();
  // A book erase a kill cut short is finished first, whatever the clock says and even with no readable launch stamp
  // below: the person already asked for it, and it counts no days.
  for (const id of wipe.erasingIds(c)) eraseBook(id, eraseAudio);
  // BL-1960: a left book with nothing filed in it keeps only its name and birth date; nothing reads it, so it goes.
  // Not a clock matter (no letter waits on it), so it runs before the launch-stamp guard below.
  for (const id of children.emptyLeftBookIds(c)) {
    let gone = false;
    c.db.transaction(() => {
      gone = dropEmptyLeftBook(c, id);
    });
    if (gone) tellBookErased(id);
  }
  const last = Date.parse(getSetting(LAST_LAUNCH_SETTING) ?? '');
  if (!Number.isFinite(last) || nowMs < last) return 0;
  const cutoff = new Date(last - SHELF_MS).toISOString();
  let erased = 0;
  // BL-1960: a left book's letters are erased on this phone's clock on a sync build too: this phone no longer pulls
  // that book, so it never hears the server's purge or an erase from elsewhere, and must erase them itself (eraseEntry
  // also queues the entry.erase, so the server's copy goes).
  const due = capabilities.sync ? [...new Set([...entries.expiredLocalOnlyIds(c, cutoff), ...entries.expiredInLeftBooks(c, cutoff)])] : entries.expiredIds(c, cutoff);
  for (const id of due) {
    if (eraseEntry(id, eraseAudio)) erased += 1;
  }
  // Deleted books whose 30 days are over (F17 6.2 D step 6), by the same guarded cutoff as letters (QE-05).
  let books = 0;
  for (const id of wipe.expiredIds(c, cutoff)) if (eraseBook(id, eraseAudio)) books += 1;
  // After the 30-day erase, rebuild the file too (rare, and cheap at this size; PR #520 body has the numbers).
  if (erased + books > 0) compactAfterErase(c, true);
  return erased;
}

/**
 * Writes this launch's time for the purge's clock guard, after the purge. It
 * follows the clock both ways: forward, so the next launch can confirm a jump;
 * back, so a clock corrected after running ahead does not block the purge
 * until real time catches up with a date it never reached (QE-05).
 */
export function recordLaunch(nowMs: number): void {
  if (!Number.isFinite(nowMs)) return;
  setSetting(LAST_LAUNCH_SETTING, new Date(nowMs).toISOString());
}

// ── After a hard erase (BL-387; privacy Review A on #520) ────────────────
/**
 * After rows were erased for good: the WAL is checkpointed and truncated, so the old page images of the erased rows
 * leave `scribe.db-wal` (secure_delete, set at open, has already zeroed them in the database's pages). `full` (Erase
 * everything) also runs VACUUM, which rebuilds the file and drops free pages written before secure_delete was on.
 * Outside any transaction. Never throws: the rows are already gone, and the next erase or launch tries again.
 */
function compactAfterErase(c: RepoContext, full = false): void {
  try {
    if (full) c.db.exec('VACUUM');
    c.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // A reader holds the WAL (rare on one connection); the next erase or the next checkpoint finishes it.
  }
}

// ── Delete a book (BL-387; F17 6.2 D; DATA-REQ-014, F17-REQ-080) ──────────
/**
 * Whether this phone may delete a book or erase everything by itself: only while it has never signed in. After a
 * sign-in the server holds the books too, and deletion goes through the server (request_book_deletion, account
 * deletion), which this build does not offer from here (F17-REQ-026).
 */
export function localDeletionAllowed(): boolean {
  return syncOwner(ctx().db) === null;
}

/**
 * "Delete this book" on a phone that never signed in (F17 6.2 D, sole parent): the book leaves every list, Tonight
 * and Export at once and waits in Recently deleted for 30 days, restorable exactly as it was; then the launch purge
 * erases it for good (eraseBook). Nothing is queued or sent. False when the book does not exist, is already deleted,
 * or the phone has signed in.
 */
export function deleteBook(id: string): boolean {
  const c = ctx();
  if (!localDeletionAllowed()) return false;
  let done = false;
  c.db.transaction(() => {
    done = wipe.markDeleted(c, id);
    if (done && settings.getSetting(c, 'activeChildId') === id) {
      const next = children.listVisible(c)[0]?.id;
      if (next) settings.setSetting(c, 'activeChildId', next);
      else settings.deleteSetting(c, 'activeChildId');
    }
  });
  if (done) bus.emit('children', 'entries', 'drafts', 'settings');
  return done;
}

/**
 * Restore the book from Recently deleted: every letter, draft and choice comes back as it was. On a phone that has
 * signed in since the book was deleted, the first sign-in left it on the phone (BL-559); restoring it claims it for the
 * account now, in the same transaction (sync/ownership.ts claimRestoredBook).
 */
export function restoreBook(id: string): boolean {
  const c = ctx();
  let done = false;
  c.db.transaction(() => {
    done = wipe.unmarkDeleted(c, id);
    if (done) claimRestoredBook(c.db, id, enqueueContext(c));
  });
  if (done) {
    bus.emit('children', 'entries', 'drafts', 'settings');
    signalOutbox();
  }
  return done;
}

/** Deleted books waiting in Recently deleted, newest deletion first. */
export function listDeletedBooks(): wipe.DeletedBook[] {
  return shown(() => wipe.listDeleted(ctx()));
}

/**
 * Erase a deleted book for good: "Erase now" on the shelf, or the purge at day 30. The mark that the erase began is
 * written first, then every recording file of the book goes (its letters, deleted ones too, and its drafts), then
 * the rows in one transaction. A kill part way leaves the mark and rows whose files are gone; the next launch purge
 * finishes it (purgeExpired). The sweep never sees a file without its row, so nothing comes back as a draft. A file
 * that will not go stops the erase with the book still marked, for the next try. True when the book is gone.
 */
export function eraseBook(id: string, eraseAudio: AudioEraser): boolean {
  const c = ctx();
  if (!wipe.isDeleted(c, id)) return false;
  wipe.markErasing(c, id);
  for (const r of wipe.bookAudioRows(c, id)) {
    try {
      eraseAudio(r.audioUri, r.id);
    } catch {
      return false;
    }
  }
  c.db.transaction(() => {
    // D-103: the free-letter count never goes down, except on Erase everything. The book's letters are one of the
    // ledger's three sources, so the mirror is first raised to every letter that counts now (ledger.countPresent,
    // the same rule as the Keep gate, whichever kinds it counts), then the rows go. A mirror behind them (a backup
    // restore before the launch heal, a note kept before notes counted) can no longer drop the count.
    ledger.raiseTo(c, ledger.countPresent(c));
    wipe.removeBook(c, id);
  });
  compactAfterErase(c);
  for (const hook of bookErasedHooks) {
    try {
      hook(id);
    } catch {
      // a device-file cleanup must never undo an erase that has happened
    }
  }
  bus.emit('children', 'entries', 'drafts', 'settings');
  return true;
}

/**
 * Removes a left book's own row (name, birth date, prefs, sync marks) once nothing is filed in it: no letter, deleted
 * or not, and no draft (BL-1960). Runs inside the caller's transaction. A book that is not left, or still holds
 * anything, is untouched. True when the book went.
 */
function dropEmptyLeftBook(c: RepoContext, childId: string): boolean {
  if (!childId || !children.leftBookIsEmpty(c, childId)) return false;
  wipe.removeBook(c, childId);
  return true;
}
function tellBookErased(childId: string): void {
  for (const hook of bookErasedHooks) {
    try {
      hook(childId);
    } catch {
      // a device-file cleanup must never undo an erase that has happened
    }
  }
  bus.emit('children', 'entries', 'settings');
}

const bookErasedHooks = new Set<(bookId: string) => void>();
/** Device files keyed by book (the moments file, NS-53-R249) remove their rows when a book is erased for good. Never throws into the erase. */
export function onBookErased(hook: (bookId: string) => void): () => void {
  bookErasedHooks.add(hook);
  return () => void bookErasedHooks.delete(hook);
}

// ── Erase everything on this phone (BL-387; F17 6.2 F; DATA-REQ-024) ─────
export type { KeptFiles } from './db/repos/wipe';
/**
 * Removes every recording file, listening copy, temporary copy and export left on this phone, except the recordings and
 * pictures `kept` names (rows written after a failed erase, BL-775). Throws when one will not go.
 */
export type DeviceFilesEraser = (kept?: wipe.KeptFiles) => void;

/** Whether an Erase everything began and has not finished (a kill, or a file that would not go). */
export function eraseEverythingPending(): boolean {
  return settings.getSetting(ctx(), wipe.ERASE_EVERYTHING_SETTING) !== null;
}

/**
 * Erase everything, the store's part (signed out only, F17 6.2 F step 1). In order:
 *  1. the pending mark and, in the same transaction, its scope: what exists on the phone now (wipe.ts EraseScope), so a
 *     kill at any later point is finished at the next launch, and a later try removes only that. A mark is only ever
 *     written by this function on a phone that had not signed in, or by eraseThisPhoneLocal once the drain left
 *     nothing; both write it with its scope (writeEraseMark);
 *  2. each old letter's and draft's recording, listening copy and temporary copies (`eraseAudio`);
 *  3. every other recording file, listening copy, temporary copy and export left on the phone (`eraseFiles`), except
 *     the recordings and pictures of rows written since the mark;
 *  4. the old rows of every table, settings included, in one transaction; the mark and its scope stay.
 * Steps 2 to 4 are eraseMarked, which both callers run. On the first try nothing is newer than the mark, so all of it
 * goes. After a try that ended `incomplete` the person may keep writing; a retry and the launch resume run these same
 * steps against the scope read in step 1, so a letter written in between, its recording and its picture are kept
 * (BL-775). A mark with no usable scope (a build before BL-775, or the schema changed since) removes everything present,
 * as the failed line says.
 * The caller then clears the Keychain (the free-letter count goes after the rows, so a relaunch cannot raise it
 * again from letters still present) and calls finishEraseEverything. Files go before rows, so the sweep never finds
 * a recording without its row to bring back. Nothing is queued or sent.
 * A sign-in can still happen while the mark stands and queue uploads of the old books and letters; with a scope, a row
 * that names an old book, letter or draft goes whenever it was written (wipe.ts NAMES_BY), and step 4 is read back.
 * Returns 'signed_in' when the phone has signed in (nothing begun), 'incomplete' when a file would not go or the
 * read-back still finds a row naming an old id (the mark stays; a later try or the next launch finishes), 'erased'
 * when the rows are gone.
 */
export function eraseEverythingLocal(eraseAudio: AudioEraser, eraseFiles: DeviceFilesEraser): 'erased' | 'incomplete' | 'signed_in' {
  const c = ctx();
  if (!eraseEverythingPending()) {
    if (!localDeletionAllowed()) return 'signed_in';
    writeEraseMark(c);
  }
  return eraseMarked(c, eraseAudio, eraseFiles);
}

/**
 * Erase this phone only (F17-REQ-026, F17-U38, BL-559), before the outbox drains: what would stop it. A count of the
 * things only this phone holds that will not drain (wipe.ts onlyOnThisPhone, a queued row counted as on its way), plus
 * queued ops the drain does not send (a book the server refused, held ops for a server without held drafts, an erase
 * waiting for a server that can erase). 0 means signing out with the F02 guard leaves nothing that only this phone has.
 * Not a count of letters: a screen reads it as none or some.
 */
export function eraseThisPhoneBlockers(): number {
  const c = ctx();
  return wipe.onlyOnThisPhone(c, { queuedOnItsWay: true }) + (outboxRows(c) - pendingCount(c.db));
}

function outboxRows(c: RepoContext): number {
  return c.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox')!.n;
}

/**
 * Erase this phone only, the store's part, once the session is gone (lib/erase-everything.ts eraseThisPhone; F17 6.2 F
 * step 2). The same wipe as Erase everything, and only when the drain has left nothing: no row in the outbox and nothing
 * the server has not acknowledged (wipe.ts onlyOnThisPhone, nothing counted as on its way). Otherwise 'not_drained' and
 * nothing begun, so a sign-out that ended before the queue emptied (the session lost mid-wait, a guard that did not
 * wait) never costs a letter. A phone that never signed in passes too. Nothing here is sent; the drain sent it before.
 * The mark and its scope are the same as Erase everything's, so a kill part way is finished at the next launch
 * (resumeEraseAtLaunch) and a retry removes only what existed at the mark.
 */
export function eraseThisPhoneLocal(eraseAudio: AudioEraser, eraseFiles: DeviceFilesEraser): 'erased' | 'incomplete' | 'not_drained' {
  const c = ctx();
  if (!eraseEverythingPending()) {
    if (!eraseThisPhoneAllowed()) return 'not_drained';
    writeEraseMark(c); // with its scope, so a retry after a failed try keeps work written since (BL-775)
  }
  return eraseMarked(c, eraseAudio, eraseFiles);
}

/** Whether eraseThisPhoneLocal would begin: everything this phone holds of the account is on the server. */
export function eraseThisPhoneAllowed(): boolean {
  const c = ctx();
  return localDeletionAllowed() || (outboxRows(c) === 0 && wipe.onlyOnThisPhone(c, { queuedOnItsWay: false }) === 0);
}

/**
 * The mark and its scope, in one transaction: a mark without its scope would fall back to erasing everything present,
 * new work included. The scope is taken before the mark, so the mark is not part of what it lists.
 */
function writeEraseMark(c: RepoContext): void {
  c.db.transaction(() => {
    const scope = wipe.takeEraseScope(c);
    settings.setSetting(c, wipe.ERASE_EVERYTHING_SETTING, c.now());
    settings.setSetting(c, wipe.ERASE_EVERYTHING_SCOPE, scope);
  });
}

/** Steps 2 to 4 of Erase everything, once the mark is written, against the scope the mark was written with. */
function eraseMarked(c: RepoContext, eraseAudio: AudioEraser, eraseFiles: DeviceFilesEraser): 'erased' | 'incomplete' {
  const scope = wipe.readEraseScope(c);
  try {
    for (const r of wipe.audioRowsToErase(c, scope)) eraseAudio(r.audioUri, r.id);
    eraseFiles(wipe.keptFiles(c, scope)); // read after step 2: an old draft's picture is gone by now
  } catch {
    return 'incomplete';
  }
  // LEGAL-REQ-002, D-026: an erase never ends the 24-hour age stop early. A stop still running is kept (it lives only
  // in `settings`, never in the Keychain); an expired one goes with everything else.
  const stoppedAt = settings.getSetting(c, AGE_STOPPED_AT);
  const stopRunning = stoppedAt !== null && decideGate({ passed: false, stoppedAt }, Date.parse(c.now())).decision === 'stop';
  // ADR 0028 D5 step 3: Find's index is dropped before the rows go; deleting the rows of an FTS5 table's shadow tables
  // one by one would corrupt it. It is made again by the next launch's catch-up, from the letters left. Whatever the Find switch says.
  dropSearchIndex(c.db);
  c.db.transaction(() => wipe.removeEverything(c, stopRunning ? [AGE_STOPPED_AT] : [], scope));
  // Karma ruling on #2102, point 4: `erased` only once nothing naming an old id is left, so a row the rules above
  // missed keeps the mark (and the next try) instead of waiting in the outbox to upload erased words.
  const left = scope !== null && wipe.oldRowsLeft(c, scope).length > 0;
  compactAfterErase(c, true);
  bus.emit('settings', 'children', 'entries', 'drafts', 'orphan_audio');
  return left ? 'incomplete' : 'erased';
}

/** The last step of Erase everything: removes the pending mark and its scope together. The phone is now as on first run, but for what was written after a failed try. */
export function finishEraseEverything(): void {
  const c = ctx();
  c.db.transaction(() => {
    settings.deleteSetting(c, wipe.ERASE_EVERYTHING_SCOPE);
    settings.deleteSetting(c, wipe.ERASE_EVERYTHING_SETTING);
  });
  compactAfterErase(c);
  bus.emit('settings', 'children', 'entries', 'drafts', 'orphan_audio');
}

/**
 * The launch purge, then this launch's record, in that order. The purge reads
 * the previous launch's stamp, so recording first would make every purge count
 * time by the clock now and disable the QE-05 guard. `alsoErase` runs between
 * the two (letters the server erased); its count is added. Returns how many
 * letters were erased.
 */
export function purgeThenRecordLaunch(nowMs: number, eraseAudio: AudioEraser, alsoErase: () => number = () => 0): number {
  const n = purgeExpired(nowMs, eraseAudio) + alsoErase();
  recordLaunch(nowMs);
  return n;
}

// ── Drafts (capture in progress) ─────────────────────────────────────────
/**
 * `opts.id` (BL-2377): an id made before the first save (Write), so a rescue file written when that save fails and
 * the row a later save makes share it. With an id the insert is INSERT OR IGNORE: a row already there is kept as it is.
 */
export function createDraft(input: NewDraft, opts: { id?: string } = {}): Draft {
  const c = ctx();
  const id = opts.id ?? c.newId();
  drafts.insert(c, id, input, opts.id !== undefined);
  bus.emit('drafts');
  return drafts.get(c, id)!;
}

/**
 * Draft-first recording (TDD 01 3.4 rule 1): the row exists, with the file
 * path, before the microphone goes live. A kill mid-take leaves a
 * `recording` row the launch sweep can recover.
 */
export function createRecordingDraft(input: { childId: string; promptKey: string | null; audioUri: string | null }): Draft {
  return createDraft({ ...input, captureMode: 'spoken', audioDurationMs: 0, state: 'recording' });
}

/** Elapsed time so far, written every few seconds so a recovered take shows a sensible length. No event. */
export function setRecordingProgress(id: string, durationMs: number): void {
  drafts.setRecordingProgress(ctx(), id, durationMs);
}

/**
 * The take is closed: one statement records where the file is, its length,
 * size and SHA-256, and the new state. A null hash means hashing failed; the
 * audio is still kept and hashed again before save.
 */
export function finalizeDraftAudio(
  id: string,
  f: { audioUri?: string | null; durationMs?: number | null; sha256: string | null; bytes: number | null; state: DraftState; recovered?: boolean },
): void {
  drafts.finalizeAudio(ctx(), id, f);
  bus.emit('drafts');
}

/** Stores the hash computed just before save, for drafts finalized without one. */
export function setDraftAudioHash(id: string, sha256: string, bytes: number): void {
  drafts.setAudioHash(ctx(), id, sha256, bytes);
}

export function getDraft(id: string): Draft | null {
  return drafts.get(ctx(), id);
}

/** Drafts waiting to be read back, newest first. A take still recording is not listed. */
export function listDrafts(childId: string): Draft[] {
  return shown(() => drafts.listForChild(ctx(), childId));
}

/**
 * A change to a draft, in one transaction with its upload when the draft is held
 * (F16 6.2 I: a held draft of a signed-in author is an author-only row on the
 * server). A draft that was never held queues nothing.
 */
function writeDraft<T>(id: string, write: (c: RepoContext) => T, changed: (out: T) => boolean = (out) => out !== false): T {
  const c = ctx();
  let out!: T;
  let queued = false;
  c.db.transaction(() => {
    out = write(c);
    if (changed(out) && drafts.isHeld(c, id)) {
      enqueueHeldDraft(c.db, id, enqueueContext(c));
      queued = true;
    }
  });
  if (changed(out)) bus.emit('drafts');
  if (queued) signalOutbox();
  return out;
}

/** Sets the raw transcript once. Later calls are ignored: raw is immutable. */
export function setDraftTranscript(id: string, raw: string): void {
  writeDraft(id, (c) => drafts.setTranscriptOnce(c, id, raw));
}

export function setDraftTyped(id: string, text: string): void {
  writeDraft(id, (c) => {
    drafts.setTyped(c, id, text);
    return true;
  });
}

export function setDraftChild(id: string, childId: string): void {
  writeDraft(id, (c) => {
    drafts.setChild(c, id, childId);
    return true;
  });
}

/** Note or letter, chosen in Review (F04-REQ-014). The saved entry takes it. False for a bad value. */
export function setDraftKind(id: string, kind: DraftKind): boolean {
  return writeDraft(id, (c) => drafts.setKind(c, id, kind));
}

/**
 * The date the letter is about and how exactly it is known (F04 11.3). Null
 * means the local date of the draft's creation. False for a malformed date.
 */
export function setDraftOccurred(id: string, occurredOn: string | null, precision: OccurredPrecision): boolean {
  return writeDraft(id, (c) => drafts.setOccurred(c, id, occurredOn, precision));
}

/** The take's language as a BCP-47 tag; null for the author's default. False for a malformed tag. */
export function setDraftLanguage(id: string, language: string | null): boolean {
  return writeDraft(id, (c) => drafts.setLanguage(c, id, language));
}

/** Layout direction of the words (F04 11.3 rule for `base_direction`). */
export function setDraftBaseDirection(id: string, dir: BaseDirection): boolean {
  return writeDraft(id, (c) => drafts.setBaseDirection(c, id, dir));
}

/**
 * "Leave it waiting" at the Keep gate (F14 6.2 B step 2a; F14-REQ-039): the
 * draft stays exactly as it is, marked held, with the destination the author
 * chose. Signed in, the same transaction queues its author-only held row, so the
 * letter survives a lost phone; signed out it stays on this phone only. The
 * screen (review.tsx) calls this where the Keep sheet holds a letter. False for a
 * missing draft or a take still recording.
 */
export function holdDraft(id: string, opts: { inBookChoice: boolean | null }): boolean {
  return writeDraft(id, (c) => drafts.markHeld(c, id, opts.inBookChoice));
}

/** Every letter waiting on this phone (not recording, not being let go), oldest first: for the export (PL-2). */
export function listWaitingForExport(): Draft[] {
  return shown(() => drafts.listForExport(ctx()));
}

/**
 * Review's own choices on this draft (v9; SR-C-06, CR-39): the fixes put back, the view, the person's words from
 * Change words, and the fingerprint of the words they were made on. Null for a missing draft. Read on Review's mount
 * (lib/capture/review-persist.logic `restorable`).
 */
export function getDraftReview(id: string): ReviewSaved | null {
  const r = drafts.getReview(ctx(), id);
  if (!r) return null;
  return { putBack: parsePutBack(r.putBack), view: parseView(r.view), text: r.text, base: r.base };
}

/**
 * Writes part of Review's choices on the draft, with `base` (wordsBase of the words Review shows). Local only: it
 * never queues a sync op, never changes raw_transcript or typed_text, and emits nothing (no list shows these).
 * Cleared at Keep (the draft row goes) and at Let it go (beginDiscard). False for a missing draft or one being let go.
 */
export function setDraftReview(id: string, base: string, patch: ReviewPatch): boolean {
  return drafts.setReview(ctx(), id, base, {
    putBack: patch.putBack === undefined ? undefined : JSON.stringify(patch.putBack),
    view: patch.view,
    text: patch.text,
  });
}

/** Held drafts, newest first; for one book when given (Tonight's held row, F14-REQ-041). */
export function listHeldDrafts(childId?: string): Draft[] {
  return shown(() => drafts.listHeld(ctx(), childId));
}

/**
 * Let it go, confirmed (F04-REQ-009): step 1 marks the draft `discarding`;
 * the caller then deletes the file, then calls finishDiscard. A kill in
 * between, or a file that will not delete, leaves the mark, and the launch
 * sweep finishes it: the file if still there, then the row, never re-attaching
 * the file (capture/sweep.ts, BL-923). A held draft queues its `held.discard`
 * in the same transaction, which on the server removes the row and its backup.
 */
export function beginDiscard(id: string): boolean {
  const c = ctx();
  let done = false;
  let held = false;
  c.db.transaction(() => {
    held = drafts.isHeld(c, id);
    done = drafts.beginDiscard(c, id);
    if (done && held) {
      enqueueHeldDiscard(c.db, id, enqueueContext(c));
      dropHeldConflictCopies(c.db, id); // letting it go lets every copy of its words go
    }
  });
  if (done) bus.emit('drafts');
  if (done && held) signalOutbox();
  if (done) tellDraftEnded(id); // after the commit; a rollback leaves the draft and its rescue file as they were
  return done;
}

/**
 * A let-go draft's delete failed once more (NS-09-R15). Counts only; no id or count is logged. Emits nothing: no list
 * shows it yet (Storage, R6, is a separate row).
 */
export function noteDiscardFailure(id: string): number {
  return drafts.noteDiscardFailure(ctx(), id);
}

/** Failed deletes so far for a draft being let go; 0 when none or the draft is gone. Survives a restart. */
export function discardFailures(id: string): number {
  return drafts.discardFailures(ctx(), id);
}

/**
 * Removes a draft's picture, the file first and then its row (photos/device.ts erasePictureOf). capture/erase.ts hands
 * it in when it loads, which the launch sweep does at every start; until then nothing is erased here, and the photo
 * sweep removes a gone draft's picture at the next launch.
 */
let eraseDraftPicture: (draftId: string) => void = () => {};
export function setDraftPictureEraser(erase: (draftId: string) => void): void {
  eraseDraftPicture = erase;
}

/**
 * Let it go, last step: removes a draft already marked `discarding`, never any other. Its picture goes first, file then
 * row (ADR 0028 D5); a picture file that will not go keeps the draft marked, off every list, for the launch sweep to
 * finish, as a recording does (BL-924).
 */
export function finishDiscard(id: string): boolean {
  if (ctx().db.get("SELECT 1 AS n FROM drafts WHERE id = ? AND state = 'discarding'", id)) {
    try {
      eraseDraftPicture(id);
    } catch {
      return false;
    }
  }
  const done = drafts.finishDiscard(ctx(), id);
  if (done) bus.emit('drafts');
  if (done) tellDraftEnded(id);
  return done;
}

/**
 * Removes the row only. Audio files are deleted by a confirmed Let it go
 * (Review, and Discard in Listen), by the launch sweep finishing one, and by
 * erasing a deleted book (eraseBook) or everything (eraseEverythingLocal),
 * never here. A held draft's server row goes with it (held.discard).
 */
export function deleteDraft(id: string): void {
  try {
    eraseDraftPicture(id); // its picture first, file then row (ADR 0028 D5)
  } catch {
    // A picture file that will not go never blocks the draft going: the launch photo sweep removes a gone draft's picture
    // (the row's owner is gone), so nothing here may throw uncaught into the screen that let the draft go.
  }
  const c = ctx();
  let held = false;
  c.db.transaction(() => {
    held = drafts.isHeld(c, id);
    // Before the row goes: the discard reads the server version the draft holds.
    if (held) {
      enqueueHeldDiscard(c.db, id, enqueueContext(c));
      dropHeldConflictCopies(c.db, id);
    }
    drafts.remove(c, id);
  });
  bus.emit('drafts');
  if (held) signalOutbox();
  tellDraftEnded(id); // after the commit: a transaction that threw never reaches here, so the file stays with its draft
}

// -- Draft ends and device-only copies of a draft (BL-2377) --
const draftEndedHooks = new Set<(draftId: string) => void>();
/**
 * Device files kept per draft (the rescue file) go when the draft ends on this phone: Keep, Let it go and deleteDraft
 * call this after their transaction commits and before they report success. Never throws into the caller: a file
 * that will not go is dropped by the launch apply's own rules.
 */
export function onDraftEnded(hook: (draftId: string) => void): () => void {
  draftEndedHooks.add(hook);
  return () => void draftEndedHooks.delete(hook);
}
function tellDraftEnded(draftId: string): void {
  for (const hook of draftEndedHooks) {
    try {
      hook(draftId);
    } catch {
      // a device-file cleanup must never turn a Keep, Let it go or delete that happened into a failure
    }
  }
}

/** What one draft holds of the fields Write and Review write, and its sync marks. Null when no row has that id. */
export interface DraftSurfaceFields {
  childId: string;
  state: string;
  held: boolean;
  typedText: string | null;
  /** The typed words as the server last confirmed them (v8); null when never held or never sent. */
  heldTyped: string | null;
  /** The server version of its held row (v8); null when not on the server. */
  heldV: string | null;
  review: { text: string | null; putBack: string | null; view: string | null; base: string | null };
}
export function draftSurfaceFields(id: string): DraftSurfaceFields | null {
  const r = ctx().db.get<{
    child_id: string; state: string; held_kind: string | null; typed_text: string | null; held_typed: string | null; held_v: string | null;
    review_text: string | null; review_put_back: string | null; review_view: string | null; review_base: string | null;
  }>(
    'SELECT child_id, state, held_kind, typed_text, held_typed, held_v, review_text, review_put_back, review_view, review_base FROM drafts WHERE id = ?',
    id,
  );
  if (!r) return null;
  return {
    childId: r.child_id,
    state: r.state,
    held: r.held_kind !== null,
    typedText: r.typed_text,
    heldTyped: r.held_typed,
    heldV: r.held_v,
    review: { text: r.review_text, putBack: r.review_put_back, view: r.review_view, base: r.review_base },
  };
}

/** The letter with this id, deleted ones included: its words, and whether it waits for an erase from elsewhere. */
export function letterAtId(id: string): { finalText: string; erased: boolean; serverVersion: string | null } | null {
  const r = ctx().db.get<{ final_text: string | null; sync_state: string | null; server_version: string | null }>(
    'SELECT final_text, sync_state, server_version FROM entries WHERE id = ?',
    id,
  );
  return r ? { finalText: r.final_text ?? '', erased: r.sync_state === 'erased', serverVersion: r.server_version } : null;
}

/** Whether a new draft may be made in this book: it is on this phone and neither deleted nor being erased. */
export function bookTakesNewDrafts(childId: string): boolean {
  const c = ctx();
  if (!c.db.get<{ n: number }>('SELECT 1 AS n FROM children WHERE id = ?', childId)) return false;
  return !wipe.isDeleted(c, childId) && !wipe.erasingIds(c).includes(childId);
}

/**
 * Keeps typed words as a held conflict copy of the draft or letter with this id (as the upload's answer and a pull's
 * adoption keep this phone's words, sync/outbox.ts settleHeldAnswer, sync/merge.ts adoptHeldDraft), unless they are
 * empty, equal `current` (the words there now) or are already a copy. One transaction. True when a copy was made.
 */
export function keepTypedWordsAsCopy(id: string, words: string, current: string, opId: string, serverV: string | null): boolean {
  const c = ctx();
  let made = false;
  c.db.transaction(() => {
    if (words.trim() === '' || words === current) return;
    if (listConflictCopies(c.db, id).some((x) => x.words.final_text === words)) return;
    addHeldConflictCopy(c.db, opId, id, words, serverV, c.now());
    made = true;
  });
  if (made) bus.emit('entries', 'drafts');
  return made;
}

// ── Launch sweep support (capture/sweep.ts) ──────────────────────────────
/** Every row that points at audio, tombstoned letters included. */
export function audioRows(): { drafts: SweepDraft[]; entries: SweepEntry[] } {
  const c = ctx();
  return { drafts: drafts.audioRows(c), entries: entries.audioRows(c) };
}

/** Takes the sweep kept but could not finish (empty, or would not play). Settings > Recordings lists them. */
export function countUnrecoverableTakes(): number {
  return drafts.countUnrecoverable(ctx());
}

/** The app container moved (iOS update): point the row at the same file's current path. */
export function rebaseAudioUri(table: 'drafts' | 'entries', id: string, uri: string): void {
  if (table === 'drafts') drafts.rebaseAudioUri(ctx(), id, uri);
  else entries.rebaseAudioUri(ctx(), id, uri);
}

/** Recordings on this phone with no letter (Settings > Recordings). Never deleted automatically. */
export function listOrphanAudio(): OrphanAudio[] {
  return orphans.list(ctx());
}

export function reportOrphanAudio(fileName: string, bytes: number | null): void {
  orphans.report(ctx(), fileName, bytes);
  bus.emit('orphan_audio');
}

/** A stray recording becomes a draft on a book (it shows on Tonight), in one transaction with its report row. */
export function reattachOrphanAudio(
  fileName: string,
  input: { childId: string; audioUri: string; createdAt: string; sha256: string | null; bytes: number | null; state: DraftState },
): Draft {
  const d = orphans.reattach(ctx(), fileName, input);
  bus.emit('drafts', 'orphan_audio');
  return d;
}
