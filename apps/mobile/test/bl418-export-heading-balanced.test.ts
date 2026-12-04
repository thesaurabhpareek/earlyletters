/**
 * [BL-418] (DESIGN_LANGUAGE bottom-action rule, "left-align and balance their headings"): Export's in-content heading,
 * "Your export is ready.", renders through the last-two-words join like the other headings in the row, so a wrap at
 * large Dynamic Type never leaves one word alone on its last line. The navigation title stays the system's. Layout
 * only: the words in packages/content, the heading role and the (absent) accessibility label are unchanged, and no
 * line cap is added, so nothing is truncated. A source scan, like bl1982-book-empty-heading.test.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { joinLastTwoWords } from '../src/components/onboarding/finale-title.logic';
import { copy } from '../src/lib/copy';

const SRC = join(__dirname, '..', 'src');
const code = (rel: string) =>
  readFileSync(join(SRC, rel), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const N = String.fromCharCode(0xa0);
const JOIN_IMPORT = "import { joinLastTwoWords } from '@/components/onboarding/finale-title.logic';";
const HEADING = /<Text role="heading" className="shrink text-lg font-medium text-foreground">\s*\{joinLastTwoWords\(e\.ready\)\}\s*<\/Text>/;

describe('[BL-418] Export: the export-ready heading is balanced when it wraps', () => {
  const f = code('app/settings/export.tsx');

  it('renders "Your export is ready." through the last-two-words join, keeping the heading role', () => {
    expect(f).toContain(JOIN_IMPORT);
    expect(f).toMatch(HEADING);
  });

  it('adds no line cap and no accessibility label of its own, and stays start-aligned', () => {
    const tag = f.match(/<Text role="heading"[^>]*>\s*\{joinLastTwoWords\(e\.ready\)\}/)?.[0] ?? '';
    expect(tag).not.toBe('');
    expect(tag).not.toMatch(/numberOfLines|accessibilityLabel|text-center/);
  });

  it('the join keeps the last two words together and changes no other character', () => {
    const t = copy.settings.export.ready;
    const joined = joinLastTwoWords(t);
    expect(joined).not.toBe(t);
    expect(joined.replace(N, ' ')).toBe(t);
    expect(joined.split(N)).toHaveLength(2);
  });
});
