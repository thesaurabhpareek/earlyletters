/**
 * Letters (entries). The write rules live here, next to the SQL that
 * enforces them, and are tested against a real SQLite engine
 * (test/store.entries.test.ts):
 *
 * - raw_transcript, captured_at, kind, capture mode, prompt, author and the
 *   audio columns are written once, on insert, and never by an upsert
 *   (DATA-REQ-040). The audio path changes only through `rebaseAudioUri`,
 *   which repairs a stale container path and never changes the file.
 * - child_id can move only while the row has never synced, and only when
 *   the caller names a child (an upsert without a child keeps the stored one).
 * - A tombstoned row refuses edits (PMOB-02): upsert throws
 *   EntryTombstonedError, the other writers return false. The only ways out
 *   of a tombstone are `undelete` (local Undo) and, later, a restore intent
 *   (WS-09). Reads of the audio path for the launch sweep still see them.
 * - Words of a waiting voice-only letter are set once. Words that arrived
 *   later, from the machine or typed on the letter page, wait for the author's
 *   review (transcript_status 'unreviewed', M17): the letter shows them, and it
 *   counts toward the free letters only when the author keeps them from Review
 *   (`keepReviewedWords`).
 * - "Change words" on a saved letter (BL-413) changes final_text only. The
 *   words as kept go to `author_base` once, so each change is an author edit
 *   that can be put back on its own; raw_transcript and machine_edits stay.
 *
 * No defaults are read here: the caller passes the child and signature it
 * resolved (store.ts does that), so a repository never falls back to the
 * active child on its own.
 */
import { applyAuthorEdits, diffAuthorEdits, type AuthorEdit, type Edit, type EditLevel } from '@scribe/core';
import { bookNotDeletedSql } from './book-deleted';
import { changes, type RepoContext } from './context';
import { reindexLetter } from '../../find/lifecycle';
import type { EntrySyncState } from '../../sync/types';
import type { BaseDirection, CaptureMode, Entry, EntryKind, OccurredPrecision } from './types';

interface EntryRow {
  id: string;
  kind: EntryKind;
  occurred_on: string;
  captured_at: string;
  capture_mode: CaptureMode;
  edit_level: EditLevel;
  prompt_key: string | null;
  engine_version: number;
  raw_transcript: string;
  machine_edits: string;
  final_text: string;
  in_book: number;
  sounds_like_me: number | null;
  child_id: string | null;
  author_id: string | null;
  author_signs_as: string | null;
  audio_uri: string | null;
  audio_duration_ms: number | null;
  audio_sha256: string | null;
  audio_bytes: number | null;
  transcript_status: string | null;
  sync_state: string | null;
  approval: string | null;
  occurred_precision: string;
  language: string | null;
  base_direction: string;
}

const COLS = `id, kind, occurred_on, captured_at, capture_mode, edit_level, prompt_key, engine_version, raw_transcript,
  machine_edits, final_text, in_book, sounds_like_me, child_id, author_id, author_signs_as, audio_uri, audio_duration_ms,
  audio_sha256, audio_bytes, transcript_status, sync_state, approval, occurred_precision, language, base_direction`;

/** transcript_status of a voice-only letter whose words the machine wrote later and the author has not kept yet (M17). */
export const WORDS_UNREVIEWED = 'unreviewed';

/** The row exists but is tombstoned; edits are refused until it is restored. Code only, no row content. */
export class EntryTombstonedError extends Error {
  constructor() {
    super('entry_tombstoned');
  }
}

function parseEdits(json: string): Edit[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as Edit[]) : [];
  } catch {
    return []; // a damaged edit list must never hide the letter itself
  }
}

const fromRow = (r: EntryRow): Entry => ({
  id: r.id,
  kind: r.kind,
  occurredOn: r.occurred_on,
  capturedAt: r.captured_at,
  captureMode: r.capture_mode,
  editLevel: r.edit_level,
  promptKey: r.prompt_key,
  engineVersion: r.engine_version,
  rawTranscript: r.raw_transcript,
  machineEdits: parseEdits(r.machine_edits),
  finalText: r.final_text,
  inBook: r.in_book === 1,
  soundsLikeMe: r.sounds_like_me === null ? null : r.sounds_like_me === 1,
  childId: r.child_id ?? undefined,
  authorId: r.author_id ?? undefined,
  authorSignsAs: r.author_signs_as ?? undefined,
  audioUri: r.audio_uri,
  audioDurationMs: r.audio_duration_ms,
  audioSha256: r.audio_sha256,
  audioBytes: r.audio_bytes,
  transcriptStatus: r.transcript_status === 'waiting' ? 'waiting' : null,
  syncState: (r.sync_state ?? 'local') as EntrySyncState,
  approval: r.approval,
  occurredPrecision: (r.occurred_precision === 'month' ? 'month' : 'day') as OccurredPrecision,
  language: r.language,
  baseDirection: (r.base_direction === 'rtl' ? 'rtl' : 'ltr') as BaseDirection,
  wordsUnreviewed: r.transcript_status === WORDS_UNREVIEWED,
});

