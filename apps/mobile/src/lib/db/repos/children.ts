/**
 * Books (one row per child) and this person's choices for each (local schema
 * v7, F12-REQ-004). `children` holds what the book is (name, birthday, due date,
 * "Family can read"); `child_member_prefs` holds what the person on this phone
 * chose for it: the signature, reminders, hide and quiet. One account per
 * install (F16 6.2 G), so one prefs row per book. The `Child` read model joins
 * both, so screens see one object as before.
 */
import type { RepoContext } from './context';
import { reconcileSearch } from '../../find/lifecycle';
import type { Child, NewChild } from './types';
import { BOOK_NOT_DELETED_SQL } from './wipe';

interface ChildRow {
  id: string;
  name: string;
  birthday: string | null;
  due_date: string | null;
  signs_as: string | null;
  reminders_on: number | null;
  family_can_read: number;
  role: string | null;
  created_by_me: number | null;
  quiet_at: string | null;
}

const COLS = `c.id, c.name, c.birthday, c.due_date, p.signs_as, p.reminders_on, c.family_can_read, c.role, c.created_by_me, p.quiet_at`;
const FROM = 'children c LEFT JOIN child_member_prefs p ON p.child_id = c.id';

/**
 * Books this person left, or that were deleted on the server, are not listed (their own letters stay on the phone).
 * Nor is a book deleted on this phone: it waits in Recently deleted for 30 days (wipe.ts).
 */
const LISTED = `c.server_state NOT IN ('left', 'deleted') AND ${BOOK_NOT_DELETED_SQL}`;
/** Hidden for this person, or (support path, F12 6.2 D) for the whole book. */
const HIDDEN = '(p.hidden_at IS NOT NULL OR c.hidden_at IS NOT NULL)';

const fromRow = (r: ChildRow): Child => {
  const c: Child = {
    id: r.id,
    name: r.name,
    birthday: r.birthday,
    dueDate: r.due_date,
    signsAs: r.signs_as ?? '',
    remindersOn: r.reminders_on !== 0,
    familyCanRead: r.family_can_read === 1,
  };
  if (r.quiet_at) c.quiet = true;
  if (r.created_by_me !== null && r.created_by_me !== undefined) c.createdByMe = r.created_by_me === 1;
  if (r.role === 'parent' || r.role === 'contributor') c.role = r.role;
  return c;
};

/** Visible children, oldest book first. */
export function listVisible({ db }: RepoContext): Child[] {
  return db.all<ChildRow>(`SELECT ${COLS} FROM ${FROM} WHERE NOT ${HIDDEN} AND ${LISTED} ORDER BY c.created_at ASC, c.id ASC`).map(fromRow);
}

export function listHidden({ db }: RepoContext): Child[] {
  return db.all<ChildRow>(`SELECT ${COLS} FROM ${FROM} WHERE ${HIDDEN} AND ${LISTED} ORDER BY c.created_at ASC, c.id ASC`).map(fromRow);
}

/**
 * Books this person left or was removed from (server_state 'left'), which `LISTED` leaves out: the leaver's own letters
 * stay on the phone and these are the books they wait in (D-113, BL-444: listed under "Letters to {child}" with read,
 * export and delete). Merge (sync/merge.ts closeBook) has already dropped other people's letters, so only the person's own
 * remain. A book deleted on this phone waits in Recently deleted and is not here; one the server deleted ('deleted') is
 * `listClosedByServer`. Only books that still hold a live letter are listed: a left book with nothing in it has nothing to read.
 * A book the support path hid for everyone (`c.hidden_at`, F12 6.2 D) stays hidden after a leave; the person's own hide (`p.hidden_at`) does not
 * apply, because a left book has no Hidden books page to come back from.
 */
export function listLeft({ db }: RepoContext): Child[] {
  return db
    .all<ChildRow>(
      `SELECT ${COLS} FROM ${FROM} WHERE c.server_state = 'left' AND ${BOOK_NOT_DELETED_SQL} AND c.hidden_at IS NULL
       AND EXISTS (SELECT 1 FROM entries e WHERE e.child_id = c.id AND e.deleted_at IS NULL)
       ORDER BY c.created_at ASC, c.id ASC`,
    )
    .map(fromRow);
}

