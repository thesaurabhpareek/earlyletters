/**
 * Export on the phone (C-REQ-017, LEGAL-REQ-034, DATA-REQ-050 to -053, -056).
 * Letters that are waiting (held at Keep, not read back) are in it too (PL-2).
 * Free in every plan state and works offline: it reads the local store and
 * files, never the entitlement (C-NFR-004). The one network read is the
 * server's consent record and the person's profile for account.json, when signed in
 * (server-records.logic.ts): bounded by the read timeout, and when it cannot
 * be read the export still finishes and says why.
 *
 * Flow: snapshot the store, add the server's consent record and profile when they can be read,
 * write the ZIP to the app cache (never backed
 * up), re-read it and check every hash, then hand it to the share sheet. The
 * temporary ZIP is deleted when the share sheet closes, when the person
 * stops, when anything fails, and by `cleanupExports()` on the next visit.
 *
 * Nothing here logs content: errors carry codes and paths only.
 */
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { STORAGE_KEYS as ANALYTICS_KEYS } from '@scribe/analytics';
import { ENDPOINT_CLASSES } from '@scribe/api';
import { ENGINE_VERSION } from '@scribe/core';
import { currentAuthUserId } from '../auth/auth-store';
import { dateLocale } from '../dates';
import { hasPlus } from '../billing';
import { getSupabaseOrNull } from '../supabase/client';
import { entryMediaStore } from '../photos/entry-media';
import { storedPhotoFile } from '../photos/files';
import { listRecordingFiles } from '../capture/recordings';
import { fileNameOf } from '../capture/sweep.logic';
import { bookVisibleNow, listOrphanAudio, currentUserId, localSqlDb, dictionaryFor, getSetting, listChildren, listConflicts, listEntriesForChild, listHiddenChildren, listWaitingForExport, getDraftReview, myRoleIn, listClosedBooks, listDeletedEntriesForChild, listLeftBooks, listLeftBookEntries, type Entry, type OrphanAudio } from '../store';
import { paperFor, phoneConsent, waitingChangedWords, type ExportSnapshot, type SnapshotChild, type SnapshotEntry, type SnapshotOrphan, type SnapshotPhoto } from './build.logic';
import { noConsentHistory, noProfile, postgrestReader, type PostgrestLike, type ServerRecordsReader } from './server-records.logic';
import { copyStoreFor, readServerRecordsWithCopy } from './consent-copy.logic';
import { deviceConsentCopy } from './consent-copy';
import type { ExportDictionaryTerm } from './schema';
import { estimateExportBytes, ExportCancelledError, ExportTooLargeError, MAX_EXPORT_BYTES, packExport, type ByteSink, type ExportPhase } from './pack';
import { EXPORT_FORMAT } from './schema';
import { readOpenRequest } from '../account-deletion/open-request';
import { deletionRequestOpen, exportScope } from './scope.logic';
import { ExportCheckFailedError, verifyExport, type RandomAccess } from './verify';

export { ExportCancelledError, ExportTooLargeError } from './pack';

export class ExportLowSpaceError extends Error {
  constructor() {
    super('export_low_space');
    this.name = 'ExportLowSpaceError';
  }
}

// How a full disk reads when a write fails: POSIX ENOSPC or EDQUOT (Android, and iOS below Foundation), Foundation's
// NSFileWriteOutOfSpaceError (code 640 in NSCocoaErrorDomain), and the words both platforms put in the message. On iOS
// expo-modules-core passes only the localized description ("...because there isn't enough space."), no domain or code.
const OUT_OF_SPACE = /\bENOSPC\b|\bEDQUOT\b|no space left|out of space|(not|isn.t) enough (free )?space|NSFileWriteOutOfSpaceError|NSCocoaErrorDomain\D{0,20}640\b/i;

/**
 * True only when an error says the disk is full (BL-388): the "needs more free space" line then shows. Any other
 * failure, a write error that names no cause included, keeps the general line, which names no cause.
 */
