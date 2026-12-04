/**
 * The scribe-photo native module (the picker, ImageIO and, from BL-932 slice 2a, `resizeStored`), when this build has it.
 * Loaded on first use, so a build or a test without it is unaffected; a test stands one in through deviceState. A file of
 * its own so the photo switch (flag.ts) can ask for `resizeStored` without importing device.ts (CR-273 ruling 3).
 */
import type { ScribePhotoNative } from '../../../modules/scribe-photo';
import { deviceState } from './device-state';

export function nativePhoto(): ScribePhotoNative | null {
  if (deviceState.native !== undefined) return deviceState.native;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('../../../modules/scribe-photo') as typeof import('../../../modules/scribe-photo')).ScribePhoto;
  } catch {
    return null;
  }
}