/** Values the caller resolved for a first insert. Ignored when the row already exists. */
export interface InsertDefaults {
  childId: string | null;
  authorSignsAs: string | null;
}

export function isTombstoned({ db }: RepoContext, id: string): boolean {
  return db.get<{ t: number }>('SELECT 1 AS t FROM entries WHERE id = ? AND deleted_at IS NOT NULL', id) !== null;
}

/**
 * The one INSERT for entries; runs alone or inside the caller's transaction.
 * On conflict it updates only the editable columns (final text, edits, edit
 * level, book membership, "sounds like me") and child_id while unsynced.
 * Throws EntryTombstonedError when the row is tombstoned.
 */
export function upsert(ctx: RepoContext, e: Entry, defaults: InsertDefaults): void {
  const childForInsert = e.childId ?? defaults.childId;
  const childForUpdate = e.childId ?? null;
  const signsAs = e.authorSignsAs ?? defaults.authorSignsAs;
  ctx.db.run(
    `INSERT INTO entries (id, kind, occurred_on, captured_at, capture_mode, edit_level, prompt_key,
       engine_version, raw_transcript, machine_edits, final_text, in_book, sounds_like_me, updated_at,
       child_id, author_id, author_signs_as, audio_uri, audio_duration_ms, audio_sha256, audio_bytes, transcript_status,
       occurred_precision, language, base_direction)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       ${KEEP_BASE_IF_SAME_INCOMING}, final_text = excluded.final_text, machine_edits = excluded.machine_edits,
       edit_level = excluded.edit_level, in_book = excluded.in_book,
       sounds_like_me = excluded.sounds_like_me,
       child_id = CASE WHEN entries.synced_at IS NULL AND ? IS NOT NULL THEN ? ELSE entries.child_id END,
       updated_at = excluded.updated_at
     WHERE entries.deleted_at IS NULL`,
    e.id, e.kind, e.occurredOn, e.capturedAt, e.captureMode, e.editLevel, e.promptKey,
    e.engineVersion, e.rawTranscript, JSON.stringify(e.machineEdits), e.finalText,
    e.inBook ? 1 : 0, e.soundsLikeMe === null ? null : e.soundsLikeMe ? 1 : 0, ctx.now(),
    childForInsert, e.authorId ?? null, signsAs, e.audioUri ?? null, e.audioDurationMs ?? null,
    e.audioSha256 ?? null, e.audioBytes ?? null, e.transcriptStatus ?? null,
    e.occurredPrecision === 'month' ? 'month' : 'day', e.language ?? null, e.baseDirection === 'rtl' ? 'rtl' : 'ltr',
    childForUpdate, childForUpdate,
  );
  if (changes(ctx.db) === 0) throw new EntryTombstonedError();
  reindexLetter(ctx.db, e.id);
}

/**
 * Whether the last statement changed this letter's row; when it did, the Find index follows in the same transaction
 * (find/lifecycle.ts reindexLetter: a no-op until the index exists).
 */
function moved(ctx: RepoContext, id: string): boolean {
  const done = changes(ctx.db) === 1;
  if (done) reindexLetter(ctx.db, id);
  return done;
}

/** A live entry, or null (missing or tombstoned). */
export function get({ db }: RepoContext, id: string): Entry | null {
  const r = db.get<EntryRow>(`SELECT ${COLS} FROM entries WHERE id = ? AND deleted_at IS NULL`, id);
  return r ? fromRow(r) : null;
}

/** Live entries for one book, newest first. */
export function listForChild({ db }: RepoContext, childId: string): Entry[] {
  return db
    .all<EntryRow>(
      `SELECT ${COLS} FROM entries WHERE deleted_at IS NULL AND child_id = ? ORDER BY occurred_on DESC, captured_at DESC, id DESC`,
      childId,
    )
    .map(fromRow);
}

/**
 * The columns a screen that only shows letters needs: everything except the edit list (BL-434). `machine_edits` can be
 * the largest column of a row and only Review and export read it, so Tonight and the Book leave it in the file.
 */
const SHOWN_COLS = COLS.replace('machine_edits,', "'[]' AS machine_edits,");

