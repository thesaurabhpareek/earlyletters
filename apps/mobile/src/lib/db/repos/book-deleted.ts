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
 * SQL that is true when the book whose id is the SQL expression `bookIdSql` (a column such as `c.id` or
 * `entries.child_id`, or a `?` parameter) is in Recently deleted. A NULL book id is never deleted, so a row with no
 * book is not left out by `bookNotDeletedSql`. The subquery names `settings` as `s`: pass a column qualified by its own
 * table or alias, never one of an outer `s`.
 */
export function bookDeletedSql(bookIdSql: string): string {
  return `EXISTS (SELECT 1 FROM settings s WHERE s.key = '${BOOK_DELETED_PREFIX}' || ${bookIdSql})`;
}

/** SQL that is true when that book is not in Recently deleted (a NULL book id passes). The negation of `bookDeletedSql`. */
export function bookNotDeletedSql(bookIdSql: string): string {
  return `NOT ${bookDeletedSql(bookIdSql)}`;
}
