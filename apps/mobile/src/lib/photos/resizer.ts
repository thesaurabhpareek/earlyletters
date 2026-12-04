/**
 * The PhotoResizer port's device adapter (types.ts, NS-37): asks modules/scribe-photo's resizeStored for a smaller copy
 * of one stored picture, reads the JPEG it wrote into Caches/ScribePhoto, and removes that temporary file whatever
 * happened, as baker.ts does for the re-encode. The source is only ever the stored copy's own file, named through the
 * stored-name guard (files.ts storedPhotoFile); the native side checks it again. A missing module, a binary built
 * before resizeStored existed, a timeout or any failure is null, and derivatives.ts then keeps no copy. Native error
 * text is dropped (NX-39-R50). Pure (the native call and the files are parameters), so it is tested in Node.
 */
import { BAKE_TIMEOUT_MS, within, type BakedFiles } from './baker';
import type { PhotoResizer } from './types';

export interface ResizeNative {
  resizeStored?(source: string, destination: string, longEdge: number): Promise<string>;
}

export function createPhotoResizer(
  native: ResizeNative | null | undefined,
  files: Pick<BakedFiles, 'destination' | 'read' | 'remove'>,
  storedUri: (mediaId: string) => string | null,
  timeoutMs = BAKE_TIMEOUT_MS,
): PhotoResizer | undefined {
  // An over-the-air update can bring this JavaScript to an older binary: no function, no resizer.
  const resizeStored = native?.resizeStored?.bind(native);
  if (!resizeStored) return undefined;
  return {
    async resize(source, size) {
      const from = storedUri(source.mediaId);
      if (!from) return null;
      let out: string | undefined;
      try {
        out = files.destination();
        // The native side resolves the destination it was given; anything else is not trusted.
        if ((await within(resizeStored(from, out, Math.max(size.width, size.height)), timeoutMs)) !== out) return null;
        return await files.read(out);
      } catch {
        return null;
      } finally {
        if (out !== undefined) await files.remove(out).catch(() => {});
      }
    },
  };
}
