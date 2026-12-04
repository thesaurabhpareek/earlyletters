/**
 * What goes into an export, decided from a snapshot of the phone's data
 * (DELETION_AND_EXPORT_SPEC 4.1, 4.2; LEGAL-REQ-034; DATA-REQ-050). Pure:
 * no files, no clock, no React Native. `pack.ts` turns this plan into a ZIP;
 * `device.ts` takes the snapshot from the store.
 *
 * Rules:
 * - Every letter on this phone, in book or private, in every book including
 *   hidden ones. Recently deleted letters are left out for now: whether they
 *   belong in an export, always or only when ticked (spec 4.1), is BL-388's
 *   to settle (CR-35). D-085 sets up the 30-day shelf; it does not decide
 *   this. (`listDeleted` exists; export does not read it.) One exception: while an account-deletion
 *   request is open, the snapshot also holds the books the server closed and the Recently deleted letters
 *   (DATA-REQ-053, BL-446; scope.logic.ts). This planner does not care: it plans what it is given.
 * - Own letters carry raw transcript, its SHA-256, machine edits and engine
 *   version. Other people's letters carry only what the book shows (4.1).
 * - Original recordings, byte for byte, each named and labelled by its own
 *   container (`.m4a`, `audio/mp4`; `.aac`, `audio/aac`; ADR 0027). A
 *   recording that is not on this phone is listed with `audio_missing`.
 * - The printable book holds the letters in the book that have words. A quiet-day mark never prints
 *   (D-084), even if an old row says it is in the book.
 * - A quiet-day mark is exported as a row in entries.json with `final_text: ''` (the whole history
 *   stays complete) and a small letters/ file with the date and the label only. Old rows that hold
 *   the former template sentence export the same way: the sentence is not a person's words.
 * - Other versions of the exporter's own words that the phone keeps and the letter does not show
 *   (conflict copies, F16-REQ-023) go in data/other-versions.json, word for word, until the author picks.
 * - Letters that are waiting (held at the Keep step, waiting to be read back, typed and not kept; PL-2,
 *   F14-REQ-039, schema 1.6.0) go in waiting/ and data/waiting.json: the person's own words (typed, or
 *   exactly as heard) and the original recording, byte for byte. Never a machine-tidied version: nothing
 *   was kept, so there is no verified edit set. Free in every plan state, like the rest of the export.
 * - A letter's picture (1.7.0, ADR 0028 D2) goes in photos/<entry id>/<media id>.jpg: the stored copy, byte for byte,
 *   which already carries no metadata. The letter's words and its text file never change because of it.
 *   pack.ts holds back any picture whose bytes are not the stored copy or carry metadata (NS-01-R6, BL-1410).
 * - Recordings on this phone in no letter or draft (1.8.0, BL-388; the sweep's `orphan_audio`) go in not-in-the-book/,
 *   byte for byte, and data/not_in_the_book.json; one that is gone or could not be read is listed with no file. They have no
 *   author, so who gets them is decided when the snapshot is taken; this planner plans what it is given.
 */
import { brand } from '@scribe/brand';
import { book as bookWords } from '@scribe/content';
import { ageOn, chapterOf, renderTemplate } from '@scribe/core';
import { containerOfRecording, RECORDING_FILES } from '../capture/recording-file';
import type { RECORDING_EXTENSIONS } from '../capture/sweep.logic';
import { childLabel, copy } from '../copy';
import { pageProvenanceKey } from '../provenance';
import { dayDate, entryDayDate, entryLetterDateline, isMonthOnly, isoOf } from '../dates';
import { restorable, type ReviewSaved } from '../capture/review-persist.logic';
import type { Child, Draft, Entry } from '../store';
import { exportCopy } from './copy';
import {
  EXPORT_FORMAT,
  EXPORT_SCHEMA_VERSION,
  exportJsonSchema,
  type AccountFile,
  type ChildrenFile,
  type EntriesFile,
  type ExportAudio,
  type ExportEntry,
  type ExportConsentHistory,
  type ExportProfile,
  type ExportDictionaryTerm,
  type ExportMachineEdit,
  type OtherVersionsFile,
  type ExportPhoneConsent,
  type NotInTheBookFile,
  type ExportWaitingLetter,
  type WaitingFile,
  type WaitingReason,
} from './schema';

export interface SnapshotChild extends Child {
  hidden: boolean;
  /** The exporter's role in this book (the server's member list; a book only on this phone is theirs). */
  role: 'parent' | 'contributor';
}

export interface SnapshotEntry extends Entry {
  /** Written by the person making the export. */
  own: boolean;
  /** The recording file exists on this phone. */
  audioOnPhone: boolean;
  /** Its size on disk, when known (progress and space checks). */
  audioSizeOnPhone: number | null;
  /** The letter's kept picture on this phone (1.7.0), or null/absent when it has none. */
  photo?: SnapshotPhoto | null;
}

/** A letter's picture as the phone keeps it (the `entry_media` row and its file; ADR 0028 D1). */
export interface SnapshotPhoto {
  mediaId: string;
  /** Where the stored copy is on this phone. */
  uri: string;
  /** The file exists on this phone. */
  onPhone: boolean;
  /** Size and SHA-256 of the stored copy when it was kept (`entry_media.bytes`, `.sha256`). */
  bytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  /** The parent's own words and place for the picture, as typed. */
  text: string | null;
  place: string | null;
}

/** A version of an own letter's words kept on this phone that the letter does not show (a conflict copy). */
export interface SnapshotOtherVersion {
  entryId: string;
  finalText: string;
  editLevel: string;
  machineEdits: unknown[];
  keptAt: string;
}

/** A letter that is waiting on this phone (a draft not being let go), with its file's state (1.6.0). */
export interface SnapshotWaiting extends Draft {
  /** The recording file exists on this phone. */
  audioOnPhone: boolean;
  /** Its size on disk, when known. */
  audioSizeOnPhone: number | null;
  /** The person's own words from Review's Change words, kept on the draft (v9, #522); null when they changed nothing. */
  changedWords?: string | null;
}