/** Live letters of one book, newest first, without their edit lists (BL-434: the Book renders words, never edits). */
export function listForBook({ db }: RepoContext, childId: string): Entry[] {
  return db
    .all<EntryRow>(
      `SELECT ${SHOWN_COLS} FROM entries WHERE deleted_at IS NULL AND child_id = ? ORDER BY occurred_on DESC, captured_at DESC, id DESC`,
      childId,
    )
    .map(fromRow);
}

/** Which of one book's days a Book read covers (BL-2225): `from` and `before` are YYYY-MM-DD, `limit` caps the rows. */
export interface BookRange {
  /** Only days on or after this one. */
  from?: string | null;
  /** Only days before this one: the keyset of the next chapter of rows, never an OFFSET. */
  before?: string | null;
  limit?: number | null;
}

/**
 * Live letters of one book in a range of days, newest first, without their edit lists (BL-2225: the Book reads one
 * chapter of rows at a time). Same order as `listForBook`. The keyset is `occurred_on` alone, so each bound is a range
 * on `entries_child (child_id, occurred_on)` and a `LIMIT` stops the walk early; the caller keeps whole days.
 */
export function listBookRange({ db }: RepoContext, childId: string, range: BookRange = {}): Entry[] {
  const where = ['deleted_at IS NULL', 'child_id = ?'];
  const params: (string | number)[] = [childId];
  if (range.from) {
    where.push('occurred_on >= ?');
    params.push(range.from);
  }
  if (range.before) {
    where.push('occurred_on < ?');
    params.push(range.before);
  }
  if (range.limit != null) params.push(range.limit);
  return db
    .all<EntryRow>(
      `SELECT ${SHOWN_COLS} FROM entries WHERE ${where.join(' AND ')} ORDER BY occurred_on DESC, captured_at DESC, id DESC${range.limit != null ? ' LIMIT ?' : ''}`,
      ...params,
    )
    .map(fromRow);
}

/** What the Book needs to know of the letters it has not read yet (BL-2225): one row, no words. */
export interface BookOutline {
  /** The oldest and newest day with a letter or note (quiet-day marks are not letters); null in a book of marks only. */
  firstLetterOn: string | null;
  lastLetterOn: string | null;
  /** Whether Read together has anything to read: kept in the book, has words, not a mark (as `readableInBook`). */
  readable: boolean;
}

/** The Book's outline in one aggregate over the book's rows: no row is parsed and one row comes back (BL-2225). */
export function bookOutline({ db }: RepoContext, childId: string): BookOutline {
  const r = db.get<{ first: string | null; last: string | null; readable: number | null }>(
    `SELECT min(CASE WHEN kind <> 'not_much' THEN occurred_on END) AS first,
            max(CASE WHEN kind <> 'not_much' THEN occurred_on END) AS last,
            max(in_book = 1 AND kind <> 'not_much' AND transcript_status IS NOT 'waiting') AS readable
     FROM entries WHERE deleted_at IS NULL AND child_id = ?`,
    childId,
  );
  return { firstLetterOn: r?.first ?? null, lastLetterOn: r?.last ?? null, readable: r?.readable === 1 };
}

/**
 * The newest row in the store now, as SQLite's rowid (BL-2225). A row inserted later (synced in or kept) gets a larger
 * one: the table has no AUTOINCREMENT, so a new rowid is the largest held plus one, and an update keeps its rowid.
 * One row back, read off the end of the rowid tree. Its gaps, each only ever a missed wash and never an extra one: if
 * the newest row is purged before a new one comes in, the new one may take a row number already marked; and a VACUUM
 * after a mark was kept (store.ts runs one at an open that has never run it, and after Erase everything, which takes
 * the kept marks with every setting) may renumber rows down past it.
 */
export function rowMark({ db }: RepoContext): number {
  return db.get<{ m: number | null }>('SELECT max(rowid) AS m FROM entries')?.m ?? 0;
}

/** One of a book's live rows that came into the store after a mark: its id, row number and day, never its words. */
export interface RowArrival {
  id: string;
  row: number;
  day: string;
}

/**
 * One book's live rows that came into the store after `mark` (rowMark), BL-2225. A range on the rowid, so only the
 * rows added since are visited: `+child_id` keeps SQLite off the child indexes, which would walk the whole book.
 */
export function arrivalsSince({ db }: RepoContext, childId: string, mark: number): RowArrival[] {
  return db.all<RowArrival>('SELECT id, rowid AS row, occurred_on AS day FROM entries WHERE rowid > ? AND +child_id = ? AND deleted_at IS NULL', mark, childId);
}

