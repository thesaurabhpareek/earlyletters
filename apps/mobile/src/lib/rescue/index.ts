/**
 * The rescue file's public surface (BL-2377; docs/privacy/proposed/bl-2377-rescue-file.md; ADR 0032's pattern).
 * The only reader and writer of the rescue folder: every other module comes through here, and the export, the
 * recovery ZIP, the backup state, sync and the outbox never name it (test/rescue-boundary.test.ts).
 *
 * When Write's or Review's write to scribe.db throws, the screen also writes one file per draft and surface holding
 * everything still waiting (`saveWrite`, `saveReview`), synchronously, on the failing path itself. Once the owner is
 * known at launch (lib/auth/local-claim.ts setOwners), each file of that owner is applied to its draft at most once,
 * through the writes the screens use, and only if the draft is still exactly as it was when the write failed (rules
 * in rescue.logic.ts `decide`); otherwise it is dropped. The deletes are the doc's one list: 30 days (every owner,
 * at launch), the book's erase (`onBookErased`), nothing waiting any more (`drop`), the draft's end (`onDraftEnded`:
 * Keep, Let it go, deleteDraft), Write's words cleared with no row, the apply, a `local` file at a sign-in that is
 * not a claim, account deletion (`eraseRescueFilesOf`) and erase (`eraseRescueFolder`). Not at sign-out. A file written before the owner is known carries `pending` until it is.
 *
 * Logs one fixed code and nothing else: never a path, a file name, an owner key, contents, a base or a length (PRIV-R10).
 */
import {
  bookTakesNewDrafts,
  createDraft,
  draftSurfaceFields,
  keepTypedWordsAsCopy,
  letterAtId,
  onBookErased,
  onDraftEnded,
  setDraftReview,
  setDraftTyped,
  uuidv7,
} from '../store';
import {
  type ApplyView,
  decide,
  LOCAL_OWNER,
  parseRescue,
  PENDING_OWNER,
  parseRescueName,
  rescueExpired,
  rescueName,
  type RescueFile,
  type ReviewWaiting,
  rowSeal,
  serializeRescue,
  type Surface,
  validId,
} from './rescue.logic';
import { expoRescuePort, readRescueFile, removeRescueFile, type RescuePort, sweepRescueTemp, writeRescueFile } from './store-file';

export type { ReviewWaiting } from './rescue.logic';

/** The one thing the rescue module ever logs. */
export const RESCUE_ERROR_CODE = 'rescue_file_error';
function report(): void {
  try {
    console.warn(RESCUE_ERROR_CODE);
  } catch {
    // a console that throws changes nothing
  }
}

/** What the apply needs from the store: the same writes the screens use, and reads of the draft's id. */
export interface RescueDeps {
  draftSurfaceFields: typeof draftSurfaceFields;
  letterAtId: typeof letterAtId;
  bookTakesNewDrafts: typeof bookTakesNewDrafts;
  createDraft: typeof createDraft;
  setDraftTyped: typeof setDraftTyped;
  setDraftReview: typeof setDraftReview;
  keepTypedWordsAsCopy: typeof keepTypedWordsAsCopy;
  newOpId: () => string;
}

const storeDeps: RescueDeps = {
  draftSurfaceFields,
  letterAtId,
  bookTakesNewDrafts,
  createDraft,
  setDraftTyped,
  setDraftReview,
  keepTypedWordsAsCopy,
  newOpId: () => uuidv7(),
};

export type AdoptResult = 'adopted' | 'none' | 'failed';