/** A recording on this phone in no letter or draft (the sweep's `orphan_audio` row and its file; 1.8.0, BL-388). */
export interface SnapshotOrphan {
  fileName: string;
  /** Its size as the sweep noted it when it found the file (`orphan_audio.bytes`). */
  bytes: number | null;
  foundAt: string;
  /** Where it is on this phone (a folder the sweep lists), or null when none holds it now. */
  uri: string | null;
  /** The file exists on this phone. */
  onPhone: boolean;
}

/** The phone's consent choices for account.json (schema 1.1.0). */
export function phoneConsent(ageConfirmed: boolean, usage: string | null | undefined): ExportPhoneConsent {
  return { age_confirmed: ageConfirmed, usage_sharing: usage === 'granted' || usage === 'denied' ? usage : 'not_answered' };
}

export interface ExportSnapshot {
  /** ISO instant the export was made. */
  generatedAt: string;
  appVersion: string;
  engineVersion: number;
  /** English locale for dates (lib/dates). */
  locale: string;
  plan: 'free' | 'plus';
  signedIn: boolean;
  children: SnapshotChild[];
  entries: SnapshotEntry[];
  /** Letters that are waiting (1.6.0, PL-2). Absent or empty: no waiting/ folder and no waiting.json. */
  waiting?: SnapshotWaiting[];
  /** Recordings in no letter or draft (1.8.0). Absent or empty: no not-in-the-book/, no json, no README section. */
  orphans?: SnapshotOrphan[];
  /** Conflict copies (F16-REQ-023). Absent or empty: no other-versions file. */
  otherVersions?: SnapshotOtherVersion[];
  /** For account.json: the consent choices this phone holds (never a server record). */
  consent: ExportPhoneConsent;
  /** For account.json (1.3.0): the server's consent record, or why it is not here. */
  consentHistory: ExportConsentHistory;
  /** For account.json (1.4.0): the person's own profile from the server, or why it is not here. */
  profile: ExportProfile;
  /** For account.json (1.3.0): the words spelled your way, as kept on this phone (each book's child name and your signature). */
  dictionary: ExportDictionaryTerm[];
}

/** The exporter's role for the manifest: parent when they are a parent of any book here, or there are none. */
export function exporterRole(children: readonly Pick<SnapshotChild, 'role'>[]): 'parent' | 'contributor' {
  return children.length === 0 || children.some((c) => c.role === 'parent') ? 'parent' : 'contributor';
}

export interface TextFile {
  path: string;
  text: string;
  mediaType: string;
}

export interface AudioJob {
  entryId: string;
  uri: string;
  path: string;
  /** The recording's own media type (`audio/mp4` or `audio/aac`). */
  mediaType: ExportAudio['media_type'];
  recordedSha256: string | null;
  durationMs: number | null;
  sizeHint: number | null;
}

/** One picture to copy into the export (1.7.0). */
export interface PhotoJob {
  entryId: string;
  uri: string;
  path: string;
  /** The stored copy's hash from `entry_media`: the exported bytes must match it, or the picture is held back. */
  storedSha256: string;
  sizeHint: number;
  width: number | null;
  height: number | null;
  text: string | null;
  place: string | null;
}

/** One recording in no letter or draft to copy into not-in-the-book/ (1.8.0). */
export interface OrphanJob {
  fileName: string;
  uri: string;
  path: string;
  /** From the file's extension: a stray file may be any container the sweep counts as a recording. */
  mediaType: string;
  sizeHint: number | null;
}

export interface BookJob {
  childId: string;
  path: string;
  /** HTML for expo-print (serif, cover, month chapters). */
  html: string;
  letters: number;
}

export interface AudioResult {
  sha256: string;
  bytes: number;
}

export interface ExportPlan {
  /** Written first: README, schema, letters, then waiting/ text files. index.html is planned here but written after the pictures (`readerFor`). */
  textFiles: TextFile[];
  books: BookJob[];
  audio: AudioJob[];
  /** Recordings of waiting letters (1.6.0), under waiting/; `entryId` is the draft id. */
  waitingAudio: AudioJob[];
  /** Letters' pictures (1.7.0), under photos/. */
  photos: PhotoJob[];
  /** Recordings in no letter or draft (1.8.0), under not-in-the-book/. */
  orphanAudio: OrphanJob[];
  /**
   * The offline reader showing only the pictures actually written (entry ids). `textFiles` holds the reader as planned,
   * with every picture; pack.ts writes this one instead, after the pictures, so a picture held back at the last guard
   * (NS-01-R6) never leaves a broken image in index.html.
   */
  readerFor: (written: ReadonlySet<string>) => string;
  /**
   * The README with or without the PICTURES section. `textFiles` holds it as planned; pack.ts writes this one, with the
   * section only when a picture has already passed the last guard, so the README never describes a photos/ folder
   * that is not in the export.
   */
  readmeFor: (withPhotos: boolean) => string;
}

export const MEDIA = {
  txt: 'text/plain; charset=utf-8',
  json: 'application/json',
  html: 'text/html; charset=utf-8',
  pdf: 'application/pdf',
} as const;

// A book with no name reads "your child" (NX-31-R3); the stored name stays empty.
const fill = (text: string, values: Record<string, string | number>) =>
  renderTemplate(text, { app: brand.name, ...values, ...(typeof values.child === 'string' ? { child: childLabel(values.child) } : {}) });

// ── Names and paths ──────────────────────────────────────────────────────

/** A file or folder name that is safe on macOS, Windows and Linux. Keeps every script (Devanagari, Arabic, Chinese). */
export function safeSegment(name: string, fallback: string): string {
  const cleaned = name
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const short = [...cleaned].slice(0, 60).join('').trim();
  return short || fallback;
}

/** One folder name per child; two children with the same name get their id added. */
export function childFolders(children: Pick<Child, 'id' | 'name'>[]): Map<string, string> {
  const base = children.map((c) => safeSegment(c.name, `book-${c.id.slice(0, 8)}`));
  const out = new Map<string, string>();
  children.forEach((c, i) => {
    const clash = base.filter((b) => b.toLowerCase() === base[i].toLowerCase()).length > 1;
    out.set(c.id, clash ? `${base[i]}-${c.id.slice(0, 8)}` : base[i]);
  });
  return out;
}