/** How many live letters a book holds (quiet-day marks are not letters), counted in SQL and never loaded (BL-434). */
export function countLetters({ db }: RepoContext, childId: string): number {
  return (
    db.get<{ n: number }>("SELECT count(*) AS n FROM entries WHERE deleted_at IS NULL AND child_id = ? AND kind <> 'not_much'", childId)?.n ?? 0
  );
}

/**
 * How many people wrote the live letters of one book, counted in SQL (BL-421: a card names its writer only when there
 * is more than one). A writer is an `author_id`; a row with none is this phone's user's (the ledger's rule, as in
 * `newestMadeLetter`), so it counts as the owner, and letters from before the first sign-in never make a second
 * writer of the same person. Never `author_signs_as`: a renamed signature is the same person. Quiet-day marks are not
 * letters, so a mark alone never makes a book shared.
 */
export function countWriters({ db }: RepoContext, childId: string, owner: string | null): number {
  return (
    db.get<{ n: number }>(
      `SELECT count(DISTINCT CASE WHEN author_id IS NULL OR author_id = ? THEN '' ELSE author_id END) AS n
       FROM entries WHERE deleted_at IS NULL AND child_id = ? AND kind <> 'not_much'`,
      owner ?? '',
      childId,
    )?.n ?? 0
  );
}

/** What a reminder may know of the newest made letter: a date and two enums. */
export interface MadeLetter {
  capturedAt: string;
  captureMode: CaptureMode;
  kind: EntryKind;
}

/**
 * The newest letter made by this phone's user across the given visible books, in one query (NS-48-R27): by
 * `captured_at`, own author (the ledger's rule: with no account yet only rows with no author), quiet-day marks are not
 * letters. Returns only the date and the two enums a reminder may know, never words.
 */
export function newestMadeLetter(
  { db }: RepoContext,
  childIds: readonly string[],
  owner: string | null,
): MadeLetter | null {
  if (childIds.length === 0) return null;
  const r = db.get<{ captured_at: string; capture_mode: CaptureMode; kind: EntryKind }>(
    `SELECT captured_at, capture_mode, kind FROM entries
     WHERE deleted_at IS NULL AND kind <> 'not_much' AND child_id IN (${childIds.map(() => '?').join(',')})
       AND (author_id IS NULL OR author_id = ?)
     ORDER BY captured_at DESC, id DESC LIMIT 1`,
    ...childIds,
    owner ?? '',
  );
  return r ? { capturedAt: r.captured_at, captureMode: r.capture_mode, kind: r.kind } : null;
}

/** The prompt keys of the newest `limit` letters that came from a prompt, newest first (BL-434: Tonight's draw). */
export function recentPromptKeys({ db }: RepoContext, childId: string, limit: number): string[] {
  return db
    .all<{ prompt_key: string }>(
      `SELECT prompt_key FROM entries WHERE deleted_at IS NULL AND child_id = ? AND prompt_key IS NOT NULL
       ORDER BY occurred_on DESC, captured_at DESC, id DESC LIMIT ?`,
      childId,
      limit,
    )
    .map((r) => r.prompt_key);
}

/** The newest `occurred_on` of a book's live entries, or null for an empty book (BL-434: Tonight's days-since). */
export function latestOccurredOn({ db }: RepoContext, childId: string): string | null {
  return db.get<{ d: string | null }>('SELECT max(occurred_on) AS d FROM entries WHERE deleted_at IS NULL AND child_id = ?', childId)?.d ?? null;
}

/** Live letters dated from `from` to `to` (both included, YYYY-MM-DD), newest first, without edit lists (BL-434: "A month ago"). */
export function listOccurredBetween({ db }: RepoContext, childId: string, from: string, to: string): Entry[] {
  return db
    .all<EntryRow>(
      `SELECT ${SHOWN_COLS} FROM entries WHERE deleted_at IS NULL AND child_id = ? AND occurred_on >= ? AND occurred_on <= ?
       ORDER BY occurred_on DESC, captured_at DESC, id DESC`,
      childId,
      from,
      to,
    )
    .map(fromRow);
}

/**
 * Tombstoned letters of one book (Recently deleted), newest first. Export reads these while an account-deletion
 * request is open (DATA-REQ-053, BL-446). Letters erased for good on the server are not on the phone to read.
 */
export function listDeletedForChild({ db }: RepoContext, childId: string): Entry[] {
  return db
    .all<EntryRow>(
      `SELECT ${COLS} FROM entries WHERE deleted_at IS NOT NULL AND sync_state <> 'erased' AND child_id = ? ORDER BY occurred_on DESC, captured_at DESC, id DESC`,
      childId,
    )
    .map(fromRow);
}

