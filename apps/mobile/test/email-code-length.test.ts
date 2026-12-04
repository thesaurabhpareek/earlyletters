/**
 * CR-189 (store cut): the email code is 8 digits in the store build and the app still accepts 6, so sign-in works
 * before and after the hosted "Email OTP length" console step. Source and config checks plus the length reader.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo/fetch', () => ({ fetch: vi.fn(() => Promise.reject(new Error('no network in tests'))) }));

const APP = join(__dirname, '..');
const eas = JSON.parse(readFileSync(join(APP, 'eas.json'), 'utf8')) as { build: Record<string, { env?: Record<string, string> }> };
const codeStep = readFileSync(join(APP, 'src/app/(auth)/sign-in/code.tsx'), 'utf8');

const lengthWith = async (value: string | undefined) => {
  vi.resetModules();
  if (value === undefined) vi.unstubAllEnvs(); else vi.stubEnv('EXPO_PUBLIC_EMAIL_OTP_LENGTH', value);
  return import('../src/lib/auth/email');
};
afterEach(() => vi.unstubAllEnvs());

describe('[CR-189] email code length', () => {
  it('the store profiles (preview, production, testflight) set EXPO_PUBLIC_EMAIL_OTP_LENGTH to 8', () => {
    expect(eas.build.preview?.env?.EXPO_PUBLIC_EMAIL_OTP_LENGTH).toBe('8');
    expect(eas.build.production?.env?.EXPO_PUBLIC_EMAIL_OTP_LENGTH).toBe('8');
    expect(eas.build.testflight?.env?.EXPO_PUBLIC_EMAIL_OTP_LENGTH).toBe('8');
  });

  it('the target is 8 when unset, follows 6 to 10, and falls back to 8 on anything else; the floor stays 6', async () => {
    expect((await lengthWith(undefined)).EMAIL_CODE_LENGTH).toBe(8);
    expect((await lengthWith('6')).EMAIL_CODE_LENGTH).toBe(6);
    expect((await lengthWith('10')).EMAIL_CODE_LENGTH).toBe(10);
    for (const bad of ['5', '11', 'abc', '7.5', '']) expect((await lengthWith(bad)).EMAIL_CODE_LENGTH).toBe(8);
    expect((await lengthWith('8')).EMAIL_CODE_MIN_LENGTH).toBe(6);
  });

  it('the code screen accepts 6 up to the target: Continue from 6 digits, auto-send at the target or a whole code at once', () => {
    expect(codeStep).toMatch(/value\.length < EMAIL_CODE_MIN_LENGTH \|\| value\.length > EMAIL_CODE_LENGTH/);
    expect(codeStep).toMatch(/disabled=\{code\.length < EMAIL_CODE_MIN_LENGTH/);
    expect(codeStep).toMatch(/arrivedWhole = digits\.length >= EMAIL_CODE_MIN_LENGTH && digits\.length - code\.length >= EMAIL_CODE_MIN_LENGTH/);
    expect(codeStep).not.toMatch(/setTimeout\([^)]*verify\(/);
    expect(codeStep).not.toMatch(/six digits/i);
  });
});
