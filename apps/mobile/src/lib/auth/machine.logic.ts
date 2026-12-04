/**
 * The account state machine (PRD A F3 to F6, TDD 04 3.2.2). Pure: no React
 * Native, no Supabase, so test/auth-machine.test.ts runs it in Node. The
 * session provider (session-provider.tsx) feeds it events from Supabase Auth,
 * the sign-in screens and the consent sheets, and renders from its state.
 *
 * Local-first: before an account exists the app is fully usable
 * (`signedOut`). Signing in never deletes or blocks local letters. Syncing
 * starts only in `ready` with `sync: 'on'`, which needs a current Terms
 * acceptance with the age attestation and sensitive-data consent on the server
 * (LEGAL-REQ-001, -002, -006; `my_sync_gate()`). Declining sensitive-data keeps
 * an adult signed in with letters on this phone (`sync: 'off'`).
 *
 * Nothing here holds an email address, a token or a name (LEGAL-REQ-014).
 */

export type AuthMethod = 'apple' | 'google' | 'email' | 'passkey';

/** The sheets shown after sign-in, in order. 'age' only when Terms are current but the attestation is missing. */
export type ConsentStep = 'terms' | 'age' | 'sensitive';

/**
 * How many letters, books and settings are still to upload (BL-1425): a count, or unknown when the queue could not
 * be read. Unknown is never read as 0: sign-out treats it as unsynced and waits.
 */
export type PendingUploads = { kind: 'count'; n: number } | { kind: 'unknown' };

/** True only for a counted zero (a plain number is a count too). Unknown is not nothing. */
export function nothingPending(p: PendingUploads | number): boolean {
  return typeof p === 'number' ? p <= 0 : p.kind === 'count' && p.n <= 0;
}

/** What `my_sync_gate()` returns, camel-cased. */
export interface SyncGate {
  termsCurrent: boolean;
  ageAttested: boolean;
  sensitiveData: boolean;
  contentAllowed: boolean;
}

export type AuthErrorKind =
  | 'cancelled'
  | 'network'
  | 'expired'
  | 'wrong_code'
  | 'code_paused'
  /** A 429 while sending an email (SIGN-01): the wait between emails, or the project's email cap. */
  | 'email_wait'
  /** A 429 anywhere else (checking a code or a link): no email was being sent. */
  | 'rate_limited'
  | 'invalid_email'
  | 'not_available'
  | 'provider'
  /** BL-452: a passkey's challenge timed out. Not an email link, so not `expired`. */
  | 'passkey_expired'
  /** BL-452: Add a passkey on Account did not finish. A signed-in action, so not the sign-in `provider` words. */
  | 'passkey_not_added'
  /** BL-452: Sign out other devices on Account did not finish. */
  /** BL-452: this phone (or the project) cannot make a passkey: no support, no setup, or passkeys switched off. */
  | 'passkey_unavailable'
  | 'sign_out_others_failed'
  | 'session_expired'
  | 'under_18'
  | 'consent_unavailable'
  /** FP-6 (NS-40-R9): the sign-up hook refused this place. Not an outage, and a failed lookup is never this. */
  | 'region_refused'
  /** An email link this phone did not ask for (BL-347, security review H1): never verified here. */
  | 'other_phone'
  /** SIGN-06: the same refusal, after GET /verify already ran, so the email's code may be spent too: send a new email. */
  | 'other_phone_spent'
  /** A link opened while an account is signed in on this phone: it never replaces the session. */
  | 'already_signed_in'
  | 'unknown';

export type SignOutReason = 'user' | 'apple_revoked' | 'switch_account' | 'force_reauth';

/**
 * 'on': sync may run. 'off': signed in, letters stay on this phone. 'unknown': the gate is not read yet (still checking at
 * launch, or offline); a wait that starts here, such as an Apple revocation at launch (BL-450), reads the gate before it decides.
 */
export type SyncMode = 'on' | 'off' | 'unknown';

export type AuthState =
  | { status: 'restoring' }
  | { status: 'signedOut'; error?: AuthErrorKind }
  | { status: 'signingIn'; method: AuthMethod }
  | { status: 'awaitingCode'; sentAt: number; error?: AuthErrorKind }
  | { status: 'checkingConsent'; userId: string; method: AuthMethod | null }
  | {
      status: 'needsConsent'; userId: string; method: AuthMethod | null; steps: ConsentStep[]; error?: AuthErrorKind;
      /** Set (true) when the person's recorded answer to the sensitive-data step is a decline: answering Terms or the age line must not undo it (BL-503). */
      sensitiveDeclined?: true;
    }
  | { status: 'ready'; userId: string; sync: SyncMode }
  | { status: 'signingOut'; userId: string; reason: SignOutReason; waitingForUploads: boolean; sync: SyncMode };