/** Spoken letters still waiting for their words, oldest first. */
export function listWaiting({ db }: RepoContext, childId: string): Entry[] {
  return db
    .all<EntryRow>(
      `SELECT ${COLS} FROM entries WHERE child_id = ? AND deleted_at IS NULL AND transcript_status = 'waiting'
       ORDER BY captured_at ASC, id ASC`,
      childId,
    )
    .map(fromRow);
}

/** Add to book / make private. Never touches text. False when missing or tombstoned. */
export function setInBook(ctx: RepoContext, id: string, inBook: boolean): boolean {
  // A quiet-day mark is never in the book (D-084), whatever a screen asks for.
  ctx.db.run("UPDATE entries SET in_book = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL AND kind <> 'not_much'", inBook ? 1 : 0, ctx.now(), id);
  return moved(ctx, id);
}

/**
 * Change the date (F09-REQ-004, F04-REQ-015): the day the moment happened and whether the author named a day or only a
 * month. Only `occurred_on` and `occurred_precision` change; the words, raw_transcript, captured_at, the book and the
 * author never do. Refused (false) for a missing or tombstoned row, a quiet-day mark (one per day, D-084, and no page
 * of its own), a malformed date, and a letter another author wrote (`owner` is this phone's account, or null before
 * the first sign-in; then only a row with no author is this phone's user's, the ledger's rule).
 */
export function setOccurred(ctx: RepoContext, id: string, occurredOn: string, precision: OccurredPrecision, owner: string | null): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn)) return false;
  ctx.db.run(
    `UPDATE entries SET occurred_on = ?, occurred_precision = ?, updated_at = ?
     WHERE id = ? AND deleted_at IS NULL AND kind <> 'not_much' AND (author_id IS NULL OR author_id = ?)`,
    // As ledger.ts: with no account yet, only rows with no author are this phone's user's.
    occurredOn, precision === 'month' ? 'month' : 'day', ctx.now(), id, owner ?? '',
  );
  return changes(ctx.db) === 1;
}

/**
 * Sets the words of a voice-only letter, once: only while it is waiting,
 * its raw is still '' and it is not tombstoned. The first transcript becomes
 * the immutable raw (TDD 03 FM-9). False when it already had words.
 */
export function setWordsOnce(
  ctx: RepoContext,
  id: string,
  w: { rawTranscript: string; machineEdits: Edit[]; finalText: string; editLevel: EditLevel; engineVersion: number },
): boolean {
  // The words exist now, but the author has not kept them from Review yet (M17, F14-REQ-037).
  ctx.db.run(
    `UPDATE entries SET raw_transcript = ?, machine_edits = ?, final_text = ?, edit_level = ?, engine_version = ?,
       transcript_status = '${WORDS_UNREVIEWED}', updated_at = ?
     WHERE id = ? AND transcript_status = 'waiting' AND raw_transcript = '' AND deleted_at IS NULL`,
    w.rawTranscript, JSON.stringify(w.machineEdits), w.finalText, w.editLevel, w.engineVersion, ctx.now(), id,
  );
  return moved(ctx, id);
}

/**
 * The author kept words the machine wrote later, with them on screen (M17: the
 * counting moment). Clears the review mark only; the words are not touched here.
 * False when the letter has no words waiting for review.
 */
export function markWordsReviewed(ctx: RepoContext, id: string): boolean {
  ctx.db.run(
    `UPDATE entries SET transcript_status = NULL, updated_at = ? WHERE id = ? AND transcript_status = '${WORDS_UNREVIEWED}' AND deleted_at IS NULL`,
    ctx.now(), id,
  );
  return moved(ctx, id); // kept now, so findable now (NS-02-R33)
}

/** Letters whose machine-written words wait for the author's review, oldest first (S11's Review step reads this). */
export function listWordsToReview({ db }: RepoContext, childId: string): Entry[] {
  return db
    .all<EntryRow>(
      `SELECT ${COLS} FROM entries WHERE child_id = ? AND deleted_at IS NULL AND transcript_status = '${WORDS_UNREVIEWED}'
       ORDER BY captured_at ASC, id ASC`,
      childId,
    )
    .map(fromRow);
}

/**
 * The author chose this phone's words over the other phone's after a word
 * conflict (F16 6.2 E step 4). Only the words group; raw_transcript and every
 * written-once column stay. False for a missing or tombstoned letter.
 */
export function replaceWords(
  ctx: RepoContext,
  id: string,
  w: { final_text: string; machine_edits: unknown[]; edit_level: string },
): boolean {
  ctx.db.run(
    `UPDATE entries SET ${KEEP_BASE_IF_SAME_WORDS}, final_text = ?, machine_edits = ?, edit_level = ?, updated_at = ?
     WHERE id = ? AND deleted_at IS NULL`,
    w.final_text, w.final_text, JSON.stringify(w.machine_edits ?? []), w.edit_level, ctx.now(), id,
  );
  return moved(ctx, id);
}

