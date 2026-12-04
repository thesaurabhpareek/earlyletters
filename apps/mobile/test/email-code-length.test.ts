/**
 * CR-189 (store cut): the email code is 8 digits in the store build and the app still accepts 6, so sign-in works
 * before and after the hosted "Email OTP length" console step. Source and config checks, the length reader, and the
 * preflight's code-length line run as the founder runs it.
 */
import { execFile } from 'node:child_process';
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

/**
 * The text of every timer call (setTimeout, setInterval) in a source file, from its opening bracket to the matching
 * close, so an arrow-function callback such as `() => void verify(code)` is read whole. A regex like
 * `setTimeout\([^)]*verify\(` stops at the `)` of `()` and misses it (review A note 1).
 */
function timerCalls(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/\bset(?:Timeout|Interval)\s*\(/g)) {
    const start = (m.index ?? 0) + m[0].length;
    let depth = 1;
    let i = start;
    while (i < source.length && depth > 0) {
      if (source[i] === '(') depth += 1;
      else if (source[i] === ')') depth -= 1;
      i += 1;
    }
    out.push(source.slice(start, i - 1));
  }
  return out;
}
/** A call to, or a reference to, the screen's own `verify` (not `auth.verifyEmailCode` or `k.verify`). */
const VERIFY = /(?<![.\w])verify\b/;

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
    expect(codeStep).not.toMatch(/six digits/i);
  });

  it('the code field holds the whole target: the typed text is cleaned and cut at the target, and maxLength leaves room for 4 separators', async () => {
    // Without these two pins `.slice(0, 6)` or `maxLength={6}` stops the field at 6 digits and every 8-digit code is refused (review B item 2).
    expect([...codeStep.matchAll(/normaliseCode\(/g)]).toHaveLength(1);
    expect(codeStep).toMatch(/const digits = normaliseCode\(v\)\.slice\(0, EMAIL_CODE_LENGTH\);/);
    expect([...codeStep.matchAll(/maxLength=/g)]).toHaveLength(1);
    expect(codeStep).toMatch(/maxLength=\{EMAIL_CODE_LENGTH \+ 4\}/);
    expect(codeStep).toMatch(/onChangeText=\{onCode\}/);
    // The cleaner keeps all 8 digits of a pasted code with separators, within maxLength at the default target of 8.
    const { normaliseCode } = await import('../src/lib/auth/errors.logic');
    const { EMAIL_CODE_LENGTH } = await lengthWith(undefined);
    for (const pasted of ['1234-5678', '12 34 56 78', ' 1234 - 5678 ']) {
      expect(normaliseCode(pasted).slice(0, EMAIL_CODE_LENGTH)).toBe('12345678');
    }
    expect('12-34-56-78-'.length).toBeLessThanOrEqual(EMAIL_CODE_LENGTH + 4);
  });

  it('no timer submits a code: no setTimeout or setInterval reaches verify, and verify is called only from typing and Continue', () => {
    // Each wrong code counts toward the pause, so a partial code must never be sent on a timer.
    const timers = timerCalls(codeStep);
    expect(timers.length).toBeGreaterThan(0);
    expect(timers.filter((t) => VERIFY.test(t))).toEqual([]);
    // The two call sites: the auto-send in onCode and the Continue button. A new call site (a debounce, an effect) fails here.
    expect([...codeStep.matchAll(/(?<![.\w])verify\(/g)].length).toBe(2);
    // verify is named exactly 3 times (the definition and the two calls), so a timer that reaches it by reference outside
    // the setTimeout brackets (`.then(verify.bind(null, digits))`, an aliased setTimeout) fails here (review A item 3).
    expect([...codeStep.matchAll(/(?<![.\w])verify\b/g)].length).toBe(3);
    expect(codeStep).toMatch(/const verify = async \(value: string\) => \{/);
    expect(codeStep).toMatch(/digits !== submitted\.current\) void verify\(digits\);/);
    expect(codeStep).toMatch(/onPress=\{\(\) => void verify\(code\)\}/);
  });

  it('the timer reader catches an arrow-function callback, a plain reference and an interval', () => {
    const screen = (line: string) => `const f = () => {\n  ${line}\n};`;
    expect(timerCalls(screen('setTimeout(() => void verify(code), 1500);')).filter((t) => VERIFY.test(t))).toHaveLength(1);
    expect(timerCalls(screen('const t = setTimeout(() => { if (ok(code)) void verify(code); }, 1500);')).filter((t) => VERIFY.test(t))).toHaveLength(1);
    expect(timerCalls(screen('setTimeout(verify, 1500, code);')).filter((t) => VERIFY.test(t))).toHaveLength(1);
    expect(timerCalls(screen('setInterval(() => void verify(code), 1500);')).filter((t) => VERIFY.test(t))).toHaveLength(1);
    expect(timerCalls(screen('setTimeout(() => field.current?.focus(), 0);')).filter((t) => VERIFY.test(t))).toEqual([]);
    expect(timerCalls(screen('setTimeout(() => auth.verifyEmailCode(a, c), 0);')).filter((t) => VERIFY.test(t))).toEqual([]);
  });
});

describe('[CR-189] the preflight code-length line (preflight-testflight.mjs, run as the founder runs it)', () => {
  // The servers-on profile (preview) prints the line. Nothing from this shell or this vitest run reaches the script that it
  // would read (EXPO_PUBLIC_*, EAS_BUILD_PROFILE, nested vitest); `extra` adds the one variable under test.
  const preflight = (extra: Record<string, string> = {}) =>
    new Promise<string[]>((resolve) => {
      const env = { ...process.env };
      for (const k of Object.keys(env)) if (/^(EXPO_PUBLIC_|VITEST)/.test(k) || k === 'EAS_BUILD_PROFILE') delete env[k];
      const args = [join(APP, 'scripts/preflight-testflight.mjs'), '--profile', 'preview', '--skip-prebuild'];
      execFile(process.execPath, args, { cwd: APP, env: { ...env, ...extra }, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (_err, stdout, stderr) => {
        resolve(`${stdout}${stderr}`.split('\n'));
      });
    });
  const codeLines = (lines: string[]) => lines.filter((l) => /Email code length|OTP length/.test(l));

  it('with the variable unset it says the app targets 8 and also accepts 6, and step 7 reads OTP length 8', async () => {
    const lines = codeLines(await preflight());
    expect(lines.filter((l) => l.startsWith('UNVERIFIED Email code length: the app targets 8 (EXPO_PUBLIC_EMAIL_OTP_LENGTH unset) digits and also accepts 6 (CR-189);'))).toHaveLength(1);
    expect(lines.filter((l) => /Step 7\..*; OTP length 8$/.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /\b6 \(EXPO_PUBLIC_EMAIL_OTP_LENGTH unset\)|OTP length 6$/.test(l))).toEqual([]);
  }, 120_000);

  it('with the variable set in the shell it names that value', async () => {
    const lines = codeLines(await preflight({ EXPO_PUBLIC_EMAIL_OTP_LENGTH: '8' }));
    expect(lines.filter((l) => l.startsWith('UNVERIFIED Email code length: the app targets 8 digits and also accepts 6 (CR-189);'))).toHaveLength(1);
    expect(lines.filter((l) => /Step 7\..*; OTP length 8$/.test(l))).toHaveLength(1);
  }, 120_000);
});
