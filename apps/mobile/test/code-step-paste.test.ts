/// <reference types="node" />
/**
 * The email code screen (src/app/(auth)/sign-in/code.tsx), rendered on the hook stand-in (test/helpers/mini-react.ts)
 * and driven through its own code field and Continue button. Two things are pinned here.
 *
 * 1. A whole code that arrives at once is sent at once only into an empty field. One stray typed digit and then a pasted
 *    6-digit code made 7 digits, which went to the server at once as a wrong code and used up one of the five tries before
 *    the pause (codeEntryPause). Now the 7 digits wait for Continue.
 * 2. Paths that earlier reviews found unpinned (CR-189 reviews on #2275), each shown to fail a test here when broken:
 *    a timer that feeds onCode again, a timer that calls auth.verifyEmailCode itself, normaliseCode keeping letters,
 *    autoComplete turned off and keyboardType left at its default.
 *
 * Every part the screen draws is a named stand-in; the copy, the code rules (errors.logic) and the length (auth/email,
 * target 8 as the store build sets it) are the real modules. Fictional family "Asha" only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Outcome = { ok: true } | { ok: false; error: string };

const h = vi.hoisted(() => ({
  verifyEmailCode: vi.fn(),
  sendEmailLink: vi.fn(),
  replace: vi.fn(),
  pending: 'asha@example.com' as string | null,
}));

vi.mock('react', async () => (await import('./helpers/mini-react')).reactStandIn);
vi.mock('expo/fetch', () => ({ fetch: vi.fn(() => Promise.reject(new Error('no network in tests'))) }));
vi.mock('expo-router', () => ({ router: { replace: h.replace, back: vi.fn(), canGoBack: () => false } }));
vi.mock('react-native', () => ({
  Linking: { openURL: () => Promise.resolve() },
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
  TextInput: 'TextInput',
  View: 'View',
}));
vi.mock('@/components/child/use-children', () => ({ useChildren: () => ({ active: null }), useHoldsABook: () => false }));
vi.mock('@/lib/a11y', () => ({ announce: vi.fn(), useIsAccessibilitySize: () => false }));
vi.mock('@/lib/auth/apple', () => ({ appleSignInAvailable: () => Promise.resolve(false) }));
vi.mock('@/components/onboarding/region-refused-screen', () => ({ RegionRefusedScreen: 'RegionRefusedScreen' }));
vi.mock('@/components/ui/button', () => ({ Button: 'Button' }));
vi.mock('@/components/ui/fonts', () => ({ useFontsReady: () => true }));
vi.mock('@/components/ui/text', () => ({ Text: 'Text' }));
vi.mock('@/components/ui/text-field', () => ({ TextField: 'TextField' }));
vi.mock('@/lib/auth/pending', () => ({
  getPendingEmail: () => h.pending,
  setPendingEmail: vi.fn(),
  wrongCodeTimes: () => [],
}));
vi.mock('@/lib/auth/session-provider', () => ({
  useAuth: () => ({
    state: { status: 'awaitingCode', sentAt: Date.now() },
    verifyEmailCode: h.verifyEmailCode,
    sendEmailLink: h.sendEmailLink,
    signInWithApple: vi.fn(),
  }),
}));
vi.mock('@/lib/auth/ui', () => ({
  AppleButton: 'AppleButton',
  ErrorLine: 'ErrorLine',
  QuietButton: 'QuietButton',
  SheetBody: 'SheetBody',
  SheetFrame: 'SheetFrame',
  SheetTitle: 'SheetTitle',
  useColors: () => ({ focus: 'focus', accent: 'accent', controlBorder: 'border' }),
}));

// The store build's target (eas.json sets 8 in every store profile, CR-189); read when auth/email loads.
vi.stubEnv('EXPO_PUBLIC_EMAIL_OTP_LENGTH', '8');
const { default: CodeStep } = await import('../src/app/(auth)/sign-in/code');
const { EMAIL_CODE_LENGTH, EMAIL_CODE_MIN_LENGTH } = await import('../src/lib/auth/email');
const { normaliseCode } = await import('../src/lib/auth/errors.logic');
const { renderHook } = await import('./helpers/mini-react');

const SOURCE = readFileSync(join(__dirname, '../src/app/(auth)/sign-in/code.tsx'), 'utf8');

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

/** Every element in a rendered tree, the root first (props that hold elements, such as `footer`, included). */
function walk(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) for (const c of node) walk(c, out);
  else if (node && typeof node === 'object' && 'type' in node && 'props' in node) {
    const el = node as El;
    out.push(el);
    for (const v of Object.values(el.props)) if (v && typeof v === 'object') walk(v, out);
  }
  return out;
}