export type AuthEvent =
  /** Session read from the Keychain at launch (never waits for the network). */
  | { type: 'RESTORED'; userId: string | null }
  | { type: 'START'; method: AuthMethod }
  | { type: 'CANCELLED' }
  | { type: 'FAILED'; error: AuthErrorKind }
  | { type: 'EMAIL_SENT'; at: number }
  /** A session now exists (provider token exchange, email link or code, passkey). */
  | { type: 'SIGNED_IN'; userId: string; method: AuthMethod | null }
  | {
      type: 'GATE_LOADED'; gate: SyncGate; sensitiveDeclined: boolean;
      /**
       * BL-478: the upload queue, read after this gate answer arrived (readGateInOrder). Only a sign-out wait reads it:
       * an empty queue means the wait already drained, so a gate answer that turns sync off is not an early end.
       */
      pendingUploads?: PendingUploads | number;
    }
  /** The gate could not be read (offline, server error). Signed in, sync waits. */
  | { type: 'GATE_UNAVAILABLE' }
  | { type: 'CONSENT_RECORDED'; step: ConsentStep; accepted: boolean }
  | { type: 'CONSENT_FAILED'; error: AuthErrorKind }
  | { type: 'SIGN_OUT_REQUESTED'; reason: SignOutReason; pendingUploads: PendingUploads | number }
  | { type: 'UPLOADS_DRAINED' }
  /** "Stay signed in" while a sign-out waits for uploads (S01): back to signed in; nothing deleted, nothing sent. */
  | { type: 'SIGN_OUT_WAIT_CANCELLED' }
  | { type: 'SIGNED_OUT' }
  /** The refresh token was rejected or revoked elsewhere. Local letters stay; the queue is kept. */
  | { type: 'SESSION_LOST' };

export const initialAuthState: AuthState = { status: 'restoring' };

/**
 * Consent steps still needed. The Terms sheet carries the 18+ confirmation
 * line, so it records the attestation too; the separate 'age' sheet appears
 * only when Terms are already current without it. A recorded decline of
 * sensitive-data is respected: the person turns sync on from Settings.
 */
export function consentSteps(gate: SyncGate, sensitiveDeclined: boolean): ConsentStep[] {
  const steps: ConsentStep[] = [];
  if (!gate.termsCurrent) steps.push('terms');
  else if (!gate.ageAttested) steps.push('age');
  if (!gate.sensitiveData && !sensitiveDeclined) steps.push('sensitive');
  return steps;
}

function afterGate(s: { userId: string; method: AuthMethod | null }, gate: SyncGate, declined: boolean): AuthState {
  const steps = consentSteps(gate, declined);
  if (steps.length > 0) return { status: 'needsConsent', userId: s.userId, method: s.method, steps, ...(declined && !gate.sensitiveData ? { sensitiveDeclined: true as const } : {}) };
  return { status: 'ready', userId: s.userId, sync: gate.contentAllowed ? 'on' : 'off' };
}

