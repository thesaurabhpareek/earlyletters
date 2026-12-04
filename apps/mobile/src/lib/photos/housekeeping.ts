/**
 * Keeps the picture files and the entry_media rows in step (ADR 0028 D1, D5). Safe to repeat after any kill:
 * - a draft's picture whose draft became a letter (a kill between the letter and the move) is handed to the letter;
 * - the picker's temporary originals are removed (review C7, NX-39-R53);
 * - a file with no row is removed (a kill between the write and the row); a name of another shape is not ours, so it
 *   is neither removed nor counted;
 * - a row whose letter is gone (purged) loses its files first (the stored copy and its smaller copies), then the row;
 * - a row whose file is missing is removed, so the letter reads whole with no picture and no message (OQ-2), and its
 *   smaller copies then have no row and go as strays (NS-37-R5);
 * - a smaller copy (`<id>-512.jpg`, `<id>-1280.jpg`) stays while its picture's row does, if it is whole, of the size the
 *   producer keeps (`fits`) and excluded from the iPhone backup; otherwise it goes, and the Book makes it again (NS-37
 *   section 14, R3).
 * It never reads the photos switch: the data rights work with the switch off (NS-01-R19). It never touches words.
 */
import type { SqlDb } from '../db/sql';
import { DERIVATIVE_LONG_EDGES, derivativePath, isPhotoFileName, ownerIdsOf, photoFileNames, photoPath, type PhotoFiles, type PickedFiles } from './types';

export interface SweepCounts {
  orphanFiles: number;
  orphanRows: number;
  missingFileRows: number;
}

export async function sweepPhotos(db: SqlDb, files: PhotoFiles, picked: PickedFiles): Promise<SweepCounts> {
  const counts: SweepCounts = { orphanFiles: 0, orphanRows: 0, missingFileRows: 0 };
  await picked.sweep();
  db.run('UPDATE entry_media SET entry_id = draft_id, draft_id = NULL WHERE draft_id IS NOT NULL AND EXISTS (SELECT 1 FROM entries e WHERE e.id = entry_media.draft_id)');
  // Rows first, then the folder: a picture committed after the rows were read is a file with no row in this snapshot, which
  // is re-checked below before it is touched; read the other way round, its row would be seen with no file and deleted.
  const rows = db.all<{ id: string; ext: string; width: number | null; height: number | null; entry_id: string | null; draft_id: string | null; entry_exists: number; draft_exists: number }>(
    `SELECT m.id, m.ext, m.width, m.height, m.entry_id, m.draft_id,
            EXISTS (SELECT 1 FROM entries e WHERE e.id = m.entry_id) AS entry_exists,
            EXISTS (SELECT 1 FROM drafts d WHERE d.id = m.draft_id) AS draft_exists
       FROM entry_media m`,
  );
  let onDisk: string[];
  try {
    onDisk = await files.list();
  } catch {
    return counts; // an unreadable folder changes nothing this launch
  }
  const have = new Set(onDisk);
  const wanted = new Set<string>();
  for (const r of rows) {
    const name = photoPath({ mediaId: r.id, ext: 'jpg' });
    const ownerGone = r.entry_id !== null ? r.entry_exists === 0 : r.draft_exists === 0;
    const all = photoFileNames({ mediaId: r.id });
    if (ownerGone) {
      // purged letter or let-go draft: every file of the picture first (NS-37-R5), then the row
      try {
        for (const n of all) await files.remove(n);
      } catch {
        continue; // keep the row so the next launch retries
      }
      db.run('DELETE FROM entry_media WHERE id = ?', r.id);
      for (const n of all) have.delete(n);
      counts.orphanRows++;
    } else if (!have.has(name)) {
      db.run('DELETE FROM entry_media WHERE id = ?', r.id);
      counts.missingFileRows++;
    } else {
      wanted.add(name);
      // Loaded, not imported: the capture path imports this file, and must not import the copy maker (NS-37-R2).
      const { derivativeSize, fits } = await import('./derivatives');
      for (const edge of DERIVATIVE_LONG_EDGES) {
        const n = derivativePath({ mediaId: r.id }, edge);
        if (!have.has(n)) continue;
        const want = derivativeSize(r.width ?? 0, r.height ?? 0, edge);
        const sound = await files.copyIsSound?.(n, (s) => !!want && fits(s, want)).catch(() => false);
        // Ids `a` and `a-512` name one file two ways: a file that is any row's stored copy is never this row's copy to judge.
        if (sound || ownerIdsOf(n).some((id) => id !== r.id && db.get('SELECT 1 AS x FROM entry_media WHERE id = ?', id))) wanted.add(n);
        else {
          await files.remove(n).catch(() => {}); // retried at the next launch
          have.delete(n);
        }
      }
    }
  }
  for (const name of have) {
    if (wanted.has(name) || !isPhotoFileName(name)) continue;
    // A picture committed while this sweep ran has its files before its row: look again, right before the delete. A
    // name that could belong to two ids stays while either has a row.
    if (ownerIdsOf(name).some((id) => db.get('SELECT 1 AS x FROM entry_media WHERE id = ?', id))) continue;
    try {
      await files.remove(name);
      counts.orphanFiles++;
    } catch {
      // retried at the next launch
    }
  }
  return counts;
}
