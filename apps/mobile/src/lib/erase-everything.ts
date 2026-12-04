/**
 * Erase everything on this phone (BL-387; F17 6.2 F step 1; DATA-REQ-024, F14-REQ-026; D-083, D-103), the app's
 * part around store.ts `eraseEverythingLocal`. Signed out only: a phone that has signed in is refused and nothing
 * changes. Erase this phone only (F17-REQ-026, F17 6.2 F step 2) is `eraseThisPhone` below: the same steps, run by
 * lib/erase-this-phone.logic.ts once the F02 sign-out guard has drained the outbox and the session is gone.
 *
 * Order, and why:
 *  1. Analytics stops and forgets its ids, sending nothing (it is off in v1.0; this keeps the promise if it is on).
 *  2. The store marks the erase pending, removes every recording file (letters, deleted letters, drafts and strays
 *     in both recording folders), every listening copy, every temporary whole-frame copy, every export ZIP and any
 *     half-rendered print PDF, then every row of every table, settings included.
 *  3. The Keychain: the free-letter count (D-083: Erase everything starts the count again, `clearLedger`), any
 *     invite link kept from before, and what an unfinished sign-in left (SIGN_IN_LEFTOVERS). After the rows, so a relaunch in between cannot raise the count again from
 *     letters still present (letter-ledger.ts takes the largest of the three).
 *  4. Our reminders, scheduled and shown, so no note with a child's name stays in Notification Center.
 *  5. The pending mark goes. The age question and first run come next, because their settings are gone.
 * App lock (F1) keeps nothing but its two settings (`appLock.enabled`, `appLock.grace`; lib/app-lock/prefs.ts), so they
 * go with every other setting in step 2, as does the launch stamp of the shelf purge (`lastLaunchAt`). The lock in
 * memory is read again right after the rows go (reloadAppLock), so a phone erased while locked does not lock the empty
 * book after the age question. At launch the same holds with no reload: the root layout resumes the erase before the
 * lock reads its settings.
 * A kill at any point leaves the mark; `resumeEraseAtLaunch` (root layout, before any screen reads the store)
 * finishes the same steps, all of which are safe to repeat.
 * A try that ends `incomplete` leaves the person using the app. Every later try (the page's button again, or the launch
 * resume) removes only the rows that existed when the mark was written, and only the files nothing kept owns (BL-775;
 * store.ts eraseEverythingLocal, db/repos/wipe.ts EraseScope): a letter written in between keeps its recording and its
 * picture. What is still erased whole on every try, because it holds no record of when each part was made or is a copy
 * or a key rather than anything written: the days and moments files, the backup state file, temporary whole-frame
 * copies, export ZIPs, print PDFs, the photo caches, and the Keychain and reminder steps below.
 *
 * Kept, on purpose (F17 6.2 F step 3): speech models (`Documents/models`) and language packs, which hold no personal
 * data and are large; Settings > Languages and speech removes them. Nothing here uses the network itself; once the
 * mark goes, a phone that signed in after a failed try is asked to sync once (`finish`), so what was kept uploads.
 */
