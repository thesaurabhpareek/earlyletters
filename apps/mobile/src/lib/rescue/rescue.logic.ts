/**
 * The rescue file's rules, pure (BL-2377; docs/privacy/proposed/bl-2377-rescue-file.md). When a write of Write's or
 * Review's words to scribe.db throws, the screen keeps them in memory; the rescue module also writes them to one small
 * file per draft and surface (`w-<id>.json`, `r-<id>.json`) in Application Support, outside scribe.db, so a kill in
 * the background does not lose them. Here: the file's shape, the fingerprint of the row it was made against (rowSeal),
 * the 30-day limit, and what the launch apply does with one file (`decide`). No disk, no store, no logging.
 *
 * The file holds L4 words. Nothing here logs; the module logs one fixed code and nothing else (index.ts).
 */
import type { Edit } from '@scribe/core';
import { sha256Hex } from '../sha256';

export const RESCUE_FOLDER = 'rescue';
/** A file whose first failure is older than this, or dated in the future, is deleted at launch for every owner. */
export const RESCUE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const RESCUE_TMP_SUFFIX = '.tmp';
export const LOCAL_OWNER = 'local';
/**
 * The owner of a file written before this launch's owner is known (before setOwners runs, or while a session is
 * restoring). Never applied and never adopted as it is: the first known owner takes it (rescue/index.ts setOwner), so
 * words typed while a session restores are not read as an unclaimed `local` file and deleted. Not hex, so never a key.
 */
export const PENDING_OWNER = 'pending';

/** 'w' is Write (typed_text), 'r' is Review (review_*). */
export type Surface = 'w' | 'r';

/** Review's parts still waiting, each the newest full value (lib/capture/review-persist.logic ReviewPatch). */
export interface ReviewWaiting {
  putBack?: Edit[];
  view?: 'fixes' | 'exact';
  text?: string | null;
}

interface Common {
  v: 1;
  /** The owner key (lib/auth/local-claim.ts ownerKey), 'local', or 'pending' until the owner is known. Never a user id. */
  owner: string;
  id: string;
  /** The draft's book when the file was last written. */
  childId: string;
  /** Whether the draft had a row when the write failed. */
  hadRow: boolean;
  /** ISO time of the first failure of the current waiting run (sets the 30-day limit). */
  firstFailedAt: string;
  /** Fingerprint of the fields this surface writes, as the row held them; null when there was no row. */
  rowSeal: string | null;
}

export interface WriteRescueFile extends Common {
  surface: 'w';
  words: string;
  /** What createDraft needs, for a draft with no row yet (Write's first save failed). */
  create: { promptKey: string | null; captureMode: 'typed'; createdAt: string } | null;
}

export interface ReviewRescueFile extends Common {
  surface: 'r';
  /** wordsBase of the words Review shows: setDraftReview refuses without it. */
  base: string;
  waiting: ReviewWaiting;
}

export type RescueFile = WriteRescueFile | ReviewRescueFile;

/** Draft ids are UUIDs; anything else never becomes part of a file name. */
const ID = /^[0-9A-Za-z-]{1,64}$/;
export const validId = (id: string): boolean => ID.test(id);

export function rescueName(surface: Surface, id: string): string {
  return `${surface}-${id}.json`;
}

export function parseRescueName(name: string): { surface: Surface; id: string } | null {
  const m = /^([wr])-([0-9A-Za-z-]{1,64})\.json$/.exec(name);
  return m ? { surface: m[1] as Surface, id: m[2] } : null;
}

export function serializeRescue(file: RescueFile): string {
  return JSON.stringify(file);
}

const isStr = (x: unknown): x is string => typeof x === 'string';
const isEdit = (x: unknown): x is Edit => {
  if (!x || typeof x !== 'object') return false;
  const e = x as Record<string, unknown>;
  return isStr(e.type) && typeof e.start === 'number' && typeof e.end === 'number' && isStr(e.original) && isStr(e.replacement) && isStr(e.source);
};

export type ParsedRescue = { kind: 'ok'; file: RescueFile } | { kind: 'newer' } | { kind: 'corrupt' };

