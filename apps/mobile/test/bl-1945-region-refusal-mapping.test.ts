/// <reference types="node" />
/**
 * BL-1945 (NS-54-R8, NS-40-R9; docs/regulatory/signup-geo-block-alignment.md sections 1 and 2): the before-user-created hook
 * refuses with HTTP 403 and the message `signup_unavailable_region`, and Auth surfaces it with code `unknown` (a hook cannot set
 * a code). The mapper must read status plus the whole message, and the Apple and Google sign-in sheet must show the one refusal
 * screen. Each check fails on the code before this change. Pure, no phone. Fictional family "Asha" only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { authCopy } from '@scribe/content';
import { authErrorKind, SIGNUP_REGION_REFUSED } from '../src/lib/auth/errors.logic';
import { authErrorMessage } from '../src/lib/auth/messages';

const SRC = join(__dirname, '..', 'src');
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const src = (rel: string) => code(readFileSync(join(SRC, rel), 'utf8'));

// The shape @supabase/auth-js throws for the hook's answer: AuthApiError(message, 403, 'unknown').
const wire = (message: string, status: number | null = 403, c = 'unknown') => Object.assign(new Error(message), { name: 'AuthApiError', ...(status === null ? {} : { status }), code: c });

describe('[BL-1945] the hook refusal as Auth really sends it', () => {
  it('the pinned message is the one the migration returns', () => {
    expect(SIGNUP_REGION_REFUSED).toBe('signup_unavailable_region');
    expect(readFileSync(join(__dirname, '..', '..', '..', 'supabase/migrations/20261121030000_compliance_gates.sql'), 'utf8')).toContain(`'http_code', 403, 'message', '${SIGNUP_REGION_REFUSED}'`);
  });
  it('403 plus the exact message is region_refused in every context', () => {
    for (const ctx of ['code', 'send', 'provider', 'link'] as const) expect(authErrorKind(wire('signup_unavailable_region'), ctx), ctx).toBe('region_refused');
  });
  it('the older code match still works', () => {
    expect(authErrorKind(Object.assign(new Error('x'), { code: 'region_refused', status: 403 }), 'provider')).toBe('region_refused');
  });
  it('an unknown 403 is not mapped: another message, a near miss, no status, or another status', () => {
    expect(authErrorKind(wire('forbidden'), 'provider')).toBe('provider');
    expect(authErrorKind(wire('forbidden'), 'code')).toBe('unknown');
    for (const m of ['signup_unavailable_region ', 'Signup_Unavailable_Region', 'x signup_unavailable_region', 'signup_unavailable', '']) {
      expect(authErrorKind(wire(m), 'code'), JSON.stringify(m)).toBe('unknown');
    }
    expect(authErrorKind(wire('signup_unavailable_region', null), 'code')).toBe('unknown');
    expect(authErrorKind(wire('signup_unavailable_region', 401), 'code')).toBe('unknown');
    expect(authErrorKind(wire('signup_unavailable_region', 500), 'code')).not.toBe('region_refused');
  });
  it('a failed fetch is still an outage, never a refusal', () => {
    expect(authErrorKind(Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 }), 'provider')).toBe('network');
  });
});

describe('[BL-1945] the Apple and Google path shows the one refusal screen', () => {
  const sheet = src('app/(auth)/sign-in/index.tsx');
  it('the sign-in sheet renders RegionRefusedScreen for the refused kind, after its hooks, before the sheet', () => {
    expect(sheet).toContain("import { RegionRefusedScreen } from '@/components/onboarding/region-refused-screen';");
    expect(sheet).toMatch(/if \(error === 'region_refused'\) return <RegionRefusedScreen \/>;/);
    expect(sheet.indexOf("error === 'region_refused'")).toBeGreaterThan(sheet.indexOf('useCloseSheet()'));
    expect(sheet.indexOf("error === 'region_refused'")).toBeLessThan(sheet.indexOf('<SheetFrame'));
    // Both providers go through the same run(), which stores the kind the mapper returned.
    expect(sheet).toContain("run('apple', auth.signInWithApple)");
    expect(sheet).toContain("run('google', auth.signInWithGoogle)");
    expect(sheet).toMatch(/else if \(r\.error !== 'cancelled'\) setError\(r\.error\);/);
  });
  it('the session provider maps a provider failure through the mapper, so the wire shape reaches the kind', () => {
    expect(src('lib/auth/session-provider.tsx')).toMatch(/authErrorKind\(e, method === 'passkey' \? 'passkey' : 'provider'\)/);
  });
  it('mutant: a sheet without the routing line is caught by the same check', () => {
    const has = (t: string) => /if \(error === 'region_refused'\) return <RegionRefusedScreen \/>;/.test(t);
    expect(has(sheet)).toBe(true);
    expect(has(sheet.replace("if (error === 'region_refused') return <RegionRefusedScreen />;", ''))).toBe(false);
  });
});

describe('[BL-1945] no server text on screen', () => {
  it('the refused kind reads as the approved words, and the hook message never reaches a screen string', () => {
    expect(authErrorMessage('region_refused')).toMatch(/can't be set up from here/);
    expect(authErrorMessage('region_refused')).not.toContain(SIGNUP_REGION_REFUSED);
    expect(authErrorMessage(authErrorKind(wire('signup_unavailable_region'), 'provider'))).not.toMatch(/signup_unavailable|unavailable_region/);
    // A 403 that is not the refusal shows the ordinary line, not the server's message.
    expect(authErrorMessage(authErrorKind(wire('hook said something odd'), 'provider'))).not.toMatch(/hook said/);
  });
  it('neither the mapper, the sheet nor the refusal screen reads or renders an error message', () => {
    expect(src('components/onboarding/region-refused-screen.tsx')).not.toMatch(/errorMessage|\.message|signup_unavailable/);
    expect(src('app/(auth)/sign-in/index.tsx')).not.toMatch(/\.message\b|errorMessage|signup_unavailable/);
    expect(authCopy.region).toEqual({ title: "{app} can't be set up from here.", body: 'If you think this is wrong, get in touch.', terms: 'Terms', contact: 'Get in touch' });
  });
});