import { Directory, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { stopAnalyticsForErase } from './analytics';
import { sweepListeningCopies } from './audio-enhance';
import { reloadAppLock } from './app-lock/controller';
import { APPLE_USER_KEY, PENDING_NAME_KEY } from './auth/apple';
import { DEVICE_ID_KEY } from './auth/new-device/key';
import { PENDING_REQUEST_KEY } from './auth/pending';
import { closeBackupHandles, deleteBackupFiles } from './backup/files';
import { removeAllBackupTokens } from './backup/token-vault';
import { clearLedger } from './billing/letter-ledger';
import { removeWholeFrameCopies } from './capture/adts-file';
import { eraseAudioFile } from './capture/erase';
import { listRecordingFiles } from './capture/recordings';
import { fileNameOf } from './capture/sweep.logic';
import { BAKED_CACHE_FOLDER, PICKER_CACHE_FOLDER, photosDirectory, storedPhotoFile } from './photos/files';
import { eraseDaysFile } from './days';
import { eraseMomentsFile } from './moments';
import { clearPendingInvite } from './family/pending-invite';
import { discardPendingPhotoOnLeaving } from './photos/leaving';
import { forgetReminders } from './reminders/scheduler';
import { secureStorage } from './supabase/secure-storage';
import { SESSION_STORAGE_KEY } from './supabase/session-key';
import {
  eraseEverythingLocal,
  eraseEverythingPending,
  eraseThisPhoneAllowed,
  eraseThisPhoneLocal,
  finishEraseEverything,
  ledgerDb,
  localDeletionAllowed,
  type EraseThisPhoneOptions,
  type KeptFiles,
} from './store';

export type EraseEverythingResult = 'erased' | 'incomplete' | 'signed_in';

/**
 * Cache folders that can hold a copy of letters: an export ZIP (export/device.ts), "Export what is readable", and the
 * PDF expo-print writes to `Caches/Print/<uuid>.pdf` while an export renders the whole book (export/device.ts deletes
 * it afterwards, but a kill mid-render leaves it, and `cleanupExports` does not look there).
 */
const CACHE_COPIES = ['exports', 'recovery-export', 'Print', PICKER_CACHE_FOLDER, BAKED_CACHE_FOLDER] as const; // the photo picker's originals and the re-encode's JPEGs

const NOTHING_KEPT: KeptFiles = { recordings: [], pictures: [] };

/**
 * Every recording file, listening copy, temporary copy and export left on the phone after each row's own erase, and the
 * device-only days and moments files (each held and thrown at the end, so the mark stays).
 * A recording that will not go throws, so the rows stay for the next try (the sweep would otherwise find the file
 * with no row and bring it back as a draft).
 * `kept` (BL-775): the recordings and pictures of letters and drafts written after a failed try. A recording is told
 * old from new by the row that owns it, matched by file name, as the launch sweep pairs them (a container move changes
 * the path, never the name); a picture by its entry_media id (`<id>.jpg`). Everything else in those
 * folders goes, strays included: a stray has no row, and the launch sweep does not bring one back while an erase is
 * pending (capture/sweep.ts), so it existed before the mark. Empty on the first try, so all of it goes, as before.
 */
export function eraseDeviceFiles(kept: KeptFiles = NOTHING_KEPT): void {
  if (Platform.OS === 'web') return; // the web preview keeps no recordings or exports on disk (sweep.ts, erase.ts)
  closeBackupHandles(); // B5-4: an open backup handle closes before its file goes (below)
  // First (NS-47-R16, ADR 0032 item 3). A file that will not go must not stop the other steps: it is thrown at the end, so the mark stays.
  let daysLeft: unknown = null;
  try {
    eraseDaysFile();
  } catch (e) {
    daysLeft = e;
  }
  // The moments file (CDO-23): the same rule, held and thrown at the end so the mark stays.
  let momentsLeft: unknown = null;
  try {
    eraseMomentsFile();
  } catch (e) {
    momentsLeft = e;
  }
  // B5-4: the backup state file (it holds a token, an upload URL and a wrapped key) goes next, so a recording that will
  // not delete cannot leave it waiting for the retry. Synchronous, so no await can come before it. A failure is held
  // (BL-1466, like daysLeft) until every other step has been tried, then thrown, so the export ZIPs, print PDF, frame
  // copies and pictures do not wait for a retry; the rows and the mark stay and the next try repeats everything.
  let backupFailure: unknown = null;
  try {
    deleteBackupFiles();
  } catch (e) {
    backupFailure = e;
  }
  const keptNames = new Set(kept.recordings.map(fileNameOf));
  for (const f of listRecordingFiles()) if (f.exists && !keptNames.has(fileNameOf(f.uri))) f.delete();
  removeWholeFrameCopies(0);
  sweepListeningCopies(); // copies with no draft or letter row: run again after the rows go (finish)
  // Pictures kept with letters (NS-01-R16, NX-39-R31): the whole folder, whatever the photos switch says, unless a letter
  // written after a failed try keeps one (BL-775); then every other file in it. A container
  // layout photosDirectory does not know means no picture was ever written (it fails closed for writes too).
  try {
    const pictures = photosDirectory();
    if (pictures.exists) {
      if (kept.pictures.length === 0) pictures.delete();
      else {
        // By name, never by uri: one folder, and a name is the same however its path is spelled or encoded.
        const keep = new Set(kept.pictures.flatMap((id) => { const f = storedPhotoFile(id); return f ? [fileNameOf(f.uri)] : []; }));
        for (const item of pictures.list()) if (!keep.has(fileNameOf(item.uri))) item.delete();
      }
    }
  } catch (e) {
    if (!(e instanceof Error && e.message === 'photos_folder_unknown')) throw e;
  }
  for (const name of CACHE_COPIES) {
    try {
      const dir = new Directory(Paths.cache, name);
      if (dir.exists) dir.delete();
    } catch {
      // iOS may clear Caches itself; a copy here is never read back by the app.
    }
  }
  // If more than one file will not go, the first of these is thrown (the backup file holds a token and a wrapped key);
  // all of them were tried, and the mark stays either way.
  if (backupFailure) throw backupFailure;
  if (daysLeft) throw daysLeft;
  if (momentsLeft) throw momentsLeft;
}

/**
 * Keychain items a phone that never finished signing in can still hold (they outlive a reinstall on iOS): the name
 * Apple gave at a first sign-in that did not complete, Apple's user id, and an email sign-in link's request time.
 */
const SIGN_IN_LEFTOVERS = [PENDING_NAME_KEY, APPLE_USER_KEY, PENDING_REQUEST_KEY, DEVICE_ID_KEY] as const;
// DEVICE_ID_KEY (NDR-1): the random per-install id for the new-device email. Erase everything makes this phone a new
// device; Sign out keeps it, so the same phone stays the same device.

/** Steps 3 to 5. Each is safe to repeat. */
async function finish(): Promise<void> {
  sweepListeningCopies(); // no rows are left, so every listening copy goes
  await clearLedger(ledgerDb());
  await clearPendingInvite();
  for (const key of SIGN_IN_LEFTOVERS) await secureStorage.removeItem(key).catch(() => {});
  // B5-6: the upload tokens (one Keychain item). A failure is HELD, the rest still runs, then it is thrown before the
  // pending mark goes: the erase stays pending and the next launch repeats this step (safe to repeat).
  let tokensHeld: unknown = null;
  let tokensFailed = false;
  try {
    await removeAllBackupTokens();
  } catch (e) {
    tokensHeld = e;
    tokensFailed = true;
  }
  await forgetReminders();
  if (tokensFailed) throw tokensHeld;
  finishEraseEverything();
  syncOnceAfterErase();
}

/**
 * Karma ruling 7222053206 on #2102, point 2: after a sign-in between a failed try and this one, the kept ops go at once
 * instead of at the next save, foreground or refresh, and a sign-out waiting for uploads is not left polling. A no-op
 * when sync is not running (signed out, local-only, the kill path), which is every erase that never signed in. Not
 * awaited, and nothing it does can make the erase fail: the mark is already gone; a sync that cannot start waits for
 * the next trigger.
 */
function syncOnceAfterErase(): void {
  // Loaded here, not at the top: this module is read at launch before any screen, and the sync wiring brings the
  // network client with it, which a phone that never signed in never needs.
  void import('./sync').then((m) => m.syncNow()).catch(() => {});
}

/** Settings > Your letters > Erase everything on this phone, after the confirm alert. */
export async function eraseEverything(): Promise<EraseEverythingResult> {
  await stopAnalyticsUnlessResuming();
  // BL-1444: the picture held in memory goes before its file does. Not when the erase will be refused (signed in): nothing changes then.
  if (localDeletionAllowed()) await discardPendingPhotoOnLeaving();
  const r = eraseEverythingLocal(eraseAudioFile, eraseDeviceFiles);
  if (r !== 'erased') return r;
  resetAppLockInMemory();
  await finish();
  return 'erased';
}

export type EraseThisPhoneLocalResult = 'erased' | 'incomplete' | 'not_drained' | 'session_left';

/**
 * Erase this phone only (F17-REQ-026, F17-U38), after the sign-out (lib/erase-this-phone.logic.ts): the same steps as
 * eraseEverything, the free-letter Keychain item and mirror included (not a ledger reset: the next sign-in heals the
 * count from the account's letters, F14-REQ-023). 'not_drained' when anything is still queued, or only on this phone
 * without `eraseAnyway`; nothing changes then.
 * BL-2287 (Reviews A and B on #2222, finding 4): before the wipe begins, the Supabase session item goes from the
 * Keychain and is read back. The provider reports signed out even when its local sign-out throws, so the item could
 * still be there; a session left on a wiped phone would pull the account's letters back at the next launch with no
 * word to the person. If the item will not go, 'session_left' and nothing else changes: the next launch reads the session
 * back, the phone is signed in with its letters, and the person can try again.
 */
export async function eraseThisPhone(opts: EraseThisPhoneOptions = {}): Promise<EraseThisPhoneLocalResult> {
  await stopAnalyticsUnlessResuming();
  const allowed = eraseThisPhoneAllowed(opts);
  if ((allowed || eraseEverythingPending()) && !(await removeSession())) return 'session_left';
  if (allowed) await discardPendingPhotoOnLeaving(); // BL-1444, as above; a refused erase changes nothing
  const r = eraseThisPhoneLocal(eraseAudioFile, eraseDeviceFiles, opts);
  if (r !== 'erased') return r;
  resetAppLockInMemory();
  await finish();
  return 'erased';
}

/** True once the session item is gone from the Keychain (removed here, then read back). A read that fails is not gone. */
async function removeSession(): Promise<boolean> {
  await secureStorage.removeItem(SESSION_STORAGE_KEY).catch(() => {});
  try {
    return (await secureStorage.getItem(SESSION_STORAGE_KEY)) === null;
  } catch {
    return false;
  }
}

async function stopAnalyticsUnlessResuming(): Promise<void> {
  if (eraseEverythingPending()) return;
  try {
    await stopAnalyticsForErase();
  } catch {
    // Analytics off or not started: nothing to stop.
  }
}

/**
 * The rows are gone, so the lock's two settings read as off: start the lock from them again (a cold start's read), so
 * it neither covers nor locks the empty book. Not awaited and never throws; a take or sheet live at this moment leaves
 * the lock as it is until the next launch, which reads the same empty settings.
 */
function resetAppLockInMemory(): void {
  try {
    reloadAppLock();
  } catch {
    // Nothing here may stop the Keychain and reminder steps below.
  }
}

let resumed: Promise<EraseEverythingResult | null> | null = null;

/**
 * At launch, before any screen reads the store: an Erase everything a kill cut short is finished. The files and rows
 * go synchronously, inside this call, so the first frame already reads an empty store (and the age question); the
 * Keychain and notification steps follow. Null when no erase was pending. Once per process.
 */
export function resumeEraseAtLaunch(): Promise<EraseEverythingResult | null> {
  if (resumed) return resumed;
  let pending = false;
  try {
    pending = eraseEverythingPending();
  } catch {
    pending = false; // the store could not be read; the launch recovery screen handles that
  }
  if (!pending) {
    resumed = Promise.resolve(null);
    return resumed;
  }
  const r = eraseEverythingLocal(eraseAudioFile, eraseDeviceFiles);
  resumed = r === 'erased' ? finish().then(() => 'erased' as const, () => 'incomplete' as const) : Promise.resolve(r);
  return resumed;
}
