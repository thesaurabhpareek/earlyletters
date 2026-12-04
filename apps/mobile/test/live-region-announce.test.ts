/**
 * [PER4-018] A file that adds a live region must also call announce().
 *
 * iOS VoiceOver does not speak a change that only has accessibilityLiveRegion on it
 * (that prop is Android only), so every file that sets one also calls `announce()`
 * (or AccessibilityInfo.announceForAccessibility) from `@/lib/a11y`.
 *
 * Today's offenders are listed in BASELINE. The baseline only shrinks: a file that
 * starts announcing must be removed from the list (the test says so), and a new file
 * can never be added to it. The sweep that adds announce() is BL-1703.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');

/** Today's offenders at the time of BL-1828. Remove entries; never add. */
export const BASELINE: readonly string[] = [];

const LIVE = /\baccessibilityLiveRegion\b/;
const ANNOUNCES = /\b(announce|announceForAccessibility)\(/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** Files (repo-relative to apps/mobile, forward slashes) with a live region and no announce call. */
// A component that only forwards its caller's live region (ListRow's `liveRegion` prop, BL-2387) says nothing itself:
// the caller that sets the prop is the one that must announce. Only that exact forward is set aside.
const FORWARDED = /accessibilityLiveRegion=\{liveRegion\}/g;

export function findOffenders(files: Record<string, string>): string[] {
  return Object.keys(files)
    .filter((f) => LIVE.test(files[f].replace(FORWARDED, '')) && !ANNOUNCES.test(files[f]))
    .sort();
}

function readTree(): Record<string, string> {
  const root = join(__dirname, '..');
  const files: Record<string, string> = {};
  for (const p of walk(SRC)) files[relative(root, p).split(sep).join('/')] = readFileSync(p, 'utf8');
  return files;
}

describe('[PER4-018] a live region comes with announce()', () => {
  it('fails on a planted screen with a live region and no announce()', () => {
    const planted = {
      'src/app/planted.tsx': '<View accessibilityLiveRegion="polite"><Text>Saved</Text></View>',
      'src/app/fine.tsx': 'announce("Saved"); <View accessibilityLiveRegion="polite" />',
      'src/components/forwards.tsx': '<View accessibilityLiveRegion={liveRegion} />',
      'src/components/forwards-and-sets.tsx': '<View accessibilityLiveRegion={liveRegion} /><Text accessibilityLiveRegion="polite" />',
    };
    expect(findOffenders(planted)).toEqual(['src/app/planted.tsx', 'src/components/forwards-and-sets.tsx']);
  });

  it('has no offender outside the baseline', () => {
    const fresh = findOffenders(readTree()).filter((f) => !BASELINE.includes(f));
    expect(fresh, `add announce() from @/lib/a11y to: ${fresh.join(', ')}`).toEqual([]);
  });

  it('baseline only shrinks: every entry is still an offender', () => {
    const offenders = findOffenders(readTree());
    const stale = BASELINE.filter((f) => !offenders.includes(f));
    expect(stale, `now announcing or gone, remove from BASELINE: ${stale.join(', ')}`).toEqual([]);
  });
});

/**
 * [BL-2387] The other direction: a line said with announce() is read on Android too. `announce` does nothing on Android
 * (lib/a11y.ts; TDD 09 section 8.1), so a file that says a line must also put it in a live region, unless the line is
 * shown and read elsewhere. Those files are listed here with where Android reads the line; the list only shrinks.
 */
export const SPOKEN_ELSEWHERE: Readonly<Record<string, string>> = {
  'src/app/settings/erase.tsx': 'the done line is never shown: the age gate replaces the screen',
  'src/components/auth/use-early-end-line.ts': 'a hook: the line is shown in app/settings/account.tsx, in a live region',
  'src/components/capture/use-words-said.ts': 'a hook: the cards are shown in app/review.tsx (InlineState)',
  'src/components/family/join-wait.tsx': 'a hook: the line is shown in app/onboarding.tsx, in a live region',
  'src/components/ui/error-line.tsx': 'its live region comes from errorLineA11y in error-line.logic.ts',
  'src/lib/first-run/use-arrival.ts': 'a hook: focus moves to the arrival screen, whose words TalkBack reads',
  'src/lib/first-run/use-first-run-route.ts': 'a hook: the outage title is shown in a StateScreen, in its live region',
};

const IMPORTS_ANNOUNCE = /import[^;]*\bannounce\b[^;]*from '[^']*a11y'/;

