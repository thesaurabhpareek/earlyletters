/**
 * CDesO-63 (BL-479 point 4): an `authCopy` label on a control a person presses is a button for the 22-character rule
 * ("Every button label is 22 characters or fewer with the Asha fixtures", EXPERIENCE_PASS_2026-10.md:28), whether or
 * not someone remembered to put it on `AUTH_BUTTONS`. A `ListRow` with no `onPress` is not a control and is not held
 * to 22 (the Sync value row, and `signOutWaiting`, a sentence by design).
 *
 * The scan covers every file under apps/mobile/src that reads `authCopy`. rules.test.ts holds the listed keys to 22;
 * this test makes sure the lists cannot fall behind the screens, and holds AUTH_PRESSABLE (the keys the scan found on
 * no list) to 22 itself. It lives here, not in rules.test.ts (stream 4's file).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { authCopy } from '../src';
import { AUTH_PRESSABLE, get, SURFACES } from './support/copy-surfaces';
import { expandSites, pressableAuthKeys, pressableProblems, type PressableSite } from './support/pressable-labels';

const REPO = join(__dirname, '../../..');
const MOBILE_SRC = join(REPO, 'apps/mobile/src');
const AUTH = SURFACES.find((s) => s.copy === authCopy)!;
/** The button lists for authCopy: AUTH_BUTTONS (held to 22 by rules.test.ts) and AUTH_PRESSABLE (held here). */
const LISTED: readonly string[] = [...AUTH.buttons, ...AUTH_PRESSABLE];

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) tsxFiles(p, out);
    else if (n.endsWith('.tsx') && !/\.test\.tsx$/.test(n)) out.push(p);
  }
  return out;
}

const SCREENS = tsxFiles(MOBILE_SRC)
  .map((p) => ({ file: relative(REPO, p).split('\\').join('/'), source: readFileSync(p, 'utf8') }))
  .filter((f) => /\bauthCopy\b/.test(f.source));
const SITES: PressableSite[] = expandSites(
  SCREENS.flatMap((f) => pressableAuthKeys(f.source, f.file)),
  authCopy,
);
const KEYS = new Set(SITES.map((s) => s.key));

