/**
 * The PhotoResizer port's device adapter (types.ts, NS-37): asks modules/scribe-photo's resizeStored for a smaller copy
 * of one stored picture, reads the JPEG it wrote into Caches/ScribePhoto, and removes that temporary file whatever
 * happened, as baker.ts does for the re-encode. The source is only ever the stored copy's own file, named through the
 * stored-name guard (files.ts storedPhotoFile); the native side checks it again. A missing module, a binary built
 * before resizeStored existed, a timeout or any failure is null, and derivatives.ts then keeps no copy. Native error
 * text is dropped (NX-39-R50). Pure (the native call and the files are parameters), so it is tested in Node.
 */
import type { BakedFiles } from './baker';
import { BAKE_TIMEOUT_MS, within } from './timeout';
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
  // True while a native call runs, even one past its timeout: a native call cannot be cancelled, so a new one would queue
  // behind it and a take could overlap two decodes. While one runs, a copy is left unmade instead (NS-37-R2).
  let running = false;
  return {
    async resize(source, size) {
      const from = storedUri(source.mediaId);
      if (!from || running) return null;
      let out: string | undefined;
      try {
        out = files.destination();
        running = true;
        const call = new Promise<string>((ok) => ok(resizeStored(from, out!, Math.max(size.width, size.height)))); // a throw rejects
        void call.then(() => (running = false), () => (running = false));
        // The native side resolves the destination it was given; anything else is not trusted.
        if ((await within(call, timeoutMs)) !== out) return null;
        return await files.read(out);
      } catch {
        return null;
      } finally {
        if (out !== undefined) await files.remove(out).catch(() => {});
      }
    },
  };
}
