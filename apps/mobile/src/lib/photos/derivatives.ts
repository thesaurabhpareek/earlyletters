/**
 * The smaller copies of a stored picture (NS-37): how big each one is, and writing them after the stored copy and its
 * row exist. Pure except for the ports it is given. With no resizer (every build today) it writes nothing.
 */
import { carriesMetadata, stripJpeg } from './strip';
import { DERIVATIVE_LONG_EDGES, derivativePath, type PhotoDeps, type StoredPhoto } from './types';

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

/** The long side exactly as asked; the short side within a pixel, since ImageIO rounds it its own way. */
function fits(s: { width: number | null; height: number | null }, size: { width: number; height: number }): boolean {
  const wide = size.width >= size.height;
  const [long, short] = wide ? [s.width, s.height] : [s.height, s.width];
  return long === Math.max(size.width, size.height) && !!short && Math.abs(short - Math.min(size.width, size.height)) <= 1;
}

/**
 * Writes the list copy and the page copy of a picture just stored. Never throws and never changes the stored copy or its
 * row: a copy that fails is left unmade (regenerating it is slice 2, NS-37-R3), and a copy is kept only when it is an
 * upright JPEG of the asked size (`fits`) with no metadata segment (NS-37-R4) and its backup exclusion reads back true.
 * The copy exists for an instant before the exclusion is set; it holds no more than the stored copy, which is backed up.
 */
export async function makeDerivatives(deps: Pick<PhotoDeps, 'files' | 'resizer'>, photo: StoredPhoto): Promise<void> {
  const { files, resizer } = deps;
  if (!resizer || !files.excludeFromBackup || !photo.width || !photo.height) return;
  for (const edge of DERIVATIVE_LONG_EDGES) {
    const size = derivativeSize(photo.width, photo.height, edge);
    if (!size) return;
    const path = derivativePath(photo, edge);
    try {
      const made = await resizer.resize(photo, size);
      if (!made) continue;
      const s = stripJpeg(made);
      if (!s.ok || s.orientation !== 1 || !fits(s, size) || carriesMetadata(s.bytes)) continue;
      await files.write(path, s.bytes);
      if (!(await files.excludeFromBackup(path))) await files.remove(path);
    } catch {
      // A copy that half-wrote goes. One that will not go now stays with its row until the picture goes (NS-37-R5).
      await files.remove(path).catch(() => {});
    }
  }
}
