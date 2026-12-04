/**
 * Photo-first on Home (NS-01-R3 to R5, R17, R22): a picture chosen before any words. Nothing is written until Keep.
 * `PhotoSession` holds the picked source in memory only; `commitPhoto` is the single place a file and a row are made.
 */
import { normalizePhotoPlace, normalizePhotoText } from './text';
import { carriesMetadata, stripJpeg } from './strip';
import { photoPath, STORED_EXT, type PhotoDeps, type PhotoPicker, type PickedAsset, type PickOutcome, type StoredPhoto } from './types';

export class PhotoSession {
  private asset: PickedAsset | null = null;
  private typed = '';
  private placeTyped = '';

  /** The picked source, or null. Only the still of a Live Photo is ever kept: `pairedVideoUri` is dropped here. */
  pick(asset: PickedAsset): void {
    this.asset = { uri: asset.uri };
  }
  change(asset: PickedAsset): void {
    this.pick(asset);
  }
  setText(typed: string): void {
    this.typed = typed;
  }
  setPlace(typed: string): void {
    this.placeTyped = typed;
  }
  /** The text as typed, for Undo. */
  get typedText(): string {
    return this.typed;
  }
  get typedPlace(): string {
    return this.placeTyped;
  }
  get place(): string | null {
    return normalizePhotoPlace(this.placeTyped);
  }
  get source(): PickedAsset | null {
    return this.asset;
  }
  get text(): string | null {
    return normalizePhotoText(this.typed);
  }
  /** Back, or "Let it go": nothing was written, so there is nothing to undo. */
  discard(): void {
    this.asset = null;
    this.typed = '';
    this.placeTyped = '';
  }
}

/** A letter needs words to be kept; a picture alone never is (NS-01-R5, D-103). */
export const canKeepWithPhoto = (finalText: string): boolean => finalText.trim().length > 0;

export type PickRun =
  | { status: 'picked'; asset: PickedAsset }
  | { status: 'cancelled' }
  | { status: 'failed' };

/**
 * Open the system picker (NS-01-R2, R17). The picker port has no permission call, so none can be made. A cancel ends
 * the wait at once, and a cancel or a failure leaves nothing behind (picker.ts removes a copy that lands later). No
 * download progress is reported yet (picker.ts).
 */
export function runPick(picker: PhotoPicker, onProgress?: (fraction: number) => void): { done: Promise<PickRun>; cancel(): void } {
  const run = picker.open({ onProgress });
  const done = run.done.then(
    (o: PickOutcome): PickRun => (o.status === 'picked' ? { status: 'picked', asset: { uri: o.asset.uri } } : { status: o.status }),
    (): PickRun => ({ status: 'failed' }),
  );
  return { done, cancel: () => run.cancel() };
}

/**
 * The longest side a stored copy may have, in pixels (ruling T3, NS-01-R37a). The native re-encode brings a larger
 * picture down to exactly this and never enlarges a smaller one (R37b); the camera original is never stored.
 */
export const STORED_LONG_SIDE_MAX = 4032;

/**
 * True when a stripped JPEG cannot be shown to be within the stored-copy cap: its frame is longer than 4,032 px, or it
 * has no frame size, or a zero side (a height set later by DNL). Fails closed: such a picture goes through the native
 * re-encode, which writes a frame with its real size, or is not stored (#2095 review A note 1).
 */
const overCap = (s: { width: number | null; height: number | null }): boolean =>
  !s.width || !s.height || Math.max(s.width, s.height) > STORED_LONG_SIDE_MAX;

/** The room a stored copy needs besides its own size (NS-01-R45, PROPOSED in the locked card): 50 MB. */
export const PHOTO_FREE_MARGIN_BYTES = 50 * 1024 * 1024;

export type CommitResult =
  | { status: 'stored'; photo: StoredPhoto }
  | { status: 'needs_words' }
  | { status: 'unreadable'; reason: 'not_jpeg' | 'corrupt' | 'needs_rotation' | 'too_large' }
  | { status: 'no_space' }
  | { status: 'failed' };

