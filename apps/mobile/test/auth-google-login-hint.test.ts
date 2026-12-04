/**
 * BL-2390: Delete account's in-place Google sign-in suggests the signed-in account. google.ts, asked for the same
 * account, reads the session and opens Google's sheet with that account's Google email as `loginHint` (the installed
 * @react-native-google-signin/google-signin 16.1.5, iOS only). The sign-in screen's sheet is unchanged (no hint). The
 * hint is a suggestion, not a filter: these tests prove what the app passes, not what Google's sheet then shows, which
 * needs a device. Fictional family "Asha" only.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { googleLoginHint } from '../src/lib/auth/google-hint.logic';

const root = join(__dirname, '..', '..', '..');
const MODULE = '@react-native-google-signin/google-signin';
const ASHA_GOOGLE = 'asha.parent@example.invalid';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const h = vi.hoisted(() => ({ signIn: vi.fn(), signOut: vi.fn(async () => {}) }));

async function load() {
  vi.resetModules();
  vi.stubEnv('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'asha-web.apps.googleusercontent.com');
  vi.stubEnv('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', 'asha-ios.apps.googleusercontent.com');
  const req = createRequire(join(root, 'apps', 'mobile', 'src', 'lib', 'auth', 'google.ts'));
  const file = req.resolve(MODULE);
  const fake = {
    GoogleSignin: { configure: () => undefined, signIn: h.signIn, signOut: h.signOut },
    statusCodes: { SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED', IN_PROGRESS: 'IN_PROGRESS' },
    isErrorWithCode: () => false,
    isCancelledResponse: () => false,
  };
  req.cache[file] = { id: file, filename: file, loaded: true, exports: fake, children: [], paths: [] } as never;
  return import('../src/lib/auth/google');
}

const googleUser = { id: 'user-asha', email: 'asha@apple.example.invalid', identities: [
  { provider: 'apple', identity_data: { email: 'asha@apple.example.invalid' } },
  { provider: 'google', identity_data: { email: ASHA_GOOGLE, sub: 'google-sub-asha' } },
] };

function client(getSession: () => Promise<unknown>) {
  return {
    auth: {
      getSession: vi.fn(getSession),
      signInWithIdToken: vi.fn(async () => ({ data: { user: { id: 'user-asha' } }, error: null })),
    },
  };
}

beforeEach(() => {
  h.signOut.mockClear();
  h.signIn.mockReset().mockResolvedValue({ type: 'success', data: { idToken: 'id-token-fixture-asha', user: { email: ASHA_GOOGLE } } });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('[BL-2390] google.ts asks Google for the signed-in account only when told to', () => {
  it('sameAccount: the sheet opens with the account\'s Google email as loginHint, and the hint is never logged', async () => {
    const { signInWithGoogle } = await load();
    const sb = client(async () => ({ data: { session: { user: googleUser } }, error: null }));
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    expect(await signInWithGoogle(sb as never, { sameAccount: true })).toBe('user-asha');
    expect(h.signIn).toHaveBeenCalledTimes(1);
    expect(h.signIn).toHaveBeenCalledWith({ loginHint: ASHA_GOOGLE });
    for (const l of logs) expect(l).not.toHaveBeenCalled();
    for (const l of logs) l.mockRestore();
  });

  it('the sign-in screen (no option): the sheet opens with no hint, and the session is not read', async () => {
    const { signInWithGoogle } = await load();
    const sb = client(async () => ({ data: { session: { user: googleUser } }, error: null }));
    expect(await signInWithGoogle(sb as never)).toBe('user-asha');
    expect(h.signIn.mock.calls).toEqual([[]]);
    expect(sb.auth.getSession).not.toHaveBeenCalled();
  });

  it('a session that cannot be read, or an account with no Google identity, gives no hint and still opens the sheet', async () => {
    const { signInWithGoogle } = await load();
    for (const read of [
      async () => Promise.reject(new Error('storage locked')),
      async () => ({ data: { session: null }, error: null }),
      async () => ({ data: { session: { user: { ...googleUser, identities: [googleUser.identities[0]] } } }, error: null }),
    ]) {
      h.signIn.mockClear();
      expect(await signInWithGoogle(client(read) as never, { sameAccount: true })).toBe('user-asha');
      expect(h.signIn.mock.calls).toEqual([[]]);
    }
  });
});

describe('[BL-2390] googleLoginHint: the Google identity\'s own email, else its subject id; nothing for another provider', () => {
  it('reads the Google identity, never another provider\'s email', () => {
    expect(googleLoginHint(googleUser)).toBe(ASHA_GOOGLE);
    expect(googleLoginHint({ identities: [{ provider: 'google', identity_data: { sub: 'google-sub-asha' } }] })).toBe('google-sub-asha');
    expect(googleLoginHint({ email: 'asha@apple.example.invalid', identities: [googleUser.identities[0]] })).toBeUndefined();
    expect(googleLoginHint({ identities: [{ provider: 'google', identity_data: { email: '' } }] })).toBeUndefined();
    expect(googleLoginHint({ identities: [] })).toBeUndefined();
  });

  it('a user read without identities: the account email only when Google is the account\'s provider', () => {
    expect(googleLoginHint({ email: ASHA_GOOGLE, app_metadata: { provider: 'google' } })).toBe(ASHA_GOOGLE);
    expect(googleLoginHint({ email: 'asha@apple.example.invalid', app_metadata: { provider: 'apple' } })).toBeUndefined();
    expect(googleLoginHint(null)).toBeUndefined();
    expect(googleLoginHint(undefined)).toBeUndefined();
  });
});
