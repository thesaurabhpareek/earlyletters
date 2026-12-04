/**
 * The phone's wiring for Photo with a letter: the entry_media store, the picture files, the hash, and the launch sweep.
 * Screens use this and nothing deeper. Nothing here reads the photos switch except `registerPhotoDevice`: the data
 * rights (the sweep, Erase now, Erase everything) work with the switch off (NS-01-R19).
 */
import * as Crypto from 'expo-crypto';
import { captureState } from '../speech-gate';
import { localSqlDb, notifyStoreChanged, uuidv7 } from '../store';
import { entryMediaStore } from './entry-media';
import { copyFile, expoBakedFiles, expoPhotoFiles, expoPickedFiles, photoFilesOf, pickerDestination, storedPhotoFile, type BackupFlag } from './files';
import { photosBuildEnabled } from './flag';
import { nativePhoto } from './native-photo';
import { sweepPhotos } from './housekeeping';
import { PendingPhoto } from './pending';
import { createPhotoPicker } from './picker';
import { registerPending, registerPhotoPicker } from './registry';
import { createPhotoResizer } from './resizer';
import type { DerivativeEdge, OrientationBaker, PhotoDeps, PickedFiles, StoredPhoto } from './types';

const hex = (b: ArrayBuffer): string => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

let cached: PhotoDeps | null = null;
let picked: PickedFiles | null = null;

export const pickedFilesPort = (): PickedFiles => (picked ??= expoPickedFiles());

/**
 * ScribeFiles' backup flag (NS-37-R4), for the smaller copies. Null without the module (Expo Go, web, Android): then no
 * copy is kept, and the sweep removes any. Loaded on first use, like the picker module; files.ts does the set, the read
 * back and the check, and test/photos-phone.test.ts runs them with a stand-in (review B on #2388, note 2).
 */
function backupFlag(): BackupFlag | null {
  if (deviceState.files !== undefined) return deviceState.files;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('../../../modules/scribe-files') as typeof import('../../../modules/scribe-files')).ScribeFiles;
  } catch {
    return null;
  }
}

/**
 * The re-encode Keep runs for a turned, non-JPEG or oversized picture. baker.ts is loaded by `import()` on the first bake,
 * and only commitPhoto bakes, at Keep, so nothing the capture path imports reaches baker.ts statically (NS-37-R2; CR-273,
 * the baker pin). Absent without the native module, as before; a load that fails is a failed bake and is tried again.
 */
function keepBaker(): OrientationBaker | undefined {
  const native = nativePhoto();
  if (!native) return undefined;
  let made: Promise<OrientationBaker | undefined> | undefined;
  const load = () =>
    (made ??= import('./baker').then(
      (m) => m.createOrientationBaker(native, expoBakedFiles(() => uuidv7())),
      () => (made = undefined),
    ));
  return { bake: async (original, source) => ((await load())?.bake(original, source) ?? null) };
}

/**
 * The deps `commitPhoto`, `addPhotoToLetter` and the rest run against. The re-encode and the resizer are absent without
 * the native module; the copies wait while a take is open (NS-37-R2).
 */
export function photoDeps(): PhotoDeps {
  cached ??= {
    store: entryMediaStore(localSqlDb(), notifyStoreChanged),
    files: expoPhotoFiles(backupFlag()),
    newId: () => uuidv7(),
    now: () => new Date(),
    orientation: keepBaker(),
    resizer: createPhotoResizer(nativePhoto(), expoBakedFiles(() => uuidv7()), (id) => storedPhotoFile(id)?.uri ?? null),
    busy: () => captureState() !== 'idle',
    sha256: async (bytes) => hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes as Uint8Array<ArrayBuffer>)),
  };
  return cached;
}

/**
 * Where a picture's smaller copy is drawn from (NS-37-R8): the list copy in the Book, the page copy on a letter. Only
 * export reads the stored copy. An id that cannot make a copy's name gives no uri, and the frame shows it as missing.
 */
export const copyUri = (p: Pick<StoredPhoto, 'mediaId'>, edge: DerivativeEdge): string => copyFile(p.mediaId, edge)?.uri ?? '';

/** The copy of `edge` is on this phone now, so the frame can draw it (NS-37-R8). */
export const copyOnPhone = (p: Pick<StoredPhoto, 'mediaId'>, edge: DerivativeEdge): boolean => copyFile(p.mediaId, edge)?.exists === true;

/**
 * A copy was not there to draw (NS-37-R3). While the stored copy is, both copies are asked for again through the one
 * copy queue (derivatives.ts makeDerivativesLater: one picture at a time, a picture already asked for joins its job, and
 * no decode while a take is open), and the promise settles when that job does. Null when the picture itself is gone.
 */
export function remakeCopies(p: StoredPhoto): Promise<void> | null {
  if (!storedPhotoFile(p.mediaId)?.exists) return null;
  return import('./derivatives').then((m) => m.makeDerivativesLater(photoDeps(), p), () => {});
}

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
  return sweepPhotos(localSqlDb(), expoPhotoFiles(backupFlag()), pickedFilesPort()).then(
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