/**
 * The rows whose words the author may change on the letter page (BL-413): their own (as `setOccurred`: with no
 * account yet, only a row with no author), live, with words that have been read (not waiting, not waiting for review
 * in Review), not a quiet-day mark, and not in a book waiting in Recently deleted (BL-2351, Karma's call of 4 Dec 2026:
 * such a book takes no new words until it is put back, as sync sends nothing for it, BL-2307). One definition, so the
 * page's offer and the writes never disagree.
 */
const WORDS_CHANGEABLE = `deleted_at IS NULL AND kind <> 'not_much' AND transcript_status IS NULL AND final_text <> ''
       AND (author_id IS NULL OR author_id = ?) AND ${bookNotDeletedSql('entries.child_id')}`;

/**
 * SET clause for every writer that replaces final_text from outside the letter page (a pull, a push answer, a conflict
 * choice). SQLite reads the old row on the right of SET, so `final_text` here is the words before this write; the one
 * `?` is the incoming words. Different words drop `author_base`; the same words (a push answer echoing ours) keep it.
 */
export const KEEP_BASE_IF_SAME_WORDS = 'author_base = CASE WHEN final_text IS ? THEN author_base ELSE NULL END';

/**
 * The same rule for an INSERT ... ON CONFLICT DO UPDATE writer of final_text (`upsert`, the pull of another author's
 * row): there `entries.final_text` is the words before the write and `excluded.final_text` the incoming ones. Neither
 * writer meets a row with an author_base today; the rule makes that hold for any later caller too.
 */
export const KEEP_BASE_IF_SAME_INCOMING =
  'author_base = CASE WHEN entries.final_text IS excluded.final_text THEN entries.author_base ELSE NULL END';

/** The author's changes to a saved letter: the words as kept (`author_base`) and each change since, against them. */
export interface AuthorLayer {
  base: string;
  edits: AuthorEdit[];
}

/**
 * The author's changes on the letter page, or null when there are none. Derived, never guessed: the word diff from the
 * stored `author_base` to `final_text` (core diffAuthorEdits is exact, so applying every edit gives final_text back).
 */
export function authorLayer({ db }: RepoContext, id: string): AuthorLayer | null {
  const r = db.get<{ author_base: string | null; final_text: string }>(
    'SELECT author_base, final_text FROM entries WHERE id = ? AND deleted_at IS NULL',
    id,
  );
  if (!r || r.author_base === null) return null;
  return { base: r.author_base, edits: diffAuthorEdits(r.author_base, r.final_text) };
}

/** Whether `changeWords` would take words for this letter now (the same rows, read only). */
export function canChangeWords({ db }: RepoContext, id: string, owner: string | null): boolean {
  return db.get<{ t: number }>(`SELECT 1 AS t FROM entries WHERE id = ? AND ${WORDS_CHANGEABLE}`, id, owner ?? '') !== null;
}

/** A base the author's changes no longer differ from is let go: the letter reads as kept, with nothing to put back. */
function dropSpentBase({ db }: RepoContext, id: string): void {
  db.run('UPDATE entries SET author_base = NULL WHERE id = ? AND author_base = final_text', id);
}

/**
 * "Change words" on a saved letter (BL-413). The person's words, trimmed at the ends and nothing else, become
 * final_text; the words as kept are written to `author_base` the first time only, so every change stays a separate,
 * reversible author edit against them. raw_transcript, machine_edits and edit_level are never touched: the machine
 * adds nothing here. False for empty words, the same words, or a row `WORDS_CHANGEABLE` refuses.
 */
export function changeWords(ctx: RepoContext, id: string, text: string, owner: string | null): boolean {
  const words = text.trim();
  if (!words) return false;
  ctx.db.run(
    `UPDATE entries SET author_base = COALESCE(author_base, final_text), final_text = ?, updated_at = ?
     WHERE id = ? AND final_text <> ? AND ${WORDS_CHANGEABLE}`,
    words, ctx.now(), id, words, owner ?? '',
  );
  if (!moved(ctx, id)) return false;
  dropSpentBase(ctx, id);
  return true;
}

/**
 * Put back one of the author's changes (BL-413): the letter reads as kept at that place and every other change stays.
 * The change is named by its value, not its place in a list, so a tap on a row the store has moved past changes
 * nothing. Written only over the words it was worked out from (`final_text = ?`). False when that change is not
 * there, or the row is refused as in `changeWords`.
 */