export function createRescueStore(getPort: () => RescuePort | null, deps: RescueDeps = storeDeps, nowMs: () => number = () => Date.now(), initialOwner = PENDING_OWNER) {
  /** Read at each use: the owner can change with no new auth state (a phone that gains its first book starts to wait on the claim). */
  let ownerOf: () => string = () => initialOwner;
  function owner(): string {
    try {
      const o = ownerOf();
      return typeof o === 'string' && o ? o : PENDING_OWNER;
    } catch {
      report();
      return PENDING_OWNER;
    }
  }
  let swept = false;
  /** Names written, or kept by the apply for an open screen, in this process: a good save drops only these. */
  const known = new Set<string>();
  const open = new Set<() => string | null>();

  function port(): RescuePort | null {
    try {
      const p = getPort();
      if (p && !swept) {
        swept = true;
        sweep(p);
      }
      return p;
    } catch {
      report();
      return null;
    }
  }

  /** Every parseable rescue file on disk, with its name. A file that lost its flag is removed by the read. */
  function files(p: RescuePort): { name: string; file: RescueFile }[] {
    const out: { name: string; file: RescueFile }[] = [];
    for (const name of p.list()) {
      const at = parseRescueName(name);
      if (!at) continue;
      const r = readRescueFile(p, name);
      if (r.state !== 'text') continue;
      const parsed = parseRescue(r.text);
      if (parsed.kind === 'newer') continue; // a newer build's file: left as it is
      if (parsed.kind === 'corrupt' || parsed.file.id !== at.id || parsed.file.surface !== at.surface) {
        removeRescueFile(p, name);
        continue;
      }
      out.push({ name, file: parsed.file });
    }
    return out;
  }

  /** Launch: temp files a kill left, and every owner's file past 30 days or dated in the future. */
  function sweep(p: RescuePort): void {
    sweepRescueTemp(p);
    try {
      const now = nowMs();
      for (const { name, file } of files(p)) if (rescueExpired(file.firstFailedAt, now)) removeRescueFile(p, name);
    } catch {
      report();
    }
  }

  /** The file already there for this name, when it is this owner's: its first failure keeps the clock. */
  function sameRun(p: RescuePort, name: string): RescueFile | null {
    const r = readRescueFile(p, name);
    if (r.state !== 'text') return null;
    const parsed = parseRescue(r.text);
    return parsed.kind === 'ok' && parsed.file.owner === owner() ? parsed.file : null;
  }

  function put(p: RescuePort, name: string, file: RescueFile): boolean {
    const ok = writeRescueFile(p, name, serializeRescue(file));
    if (ok) known.add(name);
    else report();
    return ok;
  }

  function remove(name: string): void {
    const p = port();
    if (!p) return;
    try {
      if (p.exists(name) && !removeRescueFile(p, name)) report();
    } catch {
      report();
    }
    known.delete(name);
  }

  const isOpen = (id: string) => [...open].some((get) => {
    try {
      return get() === id;
    } catch {
      return false;
    }
  });

  function view(file: RescueFile): ApplyView {
    const row = deps.draftSurfaceFields(file.id);
    return {
      row,
      letter: row ? null : deps.letterAtId(file.id),
      bookTakesNewDrafts: !row && !file.hadRow && file.surface === 'w' ? deps.bookTakesNewDrafts(file.childId) : false,
      open: isOpen(file.id),
    };
  }

  /** Rule 6: through the writes the screens use. A throw keeps the file for the next launch. */
  function applyOne(p: RescuePort, name: string, file: RescueFile): void {
    let action;
    try {
      action = decide(file, view(file));
    } catch {
      report();
      return;
    }
    if (action.act === 'skip') {
      known.add(name);
      return;
    }
    try {
      if (action.act === 'create' && file.surface === 'w' && file.create) {
        deps.createDraft(
          { childId: file.childId, captureMode: 'typed', promptKey: file.create.promptKey, audioUri: null, audioDurationMs: null, typedText: file.words, createdAt: file.create.createdAt },
          { id: file.id },
        );
      } else if (action.act === 'apply') {
        if (file.surface === 'w') deps.setDraftTyped(file.id, file.words);
        else deps.setDraftReview(file.id, file.base, file.waiting);
      } else if (action.act === 'copy' && file.surface === 'w') {
        deps.keepTypedWordsAsCopy(file.id, file.words, action.current, deps.newOpId(), action.serverV);
      }
    } catch {
      report(); // not applied: the file stays for the next launch, until the 30-day limit
      return;
    }
    if (!removeRescueFile(p, name)) report();
    known.delete(name);
  }

  function applyAll(): void {
    const p = port();
    if (!p) return;
    try {
      const now = nowMs();
      const current = owner();
      for (const { name, file } of files(p)) {
        if (rescueExpired(file.firstFailedAt, now)) {
          removeRescueFile(p, name);
          continue;
        }
        if (file.owner !== current) continue; // rule 1: another owner's file is never read into this person's drafts
        applyOne(p, name, file);
      }
    } catch {
      report();
    }
  }

  return {
    owner,
    /**
     * The owner is set (lib/auth/local-claim.ts). A null key means the owner is not known yet (a session still
     * restoring): files written now carry `pending`, and nothing is deleted or applied. A known key, with no early return
     * when it has not changed: with `dropLocal` (a released sign-in that is not a claim; the claim step adopted the
     * files it kept) every `local` file is deleted first, failing closed, so a file that will not go is emptied and never
     * read; then every `pending` file becomes this owner's, contents and first failure unchanged; then, with `apply`, the
     * apply runs. A `pending` file that cannot be rewritten stays `pending` and is taken at the next known owner. A key
     * given as a function is read at each write and apply (a session that is not released, whose claim can start to wait
     * with no new auth state); one that throws reads as `pending`.
     */
    setOwner(key: string | null | (() => string), opts: { apply: boolean; dropLocal?: boolean }): void {
      if (key === null) {
        ownerOf = () => PENDING_OWNER;
        return;
      }
      ownerOf = typeof key === 'function' ? key : () => key;
      const settled = owner();
      const p = port();
      if (p) {
        try {
          if (opts.dropLocal) for (const { name, file } of files(p)) if (file.owner === LOCAL_OWNER) removeRescueFile(p, name);
          for (const { name, file } of files(p)) if (file.owner === PENDING_OWNER && settled !== PENDING_OWNER) put(p, name, { ...file, owner: settled });
        } catch {
          report();
        }
      }
      if (opts.apply) applyAll();
    },
    /** Write's words could not be written: everything still waiting for this draft, whole. False when no file was written. */
    saveWrite(input: { id: string; childId: string; words: string; promptKey: string | null }): boolean {
      if (!validId(input.id)) return false;
      const p = port();
      if (!p) return false;
      try {
        const row = deps.draftSurfaceFields(input.id);
        const name = rescueName('w', input.id);
        const prev = sameRun(p, name);
        const at = prev?.firstFailedAt ?? new Date(nowMs()).toISOString();
        const createdAt = (prev?.surface === 'w' && prev.create?.createdAt) || at;
        return put(p, name, {
          v: 1, owner: owner(), surface: 'w', id: input.id, childId: row?.childId ?? input.childId, hadRow: row !== null, firstFailedAt: at,
          rowSeal: rowSeal('w', row), words: input.words,
          create: row ? null : { promptKey: input.promptKey, captureMode: 'typed', createdAt },
        });
      } catch {
        report();
        return false;
      }
    },
    /**
     * Review's parts still waiting (the full waiting state, not the last patch), with the base they were made on.
     * Also called after a good partial write that leaves something waiting, so the seal follows the row and the first
     * failure keeps its time. Nothing waiting drops the file.
     */
    saveReview(input: { id: string; childId: string; base: string; waiting: ReviewWaiting }): boolean {
      if (!validId(input.id)) return false;
      if (Object.keys(input.waiting).length === 0) {
        remove(rescueName('r', input.id));
        return true;
      }
      const p = port();
      if (!p || !input.base) return false;
      try {
        const row = deps.draftSurfaceFields(input.id);
        const name = rescueName('r', input.id);
        const at = sameRun(p, name)?.firstFailedAt ?? new Date(nowMs()).toISOString();
        return put(p, name, {
          v: 1, owner: owner(), surface: 'r', id: input.id, childId: row?.childId ?? input.childId, hadRow: row !== null, firstFailedAt: at,
          rowSeal: rowSeal('r', row), base: input.base, waiting: input.waiting,
        });
      } catch {
        report();
        return false;
      }
    },
    /** Nothing waits any more for this draft and surface (a good write, or Write's words cleared with no row). */
    drop(surface: Surface, id: string): void {
      if (!validId(id)) return;
      const name = rescueName(surface, id);
      if (known.has(name)) remove(name);
    },
    /** The draft ended (Keep, Let it go, deleteDraft), after its transaction committed: both surfaces, any owner. */
    dropDraft(id: string): void {
      if (!validId(id)) return;
      remove(rescueName('w', id));
      remove(rescueName('r', id));
    },
    /**
     * A book was erased for good, after the commit: every file that names it and whose draft has no row now and whose
     * id is not now a letter (a draft can move books, and be kept elsewhere into another book). Any owner.
     */
    bookErased(bookId: string): void {
      const p = port();
      if (!p) return;
      try {
        for (const { name, file } of files(p)) {
          if (file.childId !== bookId) continue;
          if (deps.draftSurfaceFields(file.id) !== null || deps.letterAtId(file.id) !== null) continue;
          if (!removeRescueFile(p, name)) report();
          known.delete(name);
        }
      } catch {
        report();
      }
    },
    /** Runs the apply for the current owner now (also run by `setOwner`). */
    applyNow: applyAll,
    /**
     * The claim step, on "Keep in this account": every `local` file becomes the account's, contents and first failure
     * unchanged, through the same write order. 'failed' when one could not be rewritten (it is left as it was).
     */
    adoptLocal(key: string): AdoptResult {
      const p = port();
      if (!p) return 'none';
      let any = false;
      let failed = false;
      try {
        for (const { name, file } of files(p)) {
          if (file.owner !== LOCAL_OWNER) continue;
          any = true;
          if (!put(p, name, { ...file, owner: key })) failed = true;
        }
      } catch {
        report();
        return 'failed';
      }
      return failed ? 'failed' : any ? 'adopted' : 'none';
    },
    /** Erase: the whole folder, synchronously. True when nothing is left. */
    eraseAll(): boolean {
      known.clear();
      try {
        const p = getPort();
        return p ? p.removeAll() : true;
      } catch {
        report();
        return false;
      }
    },
    /** Account deletion (DATA-REQ-023): every file of that owner. True when none of them is left to read. */
    eraseOwner(key: string): boolean {
      const p = port();
      if (!p) return true;
      let gone = true;
      try {
        for (const { name, file } of files(p)) if (file.owner === key) gone = removeRescueFile(p, name) && gone;
      } catch {
        report();
        return false;
      }
      return gone;
    },
    /** A screen has a draft open (Write, Review): the apply skips it and keeps its file. Returns the release. */
    holdOpen(id: () => string | null): () => void {
      open.add(id);
      return () => void open.delete(id);
    },
  };
}

