/**
 * SessionProvider: the account layer the root layout wraps around every route
 * (after the 18+ gate). It owns the auth state machine (machine.logic.ts),
 * talks to Supabase Auth, and publishes the state for non-React code
 * (auth-store.ts).
 *
 * Launch never waits on the network (A-REQ-002, A-REQ-032): the stored
 * session is read from the Keychain, the app renders, and the consent check
 * runs in the background. Recording, reading and export never depend on any
 * of this (C-NFR-004).
 *
 * BL-347 (security review H1, ADR 0023):
 *  - an email link opens only on the phone that asked for it (a Keychain note
 *    of the request time, then PKCE), and never while someone is signed in;
 *  - this phone's letters join an account only after consent and a tap on the
 *    claim screen showing the masked account email (auth-store gates the sync
 *    contract until then; account-claim.logic.ts).
 * BL-330 (H3): after Sign in with Apple, apple.ts sends the authorization code
 * to the `apple-token` function so account deletion can revoke Apple's token.
 */
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { deleteBackupFilesExcept, endBackupFileFor } from '../backup/files';
import { settleBackupTokens } from '../backup/launch-migrate';
import { removeBackupTokensFor } from '../backup/token-vault';
import { backupSweepFor, readStoredSession, type StoredSessionRead } from './stored-session.logic';
import { settleReminderSession } from '../reminders/session';
import { discardPendingPhotoOnLeaving } from '../photos/leaving';
import { methodForEvent, nextReportMark, type ReportMark } from './new-device/report.logic';
import { reportNewDeviceFor } from './new-device/report';
import { useRemoteConfig } from '../remote';
import { currentUserId, getSetting, localSqlDb, setSetting } from '../store';
import { getSupabaseOrNull, SESSION_STORAGE_KEY, startAutoRefreshWhileActive } from '../supabase/client';
import { errorCode, isNetworkError } from '../supabase/errors.logic';
import { secureStorage } from '../supabase/secure-storage';
import { maskEmail, phoneHoldsAnyRow } from './account-claim.logic';
import { appleCredentialRevoked, clearPendingAppleName, signInWithApple, watchAppleRevocation } from './apple';
import { isAppleSession, onAppBecameActive, startAppleRevocationWatch } from './apple-revocation.logic';
import { adoptDeviceOnlyLocal, bindDeviceOnlyOwners } from './local-claim';
import { accountClaimPending, confirmAccountClaim, publishAuth, onUploadsDrained, pendingUploads, setClaimReaders, subscribeAuth } from './auth-store';
import { loadSyncGate, recordConsent as recordConsentAct, withdrawSensitiveData } from './consent';
import { RESEND_WAIT_MS, sendEmailLink as sendEmail, verifyEmailCode as verifyCode, verifyEmailLinkPkce } from './email';
import { openEmailLink } from './email-link.logic';
import { authErrorKind, codeEntryPause, emailSendWaitMs, emailWaitKey } from './errors.logic';
import { signInWithGoogle } from './google';
import type { EmailLinkType } from './links.logic';
import {
  authReducer,
  authUserId,
  canSync,
  initialAuthState,
  isSignedIn,
  readGateInOrder,
  endWaitIfDrained,
  shouldFinishSignOut,
  shouldRecheckGate,
  signOutWouldWait,
  type AuthErrorKind,
  type AuthMethod,
  type AuthState,
  type ConsentStep,
} from './machine.logic';
import { signInWithPasskey as passkeySignIn } from './passkey';
import { forgetSignOutLeftovers } from './sign-out-leftovers';
import { clearPendingEmailRequest, clearWrongCodes, notePendingEmailRequest, noteWrongCode, readPendingEmailRequest, sessionSavedOnPhone, wrongCodeTimes } from './pending';
import { reauthPhaseOf, reauthStep, REAUTH_EPOCH_KEY } from './reauth.logic';
import { useRegisterSensitiveDataRow } from './sensitive-row-hook';
import { heldEndedEarly, NOT_ENDED_EARLY, type EndedEarly } from '@/components/auth/account-view.logic';

export type Outcome = { ok: true } | { ok: false; error: AuthErrorKind };

export interface AccountInfo {
  email: string | null;
  /** "a***@example.com", for the claim screen (F02 6.2 step 6). */
  maskedEmail: string | null;
  provider: 'apple' | 'google' | 'email' | 'other' | null;
}