/**
 * Make the stripped copy and its row, for a letter that now exists. On any failure 0 files remain and the letter is
 * not touched (NS-01-R17): the caller keeps the letter whatever this returns. A picture with no words writes nothing.
 * A replaced picture's file is not removed here: it stays for Undo, and goes at the latest at the next launch sweep.
 */
export async function commitPhoto(
  deps: PhotoDeps,
  input: { entryId: string; finalText: string; bytes: Uint8Array; text: string | null; place?: string | null; sourceUri?: string; requireWords?: boolean },
): Promise<CommitResult> {
  // A kept letter needs words. A draft's picture (requireWords false) is not a kept letter and waits for Keep.
  if ((input.requireWords ?? true) && !canKeepWithPhoto(input.finalText)) return { status: 'needs_words' };
  let stripped = stripJpeg(input.bytes);
  if (!stripped.ok && stripped.reason === 'corrupt') return { status: 'unreadable', reason: 'corrupt' };
  if (!stripped.ok || stripped.orientation !== 1 || overCap(stripped)) {
    // Not a JPEG (HEIC, PNG), a JPEG whose Exif turn would be lost when Exif goes, or a JPEG longer than 4,032 px
    // (ruling T3, NS-01-R37a): the native step makes an upright JPEG at quality 0.85 within the cap first. An upright
    // JPEG within the cap skips it and keeps its own encoded pixels, metadata stripped (T3 open item O-1). Without the
    // native step (no device adapter yet) nothing is stored and the letter is kept as it is.
    const why = !stripped.ok ? stripped.reason : stripped.orientation !== 1 ? 'needs_rotation' : 'too_large';
    const baked = await deps.orientation?.bake(input.bytes, { uri: input.sourceUri }).catch(() => null);
    if (!baked) return { status: 'unreadable', reason: why };
    stripped = stripJpeg(baked);
    if (!stripped.ok) return { status: 'unreadable', reason: stripped.reason };
    if (stripped.orientation !== 1) return { status: 'unreadable', reason: 'needs_rotation' };
    // Belt and braces: a re-encode that came back over the cap is never stored.
    if (overCap(stripped)) return { status: 'unreadable', reason: 'too_large' };
  }
  if (carriesMetadata(stripped.bytes)) return { status: 'failed' }; // belt and braces: never store a copy that still carries any
  try {
    if ((await deps.files.freeBytes()) < stripped.bytes.length + PHOTO_FREE_MARGIN_BYTES) return { status: 'no_space' };
  } catch {
    return { status: 'failed' };
  }
  let sha256: string;
  try {
    sha256 = await deps.sha256(stripped.bytes);
  } catch {
    return { status: 'failed' };
  }
  const photo: StoredPhoto = {
    entryId: input.entryId,
    mediaId: deps.newId(),
    ext: STORED_EXT,
    bytes: stripped.bytes.length,
    sha256,
    width: stripped.width,
    height: stripped.height,
    text: normalizePhotoText(input.text),
    place: normalizePhotoPlace(input.place),
    addedAt: deps.now().toISOString(),
    deletedAt: null, // derived from the letter by the store; never written
  };
  const path = photoPath(photo);
  const prior = deps.store.get(input.entryId);
  try {
    await deps.files.write(path, stripped.bytes);
    deps.store.put(photo);
  } catch {
    await deps.files.remove(path).catch(() => {});
    // put is one transaction: only a row it wrote before a later step threw is taken back. The restore never throws
    // (an owner gone meanwhile, a full database): the earlier row and file stay as they are (#836 review A N5).
    try {
      if (deps.store.get(input.entryId)?.mediaId === photo.mediaId) {
        if (prior) deps.store.put(prior);
        else deps.store.remove(input.entryId);
      }
    } catch {
      // nothing more to undo here; the launch sweep keeps files and rows in step
    }
    return { status: 'failed' };
  }
  // The smaller copies come after the stored copy and its row, so a kill between leaves only copies the sweep pairs with
  // a live row (NS-37-R5). They are made after Keep returns and never fail it; with no resizer nothing more is written.
  // derivatives.ts is loaded here, not imported, so the capture path imports nothing that makes a copy (NS-37-R2).
  if (deps.resizer) void import('./derivatives').then((m) => m.makeDerivativesLater(deps, photo), () => {});
  return { status: 'stored', photo };
}
