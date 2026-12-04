/**
 * The one rule for "the person has to sign in again before this can go on", read from a server refusal. Used by the
 * backup client (lib/backup/contract.ts needsSignIn, BACKUP_ERRORS, ESCROW_DETAILS) and by Delete account
 * (lib/account-deletion/api.ts, BL-362). It lives here, outside lib/backup, because a build with backup off loads no
 * backup file (F08-REQ-041, test/backup-gate.test.ts) while Delete account is in every build. Pure, no imports.
 *
 *  - `SCSTP`, detail `step_up_required`: the call needs a sign-in in the last 10 minutes, in a live session
 *    (public.backup_recent_sign_in); a silent token refresh cannot satisfy it (S07 #138 `envelope.ts`: `reauth_required`).
 *  - `28000`: not signed in, or detail `session_ended`: the session was ended (the Stop link signs out every session).
 *  - From the escrow function, 401 `reauth_required` or `unauthorized`, as a code or a detail.
 *
 * Nothing that matches is ever retried silently: the person is asked to sign in first.
 */
export const SIGN_IN_AGAIN = {
  stepUp: 'SCSTP',
  signedOut: '28000',
  details: ['step_up_required', 'session_ended', 'reauth_required', 'unauthorized'],
} as const;

export function signInAgainFor(code: string | null, detail: string | null): boolean {
  const again: readonly string[] = SIGN_IN_AGAIN.details;
  return code === SIGN_IN_AGAIN.stepUp || code === SIGN_IN_AGAIN.signedOut || (code !== null && again.includes(code)) || (detail !== null && again.includes(detail));
}