describe('[CDesO-63] every authCopy label on a pressable control is held to the button rule', () => {
  it('[CDesO-63] scans every screen that reads authCopy and finds the Account rows the ruling names', () => {
    expect(AUTH).toBeDefined();
    expect(SCREENS.map((f) => f.file)).toContain('apps/mobile/src/app/settings/account.tsx');
    // The four pressable Account rows CDesO-63 found on no list, and two that already were: if the scan stops seeing
    // them, it has stopped working, and this fails before the list can quietly fall behind.
    for (const key of ['account.finishSetup', 'account.passkeyFallbackName', 'account.addPasskey', 'account.signOutOthers', 'account.signOut', 'account.signIn']) {
      expect([...KEYS], key).toContain(key);
    }
  });

  it('[CDesO-63] leaves a ListRow with no onPress out: the Sync value row and the waiting sentence', () => {
    expect(KEYS.has('account.syncTitle')).toBe(false);
    expect(KEYS.has('account.signOutWaiting')).toBe(false);
    expect([...KEYS].some((k) => k.startsWith('account.sync.'))).toBe(false);
  });

  it('[CDesO-63] every such label is on a button list and is 22 characters or fewer, as written and with the Asha fixtures', () => {
    expect(pressableProblems(SITES, authCopy, LISTED, AUTH.vars)).toEqual([]);
  });

  it('[CDesO-63] AUTH_PRESSABLE cannot go stale: each key is a string the scan finds, on one list only', () => {
    expect(AUTH_PRESSABLE.filter((k) => !KEYS.has(k))).toEqual([]);
    expect(AUTH_PRESSABLE.filter((k) => AUTH.buttons.includes(k))).toEqual([]);
    expect(new Set(AUTH_PRESSABLE).size).toBe(AUTH_PRESSABLE.length);
    // Held to 22 here whether or not a screen draws it today, as rules.test.ts holds AUTH_BUTTONS.
    const fill = (t: string) => t.replace(/\{(\w+)\}/g, (m, k: string) => AUTH.vars[k] ?? m);
    for (const k of AUTH_PRESSABLE) {
      const t = get(authCopy, k);
      expect(typeof t, k).toBe('string');
      expect((t as string).length, k).toBeLessThanOrEqual(22);
      expect(fill(t as string).length, k).toBeLessThanOrEqual(22);
    }
  });

  // The ruling's mutant: a 23-character pressable row label on no list must fail.
  it('[CDesO-63] mutant: a 23-character pressable row label on no list fails', () => {
    const source = [
      "import { authCopy } from '@/lib/auth/copy';",
      'export function Page() {',
      '  const a = authCopy.account;',
      '  return (<>',
      '    <ListRow title={a.tooLong} onPress={() => {}} />',
      '    <ListRow title={a.status} />',
      '  </>);',
      '}',
    ].join('\n');
    const copy = { account: { tooLong: 'Sign out other devices.', status: 'A row nothing can press, and long by design.' } };
    expect(copy.account.tooLong).toHaveLength(23);
    const sites = pressableAuthKeys(source, 'mutant.tsx');
    expect(sites.map((s) => s.key)).toEqual(['account.tooLong']);
    expect(pressableProblems(sites, copy, [], AUTH.vars)).toEqual([
      'mutant.tsx:5 <ListRow> account.tooLong: on no button list',
      'mutant.tsx:5 <ListRow> account.tooLong: over 22 characters (23)',
    ]);
    // Listing it does not let it through: it is still held to 22.
    expect(pressableProblems(sites, copy, ['account.tooLong'], AUTH.vars)).toEqual(['mutant.tsx:5 <ListRow> account.tooLong: over 22 characters (23)']);
  });

  // Review B at 130265b5: the scan did not see an object-property label, so region.terms and region.contact were on no list.
  it('[CDesO-63] sees the label of an object given to StateScreen primary or quiet, and a SheetFrame closeLabel', () => {
    const source = [
      "import { authCopy } from '@scribe/content';",
      'export function Page() {',
      '  const t = authCopy.region;',
      '  const label = t.shorthand;',
      '  return (<>',
      '    <StateScreen primary={{ label: t.main, onPress: go }} quiet={[{ label: t.terms, onPress: go }, { label, onPress: go }]} />',
      '    <StateScreenView quiet={[{ label: t.contact }]} />',
      '    <SheetFrame closeLabel={t.close} />',
      '    <StateScreen primary={{ label: other.x }} title={t.title} />',
      '  </>);',
      '}',
    ].join('\n');
    expect(pressableAuthKeys(source, 'x.tsx').map((s) => s.key)).toEqual(['region.main', 'region.terms', 'region.shorthand', 'region.contact', 'region.close']);
  });

  it('[CDesO-63] mutant: a 23-character StateScreen quiet label on no list fails (the old scan passed it)', () => {
    const source = [
      "import { authCopy } from '@scribe/content';",
      'export const S = () => <StateScreen quiet={[{ label: authCopy.region.contact, onPress: go }]} />;',
    ].join('\n');
    const copy = { region: { contact: 'Send us a note for help' } };
    expect(copy.region.contact).toHaveLength(23);
    expect(pressableProblems(pressableAuthKeys(source, 'm.tsx'), copy, [], AUTH.vars)).toEqual([
      'm.tsx:2 <StateScreen quiet> region.contact: on no button list',
      'm.tsx:2 <StateScreen quiet> region.contact: over 22 characters (23)',
    ]);
  });

  it('[CDesO-63] finds the region screen quiet Buttons, which the ruling holds to the list rule', () => {
    for (const key of ['region.terms', 'region.contact']) expect([...KEYS], key).toContain(key);
  });

  // Each wrapper form the screens use today, found where it is: if the scan stops reading one, this names it.
  it('[CDesO-63] finds the held screen list, the conditional outage button and the age answers on the real screens', () => {
    const at = (file: string, tag: string, key: string) => SITES.some((s) => s.file.endsWith(file) && s.tag === tag && s.key === key);
    expect(at('components/onboarding/new-phone-screens.tsx', 'StateScreen quiet', 'consent.noBook.tryAnother'), 'HeldScreen quiet={quiet}').toBe(true);
    expect(at('components/onboarding/outage-screen.tsx', 'StateScreen quiet', 'outage.startLocal'), 'quiet={cond ? [...] : undefined}').toBe(true);
    expect(at('app/(auth)/sign-in/consent.tsx', 'AgeAnswers', 'consent.age.yes'), 'AgeAnswers yes').toBe(true);
    expect(at('app/(auth)/sign-in/consent.tsx', 'AgeAnswers', 'consent.age.no'), 'AgeAnswers no').toBe(true);
    expect(SITES.filter((s) => s.unresolved !== undefined)).toEqual([]);
  });

  // One mutant per label position the scan reads through a wrapper: a 23-character label on no list fails in each.
  const LONG = 'authCopy.m.long';
  const POSITIONS: [string, string[]][] = [
    ['StateScreen primary', [`<StateScreen primary={{ label: ${LONG}, onPress: go }} />`]],
    ['StateScreen quiet', [`<StateScreen quiet={[{ label: ${LONG}, onPress: go }]} />`]],
    ['StateScreenView primary', [`<StateScreenView primary={{ label: ${LONG} }} />`]],
    ['StateScreenView quiet', [`<StateScreenView quiet={[{ label: ${LONG} }]} />`]],
    ['InlineState primary', [`<InlineState primary={{ label: ${LONG} }} />`]],
    ['InlineState quiet', [`<InlineState quiet={[{ label: ${LONG} }]} />`]],
    ['a list held in a const', [`const quiet = [{ label: authCopy.m.ok }, { label: ${LONG} }];`, '<StateScreen quiet={quiet} />']],
    ['a conditional list', [`<StateScreen quiet={c ? [{ label: ${LONG} }] : undefined} />`]],
    ['a conditional action object', [`<StateScreen primary={c ? { label: ${LONG} } : undefined} />`]],
    ['a spread into the list', [`<StateScreen quiet={[{ label: authCopy.m.ok }, ...(c ? [{ label: ${LONG} }] : [])]} />`]],
    ['a list behind &&', [`<InlineState quiet={c && [{ label: ${LONG} }]} />`]],
    ['a shorthand label', [`const label = ${LONG};`, '<StateScreen quiet={[{ label }]} />']],
    ['SheetFrame closeLabel', [`<SheetFrame closeLabel={${LONG}} />`]],
    ['ModalHeader closeLabel', [`<ModalHeader closeLabel={${LONG}} />`]],
    ['Sheet closeLabel', [`<Sheet closeLabel={${LONG}} />`]],
    ['AgeAnswers yes', [`<AgeAnswers yes={${LONG}} no={authCopy.m.ok} />`]],
    ['AgeAnswers no', [`<AgeAnswers yes={authCopy.m.ok} no={${LONG}} />`]],
    ['a const ternary between two keys', [`const pick = c ? authCopy.m.ok : ${LONG};`, '<Button label={pick} onPress={go} />']],
  ];
  it.each(POSITIONS)('[CDesO-63] mutant: a 23-character label on no list fails through %s', (_name, body) => {
    const source = ["import { authCopy } from '@scribe/content';", 'export function M({ c }: { c: boolean }) {', ...body.slice(0, -1), `  return ${body.at(-1)};`, '}'].join('\n');
    const copy = { m: { long: 'Sign out other devices.', ok: 'Not now' } };
    expect(copy.m.long).toHaveLength(23);
    const problems = pressableProblems(pressableAuthKeys(source, 'm.tsx'), copy, ['m.ok'], AUTH.vars);
    expect(problems.map((p) => p.replace(/^m\.tsx:\d+ <[^>]+> /, ''))).toEqual(['m.long: on no button list', 'm.long: over 22 characters (23)']);
  });

  it('[CDesO-63] resolves the ways the screens name a label: aliases, destructuring, both sides of a choice', () => {
    const source = [
      "import { authCopy as copyA } from '@scribe/content';",
      'const { termsLink } = copyA.consent.terms;',
      'function A({ busy }: { busy: boolean }) {',
      '  const k = copyA.code;',
      '  return <Button label={busy ? copyA.sheet.busy : k.verify} onPress={go} />;',
      '}',
      'function B() {',
      '  const k = copyA.email;',
      '  return <><QuietButton label={k.send} onPress={go} /><Button label={termsLink} onPress={go} /></>;',
      '}',
      'const C = () => <ListRow title="Literal" value={copyA.account.sync["on"]} onPress={go} />;',
    ].join('\n');
    expect(pressableAuthKeys(source, 'x.tsx').map((s) => s.key)).toEqual(['sheet.busy', 'code.verify', 'email.send', 'consent.terms.termsLink', 'account.sync.on']);
  });

  it('[CDesO-63] reads the labels wrappers draw on a Button: StateScreen action objects, closeLabel, AgeAnswers, a ternary held in a const', () => {
    const source = [
      "import { authCopy } from '@/lib/auth/copy';",
      'const t = authCopy.region;',
      'function A({ more, busy }: { more: boolean; busy: boolean }) {',
      '  const held = [{ label: t.held, onPress: go }, ...(more ? [{ label: t.spread, onPress: go }] : [])];',
      '  const pick = busy ? authCopy.code.busy : authCopy.code.idle;',
      '  return (<>',
      '    <StateScreen kind="error" title="x" primary={{ label: t.primary, onPress: go }} quiet={[{ label: t.quiet, onPress: go }, { label: other.text, onPress: go }]} />',
      '    <StateScreenView kind="empty" title="x" primary={busy ? { label: t.either, onPress: go } : undefined} quiet={held} />',
      '    <InlineState kind="error" title="x" quiet={more && [{ label: t.inline, onPress: go }]} />',
      '    <SheetFrame closeLabel={authCopy.sheet.later}>x</SheetFrame>',
      '    <AgeAnswers adult={null} onChoose={go} label={authCopy.consent.age.body} yes={authCopy.consent.age.yes} no={authCopy.consent.age.no} />',
      '    <Button label={pick} onPress={go} />',
      '  </>);',
      '}',
    ].join('\n');
    expect(pressableAuthKeys(source, 'x.tsx').map((s) => `${s.tag}: ${s.key}`)).toEqual([
      'StateScreen primary: region.primary',
      'StateScreen quiet: region.quiet',
      'StateScreenView primary: region.either',
      'StateScreenView quiet: region.held',
      'StateScreenView quiet: region.spread',
      'InlineState quiet: region.inline',
      'SheetFrame: sheet.later',
      'AgeAnswers: consent.age.yes',
      'AgeAnswers: consent.age.no',
      'Button: code.busy',
      'Button: code.idle',
    ]);
  });

  it('[CDesO-63] a label that reads authCopy in a form the scan cannot resolve fails with its file and line', () => {
    const source = [
      "import { authCopy } from '@/lib/auth/copy';",
      'const a = authCopy.account;',
      'export function Page({ n }: { n: number }) {',
      '  const shout = a.signOut.toUpperCase();',
      '  return (<>',
      '    <Button label={`${a.signIn} now`} onPress={go} />',
      '    <Button label={shout} onPress={go} />',
      '    <StateScreen kind="error" title="x" quiet={actionsFor(a)} />',
      '    <Button label={n > 1 ? a.signOut : other.text} onPress={go} />',
      '  </>);',
      '}',
    ].join('\n');
    const sites = pressableAuthKeys(source, 'odd.tsx');
    expect(pressableProblems(sites, authCopy, LISTED, AUTH.vars)).toEqual([
      'odd.tsx:6 <Button> reads authCopy in a form the scan cannot resolve: `${a.signIn} now`',
      'odd.tsx:7 <Button> reads authCopy in a form the scan cannot resolve: shout',
      'odd.tsx:8 <StateScreen quiet> reads authCopy in a form the scan cannot resolve: actionsFor(a)',
    ]);
    // The branch it can read is still checked; the one that reads no authCopy is not this rule's.
    expect(sites.filter((s) => s.unresolved === undefined).map((s) => s.key)).toEqual(['account.signOut']);
  });
});