export function authReducer(state: AuthState, event: AuthEvent): AuthState {
  switch (event.type) {
    case 'RESTORED':
      if (state.status !== 'restoring') return state;
      return event.userId ? { status: 'checkingConsent', userId: event.userId, method: null } : { status: 'signedOut' };

    case 'START':
      if (state.status === 'signedOut' || state.status === 'awaitingCode' || state.status === 'signingIn') {
        return { status: 'signingIn', method: event.method };
      }
      return state;

    case 'CANCELLED':
      if (state.status === 'signingIn' || state.status === 'awaitingCode') return { status: 'signedOut' };
      return state;

    case 'FAILED':
      // A cancel is silent (A-REQ-031): back to signed out with no message.
      if (state.status === 'signingIn') return event.error === 'cancelled' ? { status: 'signedOut' } : { status: 'signedOut', error: event.error };
      // A wrong or expired code keeps the person on the code screen with the message.
      if (state.status === 'awaitingCode') return { ...state, error: event.error };
      return state;

    case 'EMAIL_SENT':
      if (state.status === 'signingIn' && state.method === 'email') return { status: 'awaitingCode', sentAt: event.at };
      if (state.status === 'awaitingCode') return { status: 'awaitingCode', sentAt: event.at };
      return state;

    case 'SIGNED_IN': {
      // Supabase repeats SIGNED_IN for the same user (foreground, refresh); keep the current state.
      if ('userId' in state && state.userId === event.userId && state.status !== 'signingOut') return state;
      if (state.status === 'signingOut' && state.userId === event.userId) return state;
      const method = event.method ?? (state.status === 'signingIn' ? state.method : null);
      return { status: 'checkingConsent', userId: event.userId, method };
    }

    case 'GATE_LOADED':
      if (state.status === 'checkingConsent' || state.status === 'needsConsent') {
        return afterGate(state, event.gate, event.sensitiveDeclined);
      }
      // Re-checked on foreground: a new Terms version or a consent withdrawn elsewhere pauses sync here too.
      if (state.status === 'ready') return afterGate({ userId: state.userId, method: null }, event.gate, event.sensitiveDeclined);
      // S01: a sign-out waiting for uploads honours the gate too. Sync on: the outbox drains, then it finishes.
      // Anything else: the outbox can never drain, so it finishes now and the letters stay on this phone (as with sync off).
      if (state.status === 'signingOut' && state.waitingForUploads) {
        const next = afterGate({ userId: state.userId, method: null }, event.gate, event.sensitiveDeclined);
        const sync: SyncMode = next.status === 'ready' && next.sync === 'on' ? 'on' : 'off';
        if (sync === state.sync) return state;
        // BL-478 point 2: the queue emptied before the drain was noticed, and then this answer turned sync off. Nothing
        // is left behind, so the wait ends as drained (sync as it was), never as "ended early" with sync off.
        if (sync === 'off' && event.pendingUploads !== undefined && nothingPending(event.pendingUploads)) return { ...state, waitingForUploads: false };
        return { ...state, sync, waitingForUploads: sync === 'on' };
      }
      return state;

    case 'GATE_UNAVAILABLE':
      if (state.status === 'checkingConsent') return { status: 'ready', userId: state.userId, sync: 'unknown' };
      return state;

    case 'CONSENT_RECORDED': {
      if (state.status !== 'needsConsent') return state;
      // An under-18 answer ends the session on this phone; the provider closes the 18+ gate (LEGAL-REQ-002).
      if (event.step === 'age' && !event.accepted) return { status: 'signedOut', error: 'under_18' };
      // Terms are never declined in the UI ("Not now" only closes the sheet), so they stay needed.
      if (event.step === 'terms' && !event.accepted) return state;
      const steps = state.steps.filter((s) => s !== event.step);
      if (steps.length > 0) return { ...state, steps, error: undefined };
      // A decline stands until the person turns it on from Settings: one answered in this pass (`event`), or one the
      // gate read before this pass remembers (`state.sensitiveDeclined`). Answering Terms or the age line again is not a yes (BL-503).
      const declined = (event.step === 'sensitive' && !event.accepted) || state.sensitiveDeclined === true;
      const sync: SyncMode = declined ? 'off' : 'on';
      return { status: 'ready', userId: state.userId, sync };
    }

    case 'CONSENT_FAILED':
      if (state.status === 'needsConsent') return { ...state, error: event.error };
      return state;

    case 'SIGN_OUT_REQUESTED': {
      // BL-478 point 3 (A-REQ-033): an Apple revocation noticed while a sign-out the person asked for waits is held, not
      // dropped. The wait becomes the revocation's, so "Stay signed in" can no longer leave this phone signed in with a
      // revoked credential; it still ends only once the queued letters are up. The queue is the one the wait already tracks.
      if (state.status === 'signingOut' && state.waitingForUploads && state.reason === 'user' && event.reason === 'apple_revoked') {
        return { ...state, reason: 'apple_revoked' };
      }
      if (state.status !== 'ready' && state.status !== 'needsConsent' && state.status !== 'checkingConsent') return state;
      // BL-450: an Apple revocation noticed at launch meets `checkingConsent`, where the gate is not read yet. Sync may be
      // allowed, so it is not 'off' but 'unknown': the wait starts and the provider reads the gate (GATE_LOADED then lets
      // the letters upload, or ends the wait if sync can never run). A sign-out the person asked for keeps 'off' there.
      const sync: SyncMode = state.status === 'ready' ? state.sync
        : state.status === 'checkingConsent' && event.reason === 'apple_revoked' ? 'unknown'
        : 'off';
      // Never discard unsynced letters (PRD A F6.4, A-REQ-033): wait while uploads are queued and sync can run.
      // BL-1425: a queue that could not be read is unsynced too: it waits as a non-zero count does.
      const waiting = !nothingPending(event.pendingUploads) && sync !== 'off';
      return { status: 'signingOut', userId: state.userId, reason: event.reason, waitingForUploads: waiting, sync };
    }

    case 'UPLOADS_DRAINED':
      if (state.status === 'signingOut' && state.waitingForUploads) return { ...state, waitingForUploads: false };
      return state;

    case 'SIGN_OUT_WAIT_CANCELLED':
      // Only while waiting (a finishing sign-out is already ending the session), and only for a sign-out
      // the person asked for: an Apple revocation still signs out once the letters are up (A-REQ-033).
      if (state.status === 'signingOut' && state.waitingForUploads && state.reason === 'user') {
        return { status: 'ready', userId: state.userId, sync: state.sync };
      }
      return state;

    case 'SIGNED_OUT':
      if (state.status === 'signedOut') return state;
      // NS-45-R3: a sign-out nobody on this phone asked for (the epoch raised, Apple revoked) ends as a session revoked
      // elsewhere does, with the calm line in Me; without it the person is signed out with no word why. Asked for: no line.
      if (state.status === 'signingOut') return state.reason === 'force_reauth' || state.reason === 'apple_revoked' ? { status: 'signedOut', error: 'session_expired' } : { status: 'signedOut' };
      if (state.status === 'restoring' || state.status === 'signingIn' || state.status === 'awaitingCode') return { status: 'signedOut' };
      // Signed out without asking (revoked elsewhere): say so calmly.
      return { status: 'signedOut', error: 'session_expired' };

    case 'SESSION_LOST':
      if (isSignedIn(state)) return { status: 'signedOut', error: 'session_expired' };
      return state;
  }
}

