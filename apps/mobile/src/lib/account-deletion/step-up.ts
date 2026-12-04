/**
 * BL-362: which fresh sign-in the Delete account page can ask for in place, when request_account_deletion answers that
 * the sign-in is older than 10 minutes (SCSTP) or that nobody is signed in (28000).
 *
 * The sign-in is the app's own (session-provider's signInWithApple, signInWithGoogle, signInWithPasskey): the same sheet
 * the sign-in screen opens, run while the person is still signed in. The auth machine keeps its state through it (START,
 * CANCELLED and FAILED change nothing while signed in, and SIGNED_IN for the same user is ignored), so the page stays
 * where it is. A sign-in that ends in another account moves the machine to that account, and the page's check
 * (api.ts sessionUserIs) sends nothing.
 *
 * Which account each sheet offers (BL-2390). Where the platform lets the app ask for the signed-in account, it does; the
 * same-user check above stays the safeguard either way, because none of the three can refuse another account:
 *  - Apple: the sheet is the phone's own Apple ID; there is no account to choose and no option to pass.
 *  - Google: opened with `{ sameAccount: true }`, so google.ts passes the account's Google email as `loginHint` (iOS;
 *    a suggestion the person can step past, not a filter).
 *  - Passkey: not narrowed, because it cannot be here. The options come from Supabase's
 *    passkey.startAuthentication(), which takes no user and returns a discoverable-credential request, and
 *    passkey.list() gives Supabase's own passkey ids, not the WebAuthn credential ids that `allowCredentials` needs.
 *    So the phone's passkey sheet lists every passkey it holds for the site.
 *
 * Email has no in-place sign-in yet: the code sheet works only signed out, and its words promise a link that would be
 * refused while signed in. For an email account this answers null, and the page sends the person to Settings > Account,
 * as the backup screen's "Sign in again" row does. Pure, so it is tested in Node.
 */
import type { AuthMethod } from '../auth/machine.logic';

type SignInOutcome = { ok: true } | { ok: false; error: string };

/**
 * What the page's Sign in press came to (useAccountDeletion signInAgain): the one request went through; nothing was
 * requested (a cancelled or failed sign-in, a second press while one runs, or a request that failed); or the sign-in
 * ended in another account, or its session could not be read, so nothing was sent and step 2 closes.
 */
export type SignInAgainOutcome = 'requested' | 'not_requested' | 'other_account';

/** The slice of the session provider's AuthApi this reads (optional here only so a partial stand-in reads as "none"). */
export interface FreshSignInAuth {
  lastMethod?: AuthMethod | null;
  account?: { provider: 'apple' | 'google' | 'email' | 'other' | null };
  signInWithApple(): Promise<SignInOutcome>;
  signInWithGoogle(opts?: { sameAccount?: boolean }): Promise<SignInOutcome>;
  signInWithPasskey(): Promise<SignInOutcome>;
}

/**
 * The way back in that this phone used last, when it can run in place; otherwise the account's own provider, when that
 * is Apple or Google. Null when neither can (an email account): the page then has no in-place sign-in to offer.
 */
export function freshSignInFor(auth: FreshSignInAuth): (() => Promise<SignInOutcome>) | null {
  const method = auth.lastMethod === 'apple' || auth.lastMethod === 'google' || auth.lastMethod === 'passkey'
    ? auth.lastMethod
    : auth.account?.provider === 'apple' || auth.account?.provider === 'google' ? auth.account.provider : null;
  if (method === 'apple') return () => auth.signInWithApple();
  if (method === 'google') return () => auth.signInWithGoogle({ sameAccount: true });
  if (method === 'passkey') return () => auth.signInWithPasskey();
  return null;
}