/** A recording's extension and media type in the export, from its stored file name (ADR 0027). No name means M4A, as before. */
export function recordingFileOf(audioUri: string | null | undefined): { extension: string; mimeType: ExportAudio['media_type'] } {
  const { extension, mimeType } = RECORDING_FILES[containerOfRecording(audioUri)];
  return { extension, mimeType };
}

export const audioPath = (entryId: string, audioUri?: string | null) => `audio/${entryId}${recordingFileOf(audioUri).extension}`;

/** A waiting letter's files (1.6.0). */
export const waitingAudioPath = (draftId: string, audioUri?: string | null) => `waiting/${draftId}${recordingFileOf(audioUri).extension}`;
export const waitingTextPath = (draftId: string) => `waiting/${draftId}.txt`;

/** A picture's place in the export (ADR 0028 D2 and Q3): one folder per letter, the picture named by its own id. */
/** A pixel size the schema can state: a whole number of at least 1, else unknown (a JPEG may declare 0). */
const pixels = (n: number | null): number | null => (Number.isInteger(n) && (n as number) >= 1 ? n : null);

export const exportPhotoPath = (entryId: string, mediaId: string) => `photos/${entryId}/${mediaId}.jpg`;

/** The picture goes in when the letter has one and its stored copy is on this phone. */
const photoOf = (e: SnapshotEntry): SnapshotPhoto | null => (e.photo && e.photo.onPhone ? e.photo : null);

export function letterPath(folder: string, e: Pick<Entry, 'id' | 'occurredOn' | 'occurredPrecision'>): string {
  // A month-only letter's name carries no day: its stored day is only where its month of age starts (1.5.0).
  const day = isMonthOnly(e) ? e.occurredOn.slice(0, 7) : e.occurredOn.slice(0, 10);
  return `letters/${folder}/${e.occurredOn.slice(0, 7)}/${day}_${e.id}.txt`;
}

