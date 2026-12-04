/**
 * The one SQL test for "this book is in Recently deleted on this phone" (D-085, BL-2261). A deleted book is marked by a
 * row in `settings` keyed `book.deletedAt.<child id>` (db/repos/wipe.ts writes and removes it), not by a column, so
 * every query that must leave such a book out asks `settings` the same way. Before BL-2261 that question was written
 * out by hand in wipe.ts, sync/ownership.ts, backup/local-store.ts, sync/outbox.ts and find/sources.ts; a copy that
 * drifts (another prefix, a dropped `NOT`) sends a deleted book to the server or backs it up, or hides a live one.
 * test/book-not-deleted-helper.test.ts fails if one of those paths stops using these builders.
 *
 * This module imports nothing, so any module can use it without an import cycle (find/sources.ts is imported by
 * find/lifecycle.ts, which wipe.ts imports).
 */

/** Settings key prefix of a book in Recently deleted: `book.deletedAt.<child id>`, the value is when it was deleted. */
export const BOOK_DELETED_PREFIX = 'book.deletedAt.';

/**
 * The SQL a caller may pass as the book id, a closed list (BL-2261 review): the builders write it into the SQL text, so a
 * `string` would let a later caller pass a book id read from data and open an injection. Each member is a `?` (the id is
 * bound as a parameter: wipe.ts isDeleted, outbox.ts bookTakesUploads) or a column qualified by its own table or alias
 * (wipe.ts, ownership.ts, local-store.ts, find/sources.ts). There is no `NULL`: it would make "not deleted" true for
 * every row and so turn the check off. A new caller adds its column here; merge.ts's copy, when it moves onto the
 * helper, passes `children.id`. The subquery names `settings` as `s`, so no member may be a column of an outer `s`.
 * A cast gets round a type, so test/book-not-deleted-helper.test.ts also requires every call under apps/mobile/src to
 * pass one of these as a plain single-quoted literal.
 */
export type BookIdSql = '?' | 'c.id' | 'children.id' | 'entries.child_id' | 'drafts.child_id';

/**
 * SQL that is true when the book whose id is the SQL expression `bookIdSql` (one of `BookIdSql`) is in Recently
 * deleted. A NULL book id is never deleted, so a row with no book is not left out by `bookNotDeletedSql`.
 */
export function bookDeletedSql(bookIdSql: BookIdSql): string {
  return `EXISTS (SELECT 1 FROM settings s WHERE s.key = '${BOOK_DELETED_PREFIX}' || ${bookIdSql})`;
}

/** SQL that is true when that book is not in Recently deleted (a NULL book id passes). The negation of `bookDeletedSql`. */
export function bookNotDeletedSql(bookIdSql: BookIdSql): string {
  return `NOT ${bookDeletedSql(bookIdSql)}`;
}
