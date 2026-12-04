/**
 * The smaller copies of a stored picture (NS-37): how big each one is, and writing them after the stored copy and its
 * row exist. Pure except for the ports it is given. With no resizer it writes nothing. The capture path never imports
 * this file (session.ts loads it after Keep), so opening Listen cannot start a copy (NS-37-R2).
 */
import { carriesMetadata, stripJpeg } from './strip';
import { DERIVATIVE_LONG_EDGES, derivativePath, type PhotoDeps, type StoredPhoto } from './types';

/** How often waiting copies look again for the end of a take (NS-37-R2). */
export const COPY_WAIT_MS = 1000;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The pixel size of a copy whose long side is at most `longEdge`: the aspect is kept and a picture is never enlarged, so
 * one already within the edge keeps its own size. Null when a side is missing, zero or not a number.
 */
export function derivativeSize(width: number, height: number, longEdge: number): { width: number; height: number } | null {
  if (![width, height, longEdge].every((n) => Number.isFinite(n) && n > 0)) return null;
  const long = Math.max(width, height);
  if (long <= longEdge) return { width, height };
  const short = Math.max(1, Math.round((Math.min(width, height) * longEdge) / long));
  return width >= height ? { width: longEdge, height: short } : { width: short, height: longEdge };
}

/**
 * The keep rule for a copy: the long side exactly as asked, the short side within a pixel (ImageIO rounds it its own way).
 * The producer and the launch sweep both call it, so the sweep never removes a copy the producer would keep.
 */
export function fits(s: { width: number | null; height: number | null }, size: { width: number; height: number }): boolean {
  const wide = size.width >= size.height;
  const [long, short] = wide ? [s.width, s.height] : [s.height, s.width];
  return long === Math.max(size.width, size.height) && !!short && Math.abs(short - Math.min(size.width, size.height)) <= 1;
}

/**
 * Writes the list copy and the page copy of a picture just stored. Never throws and never changes the stored copy or its
 * row: a copy that fails is left unmade (the Book asks again when it finds one missing, NS-37-R3), and a copy is kept only when it is an
 * upright JPEG of the asked size (`fits`) with no metadata segment (NS-37-R4) and its backup exclusion reads back true.
 * The copy exists for an instant before the exclusion is set; it holds no more than the stored copy, which is backed up.
 */
export async function makeDerivatives(deps: Pick<PhotoDeps, 'files' | 'resizer' | 'store' | 'busy'>, photo: StoredPhoto): Promise<void> {
  const { files, resizer } = deps;
  // The picture still has its row: an erase, a purge, a let-go or a replace takes it away (NS-37-R5).
  const live = () => deps.store.get(photo.entryId)?.mediaId === photo.mediaId;
  if (!resizer || !files.excludeFromBackup || !photo.width || !photo.height) return;
  for (const edge of DERIVATIVE_LONG_EDGES) {
    const size = derivativeSize(photo.width, photo.height, edge);
    if (!size) return;
    const path = derivativePath(photo, edge);
    while (deps.busy?.()) await pause(COPY_WAIT_MS); // no decode while a take is open (NS-37-R2)
    if (!live()) return;
    try {
      const made = await resizer.resize(photo, size);
      if (!made) continue;
      const s = stripJpeg(made);
      if (!s.ok || s.orientation !== 1 || !fits(s, size) || carriesMetadata(s.bytes)) continue;
      await files.write(path, s.bytes);
      if (!(await files.excludeFromBackup(path))) await files.remove(path);
      // An eraser that ran while this copy was made found no copy to remove; the copies go now, so "gone" stays true.
      if (!live()) {
        for (const e of DERIVATIVE_LONG_EDGES) await files.remove(derivativePath(photo, e));
        return;
      }
    } catch {
      // A copy that half-wrote goes. One that will not go now stays with its row until the picture goes (NS-37-R5).
      await files.remove(path).catch(() => {});
    }
  }
}

/** The copy jobs in the order they were asked for. Each job never rejects, so one that fails never stops the next. */
let jobs: Promise<void> = Promise.resolve();
/** The job of each picture whose copies are queued or being made: a second ask joins it (review A and B on #2408). */
const asked = new Map<string, Promise<void>>();

/**
 * The copies of a picture, made on a later turn so Keep never waits for them (NS-37 section 3), one picture after
 * another: a second picture's copies start only once the first's are done, so at most one resize is ever in flight and a
 * take that opens overlaps at most that one decode (NS-37-R2, CR-273 ruling 6; review A on #2407). A picture already
 * queued or being made is not queued again: Keep, the letter page and every lens card that finds a copy missing get the
 * same job, so a Book of pictures with no copies asks for each picture once (NS-37-R3). Settles when that picture's
 * job is done. Never rejects.
 */
export function makeDerivativesLater(deps: Pick<PhotoDeps, 'files' | 'resizer' | 'store' | 'busy'>, photo: StoredPhoto): Promise<void> {
  const queued = asked.get(photo.mediaId);
  if (queued) return queued;
  const job = (jobs = jobs.then(() => pause(0)).then(() => makeDerivatives(deps, photo)).catch(() => {}));
  asked.set(photo.mediaId, job);
  // Attached before the caller's own then, so a caller that finds the copy still missing when the job settles can ask anew.
  void job.then(() => asked.get(photo.mediaId) === job && asked.delete(photo.mediaId));
  return job;
}
