/// <reference types="node" />
/**
 * BL-2330 (stream 6's review Should): a member removed from a book is not told they left it.
 *
 * The server sends a book this person is no longer in as `gone` with reason `not_member`, whether they left it or were
 * removed (an undone join, F11-REQ-008, or the support path), and merge (sync/merge.ts closeBook) marks it 'left' either
 * way. Before this row, a refused Undo or Restore of a letter in such a book always said "Its book is one you left.",
 * so a removed member was told they left. Now the phone records its own leave (`family.leftHere.<book id>`, written
 * when this phone's Leave is answered 'left'); only that book keeps the left line, and any other no-longer-a-member
 * book gets its own line, which says neither left nor removed because the phone cannot tell a removal from a leave
 * made on another phone. Joining the book again clears the record.
 *
 * Real repositories and the real merge over node:sqlite; the screens' wiring is pinned in source (screens do not load
 * in Node). Fictional family "Asha" only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, leftBookCopy } from '@scribe/content';
import { restoreRefusedLine } from '../src/components/book/restore-refused.logic';
import { children, entries, wipe } from '../src/lib/db/repos';
import { applyPullPage } from '../src/lib/sync/merge';
import type { PullResponse, PulledRow } from '../src/lib/sync/types';
import { fixture } from './helpers/store-fixture';

const NOW = '2026-10-30T09:00:00.000Z';
const ME = '11111111-1111-1111-1111-111111111111';
const PAPA = '22222222-2222-2222-2222-222222222222';
const ASHA = '0199a5b0-0000-7000-8000-0000000000a1';
const MINE = '0199a5b0-0000-7000-8000-0000000000b1';

const row = (id: string): PulledRow => ({
  id, child_id: ASHA, author_id: ME, author_signs_as: 'Mama', kind: 'letter', occurred_on: '2026-10-20',
  captured_at: '2026-10-20T08:00:00.000Z', capture_mode: 'typed', edit_level: 'verbatim', prompt_key: null, engine_version: 5,
  raw_transcript: 'You laughed at the rain.', machine_edits: [], final_text: 'You laughed at the rain.',
  in_book: true, sounds_like_me: null, approval: 'approved', audio_kept_on_device: false, language: 'en',
  created_at: '2026-10-20T08:00:00.000Z', updated_at: '2026-10-20T08:00:00.000Z', deleted_at: null, own: true, v: '100',
});
const bookPage = (rows: PulledRow[]): PullResponse => ({
  reset: false, epoch: 1, epoch_started_at: NOW,
  books: [{
    id: ASHA, access: 'parent', repull: false, meta_hash: 'h1', cursor: '100:00000000-0000-0000-0000-000000000000', more: false, rows,
    meta: {
      role: 'parent', name: 'Asha', nickname: null, date_of_birth: '2026-03-01', birthday_md: '03-01', due_date: null, family_can_read: false,
      created_by_me: false, my_signs_as: 'Mama', include_in_reminders: true,
      members: [
        { profile_id: ME, role: 'parent', is_me: true, joined_at: NOW, signs_as: null },
        { profile_id: PAPA, role: 'parent', is_me: false, joined_at: NOW, signs_as: null },
      ],
    },
  }],
  gone: [],
});
const gonePage = (): PullResponse => ({
  reset: false, epoch: 1, epoch_started_at: NOW, books: [],
  gone: [{ id: ASHA, reason: 'not_member', rows: [], cursor: '200:00000000-0000-0000-0000-000000000000', more: false }],
});

/** A phone in Asha's shared book with one of its own letters, deleted (on the Recently deleted shelf). */
function phone() {
  const f = fixture();
  f.db.run("INSERT INTO settings (key, value) VALUES ('sync.ownerId', ?)", ME);
  f.db.transaction(() => applyPullPage(f.db, bookPage([row(MINE)]), NOW));
  expect(entries.tombstone(f.ctx, MINE)).toBe(true);
  return f;
}
const gone = (f: ReturnType<typeof phone>) => f.db.transaction(() => applyPullPage(f.db, gonePage(), NOW));

const LEFT_LINE = en.settings.delete.restoreRefusedToast;

