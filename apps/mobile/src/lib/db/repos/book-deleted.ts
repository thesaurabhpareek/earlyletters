/**
 * A book in Recently deleted on this phone (BL-559, S36): the settings row `book.deletedAt.<child id>`, whose value is
 * when the person deleted it (this phone's clock). The one place that spells the key and the "book not deleted" SQL
 * (BL-2261): wipe.ts, children.ts, sync (ownership, outbox, merge), backup and Find all read it from here.
 *
 * A leaf module, imported by find/sources.ts too, so it imports nothing (wipe.ts imports find/lifecycle, which imports
 * find/sources).
 */
export const BOOK_DELETED_PREFIX = 'book.deletedAt.';

/**
 * SQL test that the book named by `col` is not in Recently deleted, for a WHERE clause: a column such as `c.id` or
 * `entries.child_id`, or `?` for a bound id. A row whose book column is NULL passes (no book, nothing deleted).
 */
export function bookNotDeletedSql(col: string): string {
  return `NOT EXISTS (SELECT 1 FROM settings s WHERE s.key = '${BOOK_DELETED_PREFIX}' || ${col})`;
}
