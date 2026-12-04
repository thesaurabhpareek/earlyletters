/** Photo with a letter: shapes and the ports the logic runs against (tests use in-memory ones). */
export const PHOTO_TEXT_MAX = 140;
/** The parent's typed place for a picture (NS-01-R21, PROPOSED cap). Never read from the file. */
export const PHOTO_PLACE_MAX = 60;
/** Undo after a replace or a remove (NS-01-R7). */
export const UNDO_WINDOW_MS = 10_000;
/** One picture per letter at P0. */
export const STORED_EXT = 'jpg' as const;

/**
 * A kept picture, phone-only (ADR 0028 D1, the `entry_media` row). `deletedAt` is DERIVED by the store from its letter
 * (`entries.deleted_at`): it is never written, so a restored letter needs no picture write and the two cannot drift.
 */
export interface StoredPhoto {
  /** The owner: the kept letter's id, or the draft's id until Keep. They are the same id, so the picture never moves. */
  entryId: string;
  mediaId: string;
  ext: typeof STORED_EXT;
  /** Size of the stripped copy, its SHA-256 (a hash of a picture is L4) and its pixel size (entry_media columns). */
  bytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  /** The parent's own words about the picture; null when they typed none. Never filled in by the app. */
  text: string | null;
  /** A place the parent typed, or null. Never filled in, suggested or read from the picture's own data. */
  place: string | null;
  addedAt: string;
  deletedAt: string | null;
}

/**
 * Where picture records live: the local `entry_media` table (migration 11). `put` never writes `deletedAt`. The owner is
 * a letter, or a draft until Keep; `all()` lists kept letters' pictures only.
 */
export interface PhotoStore {
  get(entryId: string): StoredPhoto | null;
  put(photo: StoredPhoto): void;
  remove(entryId: string): void;
  all(): StoredPhoto[];
}