/** A session exists on this phone. */
export function isSignedIn(s: AuthState): s is Extract<AuthState, { userId: string }> {
  return s.status === 'checkingConsent' || s.status === 'needsConsent' || s.status === 'ready' || s.status === 'signingOut';
}

export function authUserId(s: AuthState): string | null {
  return isSignedIn(s) ? s.userId : null;
}

/**
 * The one switch the sync engine reads. True only when consent is complete;
 * also true while a requested sign-out waits for queued letters to upload.
 */
export function canSync(s: AuthState): boolean {
  if (s.status === 'ready') return s.sync === 'on';
  if (s.status === 'signingOut') return s.waitingForUploads && s.sync === 'on';
  return false;
}

/**
 * The provider reads the consent gate again (on foreground) when it was never read (offline at
 * launch) or is stale. A sign-out waiting for uploads counts too (S01): until the gate is read, a
 * wait that began offline cannot know whether its letters may upload, so it could never end.
 */
export function shouldRecheckGate(s: AuthState, stale: boolean): boolean {
  if (s.status === 'ready') return s.sync === 'unknown' || stale;
  if (s.status === 'signingOut') return s.waitingForUploads && (s.sync === 'unknown' || stale);
  return false;
}

/**
 * One consent-gate read, answered only if no newer read has started since. Reads overlap (a session
 * appearing, a sign-out wait, the wait's poll, foreground, refreshGate), and an older, slower answer
 * must never undo a newer one: a late "off" would end a wait the newer "on" let drain (S01).
 */
export async function readGateInOrder(
  seq: { current: number },
  load: () => Promise<{ gate: SyncGate; sensitiveDeclined: boolean }>,
  dispatch: (e: AuthEvent) => void,
  /**
   * BL-478 point 2: the upload queue, read once more after the gate answers and before it is dispatched, so a wait
   * whose queue emptied before the drain was noticed ends as drained. A failed read is unknown, never empty (BL-1425).
   */
  countPending?: () => Promise<PendingUploads | number>,
): Promise<void> {
  const mine = ++seq.current;
  try {
    const { gate, sensitiveDeclined } = await load();
    if (!countPending) {
      if (mine === seq.current) dispatch({ type: 'GATE_LOADED', gate, sensitiveDeclined });
      return;
    }
    const pending = await countPending().catch((): PendingUploads => ({ kind: 'unknown' }));
    if (mine === seq.current) dispatch({ type: 'GATE_LOADED', gate, sensitiveDeclined, pendingUploads: pending });
  } catch {
    if (mine === seq.current) dispatch({ type: 'GATE_UNAVAILABLE' });
  }
}

/**
 * The wait's poll (BL-478). `UPLOADS_DRAINED` names no wait, so a read begun in wait one and answered after
 * "Stay signed in" and a second sign-out would end wait two before its own queue emptied. The wait's effect
 * clears `alive` in its cleanup; a read that finishes after that does nothing.
 */
export async function endWaitIfDrained(
  read: () => Promise<PendingUploads | number>,
  alive: { current: boolean },
  done: () => void,
): Promise<void> {
  const p = await read();
  if (alive.current && nothingPending(p)) done();
}

/** Whether Sign out now waits for queued letters: the machine's own SIGN_OUT_REQUESTED rule, not canSync (S01). */
export function signOutWouldWait(s: AuthState, pendingUploads: PendingUploads | number): boolean {
  const next = authReducer(s, { type: 'SIGN_OUT_REQUESTED', reason: 'user', pendingUploads });
  return next.status === 'signingOut' && next.waitingForUploads;
}

/** The provider should call Supabase signOut now (nothing left to upload, or sync could never run). */
export function shouldFinishSignOut(s: AuthState): boolean {
  return s.status === 'signingOut' && !s.waitingForUploads;
}

/** Server features (invites, family) need a finished consent. */
export function needsConsent(s: AuthState): boolean {
  return s.status === 'needsConsent';
}
