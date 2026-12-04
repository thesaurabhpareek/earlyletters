/// <reference types="node" />
/**
 * BL-2330 (stream 6's review Should): Write to us must never be a tap that does nothing on a phone with no Mail account.
 * help-links.logic.ts `openHelpTarget` answers `fallback` when `canOpenURL('mailto:')` is false or the open is refused,
 * and only `useHelpLink()` (help-fallback.tsx) turns that answer into the sheet that shows the address to copy. A screen
 * that calls `openHelpTarget` itself and drops the answer opens nothing at all. Before this row the refused-region
 * screen's Get in touch did exactly that (`void openHelpTarget(mailTarget(), Linking)`).
 *
 * Screens do not load in Node, so the wiring is pinned in source, as test/settings-help.test.ts pins the Settings rows.
 * What iOS reports with no Mail account is the S1-23 V-10 device check; it is not proven here.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mailTarget, openHelpTarget, type Linker } from '../src/components/settings/help-links.logic';

const SRC = join(__dirname, '..', 'src');
const code = (rel: string) => readFileSync(join(SRC, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === '__tests__' ? [] : sources(p);
    return /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [relative(SRC, p)] : [];
  });
}

// The two files that are the fallback: the decision, and the hook that shows the sheet for it.
const FALLBACK = new Set([join('components', 'settings', 'help-links.logic.ts'), join('components', 'settings', 'help-fallback.tsx')]);

describe('[BL-2330] Write to us with no Mail account', () => {
  it('a phone that cannot open mailto: gets the address back to show, not nothing', async () => {
    const noMail: Linker = { canOpenURL: async () => false, openURL: async () => true };
    const t = mailTarget();
    await expect(openHelpTarget(t, noMail)).resolves.toEqual({ kind: 'fallback', target: t });
  });

  it('no screen calls openHelpTarget itself (its fallback answer would be dropped): every one goes through useHelpLink', () => {
    const direct = sources(SRC).filter((f) => !FALLBACK.has(f) && /\bopenHelpTarget\s*\(/.test(code(f)));
    expect(direct).toEqual([]);
  });

  it('no screen opens mailto: or the support address with Linking directly', () => {
    const direct = sources(SRC).filter((f) => /Linking\.openURL\(\s*(`mailto:|'mailto:|"mailto:|supportMailto)/.test(code(f)));
    expect(direct).toEqual([]);
  });

  it("the refused-region screen's Get in touch goes through the fallback, and the screen draws the sheet", () => {
    const screen = code(join('components', 'onboarding', 'region-refused-screen.tsx'));
    expect(screen).toMatch(/const help = useHelpLink\(\)/);
    expect(screen).toMatch(/onPress: \(\) => help\.open\(mailTarget\(\)\), testID: 'region\.contact'/);
    expect(screen).toMatch(/\{help\.sheet\}/);
  });
});
