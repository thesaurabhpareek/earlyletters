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
/** `speak` from components/ui/spoken-line is announce() on iOS (BL-2387). */
const SPEAKS = (text: string) => /from '@\/components\/ui\/spoken-line'/.test(text) && /\bspeak\(/.test(text);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** Files (repo-relative to apps/mobile, forward slashes) with a live region and no announce call. */
export function findOffenders(files: Record<string, string>): string[] {
  return Object.keys(files)
    .filter((f) => LIVE.test(files[f]) && !ANNOUNCES.test(files[f]) && !SPEAKS(files[f]))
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
      'src/app/speaks.tsx': "import { useSpoken } from '@/components/ui/spoken-line';\nspeak('Saved'); <View accessibilityLiveRegion=\"polite\" />",
      'src/app/speaks-elsewhere.tsx': "function speak() {}\nspeak('Saved'); <View accessibilityLiveRegion=\"polite\" />",
    };
    expect(findOffenders(planted)).toEqual(['src/app/planted.tsx', 'src/app/speaks-elsewhere.tsx']);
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
 * [BL-2387] The other direction: a line said with announce() is heard on Android too. `announce` does nothing on Android
 * (lib/a11y.ts; TDD 09 section 8.1), so a page that says a line on a change passes it to `speak` from
 * components/ui/spoken-line instead, which TalkBack reads from a one-pixel polite live region at the same moment
 * VoiceOver hears it, and never on arrival.
 *
 * The guard below works file by file: it finds a file that calls announce() and has no live region and no SpokenLine
 * at all. A file that already has some other live region passes it whatever line it announces, so the lines this row
 * moved to `speak` are pinned one by one further down. Files the guard finds whose lines Android reads elsewhere, or
 * never hears yet, are listed with why; the list only shrinks.
 */
export const SPOKEN_ELSEWHERE: Readonly<Record<string, string>> = {
  'src/app/settings/erase.tsx': 'the done line is never shown, so neither VoiceOver nor TalkBack can reach it on screen; announce only',
  'src/components/capture/use-words-said.ts': 'not yet heard on Android: the cards it says are drawn in app/review.tsx, which gets its live region on the stack over #2417',
  'src/components/family/join-wait.tsx': 'a hook: the line is shown in app/onboarding.tsx, in a live region',
  'src/components/ui/error-line.tsx': 'its live region comes from errorLineA11y in error-line.logic.ts',
  'src/lib/first-run/use-arrival.ts': 'a hook: focus moves to the arrival screen, whose words TalkBack reads',
  'src/lib/first-run/use-first-run-route.ts':
    'a hook: the outage title is shown in a StateScreen, in its live region; "You are back online." is shown nowhere, so Android does not hear it yet',
};

const IMPORTS_ANNOUNCE = /import[^;]*\bannounce\b[^;]*from '[^']*a11y'/;
const SPOKEN_LINE = /<SpokenLine\b/;

