/**
 * useAccountDeletion(): state and actions for Settings > Delete account.
 * Wires the pure parts (logic.ts, api.ts) to the app's auth session, local
 * store, analytics and Plus state. Network only on the screen, never at launch.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { analyticsHoldsIds, analyticsIdsForDeletion, forgetAnalyticsIds, forgetAnalyticsIdsSome, withdrawAnalytics } from '@/lib/analytics';
import { authUserId } from '@/lib/auth/machine.logic';
import { useAuth } from '@/lib/auth/session-provider';
import { usePlan } from '@/lib/billing';
import { bookVisibleNow, currentUserId, deleteSetting, getSetting, listEntriesForChild, setSetting, uuidv7 } from '@/lib/store';
import {
  cancelDeletion, forgetAnalytics, loadBooks, loadStatus, requestDeletion, retryForget, sessionUserIs,
  type AnalyticsIds, type DeletionClient, type DeletionFailure, type FlagStore,
} from './api';
import { clearConsentCopy } from '@/lib/export/consent-copy';
import { bookImpacts, impactLines, showSubscriptionNotice, type ServerStatus, type SyncBook } from './logic';
import { recordCancelled, recordRequested, recordStatus } from './note-store';
import { freshSignInFor, type SignInAgainOutcome } from './step-up';

const flags: FlagStore = { get: getSetting, set: setSetting, remove: deleteSetting };
const ids: AnalyticsIds = { ids: analyticsIdsForDeletion, forget: forgetAnalyticsIds, forgetSome: forgetAnalyticsIdsSome, holdsIds: analyticsHoldsIds };

/** The current person's letters in a book on this phone (local-only letters are theirs too). */
function myLetterCount(childId: string): number {
  const me = currentUserId();
  try {
    return listEntriesForChild(childId).filter((e) => e.kind !== 'not_much' && (!e.authorId || e.authorId === me)).length;
  } catch {
    return 0;
  }
}

