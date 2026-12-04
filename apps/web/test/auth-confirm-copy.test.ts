/**
 * BL-509 (SIGN-08, docs/reviews/2026-10-31/signin.md): the sign-in link's web page (app/auth/confirm) tells a person
 * whose code fails what to do in the app, in words the app really shows. The old line said "If the app says the code
 * has expired, tap 'Send a new email'", but the app never says a code expired: Supabase's otp_expired on a typed code
 * reads as a wrong code ("That code didn't match", apps/mobile/src/lib/auth/errors.logic.ts). The line was changed in
 * #807; until now no test read it, so the old words could come back and every test would still pass (the e2e reads
 * the same key it shows). This file pins it to the app's own button and error words.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { authCopy } from '../../../packages/content/src/features/auth.en';
import { site } from '../src/content/site';

/**
 * The app's error mapper, read as text: importing it would make vitest load apps/mobile's tsconfig, which extends
 * expo's, and the website's CI job installs only the website's packages.
 */
const MAPPER = readFileSync(fileURLToPath(new URL('../../mobile/src/lib/auth/errors.logic.ts', import.meta.url)), 'utf8');

const line = site.authConfirm.expired;

describe('[BL-509][SIGN-08] the sign-in link page names only what the app shows when a code fails', () => {
  it('names the code screen\'s own button, word for word, and says where it is', () => {
    expect(authCopy.code.resend).toBe('Send a new email');
    expect(line).toContain(authCopy.code.resend);
    expect(line).toMatch(/\bin the app\b/);
    expect(line).toBe('If the code does not work, tap Send a new email in the app.');
  });

  it('never says the app reports an expired code, because the app never does', () => {
    expect(line).not.toMatch(/expir/i);
    expect(line).not.toMatch(/\bthe app says\b/i);
    // What the app does with Supabase's "expired or invalid" on a typed code: the wrong-code line, which names no expiry.
    // The mobile suite runs the mapper itself; this reads the one line that decides it.
    expect(MAPPER).toMatch(/case 'otp_expired':\n(?:\s*\/\/[^\n]*\n)*\s*return context === 'code' \? 'wrong_code' : 'expired';/);
    expect(authCopy.errors.wrong_code).not.toMatch(/expir/i);
    // The expired words belong to a link, never to a typed code: even where a typed code can reach them (another expiry
    // code from Supabase), they say "link", so the app still never says a code expired.
    expect(authCopy.errors.expired).toMatch(/^That link has expired\./);
  });
});
