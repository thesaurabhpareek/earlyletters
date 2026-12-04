/**
 * Add, replace and remove a picture on a letter that exists (NS-01-R7, R8). These functions are given a letter's id
 * and nothing else: they cannot read or write its words, its transcript, its machine edits or its recording. They
 * never create a letter.
 */
import { commitPhoto, type CommitResult } from './session';
import { normalizePhotoPlace, normalizePhotoText } from './text';
import { windowOpen } from './undo-window';
import { photoFileNames, UNDO_WINDOW_MS, type PhotoDeps, type StoredPhoto } from './types';

/** What Undo needs for 10 seconds after a replace or a remove. The earlier picture's file stays until the ticket settles. */
export interface UndoTicket {
  entryId: string;
  previous: StoredPhoto;
  /** Set when a replace put a new picture in its place; Undo removes it. */
  replacement: StoredPhoto | null;
  /** When the window opened (epoch ms). The window itself is undo-window.ts. */
  openedAt: number;
  /** Set by the screen when the screen reader finished speaking the undo line: the window then runs from there. */
  speechDoneAt?: number;
  /** Set while Switch Control is on: no expiry until the parent moves on. */
  holdOpen?: boolean;
}

export type AttachResult =
  | { status: 'added'; result: CommitResult }
  | { status: 'needs_confirm'; existing: StoredPhoto };

/** "Add a photo" on Review or the letter page. A letter that already has one asks before anything changes. */
export async function addPhotoToLetter(
  deps: PhotoDeps,
  input: { entryId: string; finalText: string; bytes: Uint8Array; text: string | null; place?: string | null; sourceUri?: string; requireWords?: boolean },
  confirmedReplace = false,
): Promise<AttachResult | { status: 'replaced'; result: CommitResult; ticket: UndoTicket | null }> {
  const existing = deps.store.get(input.entryId);
  if (!existing || existing.deletedAt) return { status: 'added', result: await commitPhoto(deps, input) };
  if (!confirmedReplace) return { status: 'needs_confirm', existing };
  // Confirmed: the first stays on disk until the new one is stored; its file is kept for Undo.
  const result = await commitPhoto(deps, { ...input, entryId: input.entryId });
  if (result.status !== 'stored') {
    // commitPhoto cleans its own failure, so the first is still the letter's picture
    return { status: 'replaced', result, ticket: null };
  }
  return {
    status: 'replaced',
    result,
    ticket: { entryId: input.entryId, previous: existing, replacement: result.photo, openedAt: deps.now().getTime() },
  };
}

/** "Take the photo off": the file stays for 10 seconds so Undo can bring it back. */
export function removePhotoFromLetter(deps: PhotoDeps, entryId: string): UndoTicket | null {
  const previous = deps.store.get(entryId);
  if (!previous) return null;
  deps.store.remove(entryId);
  return { entryId, previous, replacement: null, openedAt: deps.now().getTime() };
}

/** Undo inside the window. Returns false once the window has passed. */
export async function undoPhotoChange(deps: PhotoDeps, ticket: UndoTicket): Promise<boolean> {
  if (!windowOpen(deps.now().getTime(), ticket.openedAt, UNDO_WINDOW_MS / 1000, ticket.speechDoneAt, ticket.holdOpen)) return false;
  // The replacement's smaller copies go with it (NS-37-R5).
  if (ticket.replacement) for (const n of photoFileNames(ticket.replacement)) await deps.files.remove(n).catch(() => {});
  deps.store.put(ticket.previous);
  return true;
}

/** The window has passed (or the parent moved on): the earlier file goes. */
export async function settlePhotoChange(deps: PhotoDeps, ticket: UndoTicket): Promise<void> {
  for (const n of photoFileNames(ticket.previous)) await deps.files.remove(n).catch(() => {});
}

/**
 * The parent edits the words or the place of a kept picture (NS-01-R21). Only what they typed is stored, trimmed and cut
 * to 140 and 60 characters; nothing is filled in. Returns false when the owner has no picture.
 */
export function editPhotoWords(deps: PhotoDeps, entryId: string, typed: { text?: string; place?: string }): boolean {
  const p = deps.store.get(entryId);
  if (!p) return false;
  deps.store.put({
    ...p,
    text: typed.text === undefined ? p.text : normalizePhotoText(typed.text),
    place: typed.place === undefined ? p.place : normalizePhotoPlace(typed.place),
  });
  return true;
}