describe('[BL-2330] a removed member is not told they left', () => {
  it('removed (gone, not_member, with no leave on this phone): their own line, which never says they left', () => {
    const f = phone();
    gone(f);
    expect(children.restoreRefusal(f.ctx, MINE)).toBe('notLeftHere');
    const line = restoreRefusedLine(children.restoreRefusal(f.ctx, MINE));
    expect(line).toBe(leftBookCopy.restoreRefusedNotLeftHere);
    expect(line).not.toBe(LEFT_LINE);
    expect(line).not.toMatch(/\bleft\b/i);
    f.close();
  });

  it('left on this phone (its Leave was answered, then the gone pull): the left line, as before', () => {
    const f = phone();
    children.markLeftHere(f.ctx, ASHA);
    gone(f);
    expect(children.restoreRefusal(f.ctx, MINE)).toBe('leftHere');
    expect(restoreRefusedLine(children.restoreRefusal(f.ctx, MINE))).toBe(LEFT_LINE);
    f.close();
  });

  it('joined again after a leave here, then removed: the record of the old leave is gone, so the removed line shows', () => {
    const f = phone();
    children.markLeftHere(f.ctx, ASHA);
    gone(f);
    f.db.transaction(() => applyPullPage(f.db, bookPage([]), NOW)); // the book comes back: joined again
    expect(f.db.get('SELECT 1 AS n FROM settings WHERE key = ?', children.leftHereKey(ASHA))).toBeNull();
    gone(f);
    expect(restoreRefusedLine(children.restoreRefusal(f.ctx, MINE))).toBe(leftBookCopy.restoreRefusedNotLeftHere);
    f.close();
  });

  it('a refusal outside a left book keeps the line it has today (CDesO-60 and BL-2255 change that one, not this row)', () => {
    const f = phone();
    expect(children.restoreRefusal(f.ctx, MINE)).toBe('other');
    expect(restoreRefusedLine('other')).toBe(LEFT_LINE);
    expect(children.restoreRefusal(f.ctx, 'no-such-letter')).toBe('other');
    f.close();
  });

  it("the record names the book in its key, so erasing the book takes it too (wipe.ts keysNaming), and holds no words", () => {
    expect(children.leftHereKey(ASHA)).toBe(`family.leftHere.${ASHA}`);
    const f = phone();
    children.markLeftHere(f.ctx, ASHA);
    expect(f.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', children.leftHereKey(ASHA))?.value).toBe('1');
    f.db.transaction(() => wipe.removeBook(f.ctx, ASHA));
    expect(f.db.get('SELECT 1 AS n FROM settings WHERE key = ?', children.leftHereKey(ASHA))).toBeNull();
    f.close();
  });

  it('a pull already in flight when the leave was answered keeps the record (only a rejoin of a left book clears it)', () => {
    const f = phone();
    children.markLeftHere(f.ctx, ASHA);
    f.db.transaction(() => applyPullPage(f.db, bookPage([]), NOW)); // the book is still 'synced' here, not 'left'
    expect(f.db.get('SELECT 1 AS n FROM settings WHERE key = ?', children.leftHereKey(ASHA))).not.toBeNull();
    gone(f);
    expect(children.restoreRefusal(f.ctx, MINE)).toBe('leftHere');
    f.close();
  });
});

describe('[BL-2330] the screens', () => {
  const SRC = join(__dirname, '..', 'src');
  const code = (rel: string) => readFileSync(join(SRC, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('every refused Undo or Restore picks its line by restoreRefusal, never the left line alone', () => {
    for (const f of [join('app', '(tabs)', 'book.tsx'), join('app', 'letter', '[id].tsx'), join('app', 'settings', 'recently-deleted.tsx')]) {
      const c = code(f);
      expect(c, f).not.toMatch(/restoreRefusedToast/);
      expect(c, f).toMatch(/message: restoreRefusedLine\(restoreRefusal\((gone|e)\.id\)\)/);
    }
  });

  it("this phone's Leave records the leave only when the server answered 'left'", () => {
    const c = code(join('app', 'invite', 'leave.tsx'));
    expect(c).toMatch(/if \(\(await leaveBook\(auth\.client, book\.id, choice === 'keep'\)\) === 'left'\) markBookLeftHere\(book\.id\);/);
  });
});