/** Oldest first, the way a book reads. */
export function oldestFirst<T extends Pick<Entry, 'occurredOn' | 'capturedAt' | 'id'>>(entries: T[]): T[] {
  return [...entries].sort(
    (a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.capturedAt.localeCompare(b.capturedAt) || a.id.localeCompare(b.id),
  );
}

// ── Per-letter facts ─────────────────────────────────────────────────────

const signsAsOf = (e: Entry, child: Child) => e.authorSignsAs ?? child.signsAs;
const spoken = (e: Entry) => e.captureMode !== 'typed';
const waiting = (e: Entry) => e.transcriptStatus === 'waiting';
const quiet = (e: Pick<Entry, 'kind'>) => e.kind === 'not_much';
/** What the printable book may hold: kept in the book, has words, is not a quiet-day mark. */
const printable = (e: Entry) => e.inBook && !quiet(e) && !waiting(e) && e.finalText.trim().length > 0;
/** The words an exported row carries. A quiet-day mark has none, whatever an old row stored. */
const wordsOf = (e: Entry) => (quiet(e) ? '' : e.finalText);

/**
 * The one rule for what a letter's words may be called (lib/provenance.ts, D-086), the letter page's rule: another
 * person's letter has no raw words on this phone, so the file says only that it was spoken and never guesses at fixes
 * (P5 critics' pass, S8).
 */
function provenance(e: SnapshotEntry): string {
  return copy.book.provenance[pageProvenanceKey(e, { own: e.own })];
}

/** Month of age (0 = the first weeks), or null before birth or with no birthday ("Before You"). */
export function monthOf(child: Pick<Child, 'birthday'>, iso: string): number | null {
  if (!child.birthday) return null;
  if (ageOn(child.birthday, iso).days < 0) return null;
  return chapterOf(child.birthday, iso);
}

export function chapterName(month: number | null): string {
  if (month === null) return copy.book.beforeYouChapter;
  if (month === 0) return copy.book.chapterNewborn;
  return fill(copy.book.chapterTitle, { month });
}

/** Year of the book a month falls in (Before You and months 0 to 11 are Year 1). */
export const yearOf = (month: number | null) => (month === null ? 1 : Math.floor(month / 12) + 1);

export function audioMissingReason(e: SnapshotEntry): 'not_on_this_device' | null {
  if (!spoken(e)) return null;
  if (!e.own) return 'not_on_this_device'; // v1.0: a family member's recording stays on their phone (D-032)
  if (!e.audioUri) return null; // "Keep recordings" was off: there never was a file
  return e.audioOnPhone ? null : 'not_on_this_device';
}

function letterText(e: SnapshotEntry, child: SnapshotChild, locale: string): string {
  const l = exportCopy.letterFile;
  // A quiet-day mark: the date and the label only. No author, no words, no signature (D-084).
  if (quiet(e)) return `${l.date}: ${entryLetterDateline(child, e, locale)}\n\n${copy.book.quietDay.label}\n`;
  const lines = [
    `${l.to}: ${childLabel(child.name)}`,
    `${l.from}: ${signsAsOf(e, child)}`,
    `${l.date}: ${entryLetterDateline(child, e, locale)}`,
  ];
  if (!waiting(e)) lines.push(`${l.how}: ${provenance(e)}`);
  if (spoken(e)) {
    // Own letter: the file here, or a note that it is not on this phone. No line when no recording was kept.
    const where = !e.own ? l.recordingElsewhere : !e.audioUri ? null : e.audioOnPhone ? audioPath(e.id, e.audioUri) : l.recordingElsewhere;
    if (where) lines.push(`${l.recording}: ${where}`);
  }
  lines.push(`${l.inBook}: ${e.inBook ? l.yes : l.no}`);
  const body = waiting(e) ? l.waitingForWords : e.finalText;
  let text = `${lines.join('\n')}\n\n${body}\n`;
  if (e.own && spoken(e) && !waiting(e) && e.rawTranscript && e.rawTranscript !== e.finalText) {
    text += `\n\n${l.exactlyHeard}:\n${e.rawTranscript}\n`;
  }
  return text;
}

// ── Waiting letters (1.6.0, PL-2) ────────────────────────────────────────

const draftSpoken = (d: Pick<Draft, 'captureMode'>) => d.captureMode !== 'typed';
const has = (s: string | null | undefined): s is string => typeof s === 'string' && s.trim().length > 0;

/** Why a letter is waiting. A held letter is held whatever else is true of it. */
export function waitingReason(d: SnapshotWaiting): WaitingReason {
  if (d.held) return 'held_at_keep';
  if (d.state === 'unrecoverable') return 'unrecoverable';
  if (!draftSpoken(d)) return 'typed_draft';
  return has(d.rawTranscript) ? 'not_read_back' : 'waiting_for_words';
}

/**
 * The person's own Change words for a waiting letter, only when Review would still show them (#522): saved on the
 * draft's current words. Review's own rule, `restorable` on the words Review opens with (typed text when there is
 * any, else the raw transcript; review.tsx), so words changed later (more typing on Write, a new transcript) leave
 * stale Change words out of the export, exactly as Review leaves them out.
 */
export function waitingChangedWords(saved: ReviewSaved | null, d: Pick<Draft, 'typedText' | 'rawTranscript'>): string | null {
  const typed = d.typedText != null && d.typedText.trim().length > 0;
  return restorable(saved, typed ? d.typedText! : (d.rawTranscript ?? ''))?.text ?? null;
}

/** The recording goes in when it is a spoken take with a file on this phone that is not known to be empty. */
const waitingHasAudio = (d: SnapshotWaiting) => draftSpoken(d) && !!d.audioUri && d.audioOnPhone && d.state !== 'unrecoverable';

function waitingAudioMissing(d: SnapshotWaiting): 'not_on_this_device' | 'empty' | null {
  if (!draftSpoken(d) || waitingHasAudio(d)) return null;
  if (d.state === 'unrecoverable') return 'empty';
  return d.audioUri ? 'not_on_this_device' : null;
}

/** The waiting letters that belong to a book in this export, oldest first. A take being let go or still recording never. */
export function waitingOf(snapshot: Pick<ExportSnapshot, 'waiting' | 'children'>): SnapshotWaiting[] {
  const books = new Set(snapshot.children.map((c) => c.id));
  return [...(snapshot.waiting ?? [])]
    .filter((d) => books.has(d.childId) && d.state !== 'discarding' && d.state !== 'recording')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/**
 * The day a waiting letter is about: the day the parent chose, else the phone's own local day of when it was made, the
 * day Review gives it when it is kept (review.tsx `todayISO(new Date(draft.createdAt))`; `isoOf` is the same local-day
 * rule). Never the UTC day: 8 pm in California is the next day in UTC.
 */
const waitingDay = (d: Pick<Draft, 'occurredOn' | 'createdAt'>) => d.occurredOn ?? isoOf(new Date(d.createdAt));

/** waiting/<id>.txt: header lines, then the person's own words (typed, then exactly as heard). */
function waitingText(d: SnapshotWaiting, child: SnapshotChild, locale: string): string {
  const l = exportCopy.letterFile;
  const w = exportCopy.waitingFile;
  const lines = [
    `${l.to}: ${childLabel(child.name)}`,
    `${l.from}: ${child.signsAs}`,
    `${l.date}: ${entryLetterDateline(child, { occurredOn: waitingDay(d), occurredPrecision: d.occurredPrecision ?? 'day' }, locale)}`,
  ];
  if (waitingHasAudio(d)) lines.push(`${l.recording}: ${waitingAudioPath(d.id, d.audioUri)}`);
  lines.push(`${w.status}: ${w.reasons[waitingReason(d)]}`);
  const parts: string[] = [];
  if (has(d.changedWords)) parts.push(`${w.changed}:\n${d.changedWords}`);
  if (has(d.typedText)) parts.push(draftSpoken(d) || has(d.changedWords) ? `${w.typed}:\n${d.typedText}` : d.typedText);
  if (draftSpoken(d) && has(d.rawTranscript)) parts.push(`${l.exactlyHeard}:\n${d.rawTranscript}`);
  return `${lines.join('\n')}\n${parts.length ? `\n${parts.join('\n\n')}\n` : ''}`;
}

// ── Recordings not in the book (1.8.0, BL-388) ──────────────────────────

const binary = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Oldest found first, then by name: plain `<`, the store's binary `ORDER BY found_at, file_name` for any ASCII name. */
export const orphansOf = (snapshot: Pick<ExportSnapshot, 'orphans'>): SnapshotOrphan[] =>
  [...(snapshot.orphans ?? [])].sort((a, b) => binary(a.foundAt, b.foundAt) || binary(a.fileName, b.fileName));

const ORPHAN_MEDIA = {
  m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', caf: 'audio/x-caf', wav: 'audio/wav', '3gp': 'audio/3gpp', webm: 'audio/webm',
} as const satisfies Record<(typeof RECORDING_EXTENSIONS)[number], string>;
export const orphanMediaType = (name: string): string =>
  ORPHAN_MEDIA[(/\.([^./]+)$/.exec(name)?.[1].toLowerCase() ?? '') as keyof typeof ORPHAN_MEDIA] ?? 'application/octet-stream';

/**
 * not-in-the-book/<file name>: the name as stored (`recording-<UUID>.m4a`), with any character a computer cannot use
 * in a name replaced, and a number added before the extension if two names would be the same file (`used`, any case).
 */
export function notInTheBookPath(fileName: string, used: Set<string>): string {
  const safe = fileName.normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').replace(/^\./, '_') || 'recording';
  let name = safe;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = safe.replace(/(\.[^.]*)?$/, `-${n}$1`);
  used.add(name.toLowerCase());
  return `not-in-the-book/${name}`;
}

// ── HTML helpers ─────────────────────────────────────────────────────────

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Paragraphs from a letter's text: blank lines split paragraphs, single newlines stay as line breaks. */
export function paragraphs(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p dir="auto">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

const SERIF = 'ui-serif, "New York", "Iowan Old Style", Georgia, "Noto Serif", "Times New Roman", serif';
const SANS = '-apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

function chaptersOf(child: SnapshotChild, entries: SnapshotEntry[]): { month: number | null; entries: SnapshotEntry[] }[] {
  const groups = new Map<string, { month: number | null; entries: SnapshotEntry[] }>();
  for (const e of oldestFirst(entries)) {
    const month = monthOf(child, e.occurredOn);
    const key = month === null ? 'before' : String(month);
    const g = groups.get(key) ?? { month, entries: [] };
    g.entries.push(e);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => (a.month ?? -1) - (b.month ?? -1));
}

/**
 * ` lang="xx"` for a letter written in another language (D-056), so the reader and the print
 * engine pick the right font and line breaking per letter. The page itself stays lang="en".
 * Only a well-formed BCP-47 tag is written; anything else (or no language) adds nothing, so a
 * stored value can never break out of the attribute.
 */
export function langAttr(e: { language?: string | null }): string {
  const tag = e.language?.trim();
  return tag && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(tag) ? ` lang="${tag}"` : '';
}

// ── The offline reader (index.html) ──────────────────────────────────────

function indexHtml(snapshot: ExportSnapshot, folders: Map<string, string>, written?: ReadonlySet<string>): string {
  const r = exportCopy.reader;
  const c = brand.colors;
  const sections = snapshot.children
    .map((child) => {
      const mine = snapshot.entries.filter((e) => e.childId === child.id);
      if (mine.length === 0) return '';
      const chapters = chaptersOf(child, mine)
        .map(
          (ch) => `<h3>${escapeHtml(chapterName(ch.month))}</h3>\n${ch.entries
            .map((e) => {
              if (quiet(e)) {
                return `<article class="mark">
<p class="date">${escapeHtml(entryDayDate(child, e, snapshot.locale))} &middot; ${escapeHtml(copy.book.quietDay.label)}</p>
<p class="file"><a href="${encodeURI(letterPath(folders.get(child.id)!, e))}">${escapeHtml(letterPath(folders.get(child.id)!, e))}</a></p>
</article>`;
              }
              const missing = audioMissingReason(e);
              const audio =
                spoken(e) && e.own && e.audioUri && e.audioOnPhone
                  ? `<audio controls preload="none" src="${audioPath(e.id, e.audioUri)}"></audio>`
                  : missing
                    ? `<p class="note">${escapeHtml(r.recordingNotHere)}</p>`
                    : '';
              const body = waiting(e) ? `<p class="note">${escapeHtml(exportCopy.letterFile.waitingForWords)}</p>` : paragraphs(e.finalText);
              return `<article${langAttr(e)}>
<p class="date">${escapeHtml(entryDayDate(child, e, snapshot.locale))}${e.inBook ? '' : ` <span class="tag">${escapeHtml(r.privateLabel)}</span>`}</p>
${!written || written.has(e.id) ? figure(e) : ''}${body}
<p class="sig" dir="auto">${escapeHtml(fill(copy.book.signature, { signsAs: signsAsOf(e, child) }))}</p>
${audio}
<p class="file"><a href="${encodeURI(letterPath(folders.get(child.id)!, e))}">${escapeHtml(letterPath(folders.get(child.id)!, e))}</a></p>
</article>`;
            })
            .join('\n')}`,
        )
        .join('\n');
      return `<section>\n<h2 dir="auto">${escapeHtml(child.name.trim() ? fill(r.title, { child: child.name }) : bookWords.indexTitleNoName)}</h2>\n${chapters}\n</section>`;
    })
    .filter(Boolean)
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(brand.name)}</title>
<style>
body{margin:0 auto;max-width:42rem;padding:2rem 1.25rem 4rem;background:${c.paper};color:${c.ink};font-family:${SERIF};font-size:1.15rem;line-height:1.6}
h1,h2,h3{font-weight:500;line-height:1.25}h1{font-size:2rem}h2{font-size:1.6rem;margin-top:3rem}h3{font-size:1.2rem;color:${c.accent};margin-top:2.5rem}
article{border-top:1px solid ${c.line};padding:1.25rem 0}article.mark{padding:.5rem 0}article.mark p{margin:.15rem 0}
.date,.note,.file,.intro{font-family:${SANS};font-size:.85rem;color:${c.inkMuted}}
.tag{border:1px solid ${c.line};border-radius:999px;padding:0 .5rem;margin-inline-start:.5rem}
.sig{text-align:end;font-style:italic}
audio{width:100%;margin:.5rem 0}
figure{margin:.75rem 0}figure img{display:block;max-width:100%;height:auto;border-radius:.5rem}figcaption{font-family:${SANS};font-size:.85rem;color:${c.inkMuted};margin-top:.35rem}
a{color:${c.accent}}
@media (prefers-color-scheme: dark){body{background:${c.paperDark};color:${c.inkDark}}article{border-color:${c.lineDark}}.date,.note,.file,.intro{color:${c.inkMutedDark}}h3,a{color:${c.accentDark}}}
</style>
</head>
<body>
<h1>${escapeHtml(brand.name)}</h1>
<p class="intro">${escapeHtml(r.intro)}</p>
${sections}
</body>
</html>
`;
}

/**
 * The picture above the letter in the offline reader (1.7.0): the file in photos/, with the parent's own words and place
 * under it when they typed any. Nothing else is said about it.
 */
function figure(e: SnapshotEntry): string {
  const p = photoOf(e);
  if (!p) return '';
  const caption = [p.text, p.place].filter((s): s is string => has(s)).map(escapeHtml).join(' &middot; ');
  return `<figure><img src="${encodeURI(exportPhotoPath(e.id, p.mediaId))}" alt="${escapeHtml(p.text ?? '')}">${caption ? `<figcaption dir="auto">${caption}</figcaption>` : ''}</figure>\n`;
}

// ── The printable book (expo-print HTML) ─────────────────────────────────

export type Paper = { width: number; height: number; name: 'letter' | 'a4' };

/** US Letter where people print on it, A4 elsewhere (points, for expo-print). */
export function paperFor(locale: string): Paper {
  const region = /[-_]([A-Za-z]{2})\b/.exec(locale)?.[1]?.toUpperCase();
  const letter = ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'GT', 'CR', 'PR', 'PA', 'DO', 'SV'];
  return region && letter.includes(region) ? { width: 612, height: 792, name: 'letter' } : { width: 595, height: 842, name: 'a4' };
}

export function bookHtml(child: SnapshotChild, entries: SnapshotEntry[], locale: string): string {
  const c = brand.colors;
  const inBook = entries.filter(printable);
  const chapters = chaptersOf(child, inBook);
  const years = [...new Set(chapters.map((ch) => yearOf(ch.month)))];
  const named = child.name.trim() !== '';
  const subtitle = named
    ? years.length === 1
      ? fill(bookWords.coverSubtitle, { child: child.name, n: years[0] })
      : fill(exportCopy.pdf.coverSubtitleAll, { child: child.name })
    : years.length === 1
      ? fill(bookWords.coverSubtitleNoName, { n: years[0] })
      : bookWords.coverSubtitleAllNoName;
  const about = bookWords.aboutThisBook;
  let lastYear = 0;
  const body = chapters
    .map((ch) => {
      const year = yearOf(ch.month);
      const yearHead = years.length > 1 && year !== lastYear ? `<p class="year">${escapeHtml(fill(exportCopy.pdf.yearHeading, { n: year }))}</p>` : '';
      lastYear = year;
      const letters = ch.entries
        .map(
          (e) => `<article${langAttr(e)}>
<p class="date">${escapeHtml(entryLetterDateline(child, e, locale))}</p>
${paragraphs(e.finalText)}
<p class="sig" dir="auto">${escapeHtml(fill(copy.book.signature, { signsAs: signsAsOf(e, child) }))}</p>
</article>`,
        )
        .join('\n');
      return `<section class="chapter">\n${yearHead}<h2>${escapeHtml(chapterName(ch.month))}</h2>\n${letters}\n</section>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
@page{margin:0}
html,body{margin:0;padding:0;background:#fff;color:${c.ink};font-family:${SERIF};font-size:12.5pt;line-height:1.55;-webkit-print-color-adjust:exact}
.cover{height:9in;display:flex;flex-direction:column;justify-content:center;text-align:center;page-break-after:always;break-after:page}
.cover h1{font-size:34pt;font-weight:400;letter-spacing:.5pt;margin:0 0 14pt}
.cover .sub{font-size:16pt;font-style:italic;color:${c.accent};margin:0}
.cover .ded{font-size:12pt;color:${c.inkMuted};margin-top:48pt}
.about{page-break-after:always;break-after:page;padding-top:1.5in}
.about h2{font-size:16pt;font-weight:500}
.about p{color:${c.inkMuted}}
.chapter{page-break-before:always;break-before:page}
.year{font-size:11pt;letter-spacing:2pt;text-transform:uppercase;color:${c.inkMuted};margin:0 0 6pt}
.chapter h2{font-size:22pt;font-weight:400;color:${c.accent};margin:0 0 18pt;padding-bottom:8pt;border-bottom:0.75pt solid ${c.line}}
article{margin:0 0 22pt;break-inside:avoid-page}
article p{margin:0 0 8pt;orphans:3;widows:3}
.date{font-size:9.5pt;letter-spacing:.4pt;color:${c.inkMuted};margin-bottom:6pt}
.sig{text-align:end;font-style:italic;margin-top:6pt}
.colophon{page-break-before:always;break-before:page;padding-top:3in;text-align:center;font-size:10pt;color:${c.inkMuted}}
</style>
</head>
<body>
<div class="cover">
<h1>${escapeHtml(brand.name)}</h1>
<p class="sub" dir="auto">${escapeHtml(subtitle)}</p>
<p class="ded" dir="auto">${escapeHtml(named ? fill(bookWords.dedication, { child: child.name }) : bookWords.dedicationNoName)}</p>
</div>
<div class="about">
<h2>${escapeHtml(about.title)}</h2>
<p dir="auto">${escapeHtml(named ? fill(about.body, { child: child.name }) : about.bodyNoName)}</p>
</div>
${body}
<p class="colophon">${escapeHtml(fill(bookWords.colophon, {}))}</p>
</body>
</html>
`;
}

// ── Plan and data files ──────────────────────────────────────────────────

function readme(snapshot: ExportSnapshot, withPhotos: boolean): string {
  // The pictures section only when this export holds a picture, so an export with none reads as it did before 1.7.0.
  // It goes before KEEPING IT SAFE, so the README still ends on the format line.
  // The recordings not in the book (1.8.0) the same way, only when the phone lists one, after the pictures.
  const lines: string[] = [...exportCopy.readme];
  const before = (section: readonly string[]) => {
    const at = lines.indexOf('KEEPING IT SAFE');
    if (at < 1) throw new Error('export README: the KEEPING IT SAFE heading a section goes before is missing');
    lines.splice(at - 1, 0, ...section);
  };
  if (withPhotos) before(exportCopy.readmePhotos);
  if (orphansOf(snapshot).length > 0) before(exportCopy.readmeNotInTheBook);
  return (
    lines
      .map((line) =>
        fill(line, {
          date: dayDate(snapshot.generatedAt.slice(0, 10), snapshot.locale),
          format: EXPORT_FORMAT,
          version: EXPORT_SCHEMA_VERSION,
          email: brand.support.email,
        }),
      )
      .join('\r\n') + '\r\n' // CRLF so Notepad on an old Windows machine shows the lines
  );
}

export function planExport(snapshot: ExportSnapshot): ExportPlan {
  const folders = childFolders(snapshot.children);
  const byChild = new Map(snapshot.children.map((c) => [c.id, c]));
  const entries = oldestFirst(snapshot.entries.filter((e) => e.childId && byChild.has(e.childId)));

  const photos: PhotoJob[] = entries.flatMap((e) => {
    const p = photoOf(e);
    if (!p) return [];
    return [{ entryId: e.id, uri: p.uri, path: exportPhotoPath(e.id, p.mediaId), storedSha256: p.sha256, sizeHint: p.bytes, width: p.width, height: p.height, text: p.text, place: p.place }];
  });

  const textFiles: TextFile[] = [
    { path: 'README.txt', text: readme(snapshot, photos.length > 0), mediaType: MEDIA.txt },
    { path: 'schema/export-v1.schema.json', text: `${JSON.stringify(exportJsonSchema, null, 2)}\n`, mediaType: MEDIA.json },
  ];
  for (const e of entries) {
    const child = byChild.get(e.childId!)!;
    textFiles.push({ path: letterPath(folders.get(child.id)!, e), text: letterText(e, child, snapshot.locale), mediaType: MEDIA.txt });
  }
  textFiles.push({ path: 'index.html', text: indexHtml({ ...snapshot, entries }, folders), mediaType: MEDIA.html });
  const readerFor = (written: ReadonlySet<string>) => indexHtml({ ...snapshot, entries }, folders, written);
  const waitingLetters = waitingOf(snapshot);
  for (const d of waitingLetters) {
    textFiles.push({ path: waitingTextPath(d.id), text: waitingText(d, byChild.get(d.childId)!, snapshot.locale), mediaType: MEDIA.txt });
  }

  const books: BookJob[] = [];
  for (const child of snapshot.children) {
    const mine = entries.filter((e) => e.childId === child.id && printable(e));
    if (mine.length === 0) continue;
    books.push({ childId: child.id, path: `book/${folders.get(child.id)}.pdf`, html: bookHtml(child, mine, snapshot.locale), letters: mine.length });
  }

  const audio: AudioJob[] = entries
    .filter((e) => spoken(e) && e.own && e.audioUri && e.audioOnPhone)
    .map((e) => ({
      entryId: e.id,
      uri: e.audioUri!,
      path: audioPath(e.id, e.audioUri),
      mediaType: recordingFileOf(e.audioUri).mimeType,
      recordedSha256: e.audioSha256 ?? null,
      durationMs: e.audioDurationMs ?? null,
      sizeHint: e.audioSizeOnPhone ?? e.audioBytes ?? null,
    }));

  const waitingAudio: AudioJob[] = waitingLetters.filter(waitingHasAudio).map((d) => ({
    entryId: d.id,
    uri: d.audioUri!,
    path: waitingAudioPath(d.id, d.audioUri),
    mediaType: recordingFileOf(d.audioUri).mimeType,
    recordedSha256: d.audioSha256 ?? null,
    durationMs: d.audioDurationMs ?? null,
    sizeHint: d.audioSizeOnPhone ?? d.audioBytes ?? null,
  }));

  const used = new Set<string>();
  const orphanAudio: OrphanJob[] = orphansOf(snapshot)
    .filter((o) => o.onPhone && o.uri)
    .map((o) => ({ fileName: o.fileName, uri: o.uri!, path: notInTheBookPath(o.fileName, used), mediaType: orphanMediaType(o.fileName), sizeHint: o.bytes }));

  const readmeFor = (withPhotos: boolean) => readme(snapshot, withPhotos);
  return { textFiles, books, audio, waitingAudio, photos, orphanAudio, readerFor, readmeFor };
}

/** One recording as a data file writes it, with the hash of the file actually exported. */
function exportedAudio(job: AudioJob, result: AudioResult): ExportAudio {
  return {
    path: job.path,
    sha256: result.sha256,
    bytes: result.bytes,
    duration_ms: job.durationMs,
    codec: 'aac-lc',
    media_type: job.mediaType,
    integrity: !job.recordedSha256 ? 'unchecked' : job.recordedSha256 === result.sha256 ? 'ok' : 'mismatch',
    recorded_sha256: job.recordedSha256,
  };
}

/**
 * entries.json, children.json and account.json, written after the
 * recordings so each one carries the hash of the file actually exported.
 */
export async function dataFiles(
  snapshot: ExportSnapshot,
  plan: ExportPlan,
  audioResults: Map<string, AudioResult>,
  sha256Text: (text: string) => Promise<string>,
  /** Recordings of waiting letters actually written, by draft id (1.6.0). */
  waitingResults: Map<string, AudioResult> = new Map(),
  /** Pictures actually written, by entry id (1.7.0). */
  photoResults: Map<string, AudioResult> = new Map(),
  /** Recordings in no letter actually written, by file name (1.8.0). */
  orphanResults: Map<string, AudioResult> = new Map(),
): Promise<{ files: TextFile[]; audioMissing: number }> {
  const folders = childFolders(snapshot.children);
  const byChild = new Map(snapshot.children.map((c) => [c.id, c]));
  const jobs = new Map(plan.audio.map((j) => [j.entryId, j]));
  const photoJobs = new Map(plan.photos.map((j) => [j.entryId, j]));
  const books = new Map(plan.books.map((b) => [b.childId, b.path]));
  const entries = oldestFirst(snapshot.entries.filter((e) => e.childId && byChild.has(e.childId)));

  const out: ExportEntry[] = [];
  for (const e of entries) {
    const child = byChild.get(e.childId!)!;
    const job = jobs.get(e.id);
    const result = audioResults.get(e.id);
    const audio: ExportAudio | null = job && result ? exportedAudio(job, result) : null;
    // A planned recording that could not be read at packing time is "not on this device" too.
    const missing = audio ? null : job ? 'not_on_this_device' : audioMissingReason(e);
    // A picture is described only when its file went in; one that was held back or could not be read is null.
    const photoJob = photoJobs.get(e.id);
    const photoResult = photoResults.get(e.id);
    const photo: ExportEntry['photo'] =
      photoJob && photoResult
        ? { file: photoJob.path, bytes: photoResult.bytes, sha256: photoResult.sha256, width: pixels(photoJob.width), height: pixels(photoJob.height), text: photoJob.text, place: photoJob.place }
        : null;
    const row: ExportEntry = {
      id: e.id,
      child_id: child.id,
      author: { signs_as: signsAsOf(e, child), is_exporter: e.own },
      kind: e.kind,
      occurred_on: e.occurredOn,
      occurred_precision: isMonthOnly(e) ? 'month' : 'day',
      captured_at: e.capturedAt,
      capture_mode: e.captureMode,
      edit_level: e.editLevel,
      language: null,
      words: waiting(e) ? 'waiting_for_words' : 'ready',
      final_text: wordsOf(e),
      in_book: e.inBook,
      text_file: letterPath(folders.get(child.id)!, e),
      photo,
      audio,
      audio_missing: missing ? { reason: missing } : null,
    };
    if (e.own) {
      row.raw_transcript = e.rawTranscript;
      row.raw_sha256 = await sha256Text(e.rawTranscript);
      row.machine_edits = e.machineEdits.map((m) => ({
        type: m.type,
        start: m.start,
        end: m.end,
        original: m.original,
        replacement: m.replacement,
        source: m.source,
      }));
      row.engine_version = e.engineVersion;
      row.prompt_key = e.promptKey;
      row.sounds_like_me = e.soundsLikeMe;
      row.stt_meta = null;
      row.alignment = null;
    }
    out.push(row);
  }

  const entriesFile: EntriesFile = { schema_version: EXPORT_SCHEMA_VERSION, format: EXPORT_FORMAT, generated_at: snapshot.generatedAt, entries: out };
  const childrenFile: ChildrenFile = {
    schema_version: EXPORT_SCHEMA_VERSION,
    format: EXPORT_FORMAT,
    children: snapshot.children.map((c) => ({
      id: c.id,
      name: c.name,
      birthday: c.birthday,
      due_date: c.dueDate,
      signs_as: c.signsAs,
      signatures: [...new Set(entries.filter((e) => e.childId === c.id).map((e) => signsAsOf(e, c)))],
      hidden: c.hidden,
      book_file: books.get(c.id) ?? null,
    })),
  };
  const accountFile: AccountFile = {
    schema_version: EXPORT_SCHEMA_VERSION,
    format: EXPORT_FORMAT,
    signed_in: snapshot.signedIn,
    plan: snapshot.plan,
    exported_from: 'phone',
    memberships: snapshot.children.map((c) => ({ child_id: c.id, role: c.role, signs_as: c.signsAs })),
    consent_on_this_phone: snapshot.consent,
    consent_history: snapshot.consentHistory,
    profile: snapshot.profile,
    dictionary: snapshot.dictionary,
  };
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  const files: TextFile[] = [
    { path: 'data/children.json', text: json(childrenFile), mediaType: MEDIA.json },
    { path: 'data/entries.json', text: json(entriesFile), mediaType: MEDIA.json },
    { path: 'data/account.json', text: json(accountFile), mediaType: MEDIA.json },
  ];
  const others = snapshot.otherVersions ?? [];
  if (others.length > 0) {
    const otherFile: OtherVersionsFile = {
      schema_version: EXPORT_SCHEMA_VERSION,
      format: EXPORT_FORMAT,
      versions: others.map((o) => ({
        entry_id: o.entryId,
        reason: 'conflict_copy',
        final_text: o.finalText,
        edit_level: o.editLevel,
        machine_edits: o.machineEdits.map(exportEdit),
        kept_at: o.keptAt,
      })),
    };
    files.push({ path: 'data/other-versions.json', text: json(otherFile), mediaType: MEDIA.json });
  }
  const waitingLetters = waitingOf(snapshot);
  if (waitingLetters.length > 0) {
    const waitingJobs = new Map(plan.waitingAudio.map((j) => [j.entryId, j]));
    const rows: ExportWaitingLetter[] = waitingLetters.map((d) => {
      const job = waitingJobs.get(d.id);
      const result = waitingResults.get(d.id);
      const audio = job && result ? exportedAudio(job, result) : null;
      // A planned recording that could not be read at packing time is "not on this device" too.
      const missing = audio ? null : job ? 'not_on_this_device' : waitingAudioMissing(d);
      return {
        id: d.id,
        child_id: d.childId,
        reason: waitingReason(d),
        kind: d.kind === 'note' ? 'note' : 'letter',
        created_at: d.createdAt,
        occurred_on: d.occurredOn ?? null,
        occurred_precision: d.occurredPrecision === 'month' ? 'month' : 'day',
        capture_mode: d.captureMode,
        language: d.language ?? null,
        typed_text: has(d.typedText) ? d.typedText : null,
        raw_transcript: draftSpoken(d) && has(d.rawTranscript) ? d.rawTranscript : null,
        // The person's own words from Review's Change words (#522), never a machine-tidied version.
        changed_words: has(d.changedWords) ? d.changedWords : null,
        text_file: waitingTextPath(d.id),
        audio,
        audio_missing: missing ? { reason: missing } : null,
      };
    });
    const waitingFile: WaitingFile = { schema_version: EXPORT_SCHEMA_VERSION, format: EXPORT_FORMAT, waiting: rows };
    files.push({ path: 'data/waiting.json', text: json(waitingFile), mediaType: MEDIA.json });
  }
  const orphans = orphansOf(snapshot);
  if (orphans.length > 0) {
    // By file name: the `orphan_audio` primary key, so each name is one row (device.ts).
    const orphanJobs = new Map(plan.orphanAudio.map((j) => [j.fileName, j]));
    const notInTheBook: NotInTheBookFile = {
      schema_version: EXPORT_SCHEMA_VERSION,
      format: EXPORT_FORMAT,
      // A file planned but not readable at packing time is listed like one that is gone from this phone: no file.
      recordings: orphans.map((o) => {
        const job = orphanJobs.get(o.fileName);
        const r = orphanResults.get(o.fileName);
        return job && r
          ? { file_name: o.fileName, path: job.path, bytes: r.bytes, sha256: r.sha256, found_at: o.foundAt }
          : { file_name: o.fileName, path: null, bytes: o.bytes, sha256: null, found_at: o.foundAt };
      }),
    };
    files.push({ path: 'data/not_in_the_book.json', text: json(notInTheBook), mediaType: MEDIA.json });
  }
  return {
    files,
    audioMissing: out.filter((e) => e.audio_missing).length,
  };
}

/** One machine edit as the export writes it; a malformed stored edit keeps what it has, never throws. */
function exportEdit(m: unknown): ExportMachineEdit {
  const o = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
  return { type: str(o.type), start: int(o.start), end: int(o.end), original: str(o.original), replacement: str(o.replacement), source: str(o.source) };
}