/** Files on the phone. Paths are relative to the photos folder: `<mediaId>.jpg` (ADR 0028 D1). No entry id in the name. */
export interface PhotoFiles {
  write(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  /** Every path under the folder, for the wipe. */
  list(): Promise<string[]>;
  freeBytes(): Promise<number>;
  /**
   * Sets the iPhone-backup exclusion on a smaller copy and reads it back (NS-37-R4); false on any doubt, and then the
   * copy is removed. Absent: no smaller copy is kept.
   */
  excludeFromBackup?(path: string): Promise<boolean>;
  /**
   * True only when a smaller copy is whole (it ends at its end-of-image marker), its backup exclusion reads back true
   * (NS-37 section 14) and its header's frame size passes `keep`. Absent: no copy is trusted, and the sweep removes them.
   */
  copyIsSound?(path: string, keep: (size: { width: number | null; height: number | null }) => boolean): Promise<boolean>;
}

export const photoPath = (p: Pick<StoredPhoto, 'mediaId' | 'ext'>): string => `${p.mediaId}.${p.ext}`;
/** The one name a stored picture has: `<media_id>.jpg`. */
export const isStoredName = (name: string): boolean => /^[0-9A-Za-z-]{1,64}\.jpg$/.test(name);

/**
 * The two smaller copies of a stored picture (NS-37): the list copy, about 512 px on the long side, and the page copy,
 * about 1,280 px, named `<media_id>-512.jpg` and `<media_id>-1280.jpg` beside the stored copy. Their names come from
 * the row's id, so there is no new column, and they go whenever the stored copy goes (NS-37-R5).
 */
export const DERIVATIVE_LONG_EDGES = [512, 1280] as const;
export type DerivativeEdge = (typeof DERIVATIVE_LONG_EDGES)[number];
export const derivativePath = (p: Pick<StoredPhoto, 'mediaId'>, edge: DerivativeEdge): string => `${p.mediaId}-${edge}.jpg`;
const DERIVATIVE_NAME = /^([0-9A-Za-z-]{1,64})-(512|1280)\.jpg$/;
export const isDerivativeName = (name: string): boolean => DERIVATIVE_NAME.test(name);
/** The only names written, removed or counted in photos/: a stored copy or one of its smaller copies. */
export const isPhotoFileName = (name: string): boolean => isStoredName(name) || isDerivativeName(name);

/**
 * Every file of one picture, smaller copies first and the stored copy last, so a remover that stops part way leaves
 * the stored copy and its row to find the rest at the next try. An id that cannot make a safe name gives no name.
 */
export const photoFileNames = (p: Pick<StoredPhoto, 'mediaId'>): string[] =>
  [...DERIVATIVE_LONG_EDGES.map((e) => derivativePath(p, e)), photoPath({ mediaId: p.mediaId, ext: STORED_EXT })].filter(isPhotoFileName);

/**
 * The media ids a name in photos/ can belong to. `a-512.jpg` reads both ways (the stored copy of `a-512`, or the list
 * copy of `a`), so both are given and a file stays while either has a row: the sweep never deletes a live picture's file.
 */
export function ownerIdsOf(name: string): string[] {
  const ids = isStoredName(name) ? [name.slice(0, -'.jpg'.length)] : [];
  const m = DERIVATIVE_NAME.exec(name);
  if (m) ids.push(m[1]);
  return ids;
}

/**
 * The native re-encode that turns a picture's pixels upright (ImageIO). Exif is dropped from the stored copy, so a
 * picture whose orientation tag is not 1 is only kept if the pixels are turned first. Returns a JPEG whose pixels are
 * upright, at most 4,032 px on its long side (ruling T3) and that carries no orientation tag, or null when it cannot.
 * The only implementation is native: baker.ts over modules/scribe-photo. Where that module is absent (Expo Go, web,
 * Android), there is no baker, such a picture is reported as `needs_rotation` (or `too_large`) and nothing is stored.
 */
export interface OrientationBaker {
  bake(original: Uint8Array, source?: { uri?: string }): Promise<Uint8Array | null>;
}

/**
 * Makes a smaller copy of a stored picture (NS-37) from its stored copy on the phone: a JPEG of `size` (the short side
 * may be a pixel off, as ImageIO rounds it), or null. The device adapter is resizer.ts over modules/scribe-photo's
 * resizeStored. Without it no smaller copy is made and commitPhoto behaves as before.
 */
export interface PhotoResizer {
  resize(source: Pick<StoredPhoto, 'mediaId'>, size: { width: number; height: number }): Promise<Uint8Array | null>;
}

/** What the system picker hands back. Only the still of a Live Photo is ever read. */
export interface PickedAsset {
  uri: string;
  /** A Live Photo's paired video. Never read, never stored (NX-39-R12). */
  pairedVideoUri?: string | null;
}

export type PickOutcome =
  | { status: 'picked'; asset: PickedAsset }
  | { status: 'cancelled' }
  | { status: 'failed' };

/** The system picker. No permission method exists on this port on purpose (NS-01-R2). */
export interface PhotoPicker {
  open(handlers: { onProgress?: (fraction: number) => void }): { done: Promise<PickOutcome>; cancel(): void };
}

/**
 * The picker's temporary files (Caches/ImagePicker). scribe-photo's picker copies the ORIGINAL there, with its
 * location (review C7). The app reads it once, then removes it; a sweep at launch empties the folder.
 */
export interface PickedFiles {
  read(uri: string): Promise<Uint8Array>;
  /** Never throws: a file already gone is fine. */
  remove(uri: string): Promise<void>;
  /** Empties the picker's folder (Caches/ImagePicker) and the re-encode's (Caches/ScribePhoto). Never throws. */
  sweep(): Promise<void>;
}

export interface PhotoDeps {
  store: PhotoStore;
  files: PhotoFiles;
  newId: () => string;
  now: () => Date;
  /** SHA-256 of the stripped bytes, lower-case hex. */
  sha256: (bytes: Uint8Array) => Promise<string>;
  /** The native re-encode step. Absent until the device adapter exists. */
  orientation?: OrientationBaker;
  /** Makes the smaller copies. Absent without scribe-photo's resizeStored (Expo Go, web, Android, an older binary). */
  resizer?: PhotoResizer;
  /** True while a take is open: no picture is decoded then (NS-37-R2). Absent: never. */
  busy?: () => boolean;
}
