/**
 * The rescue folder on disk (BL-2377; ADR 0032 items 2 to 4, the days store's pattern in lib/days). ONLY
 * lib/rescue/** imports this file (ADR 0032 item 7; test/rescue-boundary.test.ts).
 *
 * Synchronous throughout, because both writers fail inside synchronous code, the app going to the background
 * included. Per-file order, as the days writer's, with its awaited rename replaced by a synchronous move: create an
 * EMPTY temp, set the backup exclusion, read it back (false: delete the temp and write nothing), write the bytes,
 * move the temp over the old file, read the flag back again (false: nothing of it may stay). Every read checks the
 * flag first; a file whose flag reads false is deleted, never read. Temp files a kill left are swept at launch.
 * Protection class: the app's default (no option is passed; test/rescue-file-protection.test.ts pins that).
 * Nothing here logs.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { ScribeFiles } from '../../../modules/scribe-files';
import { readBackFlag } from '../backup/readback';
import { RESCUE_FOLDER, RESCUE_TMP_SUFFIX } from './rescue.logic';

/** What the rules need from a disk, so they run in Node with a stand-in. Names are plain file names. */
export interface RescuePort {
  exists(name: string): boolean;
  createEmpty(name: string): void;
  write(name: string, text: string): void;
  read(name: string): string;
  /** A synchronous rename over `to`. */
  move(from: string, to: string): void;
  remove(name: string): void; // throws when it cannot; absent is fine
  list(): string[];
  setExcluded(name: string): void;
  isExcluded(name: string): boolean; // false when the native module is absent (Expo Go, web)
  /** Deletes the folder and everything in it. True when it is gone. */
  removeAll(): boolean;
}

export type RescueRead = { state: 'absent' } | { state: 'text'; text: string } | { state: 'unavailable' };

/** Deletes temp files a kill left. Never throws. */
export function sweepRescueTemp(port: RescuePort): void {
  try {
    for (const n of port.list()) if (n.endsWith(RESCUE_TMP_SUFFIX)) port.remove(n);
  } catch {
    // the next launch tries again
  }
}

function excludedAfterSet(port: RescuePort, name: string): boolean {
  try {
    port.setExcluded(name);
    return port.isExcluded(name) === true;
  } catch {
    return false;
  }
}

/** Removes a file; if it stays, empties it, so nothing of its words can be read (fail closed). True when none is left to read. */
export function removeRescueFile(port: RescuePort, name: string): boolean {
  try {
    port.remove(name);
    if (!port.exists(name)) return true;
  } catch {
    // emptied below
  }
  try {
    port.write(name, '');
  } catch {
    // nothing more to try now; the next pass tries again
  }
  return false;
}

/** The flag is read back first: a file that lost it is removed and never read. */
export function readRescueFile(port: RescuePort, name: string): RescueRead {
  try {
    if (!port.exists(name)) return { state: 'absent' };
    const flag = readBackFlag(port, name, 'open');
    if (!flag.ok) {
      // A flag that reads false: removed (emptied if it will not go). A flag that cannot be read: kept, never read.
      if (!('cannotRead' in flag) && !flag.removed) removeRescueFile(port, name);
      return { state: 'unavailable' };
    }
    return { state: 'text', text: port.read(name) };
  } catch {
    return { state: 'unavailable' };
  }
}

/** True when the file is on disk, excluded and read back. False means nothing of these bytes is left. */
export function writeRescueFile(port: RescuePort, name: string, text: string): boolean {
  const tmp = name + RESCUE_TMP_SUFFIX;
  let moved = false;
  try {
    port.createEmpty(tmp);
    if (!excludedAfterSet(port, tmp)) {
      port.remove(tmp);
      return false;
    }
    port.write(tmp, text);
    port.move(tmp, name);
    moved = true;
    if (readBackFlag(port, name, 'replace').ok) return true;
  } catch {
    // fall through: nothing of it may stay
  }
  for (const n of moved ? [name, tmp] : [tmp]) removeRescueFile(port, n);
  return false;
}

/** iOS `<container>/Library/Application Support/rescue`, Android `<files>/rescue`; any other layout is null (fail closed). */
function rescueDirectory(): Directory | null {
  const doc = Paths.document.uri;
  if (/\/Documents\/?$/.test(doc)) return new Directory(doc.replace(/Documents\/?$/, ''), 'Library', 'Application Support', RESCUE_FOLDER);
  return /\/files\/?$/.test(doc) ? new Directory(Paths.document, RESCUE_FOLDER) : null;
}

/** The real disk. Null on an unknown layout. The folder is made on the first write only. */
export function expoRescuePort(): RescuePort | null {
  const dir = rescueDirectory();
  if (!dir) return null;
  const f = (n: string) => new File(dir, n);
  const ensure = () => {
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  };
  return {
    exists: (n) => f(n).exists,
    createEmpty: (n) => {
      ensure();
      f(n).create({ overwrite: true });
    },
    write: (n, t) => f(n).write(t),
    read: (n) => f(n).textSync(),
    move: (a, b) => f(a).moveSync(f(b), { overwrite: true }),
    remove: (n) => {
      if (f(n).exists) f(n).delete();
    },
    list: () => (dir.exists ? dir.list().filter((i): i is File => i instanceof File).map((i) => i.name) : []),
    setExcluded: (n) => ScribeFiles?.setExcludedFromBackup(f(n).uri, true),
    isExcluded: (n) => ScribeFiles?.isExcludedFromBackup(f(n).uri) === true,
    removeAll: () => {
      if (dir.exists) dir.delete();
      return !dir.exists;
    },
  };
}
