/**
 * [BL-418] (DESIGN_LANGUAGE bottom-action rule, "left-align and balance their headings"): every BL-418 screen with a
 * heading of its own renders it start-aligned and through the last-two-words join, so a wrapped heading never leaves
 * one word alone on its last line. Book empty (BL-1982) and the Keep sheet (BL-1981) already did; End of book and the
 * purchase-confirmed screen (the Plus gate's way out, pinned in BL-1981) were left-aligned but unbalanced. Export's
 * heading is the system navigation title, so it is not ours to wrap. Layout only: the words in packages/content are
 * unchanged; only the render joins the last gap. Source scans, like bl1982-book-empty-heading.test.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { joinLastTwoWords } from '../src/components/onboarding/finale-title.logic';
import { billingCopy } from '../src/lib/billing/copy';
import { copy } from '../src/lib/copy';

const SRC = join(__dirname, '..', 'src');
const code = (rel: string) =>
  readFileSync(join(SRC, rel), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const N = String.fromCharCode(0xa0);
const JOIN_IMPORT = "import { joinLastTwoWords } from '@/components/onboarding/finale-title.logic';";

describe('[BL-418] End of book: the heading is start-aligned and balanced', () => {
  const f = code('app/read-together.tsx');
  it('renders the heading (the book line and the year line alike) through the last-two-words join', () => {
    expect(f).toContain(JOIN_IMPORT);
    expect(f).toMatch(/<Text variant="title1" asHeading>\s*\{joinLastTwoWords\(rt\.endOfBook\)\}/);
  });
  it('the heading carries no centring; the moon above it stays centred', () => {
    expect(f).not.toMatch(/<Text variant="title1" asHeading[^>]*text-center/);
    expect(f).toMatch(/<LineArt name="moon"[^>]*alignSelf: 'center'/);
  });
});

describe('[BL-418] the purchase-confirmed screen: the heading is start-aligned and balanced', () => {
  const f = code('app/plus/confirmed.tsx');
  it('renders the title through the last-two-words join, as the heading VoiceOver lands on', () => {
    expect(f).toContain(JOIN_IMPORT);
    expect(f).toMatch(/<Text ref=\{heading\} role="heading" variant="title1">\s*\{joinLastTwoWords\(c\.title\)\}/);
  });
  it('the heading carries no centring', () => {
    expect(f).not.toMatch(/role="heading"[^>]*text-center/);
  });
});

describe('[BL-418] the join keeps the last two words of each real heading together and changes no other character', () => {
  it.each([
    ['End of book', copy.readTogether.endOfBook],
    ['purchase confirmed', billingCopy.confirmation.title],
  ])('%s', (_name, t) => {
    const joined = joinLastTwoWords(t);
    expect(joined).not.toBe(t);
    expect(joined.replace(N, ' ')).toBe(t);
    expect(joined.split(N).length).toBe(2);
  });
});