export function putBackEdit(ctx: RepoContext, id: string, edit: AuthorEdit, owner: string | null): boolean {
  const layer = authorLayer(ctx, id);
  if (!layer) return false;
  const at = layer.edits.findIndex((e) => e.start === edit.start && e.end === edit.end && e.replacement === edit.replacement);
  if (at < 0) return false;
  const words = applyAuthorEdits(layer.base, layer.edits.filter((_, i) => i !== at));
  if (!words.trim()) return false;
  ctx.db.run(
    `UPDATE entries SET final_text = ?, updated_at = ? WHERE id = ? AND final_text = ? AND ${WORDS_CHANGEABLE}`,
    words, ctx.now(), id, applyAuthorEdits(layer.base, layer.edits), owner ?? '',
  );
  if (!moved(ctx, id)) return false;
  dropSpentBase(ctx, id);
  return true;
}

/** A quiet-day mark already exists for this book on this day (F04 11.3; D-084 keeps one per day). */
export function hasNotMuchOn({ db }: RepoContext, childId: string, isoDate: string): boolean {
  return db.get<{ t: number }>(
    "SELECT 1 AS t FROM entries WHERE child_id = ? AND kind = 'not_much' AND occurred_on = ? AND deleted_at IS NULL LIMIT 1",
    childId, isoDate,
  ) !== null;
}

/**
 * The rows `setTypedWordsOnce` may write into: one definition, so the page's offer and the write never disagree.
 * Never a letter in a book waiting in Recently deleted (BL-2351, Karma's call of 4 Dec 2026: such a book takes no
 * new words until it is put back, as sync sends nothing for it, BL-2307).
 */
const TYPED_WORDS_ALLOWED = `raw_transcript = '' AND deleted_at IS NULL AND ${bookNotDeletedSql('entries.child_id')}
       AND (transcript_status = 'waiting'
            OR (transcript_status IS NULL AND kind = 'letter' AND final_text = '' AND server_version IS NULL
                AND NOT EXISTS (SELECT 1 FROM sync_outbox o WHERE o.entity_id = entries.id AND (o.sent_at IS NOT NULL OR o.attempts > 0))))`;

/**
 * The parent typed the words for a recording that never got any (D-086 "Write the words"). A letter still
 * waiting, or a spoken letter whose transcription came back with no words (S28, P5 #222), with its raw still
 * '' and never on the server, so the first raw is still free to set (the server's raw is fixed once a letter
 * is there). The typed words are the raw, nothing is fixed, and the letter becomes mixed (a recording with
 * typed words), so it is never called spoken. The words wait for the author's review like words that arrived
 * later (transcript_status 'unreviewed', M17): they are kept here at once and never lost, and the letter counts
 * only when the author keeps them from Review (`keepReviewedWords`). False when it already has words, was
 * deleted, is on the server, or is missing.
 */
export function setTypedWordsOnce(ctx: RepoContext, id: string, text: string): boolean {
  const words = text.trim();
  if (!words) return false;
  ctx.db.run(
    `UPDATE entries SET raw_transcript = ?, machine_edits = '[]', final_text = ?, edit_level = 'verbatim', capture_mode = 'mixed',
       transcript_status = '${WORDS_UNREVIEWED}', updated_at = ?
     WHERE id = ? AND ${TYPED_WORDS_ALLOWED}`,
    words, words, ctx.now(), id,
  );
  return moved(ctx, id);
}

/**
 * Whether `setTypedWordsOnce` would take words for this letter now (the same rows, read only). A recording with no
 * words that has been sent to the server cannot: the server's raw is fixed once a letter is there, so the letter page
 * offers "Write the words" only where the write can happen (S28, P5 critics' pass S3).
 */
export function canTypeWords({ db }: RepoContext, id: string): boolean {
  return db.get<{ t: number }>(`SELECT 1 AS t FROM entries WHERE id = ? AND ${TYPED_WORDS_ALLOWED} LIMIT 1`, id) !== null;
}

/** Tombstone, never a hard delete. Keeps the first deleted_at. False when missing or already tombstoned. */
export function tombstone(ctx: RepoContext, id: string): boolean {
  const now = ctx.now();
  ctx.db.run('UPDATE entries SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', now, now, id);
  return moved(ctx, id);
}

/**
 * Local Undo of a tombstone. The server refuses `deleted_at = NULL` (SCTMB,
 * MOB-03); WS-09 turns this into a restore intent. False when not tombstoned.
 */
export function undelete(ctx: RepoContext, id: string): boolean {
  ctx.db.run('UPDATE entries SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL', ctx.now(), id);
  return moved(ctx, id);
}