export function isOutOfSpace(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  return code === 'ENOSPC' || (typeof message === 'string' && OUT_OF_SPACE.test(message));
}

export { ExportCheckFailedError };

export interface ExportProgress {
  phase: ExportPhase;
  /** 0..1 over the whole export, packing and checking together. */
  fraction: number;
}

export interface ExportResult {
  uri: string;
  fileName: string;
  bytes: number;
  entries: number;
  recordings: number;
  books: number;
  /** Recordings that changed since capture (DATA-REQ-051); included as they are and marked. */
  mismatched: number;
  /** Pictures left out at the last guard (NS-01-R6): not the stored copy, or carrying metadata. Their letters are in. */
  photosHeldBack: number;
}

const PACK_SHARE = 0.85; // of the progress bar; checking takes the rest
const BUFFER = 1 << 20;

function exportsDir(): Directory {
  return new Directory(Paths.cache, 'exports');
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(data: Uint8Array): Promise<string> {
  return hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as Uint8Array<ArrayBuffer>));
}

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function fileState(uri: string | null | undefined): { exists: boolean; size: number | null } {
  if (!uri) return { exists: false, size: null };
  try {
    const f = new File(uri);
    return f.exists ? { exists: true, size: f.size ?? null } : { exists: false, size: null };
  } catch {
    return { exists: false, size: null };
  }
}

/** D-026 settings key of the 18+ gate (lib/age-gate.ts; DATA_CLASSIFICATION 4.6). */
const AGE_GATE_PASSED = 'ageGate.passed';

/** The consent choices as this phone's settings hold them (not the server's record; see ExportPhoneConsent). */
function consentOnThisPhone(): ExportSnapshot['consent'] {
  return phoneConsent(getSetting(AGE_GATE_PASSED) === '1', getSetting(ANALYTICS_KEYS.consent));
}

/**
 * The kept pictures on this phone by letter (1.7.0, ADR 0028 D2), read whatever the photos switch says: exporting is a
 * data right (NS-01-R19). A letter in Recently deleted carries none (NS-01-R14). If the table or the folder cannot be
 * read, the letters go out with `photo: null` rather than the export failing.
 */
function photosByLetter(): Map<string, SnapshotPhoto> {
  const out = new Map<string, SnapshotPhoto>();
  let rows;
  try {
    rows = entryMediaStore(localSqlDb()).all();
  } catch {
    return out;
  }
  for (const p of rows) {
    if (p.deletedAt) continue;
    let file;
    try {
      file = storedPhotoFile(p.mediaId);
    } catch {
      file = null; // the photos folder cannot be placed on this phone: nothing is read from anywhere else
    }
    if (!file) continue;
    const state = fileState(file.uri);
    out.set(p.entryId, { mediaId: p.mediaId, uri: file.uri, onPhone: state.exists, bytes: p.bytes, sha256: p.sha256, width: p.width, height: p.height, text: p.text, place: p.place });
  }
  return out;
}

/**
 * Recordings in no letter or draft (1.8.0, BL-388): the sweep's list, each name found in the sweep's own listing of
 * the recording folders (capture/recordings.ts `listRecordingFiles`), the recorder's folder last so it wins a
 * same-name clash as it does for the sweep. A uri is only ever one that listing gave, and only for the row whose
 * `fileName` is its last segment. Rows are keyed by `fileName` (the `orphan_audio` primary key), so a name is listed
 * once and build.logic.ts and pack.ts may key by it too. Such a recording has no author, so it goes in only when this
 * phone's book may be shown to whoever is using it (store `bookVisibleNow`, auth/account-scope.logic.ts): signed
 * out, signed in as the account that owns this phone's letters, or on a phone no account owns. A folder that cannot
 * be listed leaves every row with no file, and a list that cannot be read leaves them out, rather than failing.
 */