/** Files that import and call the a11y announce() and have no live region and no SpokenLine. File level only. */
export function findSpokenOnly(files: Record<string, string>): string[] {
  return Object.keys(files)
    .filter((f) => !f.endsWith('lib/a11y.ts') && IMPORTS_ANNOUNCE.test(files[f]) && /\bannounce\(/.test(files[f]))
    .filter((f) => !LIVE.test(files[f]) && !SPOKEN_LINE.test(files[f]))
    .sort();
}

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
const count = (text: string, re: RegExp) => (text.match(new RegExp(re.source, 'g')) ?? []).length;

describe('[BL-2387] a line said with announce() is heard on Android too', () => {
  it('finds a planted file that says a line and has no live region or SpokenLine', () => {
    const planted = {
      'src/app/planted.tsx': "import { announce } from '@/lib/a11y';\nannounce('Saved'); <Text>Saved</Text>",
      'src/app/fine.tsx': "import { announce } from '@/lib/a11y';\nannounce('Saved'); <Text accessibilityLiveRegion=\"polite\">Saved</Text>",
      'src/app/spoken.tsx': "import { announce } from '@/lib/a11y';\nannounce('Saved'); <SpokenLine spoken={spoken} />",
      'src/app/other.tsx': 'const announce = () => {}; announce();',
    };
    expect(findSpokenOnly(planted)).toEqual(['src/app/planted.tsx']);
  });

  it('every file that says a line has a live region or a SpokenLine, or is listed with why', () => {
    const fresh = findSpokenOnly(readTree()).filter((f) => !(f in SPOKEN_ELSEWHERE));
    expect(fresh, `pass the line to speak (components/ui/spoken-line), or list why: ${fresh.join(', ')}`).toEqual([]);
  });

  it('the list only holds files that still need it', () => {
    const now = new Set(findSpokenOnly(readTree()));
    const stale = Object.keys(SPOKEN_ELSEWHERE).filter((f) => !now.has(f));
    expect(stale, `remove from SPOKEN_ELSEWHERE: ${stale.join(', ')}`).toEqual([]);
  });

  it('SpokenLine is Android only, keyed by a count, polite, empty until a line is said, and announce on iOS', () => {
    const line = read('src/components/ui/spoken-line.tsx');
    expect(line).toMatch(/if \(Platform\.OS === 'android'\) setSpoken\(\(s\) => \(\{ n: \(s\?\.n \?\? 0\) \+ 1, text: line \}\)\);\s*else announce\(line\);/);
    expect(line).toMatch(/if \(Platform\.OS !== 'android' \|\| !spoken\) return null;/);
    expect(line).toMatch(/<Text key=\{spoken\.n\} accessibilityLiveRegion="polite" style=\{ONE_PIXEL\}/);
    expect(line).toMatch(/useState<Spoken>\(null\)/);
  });

  it('Reminders says its saved, turn-on and try-again lines through speak, and never the toast line', () => {
    const page = read('src/app/settings/reminders.tsx');
    expect(page).toMatch(/speak\(savedAnnouncement\(lineRef\.current\)\);\s*\}, SAVED_ANNOUNCE_MS\)/);
    expect(page).toMatch(/speak\(outcome\.message\);/);
    expect(page).toMatch(/speak\(res\.ok \? savedAnnouncement\(lineRef\.current\) : s\.scheduleFailed\);/);
    expect(page).not.toMatch(/\bannounce\(/);
    // Back from Settings the toast says the Next line (its own live region); speak is not called there.
    expect(page).toMatch(/toast\.show\(\{ message: turnOnOutcome\([^\n]*\n\s*\}\n\s*seen\.current = p;/);
    // The Next line itself carries no live region, so it is never read on arrival or beside the toast.
    expect(page).toMatch(/<Text variant="subhead" testID="reminders\.next">/);
    expect(count(page, /<SpokenLine spoken=\{spoken\}/)).toBe(1);
  });

  it("Account says its early-end line and the sign-out wait through speak, on one node across both branches", () => {
    const page = read('src/app/settings/account.tsx');
    expect(page).toMatch(/const endedEarly = useEarlyEndLine\(auth\.endedEarly, a\.signOutEarly, speak\);/);
    expect(page).toMatch(/if \(waitingToSignOut\) speak\(a\.signOutWaiting\);/);
    expect(page).not.toMatch(/\bannounce\(/);
    // Second child of the page's ScrollView on both branches, so a sign-out keeps the node.
    expect(count(page, /<Stack\.Screen options=\{\{ title: a\.title \}\} \/>\s*(?:\{\/\*[^}]*\*\/\}\s*)?<SpokenLine spoken=\{spoken\} testID="account\.spoken" \/>/)).toBe(2);
    const hook = read('src/components/auth/use-early-end-line.ts');
    expect(hook).toMatch(/say: \(line: string\) => void = announce/);
    expect(hook).toMatch(/say\(line\);\s*\}, \[held\.said, line, say\]\);/);
  });

  it("the speech card says Yes, a retry and each change of state through speak; Later keeps its own live region", () => {
    const card = read('src/components/speech/speech-consent-card.tsx');
    expect(count(card, /speak\(t\.chosenYes\);/)).toBe(2);
    expect(card).toMatch(/if \(text\) speak\(text\);/);
    expect(card).toMatch(/announce\(t\.chosenLater\);/);
    expect(card).toMatch(/<Text variant="callout" accessibilityLiveRegion="polite">\s*\{t\.chosenLater\}/);
    expect(count(card, /<SpokenLine spoken=\{spoken\}/)).toBe(1);
  });

  it("Write says a new prompt through speak; Export says its ready line through speak", () => {
    const write = read('src/app/write.tsx');
    expect(write).toMatch(/speak\(fill\(next\.prompt\.text, \{ child: child\.name \}\)\);/);
    expect(count(write, /<SpokenLine spoken=\{spoken\}/)).toBe(1);
    const exp = read('src/app/settings/export.tsx');
    expect(exp).toMatch(/speak\(e\.ready\);/);
    expect(exp).not.toMatch(/\bannounce\(/);
    expect(count(exp, /<SpokenLine spoken=\{spoken\}/)).toBe(1);
  });
});
