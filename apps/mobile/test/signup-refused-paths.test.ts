/// <reference types="node" />
/**
 * BL-1945 (CR-246; FP-6, NS-40-R9, NS-40-R10; E62). The sign-up hook refuses with 403 and the message
 * `signup_unavailable_region`, and auth-js turns that into AuthApiError(message, 403, 'unknown')
 * (docs/regulatory/signup-geo-block-alignment.md section 1). This file proves that the real shape reaches the one refused-region
 * screen wherever the app maps it: Apple and Google on the sign-in sheet and on the Welcome, the email code step and the email
 * link screen; and that Send never shows it (E62). Email is still open: Send asks Auth to create the user
 * (`shouldCreateUser: true`), so for email the hook most likely answers at Send, which stays the ordinary unknown error until
 * the send handler holds the refusal and shows it at the code step (a follow-up). Pure, no phone. Each rule has a mutant: a
 * copy of the real mapper or source with the one wrong line, which the same check must catch. No new words. Fictional family
 * "Asha" only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AuthApiError } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { authErrorKind, type AuthErrorContext, SIGNUP_REGION_REFUSED } from '../src/lib/auth/errors.logic';
import { authReducer, type AuthErrorKind, type AuthMethod } from '../src/lib/auth/machine.logic';
import { errorCode, errorMessage, errorStatus } from '../src/lib/supabase/errors.logic';
import { inlineErrorKind, regionRefusedShown } from '../src/lib/first-run/welcome.logic';

const SRC = join(__dirname, '..', 'src');
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const src = (rel: string) => code(readFileSync(join(SRC, rel), 'utf8'));

type Mapper = (e: unknown, context: AuthErrorContext) => AuthErrorKind;

/** What the hook sends today, as the app receives it. */
const refusal = () => new AuthApiError(SIGNUP_REGION_REFUSED, 403, 'unknown');

/** Errors that must never be read as a refusal. */
const notRefusals: [string, unknown][] = [
  ['403 with another message', new AuthApiError('Signups not allowed for this instance', 403, 'unknown')],
  ['500 with the hook message', new AuthApiError(SIGNUP_REGION_REFUSED, 500, 'unknown')],
  ['403 with the message inside other text', new AuthApiError(`x${SIGNUP_REGION_REFUSED}x`, 403, 'unknown')],
  ['403 with the message in another case', new AuthApiError(SIGNUP_REGION_REFUSED.toUpperCase(), 403, 'unknown')],
  ['the old guessed code alone', Object.assign(new Error('refused'), { code: 'region_refused', status: 403 })],
  ['a failed fetch', Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 })],
];

/** Which context each path's error is mapped in (session-provider: Apple and Google 'provider', the email code 'code', a link 'link'). */
const PATHS: Record<string, AuthErrorContext> = { apple: 'provider', google: 'provider', email: 'code', link: 'link' };

/** The rule, as one check that a mapper either keeps or breaks. Returns the first broken case, or null. */
function brokenCase(map: Mapper): string | null {
  for (const [path, ctx] of Object.entries(PATHS)) if (map(refusal(), ctx) !== 'region_refused') return `${path} is not refused`;
  if (map(refusal(), 'send') === 'region_refused') return 'refused at Send';
  for (const [name, e] of notRefusals) for (const ctx of Object.values(PATHS)) if (map(e, ctx) === 'region_refused') return name;
  return null;
}