function orphanRecordings(): SnapshotOrphan[] {
  let rows: OrphanAudio[];
  try {
    if (!bookVisibleNow()) return [];
    rows = listOrphanAudio();
  } catch {
    return [];
  }
  // listRecordingFiles gives the whole listing or throws (capture/recordings.ts), so a listing is never half read.
  let files: { uri: string }[];
  try {
    files = listRecordingFiles();
  } catch {
    files = [];
  }
  const byName = new Map<string, string>();
  for (const f of files) byName.set(fileNameOf(f.uri), f.uri);
  return rows.map((o) => {
    const uri = byName.get(o.fileName) ?? null; // keyed by fileNameOf, so a uri is only ever the one whose last segment is this name
    return { fileName: o.fileName, bytes: o.bytes, foundAt: o.foundAt, uri, onPhone: uri !== null };
  });
}

/** Everything on this phone that goes into an export: every book (hidden ones too), every letter not deleted; more while a deletion request is open. */
export function exportSnapshot(now = new Date()): ExportSnapshot {
  const me = currentUserId();
  const own = (e: Entry) => !e.authorId || !me || e.authorId === me;
  // While an account-deletion request is open the export also holds what the request moved: the books the server
  // closed and the Recently deleted letters (DATA-REQ-053, BL-446; scope.logic.ts).
  const requestOpen = deletionRequestOpen(readOpenRequest({ get: getSetting }), currentAuthUserId(), now.getTime());
  const scope = exportScope(
    { listed: listChildren, hidden: listHiddenChildren, closedByServer: listClosedBooks, live: listEntriesForChild, left: listLeftBooks, leftLive: listLeftBookEntries, deleted: listDeletedEntriesForChild },
    requestOpen,
  );
  const children: SnapshotChild[] = scope.map((b) => ({ ...b.book, hidden: b.hidden, role: myRoleIn(b.book.id) }));
  const pictures = photosByLetter();
  const entries: SnapshotEntry[] = scope.flatMap((b) =>
    b.letters.map((e) => {
      const state = e.captureMode !== 'typed' ? fileState(e.audioUri) : { exists: false, size: null };
      return { ...e, childId: e.childId ?? b.book.id, own: own(e), audioOnPhone: state.exists, audioSizeOnPhone: state.size, photo: pictures.get(e.id) ?? null };
    }),
  );
  // Letters that are waiting (PL-2, 1.6.0): held at Keep, not read back, typed and not kept. Every plan state.
  const books = new Set(children.map((c) => c.id));
  const waiting = listWaitingForExport()
    .filter((d) => books.has(d.childId))
    .map((d) => {
      const state = d.captureMode !== 'typed' ? fileState(d.audioUri) : { exists: false, size: null };
      return { ...d, audioOnPhone: state.exists, audioSizeOnPhone: state.size, changedWords: waitingChangedWords(getDraftReview(d.id), d) };
    });
  return {
    generatedAt: now.toISOString(),
    appVersion: Constants.expoConfig?.version ?? '0.0.0',
    engineVersion: ENGINE_VERSION,
    locale: dateLocale(),
    plan: hasPlus() ? 'plus' : 'free',
    signedIn: me !== null,
    children,
    entries,
    waiting,
    orphans: orphanRecordings(),
    // Conflict copies are the author's own words: kept on this phone until they pick, and in every export (F16-REQ-023).
    otherVersions: listConflicts().map((c) => ({
      entryId: c.entryId, finalText: c.words.final_text, editLevel: c.words.edit_level, machineEdits: c.words.machine_edits, keptAt: c.at,
    })),
    consent: consentOnThisPhone(),
    // withServerRecords() replaces this when the server's record can be read.
    consentHistory: noConsentHistory(currentAuthUserId() ? 'unavailable' : 'not_signed_in'),
    profile: noProfile(currentAuthUserId() ? 'unavailable' : 'not_signed_in'),
    dictionary: phoneDictionary(children),
  };
}

/** The words each book always spells your way on this phone: the child's name and your signature. */
function phoneDictionary(children: SnapshotChild[]): ExportDictionaryTerm[] {
  return children.flatMap((c) =>
    dictionaryFor({ childName: c.name, childBirthday: c.birthday, signsAs: c.signsAs }).map((d) => ({
      child_id: c.id,
      term: d.term,
      kind: d.kind,
      heard_as: [...d.heardAs],
      source: 'phone' as const,
    })),
  );
}