/**
 * BL-2330: the setting that records that this phone's own Leave took this person out of the book (written when
 * `leave_child` answers 'left'). The server's `gone` says only `not_member`, for a leave and a removal alike, so this
 * is the one way the phone tells "you left" from "you are no longer in it". The value is '1' and nothing else; the key
 * holds the book id (L3, like `book.readMark.<child id>`), so erasing the book takes it (wipe.ts keysNaming), and
 * joining the book again clears it (sync/merge.ts mergeBook).
 */
export const leftHereKey = (childId: string): string => `family.leftHere.${childId}`;

/** Records that this phone left the book (BL-2330). */
export function markLeftHere({ db }: RepoContext, childId: string): void {
  db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', leftHereKey(childId), '1');
}

/**
 * Why a refused Undo or Restore of this letter was refused, for its line (BL-2330): its book is left and this phone
 * made the leave ('leftHere'); its book is left but this phone did not see a leave, so the person may have been
 * removed ('notLeftHere'); or anything else ('other': not a left book, or no row).
 */
export type RestoreRefusal = 'leftHere' | 'notLeftHere' | 'other';
export function restoreRefusal({ db }: RepoContext, entryId: string): RestoreRefusal {
  const book = db.get<{ id: string }>(
    "SELECT c.id AS id FROM entries e JOIN children c ON c.id = e.child_id WHERE e.id = ? AND c.server_state = 'left'",
    entryId,
  );
  if (!book) return 'other';
  return db.get<{ n: number }>('SELECT 1 AS n FROM settings WHERE key = ?', leftHereKey(book.id)) != null ? 'leftHere' : 'notLeftHere';
}

/**
 * A left book that holds nothing: no letter row (live or deleted) and no draft aimed at it (BL-1960). Its `children`
 * row (name, birth date) is all that is left of it, and nothing on the phone reads it, so the delete rule removes it.
 * A draft keeps it: removing the book would drop the row but not the recording's file. So does an op still queued for
 * the book (an entry.delete or entry.erase not yet answered): the queue names the book, and the next launch's purge
 * drops the row once the queue has drained.
 */
export function leftBookIsEmpty({ db }: RepoContext, id: string): boolean {
  return (
    db.get<{ n: number }>(
      `SELECT 1 AS n FROM children c WHERE c.id = ? AND c.server_state = 'left'
       AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.child_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.child_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM sync_outbox o WHERE o.book_id = c.id)`,
      id,
    ) != null
  );
}

/** Every left book that holds nothing (see `leftBookIsEmpty`). */
export function emptyLeftBookIds({ db }: RepoContext): string[] {
  return db
    .all<{ id: string }>(
      `SELECT c.id FROM children c WHERE c.server_state = 'left'
       AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.child_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.child_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM sync_outbox o WHERE o.book_id = c.id) ORDER BY c.id`,
    )
    .map((r) => r.id);
}

/**
 * Books the server closed for good ('deleted'), which `LISTED` leaves out. A sole parent's account-deletion request
 * closes hers, and the phone keeps her letters in Recently deleted for the grace period. Export reads these while a
 * request is open (DATA-REQ-053, BL-446); nothing else lists them.
 */
export function listClosedByServer({ db }: RepoContext): Child[] {
  return db.all<ChildRow>(`SELECT ${COLS} FROM ${FROM} WHERE c.server_state = 'deleted' ORDER BY c.created_at ASC, c.id ASC`).map(fromRow);
}

export function get({ db }: RepoContext, id: string): Child | null {
  const r = db.get<ChildRow>(`SELECT ${COLS} FROM ${FROM} WHERE c.id = ?`, id);
  return r ? fromRow(r) : null;
}

/** This person's choices for a book. Null when the book has no prefs row yet. */
export function prefsOf({ db }: RepoContext, id: string): { signsAs: string; remindersOn: boolean; hidden: boolean; quiet: boolean } | null {
  return prefsRow(db, id);
}

