/**
 * The time bound on one native picture call (the re-encode at Keep in baker.ts, a smaller copy in resizer.ts). A file of
 * its own so resizer.ts, which device.ts loads at launch, needs nothing from baker.ts: baker.ts is loaded only by
 * `import()` when Keep bakes, so the capture path reaches it through no static import (NS-37-R2, CR-273).
 */

/** How long the native step may take for one picture before it counts as a failure. */
export const BAKE_TIMEOUT_MS = 20_000;

export function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('photo_bake_timeout')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