/** The screen, open, with helpers that act on its current render the way a person would. */
function open() {
  const run = renderHook(() => CodeStep());
  const els = () => walk(run.result.current);
  const field = () => {
    const f = els().filter((e) => e.type === 'TextInput');
    expect(f).toHaveLength(1);
    return f[0];
  };
  const cont = () => {
    const b = els().filter((e) => e.type === 'Button' && typeof e.props.onPress === 'function' && e.props.size === 'lg' && e.props.variant === undefined);
    expect(b).toHaveLength(1);
    return b[0];
  };
  return {
    field,
    /** What the field's text becomes (a keystroke, a paste or AutoFill all arrive as the whole new text), cut at the field's
     *  maxLength as the phone cuts it, so no test feeds the screen text it could never get (review A of #2378). */
    type: (text: string) => (field().props.onChangeText as (v: string) => void)(text.slice(0, field().props.maxLength as number)),
    pressContinue: () => (cont().props.onPress as () => void)(),
    continueDisabled: () => cont().props.disabled === true,
    value: () => field().props.value as string,
  };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  h.verifyEmailCode.mockReset();
  h.sendEmailLink.mockReset();
  h.replace.mockReset();
  h.pending = 'asha@example.com';
  h.verifyEmailCode.mockResolvedValue({ ok: false, error: 'wrong_code' } satisfies Outcome);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe('[CR-189] the email code screen sends a whole pasted code only into an empty field', () => {
  it('runs at the store target: 8 digits, and 6 still accepted', () => {
    expect(EMAIL_CODE_LENGTH).toBe(8);
    expect(EMAIL_CODE_MIN_LENGTH).toBe(6);
  });

  it('a 6-digit code pasted or filled into the empty field is sent at once, as is a whole 8-digit one', async () => {
    let s = open();
    s.type('123456');
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(h.verifyEmailCode).toHaveBeenLastCalledWith('asha@example.com', '123456');

    s = open();
    s.type('1234-5678');
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(2);
    expect(h.verifyEmailCode).toHaveBeenLastCalledWith('asha@example.com', '12345678');
  });

  it('a stray digit and then a pasted 6-digit code (7 digits) wait for Continue, and are sent only when it is pressed', async () => {
    const s = open();
    s.type('1');
    s.type('1123456');
    await settle();
    expect(s.value()).toBe('1123456');
    expect(h.verifyEmailCode).not.toHaveBeenCalled(); // the old rule sent 7 digits here and used up a try
    expect(s.continueDisabled()).toBe(false);
    s.pressContinue();
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(h.verifyEmailCode).toHaveBeenCalledWith('asha@example.com', '1123456');
  });

  it('a code typed one digit at a time waits at 6 and 7 and is sent at 8', async () => {
    const s = open();
    for (const v of ['1', '12', '123', '1234', '12345', '123456', '1234567']) s.type(v);
    await settle();
    expect(h.verifyEmailCode).not.toHaveBeenCalled();
    s.type('12345678');
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(h.verifyEmailCode).toHaveBeenCalledWith('asha@example.com', '12345678');
  });

  it('after a wrong code clears the field, a pasted code counts as arriving whole again', async () => {
    const s = open();
    s.type('654321');
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(s.value()).toBe('');
    s.type('123456');
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(2);
    expect(h.verifyEmailCode).toHaveBeenLastCalledWith('asha@example.com', '123456');
  });
});

describe('[CR-189] more digits than the target are never sent at once', () => {
  it('a stray digit and then a pasted 8-digit code (9 digits): the field keeps 8 and waits for Continue', async () => {
    const s = open();
    s.type('1');
    s.type('112345678');
    await settle();
    expect(s.value()).toBe('11234567');
    expect(h.verifyEmailCode).not.toHaveBeenCalled(); // without the guard the first 8 of the 9 went at once, a wrong code
    s.pressContinue();
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(h.verifyEmailCode).toHaveBeenCalledWith('asha@example.com', '11234567');
  });

  it('a paste with other digits after the code (9 or more in all, within the field) also waits, while exactly 8 with separators still sends', async () => {
    let s = open();
    expect(s.field().props.maxLength).toBe(12);
    s.type('12345678 10m');
    await settle();
    expect(s.value()).toBe('12345678');
    expect(h.verifyEmailCode).not.toHaveBeenCalled();
    s = open();
    s.type('1234 - 5678');
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(h.verifyEmailCode).toHaveBeenCalledWith('asha@example.com', '12345678');
  });
});

describe('[CR-189] no timer sends a code the person did not send', () => {
  it('a wrong code is not sent again by any timer: one try, however long the screen stays open', async () => {
    const s = open();
    s.type('654321');
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(60_000);
      await settle();
    }
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
  });

  it('a short code left in the field is never sent by a timer, before or after the minute', async () => {
    const s = open();
    s.type('1');
    s.type('1123456');
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(60_000);
      await settle();
    }
    expect(h.verifyEmailCode).not.toHaveBeenCalled();
  });

  it('in the source, onCode and auth.verifyEmailCode are each reached from one place only, and from no timer', () => {
    const body = (from: number) => {
      let depth = 1;
      let i = from;
      while (i < SOURCE.length && depth > 0) {
        if (SOURCE[i] === '(') depth += 1;
        else if (SOURCE[i] === ')') depth -= 1;
        i += 1;
      }
      return SOURCE.slice(from, i - 1);
    };
    const timers = [...SOURCE.matchAll(/\bset(?:Timeout|Interval)\s*\(/g)].map((m) => body((m.index ?? 0) + m[0].length));
    expect(timers.length).toBeGreaterThan(0);
    expect(timers.filter((t) => /\bonCode\b|verifyEmailCode/.test(t))).toEqual([]);
    // onCode: its definition and the field's onChangeText, nothing else (no effect, promise or timer feeds it again).
    expect([...SOURCE.matchAll(/\bonCode\b/g)]).toHaveLength(2);
    expect(SOURCE).toMatch(/const onCode = \(v: string\) => \{/);
    expect(SOURCE).toMatch(/onChangeText=\{onCode\}/);
    // auth.verifyEmailCode: once, inside verify, which holds the in-flight and length checks.
    expect([...SOURCE.matchAll(/verifyEmailCode/g)]).toHaveLength(1);
    const verifyBody = SOURCE.slice(SOURCE.indexOf('const verify = async'), SOURCE.indexOf('const onCode ='));
    expect(verifyBody).toMatch(/r = await auth\.verifyEmailCode\(address, value\);/);
  });
});

describe('[CR-189] the code field takes digits only, and asks the phone for a one-time code', () => {
  it('normaliseCode keeps digits only: letters, spaces, dashes and other marks go', () => {
    expect(normaliseCode('a1b2c3d4e5f6')).toBe('123456');
    expect(normaliseCode('ASHA 1234-5678')).toBe('12345678');
    expect(normaliseCode('Code: 12.34_56')).toBe('123456');
    expect(normaliseCode('abcdef')).toBe('');
    // Digits from other scripts are dropped, not read as 0 to 9: Arabic-Indic, full-width and Devanagari one to six.
    expect(normaliseCode('\u0661\u0662\u0663\u0664\u0665\u0666')).toBe('');
    expect(normaliseCode('\uff11\uff12\uff13\uff14\uff15\uff16')).toBe('');
    expect(normaliseCode('\u0967\u0968\u0969\u096a\u096b\u096c')).toBe('');
    expect(normaliseCode('12\uff13456')).toBe('12456');
  });

  it('a code in another script\'s digits sends nothing, so no try is spent on digits the server would not read', async () => {
    const s = open();
    s.type('\uff11\uff12\uff13\uff14\uff15\uff16');
    await settle();
    expect(s.value()).toBe('');
    expect(h.verifyEmailCode).not.toHaveBeenCalled();
  });

  it('letters typed or pasted into the field never reach the field or the server', async () => {
    const s = open();
    s.type('asha');
    expect(s.value()).toBe('');
    s.type('Asha123456');
    expect(s.value()).toBe('123456'); // read before the (wrong-code) answer clears the field
    await settle();
    expect(h.verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(h.verifyEmailCode).toHaveBeenCalledWith('asha@example.com', '123456');
  });

  it('the field is a number pad that offers the code from Mail or Messages (one-time-code AutoFill)', () => {
    const f = open().field().props;
    expect(f.keyboardType).toBe('number-pad');
    expect(f.textContentType).toBe('oneTimeCode');
    expect(f.autoComplete).toBe('one-time-code');
    expect(f.onChangeText).toBeTypeOf('function');
  });
});