export function useAccountDeletion() {
  const auth = useAuth();
  const plan = usePlan();
  const client = auth.client as unknown as DeletionClient | null;
  // Who a read is asked as: the session's user at render time (the auth store's snapshot is published by the provider's
  // effect, after this screen's, so on the first read of a sign-in it still holds the previous state).
  const userId = authUserId(auth.state);
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [books, setBooks] = useState<SyncBook[] | null>(null);
  // `limited` and `auth` come only from a Cancel deletion (CDesO-58, CDesO-59); a read or a request sets offline or failed,
  // and a request also `sign_in`, when the server asks for a fresh sign-in first (BL-362).
  const [error, setError] = useState<DeletionFailure | null>(null);
  const [cancelled, setCancelled] = useState(false);
  // CDesO-64: a Cancel deletion ended `offline` or `failed`, so the phone does not know whether that press cancelled, and
  // the date the page draws rests on a read from before it. Kept until something settles the request (a status read that
  // went through, a cancel that succeeds, `executing`, `limited`); an `auth` refusal reads nothing, so it keeps the mark,
  // and the page says the outcome is not known instead of "Nothing has changed" (cancelFailureLine).
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  const [busy, setBusy] = useState(false);
  // The session this state belongs to: `n` counts the changes of the signed-in user in this mount, a sign-out included
  // (the user becomes null). A failed press's error and a cancel's success are the last session's, so they go when it
  // ends: without this, a person who signed out and back in on the same page met the old "not clear yet" line again
  // (review follow-up on #2166). Adjusted during render, as React does for state that follows a prop, so no frame draws
  // the old line. The pages tie their own "a cancel was pressed" to `session` for the same reason.
  const [session, setSession] = useState({ of: userId, n: 0 });
  if (session.of !== userId) {
    setSession({ of: userId, n: session.n + 1 });
    setError(null);
    setCancelled(false);
    setOutcomeUnknown(false);
  }
  // The session as last committed, for an answer that arrives later: a cancel pressed in one session and answered after a
  // sign-out (and perhaps a sign-in) belongs to the session that ended, so it changes nothing here. Without this, a late
  // `failed` drew "Nothing has changed" under the new session's date, or a late `executing` moved the new session's page
  // (review Shoulds on #2217).
  const liveSession = useRef(session.n);
  useEffect(() => {
    liveSession.current = session.n;
  }, [session.n]);

  const refresh = useCallback(async () => {
    if (!client || !auth.signedIn) return;
    const [s, b] = await Promise.all([loadStatus(client), loadBooks(client)]);
    if (s.ok) {
      setStatus(s.value);
      setOutcomeUnknown(false);
      // What the server says about the open request is remembered on this phone, so a phone that lists no book
      // (a sole parent's book goes with the request) shows the deletion screen and never the welcome (open-request.ts).
      // For the account that asked: an answer that lands after another account has signed in is dropped.
      // Not while another account is signed in on a phone that holds the owner's book (HO-911, E49, E54): this screen is
      // B's own (B can still delete B's account), but the note on the phone is A's, and "none" for B would write it away.
      // bookVisibleNow() is false when the owner cannot be read, so an unreadable owner writes nothing either.
      if (bookVisibleNow()) recordStatus(s.value, userId);
    } else setError(s.reason);
    if (b.ok) setBooks(b.value);
    // A forget that failed earlier (offline at request time) is finished here.
    void retryForget(client, ids, flags, uuidv7());
  }, [client, auth.signedIn, userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const lines = useMemo(() => (books ? impactLines(bookImpacts(books, myLetterCount)) : null), [books]);
  const subscriptionNotice = showSubscriptionNotice(plan.details);

  // `afterSignIn`: this is the one request a fresh sign-in allows (signInAgain); a second ask for a sign-in is a failure.
  const request = useCallback(async (afterSignIn = false): Promise<boolean> => {
    if (!client) return false;
    setBusy(true);
    setError(null);
    const r = await requestDeletion(client, subscriptionNotice ? true : plan.details.status === 'none' ? false : null, afterSignIn);
    if (!r.ok) {
      setBusy(false);
      setError(r.reason);
      return false;
    }
    // First of all, before anything that can wait or fail: this phone now knows a request is open (open-request.ts).
    // Not under a second account: the note on the phone is the owner's (HO-911, same guard as refresh).
    if (bookVisibleNow()) recordRequested(r.value);
    // BL-528 (CPrivO-21): the phone's copy of the consent record goes with the account (never throws; none kept while open).
    clearConsentCopy();
    // Sharing stops at once (DELETION spec 2.6.1 step 7), then PostHog deletes this phone's persons through
    // analytics-forget. No analytics event is sent for the deletion flow (PM3 IN-K3, R-K3; BL-2175).
    await withdrawAnalytics().catch(() => {});
    await forgetAnalytics(client, ids, flags, 'account_deletion', uuidv7());
    setStatus({ state: 'scheduled', requestId: r.value.requestId, scheduledFor: r.value.scheduledFor });
    setBusy(false);
    return true;
  }, [client, subscriptionNotice, plan.details.status]);

  const cancel = useCallback(async (): Promise<boolean> => {
    if (!client) return false;
    setBusy(true);
    setError(null);
    const pressedIn = liveSession.current;
    const r = await cancelDeletion(client, userId);
    setBusy(false);
    // An answer for a session that has ended is dropped whole, the phone's note included: the note is only the phone's
    // memory of the request, and the new session's own read puts it right.
    if (liveSession.current !== pressedIn) return false;
    if (!r.ok && r.reason === 'executing') {
      // Nothing was open to cancel because the deletion is being carried out (CDesO-59 case 3): no failure line, the page
      // moves to its executing state, as its next read would. The note is written as refresh writes it, so the deletion
      // screen (which draws from the note) moves too.
      setStatus(r.status);
      setOutcomeUnknown(false);
      if (bookVisibleNow()) recordStatus(r.status, userId);
      return false;
    }
    if (!r.ok) {
      setError(r.reason);
      // `limited` is raised only once an open request is found, so the request is known to be open (CDesO-58, CDesO-64).
      if (r.reason === 'offline' || r.reason === 'failed') setOutcomeUnknown(true);
      else if (r.reason === 'limited') setOutcomeUnknown(false);
      return false;
    }
    // A co-parent's book never left, so the note goes. A sole parent's book is on the server again and comes back with
    // the next pull: the note stays as "cancelled" until it does, so the phone never shows the welcome in between.
    // The server already cancelled: a note that cannot be written (a locked or full database) must not turn that into a
    // failed press or an unhandled rejection. The note is only the phone's memory of the request; the next read of the
    // server's status puts it right (BL-494 follow-up).
    try {
      if (bookVisibleNow()) recordCancelled();
    } catch {
      /* the screen goes on: the cancel itself went through */
    }
    setStatus({ state: 'none' });
    setOutcomeUnknown(false);
    setCancelled(true);
    return true;
  }, [client, userId]);

  // BL-362: the request answered `sign_in`, and the person pressed Sign in. The fresh sign-in runs here, in place (step-up.ts),
  // and only if it succeeds, as the person who pressed, is the request sent once more. A cancelled or failed sign-in sends
  // nothing and says that nothing has changed. A sign-in that ended in another account (or whose session cannot be read)
  // sends nothing either, and answers `other_account`: the page then closes step 2, because the word was typed for the
  // account that pressed (delete-account.logic.ts afterSignInAgain). Never called on its own: only the person's press on
  // Sign in starts it, and a second press while one runs starts nothing (one sheet, one request).
  const freshSignIn = freshSignInFor(auth);
  const signingIn = useRef(false);
  const signInAgain = useCallback(async (): Promise<SignInAgainOutcome> => {
    if (!client || !freshSignIn || signingIn.current) return 'not_requested';
    signingIn.current = true;
    try {
      const who = userId;
      setBusy(true);
      setError(null);
      const signedIn = await freshSignIn();
      if (!signedIn.ok) {
        setBusy(false);
        setError('failed');
        return 'not_requested';
      }
      if (!(await sessionUserIs(client, who))) {
        setBusy(false);
        return 'other_account';
      }
      return (await request(true)) ? 'requested' : 'not_requested';
    } finally {
      signingIn.current = false;
    }
  }, [client, freshSignIn, userId, request]);

  return {
    configured: auth.configured,
    signedIn: auth.signedIn,
    status,
    lines,
    subscriptionNotice,
    error,
    outcomeUnknown,
    cancelled,
    busy,
    session: session.n,
    request,
    cancel,
    /** Whether Sign in can run here, in place (false for an email account: the page sends the person to Settings > Account). */
    signInHere: freshSignIn !== null,
    signInAgain,
    signOut: auth.signOut,
  };
}