describe('[BL-1945][NS-40-R9] the hook refusal in its real shape is the refusal', () => {
  it('[BL-1945] 403 with exactly the hook message is region_refused for Apple, Google, the email code and a link', () => {
    for (const [path, ctx] of Object.entries(PATHS)) expect(authErrorKind(refusal(), ctx), path).toBe('region_refused');
    expect(brokenCase(authErrorKind)).toBeNull();
  });

  it('[BL-1945][E62] at Send it stays the ordinary unknown error: Send looks the same for a new and a known address', () => {
    expect(authErrorKind(refusal(), 'send')).toBe('unknown');
  });

  it('[BL-1945] nothing else is a refusal: another message, another status, a substring, another case, the old code, a failed fetch', () => {
    for (const [name, e] of notRefusals) for (const [path, ctx] of Object.entries(PATHS)) expect(authErrorKind(e, ctx), `${name} (${path})`).not.toBe('region_refused');
    expect(authErrorKind(notRefusals[5][1], 'code')).toBe('network');
  });

  it('[BL-1945] mutant: the old compare on the code field misses the real shape', () => {
    // The real mapper with its guard swapped for the old line: the old code compare, and no refusal from the real guard.
    const old: Mapper = (e, ctx) => (errorCode(e) === 'region_refused' ? 'region_refused' : authErrorKind(e, ctx) === 'region_refused' ? 'unknown' : authErrorKind(e, ctx));
    expect(brokenCase(old)).toBe('apple is not refused');
  });

  it('[BL-1945] mutant: a substring match, or a match that ignores the status, is caught', () => {
    const real: Mapper = authErrorKind;
    const within: Mapper = (e, ctx) => (ctx !== 'send' && errorStatus(e) === 403 && errorMessage(e).includes(SIGNUP_REGION_REFUSED) ? 'region_refused' : real(e, ctx));
    const anyStatus: Mapper = (e, ctx) => (ctx !== 'send' && errorMessage(e) === SIGNUP_REGION_REFUSED ? 'region_refused' : real(e, ctx));
    expect(brokenCase(within)).toBe('403 with the message inside other text');
    expect(brokenCase(anyStatus)).toBe('500 with the hook message');
  });

  it('[BL-1945][E62] mutant: showing the refusal at Send is caught', () => {
    const atSend: Mapper = (e, ctx) => (ctx === 'send' && errorStatus(e) === 403 && errorMessage(e) === SIGNUP_REGION_REFUSED ? 'region_refused' : authErrorKind(e, ctx));
    expect(brokenCase(atSend)).toBe('refused at Send');
  });

  it('[BL-1945] mutant per path: a mapper that drops Apple and Google (provider), or email (code), is caught', () => {
    const without = (dropped: AuthErrorContext): Mapper => (e, ctx) => {
      const k = authErrorKind(e, ctx);
      return ctx === dropped && k === 'region_refused' ? 'unknown' : k;
    };
    expect(brokenCase(without('provider'))).toBe('apple is not refused');
    expect(brokenCase(without('code'))).toBe('email is not refused');
    expect(brokenCase(without('link'))).toBe('link is not refused');
  });

  it('[BL-1945] the mapper reads the hook message from one constant, used in the guard', () => {
    const errors = src('lib/auth/errors.logic.ts');
    expect(errors).toContain("export const SIGNUP_REGION_REFUSED = 'signup_unavailable_region';");
    expect(errors).toMatch(/return errorStatus\(e\) === 403 && errorMessage\(e\) === SIGNUP_REGION_REFUSED;/);
    expect(errors).toMatch(/const REFUSAL_SHOWN_IN: readonly AuthErrorContext\[\] = \['code', 'link', 'provider'\];/);
    expect(errors).not.toMatch(/code === 'region_refused'/);
  });
});

