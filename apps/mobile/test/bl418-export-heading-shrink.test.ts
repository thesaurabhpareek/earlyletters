/**
 * [BL-418] (DESIGN_LANGUAGE bottom-action rule, "left-align and balance their headings"; Karma's ruling of 4 Dec):
 * Export's "Your export is ready." heading sits in a flex row beside the check mark. A Text in a row does not shrink
 * by default, so at AX5 Dynamic Type it kept its one-line width and ran about 30 pt past the 20 pt gutter instead of
 * wrapping. The heading carries `shrink`, the same fix FailureCard's title on this screen already uses, so it wraps
 * inside the row. Layout only: the words, the join, the heading role and the (absent) line cap are unchanged.
 * A source scan, like bl418-export-heading-balanced.test.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const code = (rel: string) =>
  readFileSync(join(SRC, rel), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const classes = (tag: string) => (tag.match(/className="([^"]*)"/)?.[1] ?? '').split(/\s+/).filter(Boolean);

describe('[BL-418] Export: the export-ready heading wraps inside its row at the largest text', () => {
  const f = code('app/settings/export.tsx');
  // The row holding the check mark and the heading: [1] is the row's classes, [2] the heading's opening tag.
  const row = f.match(/<View className="([^"]*)">\s*<CheckCircleIcon[^>]*\/>\s*(<Text role="heading"[^>]*>)\s*\{joinLastTwoWords\(e\.ready\)\}\s*<\/Text>/);

  it('the heading sits in a flex row beside the check mark, so it must shrink to wrap', () => {
    expect(row).not.toBeNull();
    expect(row![1].split(/\s+/)).toContain('flex-row');
  });

  it('the heading carries shrink, so it wraps inside the row instead of running past the gutter', () => {
    expect(classes(row![2])).toContain('shrink');
  });

  it('follows FailureCard on the same screen, whose title in the same kind of row already shrinks', () => {
    const failure = f.match(/<WarningCircleIcon[^>]*\/>\s*(<Text[^>]*>)\s*\{f\.title\}/)?.[1] ?? '';
    expect(classes(failure)).toContain('shrink');
  });

  it('changes no words and adds no line cap: the text, role and type classes stay as they were', () => {
    const tag = row![2];
    expect(tag).not.toMatch(/numberOfLines|accessibilityLabel|text-center/);
    expect(classes(tag)).toEqual(expect.arrayContaining(['text-lg', 'font-medium', 'text-foreground']));
  });
});
