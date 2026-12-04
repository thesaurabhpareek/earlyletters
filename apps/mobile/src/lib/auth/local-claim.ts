/**
 * The claim step for the device-only files: the days file, the moments file (NS-47-R7, E73; CPO-30, CPrivO-17,
 * CDO-24) and the rescue folder (BL-2377). Files made before any sign-in are owned by 'local'. The owner key of a signed-in person is the first 16 hex
 * of SHA-256 of the user id (never the id itself). A released sign-in sets both stores' owner, which deletes a 'local'
 * file nobody adopted; "Keep in this account" adopts it first, so only an explicit confirm moves it to the account.
 * Sign-out puts both owners back to 'local' (the sign-out clear keeps a 'local' file: "Not my account" leaves the phone
 * as it was). Nothing here logs, counts or reports a key, an id or that anything was adopted.
 */
import { daysStore, setDaysOwner } from '../days';
import { momentsStore } from '../moments';
import { rescueStore } from '../rescue';
import { sha256Hex } from '../sha256';
import { accountClaimPending, currentAuthUserId, getAuthSnapshot, onSignedIn, subscribeAuth } from './auth-store';
import { authUserId, type AuthState } from './machine.logic';

export const LOCAL_FILE_OWNER = 'local';

/** First 16 hex chars of SHA-256 of the user id: the `owner` a device-only file carries. */
export function ownerKey(userId: string): string {
  return sha256Hex(userId).slice(0, 16);
}

/** How the rescue folder takes an owner: null while it is not known yet (rescue/index.ts setOwner). */
interface RescueOwner {
  key: string | null | (() => string);
  apply: boolean;
  dropLocal: boolean;
}

function setRescueOwner(r: RescueOwner): void {
  try {
    rescueStore.setOwner(r.key, r);
  } catch {
    // retried at the next auth change, sign-in, sign-out, launch or Erase
  }
}

/**
 * The third owner-bound store is the rescue folder (BL-2377). Its owner is set on every call, with no early return when
 * it has not changed. A released sign-in (and the signed-out state) sets all three stores and applies; a released
 * sign-in that is not a claim also drops the rescue folder's `local` files first. subscribeAuth does not replay the
 * current state to a late subscriber, so the apply starts here, where the owners are first set, not from a new
 * subscription.
 */
function setOwners(key: string, rescue: RescueOwner = { key, apply: true, dropLocal: key !== LOCAL_FILE_OWNER }): void {
  for (const set of [() => setDaysOwner(key), () => momentsStore.setOwner(key)]) {
    try {
      set();
    } catch {
      // a store that cannot be reached is retried at the next sign-in, sign-out, launch or Erase
    }
  }
  setRescueOwner(rescue);
}

/**
 * The rescue owner of a state that sets no owner for days and moments. With no session: not known while restoring
 * (files carry `pending`, nothing applies), else `local`. Signed in but not released (consent, sync off or not yet
 * read, a sign-out still waiting): nothing `local` is dropped, and the apply runs only in a ready session. While the
 * phone still waits on "Keep in this account" (it has letters and no owner), the owner is `local`, as for days and
 * moments: the claim then adopts those files or leaves them with the phone, and a ready session that never shows the
 * claim (sync off or not yet read) applies them as a signed-out phone would. Otherwise it is the account's key, so a
 * write that fails before the release is never filed as an unclaimed `local` file and deleted at it. Which of the two
 * is read at each write and apply.
 */
function rescueOwnerFor(s: AuthState): RescueOwner {
  const id = authUserId(s);
  if (!id) return s.status === 'restoring' ? { key: null, apply: false, dropLocal: false } : { key: LOCAL_FILE_OWNER, apply: true, dropLocal: false };
  const key = ownerKey(id);
  // Read at each write and apply, not once here: a phone can start to wait on the claim (its first book) with no new
  // auth state. The claim prompt shows only with sync on: there the apply waits for the person's answer.
  const waits = () => accountClaimPending();
  return { key: () => (waits() ? LOCAL_FILE_OWNER : key), apply: s.status === 'ready' && !(s.sync === 'on' && waits()), dropLocal: false };
}

/** Mounted with the session provider. Returns the unbind. */
export function bindDeviceOnlyOwners(): () => void {
  const user = currentAuthUserId();
  if (user) setOwners(ownerKey(user)); // a session already released before this was mounted
  else if (authUserId(getAuthSnapshot())) setRescueOwner(rescueOwnerFor(getAuthSnapshot()));
  const offIn = onSignedIn((id) => setOwners(ownerKey(id)));
  const offAuth = subscribeAuth((s) => {
    // Sign-out, or launch with no session: a no-op for days and moments when already local. While the session is still
    // being restored the owner is not known yet, so nothing is applied then.
    if (!authUserId(s)) setOwners(LOCAL_FILE_OWNER, rescueOwnerFor(s));
    // Signed in, not released: only the rescue owner moves. A released session is set by onSignedIn.
    else if (!currentAuthUserId()) setRescueOwner(rescueOwnerFor(s));
  });
  return () => {
    offIn();
    offAuth();
  };
}

/**
 * "Keep in this account": both local files become the account's. Resolves true when neither store failed, and false
 * when either did (a write that would not land, a store that threw): the claim is then NOT confirmed and nothing is
 * deleted, so the person stays on the claim prompt and can try again. Never rejects.
 */
export async function adoptDeviceOnlyLocal(userId: string): Promise<boolean> {
  const key = ownerKey(userId);
  const done = await Promise.allSettled([daysStore.adoptLocal(key), momentsStore.adoptLocal(key)]);
  if (!done.every((d) => d.status === 'fulfilled' && d.value !== 'failed')) return false;
  // The rescue files last, with no await after them: the caller's confirm runs before any screen can write again, so a
  // write that fails during the claim is never filed `local` after the adopt and deleted at the release.
  try {
    return rescueStore.adoptLocal(key) !== 'failed';
  } catch {
    return false;
  }
}