/** Files that import and call the a11y announce() and set no live region themselves. */
export function findSpokenOnly(files: Record<string, string>): string[] {
  return Object.keys(files)
    .filter((f) => !f.endsWith('lib/a11y.ts') && IMPORTS_ANNOUNCE.test(files[f]) && /\bannounce\(/.test(files[f]) && !LIVE.test(files[f]))
    .sort();
}

describe('[BL-2387] a line said with announce() is read on Android too', () => {
  it('finds a planted file that says a line and has no live region', () => {
    const planted = {
      'src/app/planted.tsx': "import { announce } from '@/lib/a11y';\nannounce('Saved'); <Text>Saved</Text>",
      'src/app/fine.tsx': "import { announce } from '@/lib/a11y';\nannounce('Saved'); <Text accessibilityLiveRegion=\"polite\">Saved</Text>",
      'src/app/other.tsx': 'const announce = () => {}; announce();',
    };
    expect(findSpokenOnly(planted)).toEqual(['src/app/planted.tsx']);
  });

  it('every file that says a line has a live region, or is listed with where Android reads it', () => {
    const fresh = findSpokenOnly(readTree()).filter((f) => !(f in SPOKEN_ELSEWHERE));
    expect(fresh, `give the line a polite live region, or list where Android reads it: ${fresh.join(', ')}`).toEqual([]);
  });

  it('the list only holds files that still need it', () => {
    const now = new Set(findSpokenOnly(readTree()));
    const stale = Object.keys(SPOKEN_ELSEWHERE).filter((f) => !now.has(f));
    expect(stale, `remove from SPOKEN_ELSEWHERE: ${stale.join(', ')}`).toEqual([]);
  });

  const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

  it("Account's early-end line and its waiting sign-out row are live regions", () => {
    const account = read('src/app/settings/account.tsx');
    expect(account).toMatch(/<Text variant="body" testID="account\.signOutEarly" accessibilityLiveRegion="polite">\s*\{a\.signOutEarly\}/);
    expect(account).toMatch(/<ListRow title=\{a\.signOutWaiting\}[\s\S]{0,120}?liveRegion="polite" \/>/);
    const row = read('src/components/ui/list-row.tsx');
    expect(row).toMatch(/liveRegion\?: 'polite';/);
    expect(row).toMatch(/if \(!onPress\) \{\s*return \(\s*<View className=\{rowClass\}[^>]*accessibilityLiveRegion=\{liveRegion\}/);
  });

  it("the speech card's chosen line and its state line are live regions, not the bar's percent", () => {
    const card = read('src/components/speech/speech-consent-card.tsx');
    expect(card).toMatch(/<Text variant="callout" accessibilityLiveRegion="polite">\s*\{line\.lead\}/);
    expect(card).toMatch(/tone="default" accessibilityLiveRegion="polite">\s*\{line\.text\}/);
  });

  it("Write's prompt is a live region", () => {
    expect(read('src/app/write.tsx')).toMatch(/testID="write\.prompt" accessibilityLiveRegion="polite">/);
  });

  it("Reminders' next line, its notifications-off title and its could-not-schedule line are live regions", () => {
    const reminders = read('src/app/settings/reminders.tsx');
    expect(reminders).toMatch(/testID="reminders\.next" accessibilityLiveRegion="polite">/);
    expect(reminders).toMatch(/accessibilityLiveRegion="polite">\s*\{s\.deniedTitle\}/);
    expect(reminders).toMatch(/accessibilityLiveRegion="polite">\s*\{s\.scheduleFailed\}/);
  });

  it("Export's ready line is a live region", () => {
    expect(read('src/app/settings/export.tsx')).toMatch(/accessibilityLiveRegion="polite">\s*\{e\.ready\}/);
  });
});
