/// <reference types="node" />
/**
 * BL-1752: the hairline and the progress lines are tokens (packages/design-tokens: `stroke.hairline`, `progress`), and
 * no screen types them. Like a11y-lint.test.ts, the rules read source text (comments stripped) and load nothing from
 * React Native; each rule has a self-check so it cannot go quiet by accident.
 *
 * Icon sizes (DSR-008) are `tokens.iconSize`; the files not yet moved are a shrink-only list below.
 *
 * Left for the rest of the row (not covered here): the icon sizes in that list, the scrim and press opacity, gutters
 * and tab tops (DSR-006, CDO-B-003), the web date field (DSR-007), the Read together button weight on the cover band
 * (CDO-B-051), and the export bar's track under Increase Contrast, which waits on a design ruling.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tokens } from '@scribe/design-tokens';

const SRC = join(__dirname, '..', 'src');
const strip = (t: string) => t.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}
const FILES = walk(SRC).map((p) => ({ rel: relative(SRC, p).split('\\').join('/'), text: strip(readFileSync(p, 'utf8')) }));
const source = (rel: string) => {
  const f = FILES.find((x) => x.rel === rel);
  if (!f) throw new Error(`missing ${rel}`);
  return f.text;
};
const hits = (re: RegExp) => FILES.filter((f) => re.test(f.text)).map((f) => f.rel).sort();

/** A typed 0.5 pt stroke: a border width or a line's height or width. The token is `tokens.stroke.hairline`. */
const TYPED_HAIRLINE = /\b(?:border(?:Top|Bottom|Left|Right|Start|End)?Width|height|width)\s*:\s*0?\.5\b/;
/**
 * The device-pixel hairline, about 0.33 pt on a 3x phone, which made two hairlines in the app. Karma ruled
 * `tokens.stroke.hairline` the one standard hairline (pre-merge log on #2154), so this name has no place in a screen.
 */