/** A letter on the Recently deleted shelf: the letter plus when it was deleted (ISO). */
export type DeletedEntry = Entry & { deletedAt: string };

/** Tombstoned letters, newest deletion first. Every book; the shelf is one list. */
export function listDeleted({ db }: RepoContext): DeletedEntry[] {
  return db
    .all<EntryRow & { deleted_at: string }>(
      // 'erased': erased for good on the server; it leaves this phone right after the sync (never restorable).
      `SELECT ${COLS}, deleted_at FROM entries WHERE deleted_at IS NOT NULL AND sync_state <> 'erased' ORDER BY deleted_at DESC, id DESC`,
    )
    .map((r) => ({ ...fromRow(r), deletedAt: r.deleted_at }));
}

/** Tombstoned letters deleted at or before `cutoffIso` (same ISO format the clock writes), oldest first. */
export function expiredIds({ db }: RepoContext, cutoffIso: string): string[] {
  return db
    .all<{ id: string }>('SELECT id FROM entries WHERE deleted_at IS NOT NULL AND deleted_at <= ? ORDER BY deleted_at, id', cutoffIso)
    .map((r) => r.id);
}

/**
 * Like expiredIds, for a sync build: only letters the server does not hold (no
 * server version, no held row) with nothing queued for them, which only this phone's clock
 * can erase. The server's purge owns every other one.
 */
export function expiredLocalOnlyIds({ db }: RepoContext, cutoffIso: string): string[] {
  return db
    .all<{ id: string }>(
      `SELECT id FROM entries WHERE deleted_at IS NOT NULL AND deleted_at <= ? AND server_version IS NULL AND held_v IS NULL
         AND NOT EXISTS (SELECT 1 FROM sync_outbox o WHERE o.entity_id = entries.id) ORDER BY deleted_at, id`,
      cutoffIso,
    )
    .map((r) => r.id);
}

/**
 * Tombstoned letters in a left book that have waited out the shelf (BL-1960). A left book is no longer pulled, so the
 * server's purge never reaches its letters for this person, and `expiredLocalOnlyIds` skips them (they have a server
 * version): without this, a left book's deleted letters would wait on the shelf for ever on a sync build.
 */
export function expiredInLeftBooks({ db }: RepoContext, cutoffIso: string): string[] {
  return db
    .all<{ id: string }>(
      `SELECT e.id FROM entries e JOIN children c ON c.id = e.child_id
       WHERE e.deleted_at IS NOT NULL AND e.deleted_at <= ? AND c.server_state = 'left' ORDER BY e.deleted_at, e.id`,
      cutoffIso,
    )
    .map((r) => r.id);
}

/** The audio path of a tombstoned letter (null for typed ones). `undefined` when no such tombstone exists. */
export function deletedAudioUri({ db }: RepoContext, id: string): string | null | undefined {
  const r = db.get<{ audio_uri: string | null }>('SELECT audio_uri FROM entries WHERE id = ? AND deleted_at IS NOT NULL', id);
  return r ? r.audio_uri : undefined;
}

/**
 * Removes a tombstoned letter's row for good (the second half of an erase:
 * the audio file is already gone). Refuses a live letter. Queued uploads for
 * it go with it. False when there is no such tombstone (idempotent).
 */
export function eraseRow({ db }: RepoContext, id: string): boolean {
  db.run('DELETE FROM entries WHERE id = ? AND deleted_at IS NOT NULL', id);
  const done = changes(db) === 1;
  if (done) {
    reindexLetter(db, id); // the row is gone, so its words leave the index with it
    // Erase means every copy of its words on this phone: refused uploads and conflict copies go too.
    db.run('DELETE FROM sync_outbox WHERE entity_id = ?', id);
    db.run('DELETE FROM rejected_writes WHERE entity_id = ?', id);
  }
  return done;
}

/** Every entry that points at audio, tombstoned ones included (the sweep must never treat their files as orphans). */
export function audioRows({ db }: RepoContext): { id: string; audioUri: string; deleted: boolean }[] {
  return db
    .all<{ id: string; audio_uri: string; deleted: number }>(
      'SELECT id, audio_uri, deleted_at IS NOT NULL AS deleted FROM entries WHERE audio_uri IS NOT NULL ORDER BY id',
    )
    .map((r) => ({ id: r.id, audioUri: r.audio_uri, deleted: r.deleted === 1 }));
}

/** The app container moved (iOS update): point the row at the same file's current path. Allowed on tombstones. */
export function rebaseAudioUri({ db }: RepoContext, id: string, uri: string): void {
  db.run('UPDATE entries SET audio_uri = ? WHERE id = ? AND audio_uri IS NOT NULL', uri, id);
}