/** Strict: a file that is not exactly the shape written reads as corrupt (it is then deleted, never half applied). */
export function parseRescue(text: string): ParsedRescue {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { kind: 'corrupt' };
  }
  if (!v || typeof v !== 'object') return { kind: 'corrupt' };
  const o = v as Record<string, unknown>;
  if (typeof o.v === 'number' && o.v > 1) return { kind: 'newer' };
  if (o.v !== 1 || !isStr(o.owner) || !o.owner || !isStr(o.id) || !validId(o.id) || !isStr(o.childId) || typeof o.hadRow !== 'boolean') return { kind: 'corrupt' };
  if (!isStr(o.firstFailedAt) || !(o.rowSeal === null || isStr(o.rowSeal))) return { kind: 'corrupt' };
  const common = { v: 1 as const, owner: o.owner, id: o.id, childId: o.childId, hadRow: o.hadRow, firstFailedAt: o.firstFailedAt, rowSeal: o.rowSeal as string | null };
  if (o.surface === 'w') {
    if (!isStr(o.words)) return { kind: 'corrupt' };
    let create: WriteRescueFile['create'] = null;
    if (o.create !== null) {
      const c = o.create as Record<string, unknown> | undefined;
      if (!c || typeof c !== 'object' || !(c.promptKey === null || isStr(c.promptKey)) || c.captureMode !== 'typed' || !isStr(c.createdAt)) return { kind: 'corrupt' };
      create = { promptKey: c.promptKey as string | null, captureMode: 'typed', createdAt: c.createdAt };
    }
    return { kind: 'ok', file: { ...common, surface: 'w', words: o.words, create } };
  }
  if (o.surface === 'r') {
    const w = o.waiting as Record<string, unknown> | undefined;
    if (!isStr(o.base) || !o.base || !w || typeof w !== 'object') return { kind: 'corrupt' };
    const waiting: ReviewWaiting = {};
    if ('putBack' in w) {
      if (!Array.isArray(w.putBack) || !w.putBack.every(isEdit)) return { kind: 'corrupt' };
      waiting.putBack = w.putBack;
    }
    if ('view' in w) {
      if (w.view !== 'fixes' && w.view !== 'exact') return { kind: 'corrupt' };
      waiting.view = w.view;
    }
    if ('text' in w) {
      if (!(w.text === null || isStr(w.text))) return { kind: 'corrupt' };
      waiting.text = w.text;
    }
    return { kind: 'ok', file: { ...common, surface: 'r', base: o.base, waiting } };
  }
  return { kind: 'corrupt' };
}

/** The row fields a seal covers (store.ts DraftSurfaceFields, reduced to what this file reads). */
export interface SealFields {
  typedText: string | null;
  review: { text: string | null; putBack: string | null; view: string | null; base: string | null };
}

/**
 * The fingerprint of only the fields the surface writes: typed_text for Write; review_text, review_put_back,
 * review_view and review_base for Review. Nothing else on the row counts, so a push ack writing held_v or a pull
 * changing child_id or occurred_on never makes waiting words look stale. Null for no row.
 */
export function rowSeal(surface: Surface, row: SealFields | null): string | null {
  if (!row) return null;
  const fields = surface === 'w' ? [row.typedText] : [row.review.text, row.review.putBack, row.review.view, row.review.base];
  return sha256Hex(JSON.stringify([surface, ...fields]));
}

/** More than 30 days since the first failure, a time in the future (a clock moved back), or no readable time. */
export function rescueExpired(firstFailedAt: string, nowMs: number): boolean {
  const t = Date.parse(firstFailedAt);
  if (!Number.isFinite(t) || t > nowMs) return true;
  return nowMs - t > RESCUE_MAX_AGE_MS;
}

/** What the apply reads about the draft's id on this phone now. */
export interface ApplyView {
  /** The draft row, or null when none has the id. */
  row: (SealFields & { state: string; held: boolean; heldTyped: string | null; heldV: string | null }) | null;
  /** The letter with the id (kept here or adopted by a pull), or null. */
  letter: { finalText: string; erased: boolean; serverVersion: string | null } | null;
  /** The file's book is on this phone and neither deleted nor erasing. */
  bookTakesNewDrafts: boolean;
  /** A screen has this draft open now. */
  open: boolean;
}

export type ApplyAction =
  | { act: 'skip' } // keep the file for the next pass
  | { act: 'drop' }
  | { act: 'create' } // rule 3
  | { act: 'apply' } // rule 4, seal matches
  | { act: 'copy'; current: string; serverV: string | null }; // rule 2 (kept elsewhere) or rule 4 (held); always a new op id, never the pull's `kept-<id>`

/**
 * One file, for the owner it belongs to (rule 1 is the caller's: another owner's file never reaches here).
 * Rules 2 to 5 of the doc, in its order; rule 6 (how it is written) is the caller's.
 */
export function decide(file: RescueFile, v: ApplyView): ApplyAction {
  if (v.open) return { act: 'skip' };
  const { row } = v;
  if (!row) {
    if (file.hadRow) {
      // Rule 2: the draft ended. A Write file whose id is now a letter (kept here, or kept elsewhere and adopted by a
      // pull) keeps its words as a held conflict copy of that letter, as adoptHeldDraft does; never for a letter that
      // waits for an erase from elsewhere (finishServerErased).
      if (file.surface === 'w' && v.letter && !v.letter.erased) return { act: 'copy', current: v.letter.finalText, serverV: v.letter.serverVersion };
      return { act: 'drop' };
    }
    // Rule 3: only a Write file with no row can make one, never over a letter, never in a book that is gone.
    if (file.surface !== 'w' || v.letter || !v.bookTakesNewDrafts || !file.create) return { act: 'drop' };
    return { act: 'create' };
  }
  // Rule 5: being let go.
  if (row.state === 'discarding') return { act: 'drop' };
  // Rule 4.
  if (rowSeal(file.surface, row) === file.rowSeal) return { act: 'apply' };
  if (file.surface === 'r' || !row.held) return { act: 'drop' };
  // A held Write draft: sync rewrites typed_text too, and then sets held_typed to the same words. Equal means the
  // change may be the server's, so both versions stay; different means a local good write landed.
  if ((row.typedText ?? null) === (row.heldTyped ?? null)) return { act: 'copy', current: row.typedText ?? '', serverV: row.heldV };
  return { act: 'drop' };
}