export interface AuthApi {
  state: AuthState;
  /** False when this build has no Supabase settings: sign-in is hidden, the app is fully local. */
  configured: boolean;
  signedIn: boolean;
  /** Consent complete and no claim pending: server features may run. */
  canSync: boolean;
  /**
   * This phone's letters belong to no account yet and the person has not
   * confirmed this one: show the claim screen (masked email, "Keep in this account")
   * before anything syncs (BL-347, F02-REQ-019).
   */
  claimPending: boolean;
  /** "Keep in this account": this phone's letters may now join the signed-in account. */
  keepLettersHere(): void;
  /** "Not my account": ends this session on this phone; nothing was claimed or uploaded. */
  notMyAccount(): Promise<void>;
  lastMethod: AuthMethod | null;
  account: AccountInfo;
  signInWithApple(): Promise<Outcome>;
  signInWithGoogle(): Promise<Outcome>;
  signInWithPasskey(): Promise<Outcome>;
  sendEmailLink(email: string): Promise<Outcome>;
  verifyEmailCode(email: string, code: string): Promise<Outcome>;
  verifyEmailLink(tokenHash: string, type: EmailLinkType): Promise<Outcome>;
  recordConsent(step: ConsentStep, accepted: boolean): Promise<Outcome>;
  /**
   * Signed in with sync off because sensitive-data consent was declined:
   * record an accept now (Family, Account) and re-read the gate.
   */
  turnOnSync(): Promise<Outcome>;
  /**
   * Signed in with sync on: withdraw the sensitive-data consent (Settings, Privacy, BL-1040). The server records it and
   * deletes nothing; this re-reads the gate, which turns sync off, so the outbox stops and the letters stay on this phone.
   * On failure sync stays as it was and the error says so.
   */
  withdrawSync(): Promise<Outcome>;
  /** Re-reads my_sync_gate (after Settings turns sync on, or on retry). */
  refreshGate(): Promise<void>;
  /** 'waiting' when letters are still uploading; sign-out finishes on its own when they are done. */
  signOut(): Promise<'done' | 'waiting'>;
  /**
   * "Stay signed in" while a sign-out the person asked for waits for uploads: back to signed in,
   * nothing deleted, nothing sent (S01). Settings > Account's "Stay signed in" row calls it (BL-451).
   */
  cancelSignOutWait(): void;
  /**
   * BL-479 point 1 (CPO-105): a sign-out wait that ended before the newest letters were sent, held here and not on the
   * Account page, so the signed-out page says where they are on the next visit too. `said` moves once, when the line
   * first shows signed out; Account announces only a move it sees while open. Memory only.
   */
  endedEarly: EndedEarly;
  signOutOtherDevices(): Promise<Outcome>;
  /** The Supabase client for screens in lib/family and lib/auth; null when not configured. */
  client: SupabaseClient | null;
}

const AuthContext = createContext<AuthApi | null>(null);

const LAST_METHOD_KEY = 'auth.lastMethod';
const GATE_TIMEOUT_MS = 10_000;
const GATE_RECHECK_MS = 30 * 60_000;

function readLastMethod(): AuthMethod | null {
  const v = getSetting(LAST_METHOD_KEY);
  return v === 'apple' || v === 'google' || v === 'email' || v === 'passkey' ? v : null;
}

function accountOf(session: Session | null): AccountInfo {
  if (!session) return { email: null, maskedEmail: null, provider: null };
  const p = session.user.app_metadata?.provider;
  const provider = p === 'apple' || p === 'google' || p === 'email' ? p : 'other';
  const email = session.user.email ?? null;
  return { email, maskedEmail: maskEmail(email), provider };
}

/** Any book or letter on this phone, in any state (the claim screen is only for a phone with something to claim). */
function phoneHasLocalData(): boolean {
  return phoneHoldsAnyRow(localSqlDb());
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { message: 'timed out' })), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

interface Props {
  children: ReactNode;
  /** Called when someone answers No on the age sheet: the root layout closes the 18+ gate (LEGAL-REQ-002). */
  onUnder18?: () => void;
}