/** Own rows only: row-level security limits each read to the signed-in account (server-records.logic.ts). */
function supabaseReader(): ServerRecordsReader | null {
  const sb = getSupabaseOrNull();
  // supabase-js's builder types are too deep to check structurally (TS2589); the real-stack check
  // (apps/mobile/test/live/export-server-reads.live.ts) runs this same reader on a real supabase-js client.
  return sb ? postgrestReader(sb as unknown as PostgrestLike) : null;
}

/**
 * Adds the server's consent record and the person's profile to a snapshot (never throws; Stop ends the read at once;
 * see server-records.logic.ts). When the server cannot be read, the phone's copy of the last full consent read (BL-528,
 * consent-copy.logic.ts), which is neither read nor written while this phone holds a note that a deletion request is
 * open, or once the account that started the export has signed out (copyStoreFor, which reads the note and the
 * session again at each read and write). On the phone that made the request, the request also deleted it.
 */
export async function withServerRecords(snapshot: ExportSnapshot, signal?: { aborted: boolean }): Promise<ExportSnapshot> {
  const authUserId = currentAuthUserId();
  let ownerId: string | null;
  try {
    ownerId = currentUserId();
  } catch {
    // An owner that cannot be read may be another account's (FU-13g): nothing is read from the server or the copy, and
    // the export goes on without the record rather than failing.
    const status = authUserId ? 'unavailable' : 'not_signed_in';
    return { ...snapshot, consentHistory: noConsentHistory(status), profile: noProfile(status) };
  }
  const server = await readServerRecordsWithCopy({
    authUserId,
    ownerId,
    reader: supabaseReader(),
    timeoutMs: ENDPOINT_CLASSES.read_rpc.timeoutMs,
    now: () => new Date(),
    cancelled: () => signal?.aborted === true,
  }, copyStoreFor(() => readOpenRequest({ get: getSetting }), authUserId, Date.now, deviceConsentCopy, currentAuthUserId));
  return { ...snapshot, consentHistory: server.consent, profile: server.profile };
}

/** What the screen shows before export starts ("What is inside" counts). */
export function exportSummary(snapshot = exportSnapshot()): { letters: number; recordings: number; books: number } {
  return {
    // Quiet-day marks are in the export but are never counted as letters (D-084).
    letters: snapshot.entries.filter((e) => e.kind !== 'not_much').length,
    recordings: snapshot.entries.filter((e) => e.own && e.audioOnPhone).length,
    books: snapshot.children.length,
  };
}

/** Removes every temporary export. Safe to call any time (screen mount, app start). */
export function cleanupExports(): void {
  try {
    const dir = exportsDir();
    if (dir.exists) dir.delete();
  } catch {
    // Nothing to tidy, or the cache was already cleared by iOS.
  }
}

function deleteQuietly(file: File | null): void {
  try {
    if (file?.exists) file.delete();
  } catch {
    // iOS may have cleared the cache already.
  }
}

/** Buffers the many small ZIP chunks into 1 MiB writes. */
function fileSink(file: File): ByteSink & { close(): void } {
  const handle = file.open(FileMode.WriteOnly);
  let buffer = new Uint8Array(BUFFER);
  let used = 0;
  const flush = () => {
    if (used > 0) handle.writeBytes(buffer.subarray(0, used));
    used = 0;
  };
  return {
    write(chunk) {
      if (chunk.length >= BUFFER) {
        flush();
        handle.writeBytes(chunk);
        return;
      }
      if (used + chunk.length > BUFFER) flush();
      buffer.set(chunk, used);
      used += chunk.length;
    },
    close() {
      flush();
      handle.close();
      buffer = new Uint8Array(0);
    },
  };
}

function fileReader(file: File): RandomAccess & { close(): void } {
  const handle = file.open(FileMode.ReadOnly);
  return {
    size: handle.size ?? file.size ?? 0,
    read(offset, length) {
      handle.offset = offset;
      return handle.readBytes(length);
    },
    close: () => handle.close(),
  };
}

