// BL-424: on the first-run promise screen the three promises carry the same weight. The changes-are-marked line
// (body2), the recording line and the private line each render through the one IconRow, which alone sets the type,
// tone and icon size. body2 stays straight after the title (the title and body2 are one founder-sanctioned sentence),
// and the PromiseSample specimen follows the three rows. Words are not part of this test: the strings are unchanged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(join(__dirname, '../src/app/onboarding.tsx'), 'utf8');

/** Block and line comments out, so a comment that names IconRow or a key can't satisfy a check. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const PROMISES = ['o.promise.body2', 'o.promise.recordingBody', 'o.promise.privateNote'] as const;

/** Everything wrong with the promise screen's weight and order; empty when it holds. */
function findings(src: string): string[] {
  const out: string[] = [];
  const s = code(src);
  const from = s.indexOf("step === 'promise' &&");
  const to = s.indexOf("step === 'child' &&");
  if (from < 0 || to < from) return ['promise block not found'];
  const block = s.slice(from, to);

  const rows = [...block.matchAll(/<IconRow\b([\s\S]*?)\/>/g)].map((m) => ({ at: m.index!, props: m[1] }));
  if (rows.length !== 3) out.push(`expected 3 IconRows, found ${rows.length}`);
  PROMISES.forEach((key, i) => {
    const row = rows[i];
    if (!row || !row.props.includes(key)) out.push(`row ${i + 1} is not ${key}`);
    const uses = block.split(key).length - 1;
    if (uses !== 1) out.push(`${key} appears ${uses} times in the block`);
  });
  for (const r of rows) {
    // A caller passes only the icon and the words; type, tone and size belong to the helper.
    const names = [...r.props.matchAll(/(\w+)=/g)].map((m) => m[1]).sort();
    if (names.join(',') !== 'icon,text') out.push(`IconRow props are ${names.join(',')}`);
  }

  // The only Text in the block is the heading: no promise is set in its own Text beside the rows.
  const texts = [...block.matchAll(/<Text\b[\s\S]*?<\/Text>/g)].map((m) => m[0]);
  if (texts.length !== 1 || !/asHeading=\{1\}/.test(texts[0]!) || !texts[0]!.includes('o.promise.title')) out.push('a Text other than the heading');

  // Reading order: title, body2, recording, private, then the specimen.
  const order = ['o.promise.title', ...PROMISES, '<PromiseSample />'].map((k) => block.indexOf(k));
  if (order.some((n) => n < 0) || order.some((n, i) => i > 0 && n < order[i - 1]!)) out.push(`order is ${order.join(',')}`);

  const helperAt = s.indexOf('function IconRow(');
  const helper = helperAt < 0 ? '' : s.slice(helperAt, s.indexOf('\n}\n', helperAt));
  if (!/^function IconRow\(\{ icon: Icon, text \}: \{ icon: PhosphorIcon; text: string \}\)/.test(helper)) out.push('IconRow takes more than icon and text');
  const helperTexts = helper.match(/<Text\b[^>]*>/g) ?? [];
  if (helperTexts.length !== 1 || !/variant="body"/.test(helperTexts[0]!) || !/tone="default"/.test(helperTexts[0]!)) out.push(`IconRow text is ${helperTexts.join(' ')}`);
  if ((helper.match(/<Icon size=\{20\}/g) ?? []).length !== 1) out.push('IconRow icon is not one 20 pt icon');
  return out;
}

describe('[BL-424] the promise screen: three promises of equal weight', () => {
  it('body2, the recording line and the private line are three IconRows in that order, right after the title, with the sample after', () => {
    expect(findings(SRC)).toEqual([]);
  });

  it('each row has its own icon, and the first is the pencil with a line', () => {
    const block = code(SRC).slice(code(SRC).indexOf("step === 'promise' &&"), code(SRC).indexOf("step === 'child' &&"));
    const icons = [...block.matchAll(/<IconRow icon=\{(\w+)\}/g)].map((m) => m[1]);
    expect(icons).toEqual(['PencilSimpleLineIcon', 'MicrophoneIcon', 'LockSimpleIcon']);
    expect(SRC).toMatch(/import \{ PencilSimpleLineIcon \} from 'phosphor-react-native\/src\/icons\/PencilSimpleLine';/);
  });

  it('mutants: the old layout and each way back to unequal weight are caught', () => {
    const old = SRC.replace(
      /<View className="gap-4">\s*<IconRow icon=\{PencilSimpleLineIcon\} text=\{o\.promise\.body2\} \/>/,
      '<Text variant="body">{o.promise.body2}</Text>\n<View className="gap-4">',
    );
    expect(old).not.toBe(SRC);
    expect(findings(old)).not.toEqual([]);
    // The helper back to muted callout, as before BL-424.
    expect(findings(SRC.replace('<Text variant="body" tone="default" className="flex-1">', '<Text variant="callout" tone="muted" className="flex-1">'))).not.toEqual([]);
    // One row given its own tone through a new prop.
    expect(findings(SRC.replace('<IconRow icon={LockSimpleIcon} text={o.promise.privateNote} />', '<IconRow icon={LockSimpleIcon} text={o.promise.privateNote} tone="muted" />'))).not.toEqual([]);
    // The sample moved back between the title and the rows.
    const moved = SRC.replace(/\n\s*<PromiseSample \/>/, '').replace('<View className="gap-4">\n', '<PromiseSample />\n<View className="gap-4">\n');
    expect(moved).not.toBe(SRC);
    expect(findings(moved)).not.toEqual([]);
    // body2 moved below the recording row.
    const swapped = SRC.replace('<IconRow icon={PencilSimpleLineIcon} text={o.promise.body2} />', '@@').replace(
      '<IconRow icon={MicrophoneIcon} text={fill(o.promise.recordingBody, { child: o.childFallback })} />',
      '<IconRow icon={MicrophoneIcon} text={fill(o.promise.recordingBody, { child: o.childFallback })} />\n<IconRow icon={PencilSimpleLineIcon} text={o.promise.body2} />',
    ).replace('@@', '');
    expect(findings(swapped)).not.toEqual([]);
    // A different icon size inside the helper.
    expect(findings(SRC.replace('<Icon size={20}', '<Icon size={16}'))).not.toEqual([]);
  });
});