export type RescueStore = ReturnType<typeof createRescueStore>;

let real: RescuePort | null = null;
export const rescueStore = createRescueStore(() => (real ??= expoRescuePort()));

// The draft's end and its book's erase run after their transaction commits (store.ts).
onDraftEnded((id) => rescueStore.dropDraft(id));
onBookErased((bookId) => rescueStore.bookErased(bookId));

/** CODE-R15: callers branch on `code`, never on the message. */
export class RescueStoreError extends Error {
  readonly code = 'rescue_folder_not_removed';
  constructor() {
    super('rescue_folder_not_removed');
    this.name = 'RescueStoreError';
  }
}

/** Erase everything, Erase this phone and an erase resumed at launch (erase-everything.ts eraseDeviceFiles). Throws when the folder stays, so the erase mark stays. */
export function eraseRescueFolder(): void {
  if (!rescueStore.eraseAll()) throw new RescueStoreError();
}

/**
 * The account-deletion wipe (DATA-REQ-023) deletes every rescue file of the deleted account's owner key. That wipe is
 * not built yet (capture/recordings.ts); this is its hook, and it is not called from anywhere today.
 */
export function eraseRescueFilesOf(ownerKey: string): boolean {
  return rescueStore.eraseOwner(ownerKey);
}

export { writeRescue, reviewRescue, type WriteRescue, type ReviewRescue } from './surfaces';