async function renderPdf(html: string, locale: string): Promise<Uint8Array> {
  const paper = paperFor(locale);
  const { uri } = await Print.printToFileAsync({
    html,
    width: paper.width,
    height: paper.height,
    margins: { top: 54, bottom: 54, left: 58, right: 58 },
  });
  const pdf = new File(uri);
  try {
    return await pdf.bytes();
  } finally {
    deleteQuietly(pdf);
  }
}

/**
 * Makes the export and checks it. Resolves with the ZIP in the app cache;
 * pass it to `shareExport`. Throws ExportCancelledError, ExportTooLargeError,
 * ExportLowSpaceError (too little free space before packing, or a write that
 * failed because the disk is full) or ExportCheckFailedError; the partial file
 * is always removed first.
 */
export async function runExport(opts: { onProgress?: (p: ExportProgress) => void; signal?: { aborted: boolean } } = {}): Promise<ExportResult> {
  cleanupExports();
  const snapshot = await withServerRecords(exportSnapshot(), opts.signal);
  if (opts.signal?.aborted) throw new ExportCancelledError();
  const estimate = estimateExportBytes(snapshot);
  if (estimate > MAX_EXPORT_BYTES) throw new ExportTooLargeError();
  try {
    if (Paths.availableDiskSpace < estimate * 1.1 + 50_000_000) throw new ExportLowSpaceError();
  } catch (e) {
    if (e instanceof ExportLowSpaceError) throw e; // unknown free space: carry on and let the write decide
  }

  const dir = exportsDir();
  const fileName = `${EXPORT_FORMAT}-${snapshot.generatedAt.slice(0, 10)}.zip`;
  const file = new File(dir, fileName);

  let sink: (ByteSink & { close(): void }) | null = null;
  try {
    dir.create({ intermediates: true, idempotent: true });
    file.create({ overwrite: true });
    sink = fileSink(file);
    const packed = await packExport(snapshot, {
      readFile: (uri) => new File(uri).bytes(),
      sha256,
      renderPdf: (html) => renderPdf(html, snapshot.locale),
      sink,
      signal: opts.signal,
      yieldToUi: nextTurn,
      onProgress: (p) => opts.onProgress?.({ phase: p.phase, fraction: p.fraction * PACK_SHARE }),
    });
    sink.close();
    sink = null;

    const reader = fileReader(file);
    let check;
    try {
      check = await verifyExport(
        reader,
        packed.manifest,
        packed.manifestSha256,
        sha256,
        (f) => opts.onProgress?.({ phase: 'checking', fraction: PACK_SHARE + f * (1 - PACK_SHARE) }),
        opts.signal,
      );
    } finally {
      reader.close();
    }
    if (opts.signal?.aborted) throw new ExportCancelledError();
    if (!check.ok) throw new ExportCheckFailedError(check.problems);

    return {
      uri: file.uri,
      fileName,
      bytes: packed.bytesWritten,
      entries: packed.manifest.counts.entries,
      recordings: packed.manifest.counts.audio,
      books: packed.manifest.counts.books,
      mismatched: packed.mismatched.length,
      photosHeldBack: packed.photosHeldBack.length,
    };
  } catch (e) {
    try {
      sink?.close();
    } catch {
      // already closed
    }
    deleteQuietly(file);
    // A full disk partway through says so, like the check before packing (BL-388); every other error is passed on as it was.
    throw isOutOfSpace(e) ? new ExportLowSpaceError() : e;
  }
}

/**
 * Opens the share sheet (Save to Files, AirDrop, Mail). The temporary ZIP is
 * deleted when the sheet closes, whatever the person chose (DATA-REQ-056).
 */
export async function shareExport(result: Pick<ExportResult, 'uri'>, dialogTitle?: string): Promise<void> {
  try {
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(result.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle });
    }
  } finally {
    deleteQuietly(new File(result.uri));
  }
}
