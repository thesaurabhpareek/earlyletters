/**
 * The OrientationBaker port's device adapter (types.ts): hands one picked original to the native ImageIO step
 * (modules/scribe-photo) with a destination this file builds, reads the upright, metadata-free JPEG written there, and
 * removes that temporary file whatever happened. Only a picked original in Caches/ImagePicker is ever handed over
 * (review N4), and the native call is bounded in time (N9). A missing native module, a uri outside that folder, a
 * timeout or any failure is `null`, which `commitPhoto` reports as `needs_rotation`, `not_jpeg` or `too_large` and stores
 * nothing for. Native error text is dropped (NX-39-R50). Pure (the native call and the files are parameters), so it is tested
 * in Node with stand-ins. Loaded only by device.ts's `import()` when Keep bakes, never by a static import from anything
 * the capture path imports (NS-37-R2; CR-273, the baker pin in test/photos-copies-later.test.ts).
 */
import { BAKE_TIMEOUT_MS, within } from './timeout';
import type { OrientationBaker } from './types';

export { BAKE_TIMEOUT_MS } from './timeout';

export interface BakeNative {
  reencodeUpright(source: string, destination: string): Promise<string>;
}
export interface BakedFiles {
  /** True only for a picked original directly inside Caches/ImagePicker: the one kind of file the native step reads. */
  isPicked(uri: string): boolean;
  /** A new file uri inside Caches/ScribePhoto for the native step to write. */
  destination(): string;
  read(uri: string): Promise<Uint8Array>;
  remove(uri: string): Promise<void>;
}

export function createOrientationBaker(native: BakeNative | null | undefined, files: BakedFiles, timeoutMs = BAKE_TIMEOUT_MS): OrientationBaker | undefined {
  if (!native) return undefined;
  return {
    async bake(_original, source) {
      const uri = source?.uri;
      if (!uri || !files.isPicked(uri)) return null;
      let out: string | undefined;
      try {
        out = files.destination(); // a refused name is null, like any other failure
        // The native side resolves the destination it was given; anything else is not trusted.
        if ((await within(native.reencodeUpright(uri, out), timeoutMs)) !== out) return null;
        return await files.read(out);
      } catch {
        return null;
      } finally {
        if (out !== undefined) await files.remove(out).catch(() => {});
      }
    },
  };
}