const DEVICE_HAIRLINE = /\bhairlineWidth\b/;
/** Two ways to set one line: a `h-px` class with an inline height on the same element (DSR-027). */
const CLASS_AND_INLINE_LINE = /className="[^"]*\bh-px\b[^"]*"[^>]*style=\{\{[^}]*\bheight\b/;
/** A progress line's height or corner typed as a number or a height class. */
const TYPED_PROGRESS = /\bheight\s*:\s*[0-9]+\b|\bborderRadius\s*:\s*[0-9]+\b|\bh-[0-9]+\b/;

/**
 * A fill weakened under its token: an opacity style or class, or an alpha class such as `bg-primary/40`. Each progress
 * fill is held to 3:1 at full strength, so any of these brings back the faded line CDO-B-048 removed.
 */
const WEAKENED_FILL = /\bopacity\s*:|\bopacity-\d+\b|\b(?:bg|border)-[a-z-]+\/\d+\b/;
/** Every height key in tokens.progress, read as the screens write it (`P.bar` or `tokens.progress.bar`). */
const PROGRESS_HEIGHT = /\b(?:tokens\.progress|P)\.(hairline|sweep|bar|thin)\b/g;

/** An icon size typed as a number in JSX (`size={20}`). The sizes are `tokens.iconSize` (DSR-008). */
const TYPED_ICON_SIZE = /\bsize=\{\s*\d+(?:\.\d+)?\s*\}/;
/** Each icon-size name a file reads, written out as `tokens.iconSize.lg` (no alias, so this scan sees every read). */
const ICON_SIZE_NAME = /\btokens\.iconSize\.([A-Za-z]+)\b/g;
/**
 * Files that still type an icon size, left for the row's next slice so this PR stays under the 20-file limit
 * (PRINCIPLES CODE-R02). Shrink-only: a file leaves the list when it moves, and no file joins it. Three wait on open
 * PRs (#2115, #2011: onboarding, the age gate, the text field). Nine more have a test that pins the typed size and
 * moves with it. 12 (a letter card's lock), 25 (the tab bar) and 44 (the listening mic) have no step on the scale yet:
 * moving them would change what people see, so design picks their step first.
 */
const ICON_SIZE_LEFT = [
  'app/(tabs)/_layout.tsx',
  'app/listen.tsx',
  'app/onboarding.tsx',
  'app/read-together.tsx',
  'app/settings/account.tsx',
  'app/settings/children/delete-book.tsx',
  'app/settings/delete-account.tsx',
  'app/settings/erase.tsx',
  'app/settings/export.tsx',
  'app/settings/plus.tsx',
  'app/settings/reminders.tsx',
  'components/asks/reminder-prime-ask.tsx',
  'components/book/app-note.tsx',
  'components/book/letter-card.tsx',
  'components/book/quiet-day-row.tsx',
  'components/capture/listening-aura.tsx',
  'components/capture/review-day-line.tsx',
  'components/capture/saved-moment.tsx',
  'components/family/invite-card.tsx',
  'components/gate/age-gate-screen.tsx',
  'components/tonight/quiet-day-inline.tsx',
  'components/ui/text-field.tsx',
  'lib/auth/ui.tsx',
].sort();
const BUTTON = 'components/ui/button.tsx';

const READ_TOGETHER = 'app/read-together.tsx';
const JOIN_ASK = 'components/family/join-ask.tsx';
const EXPORT = 'app/settings/export.tsx';
const REVIEW = 'app/review.tsx';
const SPEECH = 'components/speech/speech-consent-card.tsx';

/** The JSX of the element whose testID or accessibilityRole marks it as a progress line, up to its closing tag. */
function progressBlock(text: string, marker: RegExp): string {
  const at = text.search(marker);
  if (at < 0) throw new Error(`no progress element for ${marker}`);
  const open = text.lastIndexOf('<View', at);
  const close = text.indexOf('</View>', at);
  return text.slice(open, close);
}

/** Each progress line, the element that marks it, and the one height it must take (DSR-006: one line, one token). */
const LINES = [
  { rel: READ_TOGETHER, marker: /testID="readTogether\.progress"/, height: 'hairline' },
  { rel: JOIN_ASK, marker: /accessibilityElementsHidden/, height: 'sweep' },
  { rel: EXPORT, marker: /accessibilityRole="progressbar"/, height: 'bar' },
  { rel: REVIEW, marker: /accessibilityRole="progressbar"/, height: 'thin' },
  { rel: SPEECH, marker: /accessibilityRole="progressbar"/, height: 'thin' },
] as const;
const block = (l: (typeof LINES)[number]) => progressBlock(source(l.rel), l.marker);
const heightsIn = (text: string) => [...new Set([...text.matchAll(PROGRESS_HEIGHT)].map((m) => m[1]))].sort();

describe('BL-1752 semantic token rules (self-checks)', () => {
  it('each rule catches a bad line and passes a good one', () => {
    expect(TYPED_HAIRLINE.test('borderTopWidth: 0.5,')).toBe(true);
    expect(TYPED_HAIRLINE.test("style={{ height: 0.5 }}")).toBe(true);
    expect(TYPED_HAIRLINE.test('borderWidth: tokens.stroke.hairline')).toBe(false);
    expect(TYPED_HAIRLINE.test('opacity: 0.5')).toBe(false);
    expect(CLASS_AND_INLINE_LINE.test('<View className="ml-4 h-px bg-border" style={{ height: 0.5 }} />')).toBe(true);
    expect(CLASS_AND_INLINE_LINE.test('<View className="ml-4 bg-border" style={{ height: tokens.stroke.hairline }} />')).toBe(false);
    expect(TYPED_PROGRESS.test('style={{ height: 2 }}')).toBe(true);
    expect(TYPED_PROGRESS.test('className="h-2 overflow-hidden"')).toBe(true);
    expect(TYPED_PROGRESS.test('style={{ height: P.bar, borderRadius: tokens.radius.pill }}')).toBe(false);
    expect(TYPED_PROGRESS.test('className="h-1 w-full overflow-hidden rounded-full bg-input"')).toBe(true);
    expect(DEVICE_HAIRLINE.test('style={{ height: StyleSheet.hairlineWidth }}')).toBe(true);
    expect(DEVICE_HAIRLINE.test('borderWidth: StyleSheet.hairlineWidth * 2')).toBe(true);
    expect(DEVICE_HAIRLINE.test('borderWidth: tokens.stroke.hairline')).toBe(false);
    expect(WEAKENED_FILL.test('style={{ opacity: 0.4 }}')).toBe(true);
    expect(WEAKENED_FILL.test('className="opacity-40"')).toBe(true);
    expect(WEAKENED_FILL.test('className="h-full bg-primary/40"')).toBe(true);
    expect(WEAKENED_FILL.test('style={{ height: P.hairline, backgroundColor: c.accent }}')).toBe(false);
    expect(heightsIn('height: P.hairline, x: tokens.progress.bar, y: P.hairline')).toEqual(['bar', 'hairline']);
    expect(TYPED_ICON_SIZE.test('<CheckIcon size={16} color={c.accent} />')).toBe(true);
    expect(TYPED_ICON_SIZE.test('<ProviderMark provider={provider} size={ 28 } />')).toBe(true);
    expect(TYPED_ICON_SIZE.test('<CheckIcon size={tokens.iconSize.sm} color={c.accent} />')).toBe(false);
    expect(TYPED_ICON_SIZE.test('<Button size="lg" label={x} />')).toBe(false);
    expect([...'size={tokens.iconSize.lg} a={tokens.iconSize.xs}'.matchAll(ICON_SIZE_NAME)].map((m) => m[1])).toEqual(['lg', 'xs']);
  });
  it('scans the source tree', () => {
    expect(FILES.length).toBeGreaterThan(100);
  });
});

describe('BL-1752 no screen types the hairline or a progress line', () => {
  it('[DSR-026] no file types a 0.5 pt hairline; it comes from tokens.stroke.hairline', () => {
    expect(hits(TYPED_HAIRLINE)).toEqual([]);
  });
  it('[DSR-027] no line is set twice, as a h-px class and an inline height', () => {
    expect(hits(CLASS_AND_INLINE_LINE)).toEqual([]);
  });
  it('[DSR-027] there is one hairline: no file draws one as StyleSheet.hairlineWidth; it is tokens.stroke.hairline', () => {
    expect(hits(DEVICE_HAIRLINE)).toEqual([]);
  });
  it('[DSR-006] every progress line takes its height from tokens.progress, and only its own key', () => {
    for (const l of LINES) {
      const b = block(l);
      expect(TYPED_PROGRESS.test(b), `${l.rel} types a progress height or corner`).toBe(false);
      // A Read together line drawn as `P.bar` (8 pt where a 2 pt line belongs) stayed green before this pin.
      expect(heightsIn(b), `${l.rel} takes tokens.progress.${l.height} and no other height`).toEqual([l.height]);
    }
  });
  it('[DSR-026] Review\'s words line and the speech download line draw the progress fill on their own thin-line tracks', () => {
    // Accent on controlBorder (bg-input) was 1.52:1 light and 1.87:1 dark, under the 3:1 of WCAG 1.4.11. The tracks
    // differ by card: Review's line sits on a raised card, the speech card is tinted accentSoft.
    const tracks = { [REVIEW]: tokens.progress.thinTrack, [SPEECH]: tokens.progress.thinTrackOnTint } as const;
    for (const l of LINES.filter((x) => x.height === 'thin')) {
      const b = block(l);
      expect(b, l.rel).not.toMatch(/\bbg-input\b/);
      expect(b, l.rel).toMatch(new RegExp(`backgroundColor: c\\.${tokens.progress.fill}\\b`));
      expect(b, l.rel).toMatch(new RegExp(`backgroundColor: c\\.${tracks[l.rel as keyof typeof tracks]}\\b`));
    }
  });
  it('[CDO-B-048] no progress fill is weakened by an opacity style, an opacity class or an alpha class', () => {
    for (const l of LINES) expect(WEAKENED_FILL.test(block(l)), `${l.rel} weakens its fill`).toBe(false);
  });
  it('[CDO-B-048] the Read together line is drawn in the full progress fill, with no opacity that weakens it', () => {
    const block = progressBlock(source(READ_TOGETHER), /testID="readTogether\.progress"/);
    expect(block).not.toMatch(/\bopacity\s*:/);
    // Screens name the colour (a computed `c[...]` key would hide it from the lamp's status scan), so the name is held
    // to the token's role here: the three lines draw their fill, and their track where they have one, from tokens.progress.
    expect(block).toMatch(new RegExp(`backgroundColor: c\\.${tokens.progress.fill}\\b`));
    for (const rel of [JOIN_ASK, EXPORT]) {
      const marker = rel === EXPORT ? /accessibilityRole="progressbar"/ : /accessibilityElementsHidden/;
      const other = progressBlock(source(rel), marker);
      expect(other, rel).toMatch(new RegExp(`backgroundColor: c\\.${tokens.progress.fill}\\b`));
      expect(other, rel).toMatch(new RegExp(`backgroundColor: c\\.${tokens.progress.track}\\b`));
    }
  });
  it('[CDO-A-016] the export phase line uses the type ramp, and Cancel is a Button label, not a hand-built Text child', () => {
    const text = source(EXPORT);
    expect(text).not.toMatch(/\btext-base\b/);
    expect(text).toMatch(/<Text[^>]*variant="subhead"[^>]*>\s*\{phaseText\}/);
    expect(text).toMatch(/<Button[^>]*label=\{s\.cancelButton\}/);
  });
});

describe('BL-1752 icon sizes come from tokens.iconSize', () => {
  it('[DSR-008] no file types an icon size, apart from the shrink-only list left for the next slice', () => {
    expect(hits(TYPED_ICON_SIZE)).toEqual(ICON_SIZE_LEFT);
  });
  it('[DSR-008] every icon-size name a file reads is a step on the scale, so a typo never falls back to the default glyph', () => {
    const steps = Object.keys(tokens.iconSize);
    for (const f of FILES) {
      if (!/\btokens\.iconSize\b/.test(f.text)) continue;
      for (const m of f.text.matchAll(ICON_SIZE_NAME)) expect(steps, `${f.rel} reads iconSize.${m[1]}`).toContain(m[1]);
    }
  });
  it('[DSR-008] Button and IconButton take their glyph sizes from the scale, with no typed number', () => {
    const text = source(BUTTON);
    const sizing = text.match(/const (?:iconSize|glyph) = [^;]+;/g) ?? [];
    expect(sizing).toHaveLength(2);
    for (const line of sizing) {
      expect(line).not.toMatch(/[?:]\s*\d+\b/);
      expect(line).toMatch(/\btokens\.iconSize\.[a-z]+\b/);
    }
  });
});