describe('[BL-1945][NS-40-R10] every path that makes an account reaches the same refused-region screen', () => {
  /** What session-provider does when Apple or Google throws: START, then FAILED with the mapped kind. */
  const providerRefused = (method: AuthMethod) =>
    authReducer(authReducer({ status: 'signedOut' }, { type: 'START', method }), { type: 'FAILED', error: authErrorKind(refusal(), 'provider') });

  for (const method of ['apple', 'google'] as const) {
    it(`[BL-1945] ${method}: the state ends signed out with the refusal, which the Welcome shows as the screen and never as a line`, () => {
      const state = providerRefused(method);
      expect(state).toEqual({ status: 'signedOut', error: 'region_refused' });
      expect(regionRefusedShown(state)).toBe(true);
      expect(inlineErrorKind(state)).toBeNull();
    });
  }

  /** Hook calls (useX( ) that come after the early return for the refusal: there must be none. */
  const hooksAfterRefusal = (t: string) => t.slice(t.indexOf("if (error === 'region_refused')")).match(/\buse[A-Z]\w*\(/g) ?? [];
  const sheetRendersRefusal = (t: string) => /if \(error === 'region_refused'\) return <RegionRefusedScreen \/>;/.test(t) && t.includes("import { RegionRefusedScreen } from '@/components/onboarding/region-refused-screen';");
  const sheetKeepsProviderError = (t: string) => /else if \(r\.error !== 'cancelled'\) setError\(r\.error\);/.test(t);

  it('[BL-1945] Apple and Google on the sign-in sheet: the sheet hands the outcome to its error and renders the refused-region screen for it', () => {
    const sheet = src('app/(auth)/sign-in/index.tsx');
    expect(sheet).toContain("run('apple', auth.signInWithApple)");
    expect(sheet).toContain("run('google', auth.signInWithGoogle)");
    expect(sheetKeepsProviderError(sheet)).toBe(true);
    expect(sheetRendersRefusal(sheet)).toBe(true);
    // After every hook, so the sheet's hooks run in the same order on each render.
    expect(hooksAfterRefusal(sheet)).toEqual([]);
  });

  it('[BL-1945] mutant (Apple and Google on the sheet): dropping the screen leaves the refusal as a line under the buttons, and is caught', () => {
    const sheet = src('app/(auth)/sign-in/index.tsx');
    expect(sheetRendersRefusal(sheet.replace("if (error === 'region_refused') return <RegionRefusedScreen />;", ''))).toBe(false);
    expect(sheetKeepsProviderError(sheet.replace("else if (r.error !== 'cancelled') setError(r.error);", ''))).toBe(false);
    const hoisted = sheet.replace("if (error === 'region_refused') return <RegionRefusedScreen />;", '').replace('  const google = googleSignInAvailable();', "  if (error === 'region_refused') return <RegionRefusedScreen />;\n  const google = googleSignInAvailable();\n  useEffect(() => undefined, []);");
    expect(hooksAfterRefusal(hoisted)).not.toEqual([]);
  });

  it('[BL-1945] each path maps its error in its own context: Apple and Google provider, the email code, the email link', () => {
    const sp = src('lib/auth/session-provider.tsx');
    const contexts = (t: string) => ({
      provider: /authErrorKind\(e, method === 'passkey' \? 'passkey' : 'provider'\)/.test(t),
      code: /authErrorKind\(e, 'code'\)/.test(t),
      link: /authErrorKind\(e, 'link'\)/.test(t),
    });
    expect(contexts(sp)).toEqual({ provider: true, code: true, link: true });
    // Mutant: the link handler mapped as Send loses the refusal on the link screen.
    expect(contexts(sp.replace("authErrorKind(e, 'link')", "authErrorKind(e, 'send')")).link).toBe(false);
  });

  it('[BL-1945] the email link screen renders the same screen, after its hooks, never a line with Type the code or a new email', () => {
    const verify = src('app/(auth)/sign-in/verify.tsx');
    const rendersScreen = (t: string) => /if \(error === 'region_refused'\) return <RegionRefusedScreen \/>;/.test(t);
    expect(rendersScreen(verify)).toBe(true);
    expect(hooksAfterRefusal(verify)).toEqual([]);
    expect(verify.indexOf("if (error === 'region_refused')")).toBeLessThan(verify.indexOf('const footer ='));
    // Mutant: without the line, the refusal falls to the error line and its two buttons.
    expect(rendersScreen(verify.replace("if (error === 'region_refused') return <RegionRefusedScreen />;", ''))).toBe(false);
  });

  it('[BL-1945] Apple on the Welcome, and the email code step, render the same screen', () => {
    expect(src('components/onboarding/welcome-sign-in.tsx')).toMatch(/if \(regionRefusedShown\(auth\.state\)\) return <RegionRefusedScreen \/>;/);
    expect(src('app/(auth)/sign-in/code.tsx')).toMatch(/if \(error === 'region_refused'\) return <RegionRefusedScreen \/>;/);
  });

  it('[BL-1945] mutant (email): a code step that shows the refusal as a line is caught by the same check', () => {
    const codeStep = src('app/(auth)/sign-in/code.tsx');
    const rendersScreen = (t: string) => /if \(error === 'region_refused'\) return <RegionRefusedScreen \/>;/.test(t);
    expect(rendersScreen(codeStep)).toBe(true);
    expect(rendersScreen(codeStep.replace("if (error === 'region_refused') return <RegionRefusedScreen />;", ''))).toBe(false);
  });

  it('[BL-1945] the screen has no Try again on any path', () => {
    const screen = src('components/onboarding/region-refused-screen.tsx');
    const hasRetry = (t: string) => /primary=|retry|tryAgain/i.test(t);
    expect(hasRetry(screen)).toBe(false);
    expect(hasRetry(screen.replace('quiet={[', "primary={{ label: 'Try again', onPress: retry }}\n        quiet={["))).toBe(true);
  });
});
