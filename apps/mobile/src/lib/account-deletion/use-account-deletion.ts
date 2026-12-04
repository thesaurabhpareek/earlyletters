/**
 * useAccountDeletion(): state and actions for Settings > Delete account.
 * Wires the pure parts (logic.ts, api.ts) to the app's auth session, local
 * store, analytics and Plus state. Network only on the screen, never at launch.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  analyticsIdsForDeletion, forgetAnalyticsIds, forgetAnalyticsIdsSome, stopAnalyticsForDeletion, withdrawAnalytics,
} from '@/lib/analytics';
import { authUserId } from '@/lib/auth/machine.logic';
import { useAuth } from '@/lib/auth/session-provider';
import { usePlan } from '@/lib/billing';
import { bookVisibleNow, currentUserId, deleteSetting, getSetting, listEntriesForChild, setSetting, uuidv7 } from '@/lib/store';
import {
  cancelDeletion, forgetAnalytics, loadBooks, loadStatus, requestDeletion, retryForget,
  type AnalyticsIds, type CancelFailure, type DeletionClient, type FlagStore,
} from './api';
import { clearConsentCopy } from '@/lib/export/consent-copy';
import { bookImpacts, impactLines, showSubscriptionNotice, type ServerStatus, type SyncBook } from './logic';
import { recordCancelled, recordRequested, recordStatus } from './note-store';

const flags: FlagStore = { get: getSetting, set: setSetting, remove: deleteSetting };
const ids: AnalyticsIds = { ids: analyticsIdsForDeletion, forget: forgetAnalyticsIds, forgetSome: forgetAnalyticsIdsSome };

/** The current person's letters in a book on this phone (local-only letters are theirs too). */
function myLetterCount(childId: string): number {
  const me = currentUserId();
  try {
    return listEntriesForChild(childId).filter((e) => e.kind !== 'not_much' && (!e.authorId || e.authorId === me)).length;
  } catch {
    return 0;
  }
}

/** The session an answer belongs to: the signed-in user and the hook's count of user changes in this mount. */
type Session = { of: string | null; n: number };
/** What a read or a press is stamped with at its start: its session and its place in the hook's sequence. */
type Stamp = Session & { seq: number };

function stamp(session: Session, seq: { current: number }): Stamp {
  seq.current += 1;
  return { of: session.of, n: session.n, seq: seq.current };
}

const sameSession = (a: Session, b: Session): boolean => a.of === b.of && a.n === b.n;

