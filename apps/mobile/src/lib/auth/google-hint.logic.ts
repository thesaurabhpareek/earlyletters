/**
 * BL-2390: which Google account to suggest when Delete account asks the signed-in person to sign in again in place
 * (account-deletion/step-up.ts). The hint is the email of the account's own Google identity, or that identity's subject
 * id when it holds no email: Google's OpenID `login_hint` takes either. When the account has no Google identity there is
 * no hint, and the sheet opens as it does on the sign-in screen.
 *
 * Never logged or stored, and never drawn by the app. Only Google receives it: GIDSignIn sends it to Google's servers as
 * the OAuth `login_hint` of the sign-in request (not only to the sheet on the phone), and Google already holds that
 * account.
 *
 * A hint suggests; it does not restrict. The installed @react-native-google-signin/google-signin (16.1.5) passes
 * `loginHint` to GIDSignIn's signInWithPresentingViewController:hint: on iOS, documented as "prefilled in the
 * authentication UI if possible", and the person can still pick another account there. So the page's own check
 * (account-deletion/api.ts sessionUserIs) stays the safeguard. Pure, so it is tested in Node.
 */

/** The slice of a supabase-js User this reads. */
export interface HintUser {
  email?: unknown;
  app_metadata?: { provider?: unknown } | null;
  identities?: Array<{ provider?: unknown; identity_data?: Record<string, unknown> | null }> | null;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

export function googleLoginHint(user: HintUser | null | undefined): string | undefined {
  if (!user) return undefined;
  if (Array.isArray(user.identities)) {
    const google = user.identities.find((i) => i?.provider === 'google');
    if (!google) return undefined;
    return text(google.identity_data?.email) ?? text(google.identity_data?.sub);
  }
  // A user read without its identities list: the account's own email is Google's only when Google is its provider.
  return user.app_metadata?.provider === 'google' ? text(user.email) : undefined;
}