/** The same read for code that holds only a SqlDb (sync/outbox.ts, ownership.ts). */
export function prefsRow(
  db: RepoContext['db'],
  id: string,
): { signsAs: string; remindersOn: boolean; hidden: boolean; quiet: boolean } | null {
  const r = db.get<{ signs_as: string; reminders_on: number; hidden_at: string | null; quiet_at: string | null }>(
    'SELECT signs_as, reminders_on, hidden_at, quiet_at FROM child_member_prefs WHERE child_id = ?', id);
  return r ? { signsAs: r.signs_as, remindersOn: r.reminders_on !== 0, hidden: r.hidden_at !== null, quiet: r.quiet_at !== null } : null;
}

/**
 * Writes this person's signature and reminder choice for a book, creating the prefs row if needed.
 * The same two values are mirrored into `children.signs_as` and `children.reminders_on`, which v7 keeps
 * (never reads) so that a v6 build opening this file after a rollback still lists its books with the
 * current signature (review L on #166). The mirror goes with the columns once MOB-09 ships.
 */
export function upsertPrefs(db: RepoContext['db'], id: string, p: { signsAs: string; remindersOn: boolean }, now: string): void {
  db.run(
    `INSERT INTO child_member_prefs (child_id, signs_as, reminders_on, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(child_id) DO UPDATE SET signs_as = excluded.signs_as, reminders_on = excluded.reminders_on, updated_at = excluded.updated_at`,
    id, p.signsAs, p.remindersOn ? 1 : 0, now,
  );
  db.run('UPDATE children SET signs_as = ?, reminders_on = ? WHERE id = ?', p.signsAs, p.remindersOn ? 1 : 0, id);
}

export function insert(ctx: RepoContext, id: string, input: NewChild): void {
  const now = ctx.now();
  // signs_as is written here as well: the column is NOT NULL on every file since v1, and v7 keeps it.
  ctx.db.run(
    'INSERT INTO children (id, name, birthday, due_date, signs_as, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, input.name, input.birthday, input.dueDate, input.signsAs, now, now,
  );
  upsertPrefs(ctx.db, id, { signsAs: input.signsAs, remindersOn: true }, now);
}

/** Applies `patch` over the stored row. Returns false when the child does not exist. */
export function update(ctx: RepoContext, id: string, patch: Partial<Omit<Child, 'id'>>): boolean {
  const c = get(ctx, id);
  if (!c) return false;
  const n = { ...c, ...patch };
  const now = ctx.now();
  ctx.db.run(
    'UPDATE children SET name = ?, birthday = ?, due_date = ?, family_can_read = ?, updated_at = ? WHERE id = ?',
    n.name, n.birthday, n.dueDate, n.familyCanRead ? 1 : 0, now, id,
  );
  if (n.signsAs !== c.signsAs || n.remindersOn !== c.remindersOn || prefsRow(ctx.db, id) === null) {
    upsertPrefs(ctx.db, id, { signsAs: n.signsAs, remindersOn: n.remindersOn }, now);
  }
  return true;
}

function setPrefTime(ctx: RepoContext, id: string, column: 'hidden_at' | 'quiet_at', on: boolean): void {
  const now = ctx.now();
  ctx.db.run(
    `INSERT INTO child_member_prefs (child_id, ${column}, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(child_id) DO UPDATE SET ${column} = excluded.${column}, updated_at = excluded.updated_at`,
    id, on ? now : null, now,
  );
}

/** "Hide this book" for this person (F12-REQ-005 Rev): stops prompts for this child; restorable. */
export function hide(ctx: RepoContext, id: string): void {
  setPrefTime(ctx, id, 'hidden_at', true);
  reconcileSearch(ctx.db); // a hidden book's letters are not found (NS-02 section 6; Find index lifecycle)
}

export function unhide(ctx: RepoContext, id: string): void {
  setPrefTime(ctx, id, 'hidden_at', false);
  reconcileSearch(ctx.db);
}

/** "Quiet this book" for this person (F12-REQ-011): letters untouched; no reason asked; reversible. */
export function setQuiet(ctx: RepoContext, id: string, quiet: boolean): void {
  setPrefTime(ctx, id, 'quiet_at', quiet);
}
