/**
 * The phone's wiring for Photo with a letter: the entry_media store, the picture files, the hash, and the launch sweep.
 * Screens use this and nothing deeper. Nothing here reads the photos switch except `registerPhotoDevice`: the data
 * rights (the sweep, Erase now, Erase everything) work with the switch off (NS-01-R19).
 */
import * as Crypto from 'expo-crypto';
import type { ScribePhotoNative } from '../../../modules/scribe-photo';
import { localSqlDb, notifyStoreChanged, uuidv7 } from '../store';
import { createOrientationBaker } from './baker';
import { entryMediaStore } from './entry-media';
import { expoBakedFiles, expoPhotoFiles, expoPickedFiles, photoFilesOf, pickerDestination, storedPhotoFile } from './files';
import { photosBuildEnabled } from './flag';
import { sweepPhotos } from './housekeeping';
import { PendingPhoto } from './pending';
import { createPhotoPicker } from './picker';
import { registerPending, registerPhotoPicker } from './registry';
import type { PhotoDeps, PickedFiles, StoredPhoto } from './types';

const hex = (b: ArrayBuffer): string => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

let cached: PhotoDeps | null = null;
let picked: PickedFiles | null = null;

export const pickedFilesPort = (): PickedFiles => (picked ??= expoPickedFiles());

/**
 * The native module (the picker and ImageIO), when this build has it. Loaded on first use, so a build or a test without
 * it is unaffected.
 */
function nativePhoto(): ScribePhotoNative | null {
  if (deviceState.native !== undefined) return deviceState.native;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('../../../modules/scribe-photo') as typeof import('../../../modules/scribe-photo')).ScribePhoto;
  } catch {
    return null;
  }
}

/**
 * ScribeFiles' backup exclusion, set and read back, for a smaller copy (NS-37-R4). False without the module (Expo Go,
 * web, Android), and then no smaller copy is kept. Loaded on first use, like the picker module.
 */
function excludeFromBackup(uri: string): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ScribeFiles } = require('../../../modules/scribe-files') as typeof import('../../../modules/scribe-files');
    if (!ScribeFiles) return false;
    ScribeFiles.setExcludedFromBackup(uri, true);
    return ScribeFiles.isExcludedFromBackup(uri) === true;
  } catch {
    return false;
  }
}

/**
 * The deps `commitPhoto`, `addPhotoToLetter` and the rest run against. The re-encode is absent without the native
 * module, and no resizer is wired, so no smaller copy is made yet (BL-932 slice 2).
 */
export function photoDeps(): PhotoDeps {
  cached ??= {
    store: entryMediaStore(localSqlDb(), notifyStoreChanged),
    files: expoPhotoFiles(excludeFromBackup),
    newId: () => uuidv7(),
    now: () => new Date(),
    orientation: createOrientationBaker(nativePhoto(), expoBakedFiles(() => uuidv7())),
    sha256: async (bytes) => hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes as Uint8Array<ArrayBuffer>)),
  };
  return cached;
}

/**
 * Where a stored picture can be drawn from, through the stored-name guard (review N3 on #841). An id that cannot make a
 * stored name gives no uri, and the frame shows the picture as missing.
 */
export const photoUri = (p: Pick<StoredPhoto, 'mediaId'>): string => storedPhotoFile(p.mediaId)?.uri ?? '';

/**
 * Registers Apple's system picker (scribe-photo's pickOne) and the pending picture, only when the photos switch is on
 * in this build and the native module is in it. Otherwise (switch off, Expo Go, web, Android) nothing registers, so
 * Home draws no photo start.
 */
// Plain state, read here and set only by the test helper (test/helpers/photo-device-reset.ts), which nothing in the app
// imports: no reset function ships in the bundle (privacy review B on #837).
import { deviceState } from './device-state';

export function registerPhotoDevice(): void {
  if (deviceState.registered || !photosBuildEnabled()) return;
  deviceState.registered = true;
  const native = nativePhoto();
  if (!native) return;
  const picked = pickedFilesPort();
  registerPhotoPicker(createPhotoPicker(native, () => pickerDestination(uuidv7()), { discard: (uri) => picked.remove(uri), locked: appLocked }));
  registerPending(new PendingPhoto(pickedFilesPort()));
}

/** The app lock is up. Read only when a pick lands, so this file loads no lock code before then. */
function appLocked(): boolean {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('../app-lock/controller') as typeof import('../app-lock/controller')).getAppLockState().locked;
}

/** Launch: empties Caches/ImagePicker, removes strays, finishes interrupted purges. Never awaited by launch. */
export function sweepPhotosAtLaunch(): Promise<void> {
  return sweepPhotos(localSqlDb(), expoPhotoFiles(), pickedFilesPort()).then(
    () => undefined,
    () => undefined, // retried at the next launch
  );
}

/**
 * Erase now and the 30 day purge: the picture's files (its smaller copies, then the stored copy; NS-37-R5), then its row (called from the letter's audio eraser, which
 * the store runs before it removes the letter). Throws when a file exists and cannot be removed, so the letter stays
 * on the shelf for a retry, as a recording does. Synchronous, like the audio eraser.
 */
export function erasePictureOf(entryId: string): void {
  const db = localSqlDb();
  const rows = db.all<{ id: string }>('SELECT id FROM entry_media WHERE COALESCE(entry_id, draft_id) = ?', entryId);
  for (const r of rows) {
    for (const f of photoFilesOf(r.id)) if (f.exists) f.delete(); // none when the id cannot make a safe name
    db.run('DELETE FROM entry_media WHERE id = ?', r.id);
  }
}