export function useAccountDeletion() {
  const auth = useAuth();
  const plan = usePlan();
  const client = auth.client as unknown as DeletionClient | null;
  // Who a read is asked as: the session's user at render time (the auth store's snapshot is published by the provider's
  // effect, after this screen's, so on the first read of a sign-in it still holds the previous state).
  const userId = authUserId(auth.state);
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [books, setBooks] = useState<SyncBook[] | null>(null);
  // `limited` and `auth` come only from a Cancel deletion (CDesO-58, CDesO-59); a read or a request sets offline or failed.
  const [error, setError] = useState<CancelFailure | null>(null);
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
  // The session an answer that arrives later is judged against: a read or a cancel asked in one session and answered after
  // a sign-out (and perhaps a sign-in) belongs to the session that ended, so it changes nothing here. Without this, a late
  // `failed` drew "Nothing has changed" under the new session's date, or a late `executing` moved the new session's page
  // (review Shoulds on #2217).
  // Moved in a layout effect, not in a passive effect and not in render. A passive effect runs after the commit, so an
  // answer that landed in between was judged against the old session and still wrote the note under whoever is signed in
  // by then (review Should 2 and Nit 1 on #2231). A layout effect runs in the same synchronous task as the commit of the
  // render that sees the new user, and an awaited answer resumes only in a later task or microtask, so no answer can land
  // between that render and this write. Writing the ref in render (#2258 at first) made React Compiler skip the whole hook
  // ("Cannot access refs during render", review A Should 1 on #2258), and a render React threw away left the ref ahead of
  // the committed session (review B Nit 2 on #2258).
  // The only write to `live.current`: keep it in this layout effect (account-deletion-request-session.test.ts holds it here).
  const live = useRef<Session>(session);
  useLayoutEffect(() => {
    live.current = session;
  }, [session]);
  // The state drawn for one session goes when it ends, the read's status and books included: on a Delete account page that
  // stays mounted through a sign-out and another account's sign-in, the other account saw the first account's deletion
  // date, its book lines and Cancel deletion until a read of its own went through, and for as long as it was offline
  // (review B Must 1 on #2258). The new session's read draws its own. So does the wait on a press: a press from the
  // session that ended is not the new account's, and without this its Delete account page spun with its buttons disabled
  // until that old press answered, for as long as a hung connection held it (review A Should 1 at bc716fdd on #2258).
  if (session.of !== userId) {
    setSession({ of: userId, n: session.n + 1 });
    setStatus(null);
    setBooks(null);
    setError(null);
    setCancelled(false);
    setOutcomeUnknown(false);
    setBusy(false);
  }
  // Every read and every press (Delete account or Cancel deletion) takes the next number at its start, so a later one
  // always holds a larger number. `lastRead` and `lastPress` are the newest of each. Only the newest press ends `busy`,
  // so a dropped answer from the session that ended never ends the new session's own press.
  const seq = useRef(0);
  const lastRead = useRef(0);
  const lastPress = useRef(0);

  const refresh = useCallback(async () => {
    if (!client || !auth.signedIn) return;
    const asked = stamp(live.current, seq);
    lastRead.current = asked.seq;
    const [s, b] = await Promise.all([loadStatus(client), loadBooks(client)]);
    // A forget that failed earlier (offline at request time) is finished here. It is the phone's own errand, not an answer
    // about this session, so it runs whoever's read this was.
    void retryForget(client, ids, flags, uuidv7());
    // A read for a session that has ended is dropped whole, the phone's note included (review Shoulds on #2231): it would
    // draw one account's request on another's page, or on the signed-out page, and write the note from a session that is gone.
    if (!sameSession(asked, live.current)) return;
    // The books do not change with a Cancel deletion press, so only a newer read replaces them.
    if (b.ok && lastRead.current === asked.seq) setBooks(b.value);
    // The status does: a read that started before a later read or a press says nothing about that press. Without this, a
    // mount read that landed after a press ended `offline` cleared the "outcome unknown" mark, and an `auth` refusal then
    // said "Nothing has changed." under a date the offline press may have made untrue (CDesO-64; review A on #2231).
    if (seq.current !== asked.seq) return;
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
  }, [client, auth.signedIn, userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const lines = useMemo(() => (books ? impactLines(bookImpacts(books, myLetterCount)) : null), [books]);
  const subscriptionNotice = showSubscriptionNotice(plan.details);

  const request = useCallback(async (): Promise<boolean> => {
    if (!client) return false;
    setBusy(true);
    setError(null);
    // Stamped like a Cancel deletion press. A read that started before it says nothing about the request, so its status is
    // dropped as refresh drops it for a press.
    const pressed = stamp(live.current, seq);
    lastPress.current = pressed.seq;
    const r = await requestDeletion(client, subscriptionNotice ? true : plan.details.status === 'none' ? false : null);
    // An answer for a session that has ended is dropped: no status and no note. Without this, an answer that landed after
    // a sign-out and another account's sign-in drew the first account's deletion date on the other account's page, and
    // recordRequested (keyed on whoever is signed in at write time) wrote the first account's request into the note under
    // the other account (review B Should 1 at bc716fdd on #2258). The consent copy already went with the sign-out
    // (forgetSignOutLeftovers), so it is not cleared again: that could only remove the next account's own copy.
    // Analytics is the phone's, not an account's: consent and the ids are device settings that no sign-out or sign-in
    // changes. The request went through, so the opt-out takes effect at once (DELETION spec 2.6.1 step 7), whoever is
    // signed in now, before the forget and without waiting on it: the forget needs a signed-in token and is refused
    // once the session ended on its own, so before this the phone kept sending under the deleting account's id (review
    // B Should 1 at caa16064 on #2307). Quietly: withdrawAnalytics would file a `withdraw` act under whoever is signed
    // in now. The ids are still forgotten, as refresh finishes a pending forget whoever's read it is (a failed forget
    // is kept and finished by a later read).
    if (!sameSession(pressed, live.current)) {
      if (lastPress.current === pressed.seq) setBusy(false);
      if (r.ok) {
        await stopAnalyticsForDeletion().catch(() => {});
        await forgetAnalytics(client, ids, flags, 'account_deletion', uuidv7());
      }
      return false;
    }
    if (!r.ok) {
      if (lastPress.current === pressed.seq) setBusy(false);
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
    // The steps above wait on the network, so the session can end while they run: the date is then the ended session's
    // and is not drawn on the next one's page.
    const still = sameSession(pressed, live.current);
    if (still) setStatus({ state: 'scheduled', requestId: r.value.requestId, scheduledFor: r.value.scheduledFor });
    if (lastPress.current === pressed.seq) setBusy(false);
    return still;
  }, [client, subscriptionNotice, plan.details.status]);

  const cancel = useCallback(async (): Promise<boolean> => {
    if (!client) return false;
    setBusy(true);
    setError(null);
    const pressed = stamp(live.current, seq);
    lastPress.current = pressed.seq;
    const r = await cancelDeletion(client, userId);
    // Only the newest press's answer ends the wait. An older press that answers while a newer one is still out must not
    // let go of `busy`, or Cancel deletion stops spinning (and the buttons come back) under a press nobody has heard from.
    // The newest press ends it even when its answer is dropped below for a session that has ended: otherwise Cancel
    // deletion spun in the new session until the page left (review A Should 2 on #2258).
    if (lastPress.current === pressed.seq) setBusy(false);
    // An answer for a session that has ended is dropped whole, the phone's note included: the note is only the phone's
    // memory of the request, and the new session's own read puts it right. So is the answer to a press that a newer press
    // followed: the page shows the newer press's answer, and an older success must not turn its line into a cancel that
    // went through (review Shoulds on #2231).
    if (!sameSession(pressed, live.current) || lastPress.current !== pressed.seq) return false;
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
    signOut: auth.signOut,
  };
}