export function SessionProvider({ children, onUnder18 }: Props) {
  const sb = useMemo(() => getSupabaseOrNull(), []);
  const [state, dispatch] = useReducer(authReducer, initialAuthState);
  const [lastMethod, setLastMethod] = useState<AuthMethod | null>(readLastMethod);
  const [account, setAccount] = useState<AccountInfo>({ email: null, maskedEmail: null, provider: null });
  const [claimPending, setClaimPending] = useState(false);
  const methodRef = useRef<AuthMethod | null>(null);
  // SIGN-01: when each address last got an email from this phone, in memory only (never stored, never sent).
  const emailSentAt = useRef(new Map<string, number>());
  const lastGateCheck = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  // BL-347: who owns this phone's letters, and whether there are any, decide whether the claim
  // screen shows. Registered only in a build that can sign in; read only while a session exists.
  useEffect(() => {
    if (!sb) return;
    setClaimReaders({ owner: () => currentUserId(), hasLocalData: phoneHasLocalData });
    const off = subscribeAuth(() => setClaimPending(accountClaimPending()));
    return () => {
      off();
      setClaimReaders(null);
    };
  }, [sb]);
  // CPO-30: the days and moments files follow the signed-in person (sign-in sets the owner, sign-out puts it back to 'local').
  useEffect(() => bindDeviceOnlyOwners(), []);
  useEffect(() => publishAuth(state), [state]);
  // BL-967 (NS-13-R14, R13, R15): one hook on the signed-in user id. When it goes (Sign out and account deletion finish
  // below, the under-18 answer, a sign-out Supabase makes itself) or another account replaces it, reminders end; and
  // at launch, a session that ended before a kill is caught by its mark (lib/reminders/session.ts).
  const sessionUser = authUserId(state);
  const authSettled = state.status !== 'restoring';
  const lastSessionUser = useRef<string | null>(null);
  // What the launch's Keychain read said; `unavailable` until it succeeds or when there is no client (never a sweep on that).
  const storedRead = useRef<StoredSessionRead>({ kind: 'unavailable' });
  useEffect(() => {
    if (!authSettled) return;
    const before = lastSessionUser.current;
    lastSessionUser.current = sessionUser;
    void settleReminderSession(before, sessionUser);
    // B5-5: the account that ended or was replaced loses its backup state file on this phone (the book stays, D1).
    if (before && before !== sessionUser) {
      endBackupFileFor(before);
      void removeBackupTokensFor(before); // B5-6: and its upload tokens leave the Keychain
    }
    // B5-5: and every settled run (a launch included) keeps only the signed-in account's file, so a session that ended
    // while the app was closed, a kill after sign-out and a failed delete are all caught and retried here.
    const sweep = backupSweepFor(sessionUser, before, storedRead.current);
    if (sweep.run) {
      deleteBackupFilesExcept(sweep.keep);
      // B5-6, B5-9: after the sweep, tokens of any other account leave the Keychain and the kept account's old rows move.
      void settleBackupTokens(sweep.keep);
    }
  }, [sessionUser, authSettled]);
  // BL-1444: a picture chosen but not yet kept does not carry over to the next account, or to nobody (Sign out, switch).
  // Its own effect, so the reminders and backup effect above keeps the shape its tests pin.
  const photoUser = useRef<string | null>(null);
  useEffect(() => {
    if (!authSettled) return;
    const before = photoUser.current;
    photoUser.current = sessionUser;
    if (before && before !== sessionUser) void discardPendingPhotoOnLeaving();
  }, [sessionUser, authSettled]);
  // NDR-1 (NS-08-R21): once per fresh sign-in, after the session is ready, sync is on and consent is recorded, the app tells
  // the new-device function its class and install id. Dark: a no-op unless EXPO_PUBLIC_NEW_DEVICE_EMAIL=on. Fire and forget.
  const reportMark = useRef<ReportMark>(null);
  useEffect(() => {
    const next = nextReportMark(reportMark.current, state);
    reportMark.current = next.mark;
    if (next.call && sb && state.status === 'ready') void reportNewDeviceFor(sb, state.userId);
  }, [state, sb]);
  // BL-485 (b): Settings > Privacy's "Sync and family sharing" row reads this auth state. Read and subscribe only: no
  // `open`, because nothing withdraws the consent yet (lib/auth/sensitive-row.ts). Registered whether or not a Supabase
  // client exists: without one the state is signed out and the row says "Not signed in", as before.
  useRegisterSensitiveDataRow();

  // Restore from the Keychain, then listen to Supabase Auth.
  useEffect(() => {
    if (!sb) {
      dispatch({ type: 'RESTORED', userId: null });
      return;
    }
    let alive = true;
    void readStoredSession(() => secureStorage.getItem(SESSION_STORAGE_KEY)).then((r) => {
      if (!alive) return;
      storedRead.current = r;
      dispatch({ type: 'RESTORED', userId: r.kind === 'found' ? r.userId : null });
    });
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      // Never call Supabase from inside this callback (supabase-js deadlock note); state only.
      // INITIAL_SESSION arrives with null when the refresh failed for lack of network, while
      // the session stays in the Keychain (auth-js 2.117.2 _emitInitialSession and
      // _callRefreshToken, read 3 Oct 2026), so a null there is not a sign-out. SIGNED_OUT is
      // emitted only when supabase-js really removes the session (_removeSession).
      if (session || event !== 'INITIAL_SESSION') setAccount(accountOf(session));
      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session) {
        dispatch({ type: 'SIGNED_IN', userId: session.user.id, method: methodForEvent(event, methodRef.current) });
      } else if (event === 'SIGNED_OUT') {
        // H1 and audit F2: a sign-out Supabase made itself (revoked elsewhere) drops the Apple user id and the pending request.
        // The Apple id goes first, so nothing below can skip it. Keychain only, so safe inside this callback.
        void forgetSignOutLeftovers();
        dispatch({ type: 'SIGNED_OUT' });
        methodRef.current = null; // a signed-out run keeps no method for the next session
      }
    });
    const stopRefresh = startAutoRefreshWhileActive();
    return () => {
      alive = false;
      data.subscription.unsubscribe();
      stopRefresh();
    };
  }, [sb]);

  // Only the newest of overlapping gate reads may answer (machine.logic readGateInOrder). BL-478: the queue is read once
  // more after each answer, so a sign-out wait whose queue already emptied ends as drained, not as "ended early".
  const gateSeq = useRef(0);
  const checkGate = useCallback(async () => {
    if (!sb) return;
    lastGateCheck.current = Date.now();
    await readGateInOrder(gateSeq, () => withTimeout(loadSyncGate(sb), GATE_TIMEOUT_MS), dispatch, pendingUploads);
  }, [sb]);

  // Consent check whenever a session appears; again on foreground when stale or unknown.
  const checkingUser = state.status === 'checkingConsent' ? state.userId : null;
  useEffect(() => {
    if (checkingUser) void checkGate();
  }, [checkingUser, checkGate]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      if (shouldRecheckGate(stateRef.current, Date.now() - lastGateCheck.current > GATE_RECHECK_MS)) void checkGate();
    });
    return () => sub.remove();
  }, [checkGate]);

  // A-REQ-033, NS-45-R4, O-18: Apple sign-in revoked on this Apple ID (seen at sign-in, on every foreground, and
  // on Apple's notification): sign out once letters are uploaded (the R3 rule). The watch runs through a sign-out wait
  // too (`signedInUser` stays set), and the machine holds a revocation seen then (BL-478 point 3).
  const signedInUser = isSignedIn(state) ? state.userId : null;
  useEffect(() => {
    if (!signedInUser) return;
    return startAppleRevocationWatch({
      check: appleCredentialRevoked,
      isAppleSession: async () => isAppleSession((await sb?.auth.getSession())?.data.session),
      pendingUploads,
      dispatchSignOut: (p) => dispatch({ type: 'SIGN_OUT_REQUESTED', reason: 'apple_revoked', pendingUploads: p }),
      onAppActive: (l) => onAppBecameActive((e, h) => AppState.addEventListener(e, h), l),
      onAppleRevoked: watchAppleRevocation,
      now: Date.now,
    });
  }, [signedInUser, sb]);

  // BL-479 point 1 (CPO-105): the early-end line, moved by account-view.logic's pure step on every state change with the
  // state before it, so it holds while Account is closed and goes at the next sign-in. Memory only: a cold start drops it.
  const endedEarlyFrom = useRef(state);
  const [endedEarly, setEndedEarly] = useState<EndedEarly>(NOT_ENDED_EARLY);
  useEffect(() => {
    const prev = endedEarlyFrom.current;
    endedEarlyFrom.current = state;
    setEndedEarly((held) => heldEndedEarly(prev, state, held));
  }, [state]);

  // Sign-out: wait for the upload queue, then end the session on this phone only.
  const waiting = state.status === 'signingOut' && state.waitingForUploads;
  useEffect(() => {
    if (!waiting) return;
    // BL-478: cleanup clears `alive`, so a poll read still in flight cannot end the next wait.
    const alive = { current: true };
    const done = () => dispatch({ type: 'UPLOADS_DRAINED' });
    const off = onUploadsDrained(done);
    const poll = setInterval(() => {
      // S01: a wait whose first gate read failed (still offline) tries again here, not only on foreground.
      if (shouldRecheckGate(stateRef.current, false)) void checkGate();
      void endWaitIfDrained(pendingUploads, alive, done);
    }, 10_000);
    return () => {
      alive.current = false;
      off();
      clearInterval(poll);
    };
  }, [waiting, checkGate]);

  // S01: a wait that began before the gate was ever read (offline at launch) reads it now. GATE_LOADED then
  // lets the outbox drain or ends the wait; still offline, the poll above and the foreground re-check try again.
  const waitingBlind = state.status === 'signingOut' && shouldRecheckGate(state, false);
  useEffect(() => {
    if (waitingBlind) void checkGate();
  }, [waitingBlind, checkGate]);

  const finishing = shouldFinishSignOut(state);
  useEffect(() => {
    if (!finishing || !sb) return;
    void (async () => {
      try {
        await sb.auth.signOut({ scope: 'local' });
      } catch {
        // Local sign-out clears the Keychain even when the server cannot be reached
        // (auth-js 2.117.2 _signOut removes the session on any error for scope 'local').
      }
      // No Apple user id, no pending email request (H1, ADR 0023) and no first-run draft (BL-1816) left behind.
      await forgetSignOutLeftovers();
      dispatch({ type: 'SIGNED_OUT' });
    })();
  }, [finishing, sb]);

  // An under-18 answer: end the session here and close the 18+ gate.
  const under18 = state.status === 'signedOut' && state.error === 'under_18';
  useEffect(() => {
    if (!under18) return;
    void (async () => {
      try {
        await sb?.auth.signOut({ scope: 'local' });
      } catch {
        // ignore: the gate closes either way
      }
      // Like every other sign-out: nothing left behind.
      await forgetSignOutLeftovers();
      onUnder18?.();
    })();
  }, [under18, sb, onUnder18]);

  // BL-597 / F02-REQ-023: the founder raised `forceReauthEpoch`. A signed-in phone signs out once, after its queued
  // letters are up; a signed-out phone just notes the number. Letters on the phone stay (local sign-out only).
  const remoteEpoch = useRemoteConfig().forceReauthEpoch;
  const previousStatus = useRef<string | null>(null);
  const reauthPhase = reauthPhaseOf(state.status, isSignedIn(state), previousStatus.current);
  useEffect(() => {
    const step = reauthStep({ remoteEpoch, storedRaw: getSetting(REAUTH_EPOCH_KEY), phase: reauthPhase });
    if (step.record !== null) setSetting(REAUTH_EPOCH_KEY, String(step.record));
    if (step.signOut) {
      void discardPendingPhotoOnLeaving(); // BL-1444: a forced sign-out waits for uploads; the picture does not wait with it
      void pendingUploads().then((p) => dispatch({ type: 'SIGN_OUT_REQUESTED', reason: 'force_reauth', pendingUploads: p }));
    }
  }, [remoteEpoch, reauthPhase]);
  useEffect(() => {
    previousStatus.current = state.status;
  });

  const remember = useCallback((m: AuthMethod) => {
    setSetting(LAST_METHOD_KEY, m);
    setLastMethod(m);
  }, []);

  const providerSignIn = useCallback(
    async (method: AuthMethod, run: (c: SupabaseClient) => Promise<string | 'cancelled'>): Promise<Outcome> => {
      if (!sb) return { ok: false, error: 'not_available' };
      methodRef.current = method;
      dispatch({ type: 'START', method });
      try {
        const res = await run(sb);
        if (res === 'cancelled') {
          dispatch({ type: 'CANCELLED' });
          return { ok: false, error: 'cancelled' };
        }
        remember(method);
        // H1: any sign-in spends this phone's pending email request (ADR 0023).
        await clearPendingEmailRequest();
        dispatch({ type: 'SIGNED_IN', userId: res, method });
        return { ok: true };
      } catch (e) {
        const error = authErrorKind(e, method === 'passkey' ? 'passkey' : 'provider');
        dispatch({ type: 'FAILED', error });
        return { ok: false, error };
      }
    },
    [sb, remember],
  );

  const api = useMemo<AuthApi>(
    () => ({
      state,
      configured: sb !== null,
      signedIn: isSignedIn(state),
      canSync: canSync(state) && !claimPending,
      claimPending,
      keepLettersHere() {
        const cur = stateRef.current;
        // CPO-30: the days and moments files that are still 'local' join the account first, then the claim is confirmed.
        if (isSignedIn(cur)) void adoptDeviceOnlyLocal(cur.userId).then((ok) => ok && confirmAccountClaim(cur.userId)); // a failed adopt leaves the claim prompt up and the local files alone
      },
      async notMyAccount() {
        // Nothing was claimed or queued for this account (no owner, no outbox), so nothing to wait for. This never
        // reads the probe, so the literal is a real count of 0, not an unreadable one (BL-1425).
        dispatch({ type: 'SIGN_OUT_REQUESTED', reason: 'switch_account', pendingUploads: 0 });
        await clearPendingEmailRequest();
      },
      lastMethod,
      account,
      client: sb,
      signInWithApple: () => providerSignIn('apple', signInWithApple),
      signInWithGoogle: () => providerSignIn('google', signInWithGoogle),
      signInWithPasskey: () => providerSignIn('passkey', passkeySignIn),

      async sendEmailLink(email) {
        if (!sb) return { ok: false, error: 'not_available' };
        methodRef.current = 'email';
        if (stateRef.current.status !== 'awaitingCode') dispatch({ type: 'START', method: 'email' });
        // SIGN-01: the same address again inside the minute: the email from a moment ago is the one to use, so go
        // back to its code screen with its own time (the resend wait counts down from it) and ask nothing of Supabase.
        const key = emailWaitKey(email);
        const last = emailSentAt.current.get(key) ?? null;
        if (emailSendWaitMs(last, Date.now(), RESEND_WAIT_MS) > 0 && last !== null) {
          dispatch({ type: 'EMAIL_SENT', at: last });
          return { ok: true };
        }
        try {
          await sendEmail(sb, email);
          // H1: remember that this phone asked (the time only, never the address).
          await notePendingEmailRequest();
          const at = Date.now();
          emailSentAt.current.set(key, at);
          dispatch({ type: 'EMAIL_SENT', at });
          return { ok: true };
        } catch (e) {
          const error = authErrorKind(e, 'send');
          dispatch({ type: 'FAILED', error });
          return { ok: false, error };
        }
      },

      async verifyEmailCode(email, code) {
        if (!sb) return { ok: false, error: 'not_available' };
        const pause = codeEntryPause(wrongCodeTimes(email), Date.now());
        if (pause.paused) {
          dispatch({ type: 'FAILED', error: 'code_paused' });
          return { ok: false, error: 'code_paused' };
        }
        methodRef.current = 'email';
        try {
          const userId = await verifyCode(sb, email, code);
          clearWrongCodes(email);
          await clearPendingEmailRequest();
          remember('email');
          dispatch({ type: 'SIGNED_IN', userId, method: 'email' });
          return { ok: true };
        } catch (e) {
          const error = authErrorKind(e, 'code');
          if (error === 'wrong_code') noteWrongCode(email, Date.now());
          const now = codeEntryPause(wrongCodeTimes(email), Date.now()).paused ? 'code_paused' : error;
          dispatch({ type: 'FAILED', error: now });
          return { ok: false, error: now };
        }
      },

      async verifyEmailLink(tokenHash, type) {
        if (!sb) return { ok: false, error: 'not_available' };
        // H1 (F02-REQ-018, F02-REQ-020): refused before any request when someone is signed in
        // here or this phone did not ask for an email; otherwise only through PKCE.
        // Both the state and the Keychain: at a cold start from the link the state is still
        // `restoring` while a saved session waits to be read.
        const signedInNow = isSignedIn(stateRef.current) || (await sessionSavedOnPhone(SESSION_STORAGE_KEY));
        let started = false;
        let methodBefore: AuthMethod | null = methodRef.current; // what an earlier sign-in in this run set
        try {
          const r = await openEmailLink(
            { tokenHash, type },
            {
              readPending: () => readPendingEmailRequest(),
              signedIn: () => signedInNow,
              exchange: async (hash, t) => {
                started = true;
                // TPL-04: an email-change link confirms the new address of the account signed in here; it is not a sign-in.
                if (t === 'email_change') return verifyEmailLinkPkce(sb, hash, t);
                // NDA-1: a link sign-in is a fresh sign-in (new-device report), also at a cold start from the link. Set before the
                // exchange, because Supabase's SIGNED_IN fires inside it.
                methodBefore = methodRef.current;
                methodRef.current = 'email';
                if (stateRef.current.status !== 'awaitingCode') dispatch({ type: 'START', method: 'email' });
                return verifyEmailLinkPkce(sb, hash, t);
              },
              clearPending: () => clearPendingEmailRequest(),
            },
          );
          if (!r.ok) return r;
          if (type === 'email_change') {
            const cur = stateRef.current;
            // The PKCE verifier exists only on the phone whose account asked for the change, so this is that account.
            return isSignedIn(cur) && cur.userId === r.userId ? { ok: true } : { ok: false, error: 'unknown' };
          }
          remember('email');
          dispatch({ type: 'SIGNED_IN', userId: r.userId, method: 'email' });
          return { ok: true };
        } catch (e) {
          if (!started) return { ok: false, error: 'unknown' };
          const kind = authErrorKind(e, 'link');
          // SIGN-06: refused after GET /verify ran (another phone with its own recent request): the token, and so the
          // email's code, may be spent; point to a new email rather than the code.
          const error: AuthErrorKind = kind === 'other_phone' ? 'other_phone_spent' : kind;
          if (type !== 'email_change') {
            methodRef.current = methodBefore; // undo only what this link set; an earlier provider sign-in's method stays (NDA1-2)
            dispatch({ type: 'FAILED', error });
          } // a failed change leaves the session as it was
          return { ok: false, error };
        }
      },

      async recordConsent(step, accepted) {
        const cur = stateRef.current;
        if (!sb || cur.status !== 'needsConsent') return { ok: false, error: 'unknown' };
        try {
          await recordConsentAct(sb, step, accepted, cur.method, cur.userId);
          if (step === 'terms' && accepted) await clearPendingAppleName(); // O-8: no Apple name is written to the profile
          dispatch({ type: 'CONSENT_RECORDED', step, accepted });
          return { ok: true };
        } catch (e) {
          const error: AuthErrorKind = isNetworkError(e) ? 'network' : errorCode(e) === '28000' ? 'session_expired' : 'consent_unavailable';
          dispatch({ type: 'CONSENT_FAILED', error });
          return { ok: false, error };
        }
      },

      async turnOnSync() {
        const cur = stateRef.current;
        if (!sb || !isSignedIn(cur)) return { ok: false, error: 'unknown' };
        try {
          await recordConsentAct(sb, 'sensitive', true, null, cur.userId);
          await checkGate();
          return { ok: true };
        } catch (e) {
          return { ok: false, error: isNetworkError(e) ? 'network' : 'consent_unavailable' };
        }
      },

      async withdrawSync() {
        const cur = stateRef.current;
        if (!sb || cur.status !== 'ready' || cur.sync !== 'on') return { ok: false, error: 'unknown' };
        try {
          await withdrawSensitiveData(sb, cur.userId);
        } catch (e) {
          return { ok: false, error: isNetworkError(e) ? 'network' : 'consent_unavailable' };
        }
        // The act is on the server: an unreadable gate here is not a failure of the withdrawal. The next read (foreground, launch)
        // turns sync off; until then the server already refuses every content write (SCCON) and the outbox pauses on it.
        await checkGate();
        return { ok: true };
      },

      refreshGate: checkGate,

      async signOut() {
        const pending = await pendingUploads();
        const waits = signOutWouldWait(stateRef.current, pending);
        dispatch({ type: 'SIGN_OUT_REQUESTED', reason: 'user', pendingUploads: pending });
        return waits ? 'waiting' : 'done';
      },

      cancelSignOutWait() {
        dispatch({ type: 'SIGN_OUT_WAIT_CANCELLED' });
      },

      endedEarly,

      async signOutOtherDevices() {
        if (!sb) return { ok: false, error: 'sign_out_others_failed' };
        try {
          const { error } = await sb.auth.signOut({ scope: 'others' });
          if (error) throw error;
          return { ok: true };
        } catch (e) {
          return { ok: false, error: authErrorKind(e, 'sign_out_others') };
        }
      },
    }),
    [state, sb, lastMethod, account, providerSignIn, remember, checkGate, claimPending, endedEarly],
  );

  return <AuthContext.Provider value={api}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApi {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth outside SessionProvider');
  return v;
}
