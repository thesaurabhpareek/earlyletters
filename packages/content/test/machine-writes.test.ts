/**
 * [FR-AIS-54] (BL-1348) What a parent reads never says the machine writes, shapes or judges their words.
 *
 * Two lists, from docs/product/prd/functions/ai-and-speech.md FR-AIS-54 and README Appendix A:
 *  - the machine-writes phrase list (tidy; cleaned up; polished; improved; corrected; edited; written for you; we
 *    wrote; AI; summary), whole words: no parent-facing string may hold one;
 *  - the code deny-list (rewrite, polish, summar, paraphrase, translate, transliterat, tone, improve, suggest,
 *    classif, sentiment, mood), by word start: a parent-facing string may name one only where a negation directly
 *    governs it ("We never rewrite your words", "We do not summarize, polish or paraphrase"), and "translate" and
 *    "improve" never. A negation earlier in the sentence does not count ("Don't worry, we polish every letter").
 * The module-name half of the row is packages/core/test/engine-guards.bl1348.test.ts.
 *
 * Parent-facing strings: every string this package exports (in-app words, emails, the store listing, the book,
 * prompts, stories, helplines, legal lines) and every string literal in the app's feature copy files
 * (`apps/mobile/src/**` files named `copy.ts`, `*-copy.ts` or `*.copy.ts`, as rules.test.ts reads them). A `{name}`
 * placeholder is a slot, not a word, so it is read as a gap. A key is exempt only through ALLOWED, with its reason.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as content from '../src';

type Leaf = { path: string; text: string };

/** Every string under a value, with its dotted path. Functions are code, not words. */
function leaves(value: unknown, path = '', seen = new Set<unknown>()): Leaf[] {
  if (typeof value === 'string') return [{ path, text: value }];
  if (!value || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${path}[${i}]`, seen));
  return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k, seen));
}

const REPO = join(__dirname, '..', '..', '..');
const COPY_FILE = /^(copy|.+[.-]copy)\.ts$/;
/** Tracked copy files under a folder (`git ls-files`): an untracked or ignored file is never read. */
function copyFiles(dir: string): string[] {
  return execFileSync('git', ['ls-files', '-z', '--', '.'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((n) => n && COPY_FILE.test(n.split('/').pop()!))
    .map((n) => join(dir, n))
    .filter((p) => existsSync(p));
}
/** String literals that are values: not imports, types, property names or `require` paths. */
function literals(file: string): Leaf[] {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: Leaf[] = [];
  const where = (n: ts.Node) => `${relative(REPO, file)}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    const p = node.parent;
    const isKey = p && ((ts.isPropertyAssignment(p) && p.name === node) || (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'require'));
    if (!isKey && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) out.push({ path: where(node), text: node.text });
    else if (ts.isTemplateExpression(node)) out.push({ path: where(node), text: [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ') });
    ts.forEachChild(node, visit);
  };
  visit(src);
  return out;
}

const PACKAGE_STRINGS = leaves(content);
const APP_COPY = copyFiles(join(REPO, 'apps', 'mobile', 'src')).flatMap(literals);

/** The machine-writes phrase list (README Appendix A), whole words. "AI" is matched in capitals only. */
export const MACHINE_WRITES: Record<string, RegExp> = {
  tidy: /\btid(?:y|ied|ies|ying)\b/i,
  'cleaned up': /\bcleaned up\b/i,
  polished: /\bpolished\b/i,
  improved: /\bimproved\b/i,
  corrected: /\bcorrected\b/i,
  edited: /\bedited\b/i,
  'written for you': /\bwritten for you\b/i,
  'we wrote': /\bwe wrote\b/i,
  AI: /\bAI\b|\bA\.I\./,
  summary: /\bsummar(?:y|ies)\b/i,
};
/** The code deny-list, by word start. */
export const DENY_WORDS = ['rewrite', 'polish', 'summar', 'paraphrase', 'translate', 'transliterat', 'tone', 'improve', 'suggest', 'classif', 'sentiment', 'mood'] as const;
/** Never in a parent-facing string, not even in a refusal (FR-AIS-54: only in refusal tests and these docs). */
const NEVER = new Set<string>(['translate', 'improve']);
/**
 * A refusal governs a word only when the negation stands directly before it, with at most "ever" between ("never
 * rewrite", "do not rewrite", "won't ever polish"), or when the word continues a list that a governed word started
 * ("We do not summarize, polish or paraphrase"). "No" is not a refusal here, and neither is a negation elsewhere in
 * the sentence ("If you're not sure, we suggest a first line"), nor one after "why", which offers ("Why not polish it?").
 */
const NEGATION_BEFORE = /(?<!\bwhy\s+)\b(?:never|not|don'?t|doesn'?t|won'?t|can'?t|cannot)\s+(?:ever\s+)?$/i;
const LIST_ON = /^(?:,\s*|,?\s+(?:or|and|nor)\s+)$/i;
const DENY_AT = new RegExp(`\\b(${DENY_WORDS.join('|')})\\w*`, 'gi');

/** Keys a rule does not apply to, each with its written reason (Appendix A, Exemptions). Empty today. */
export const ALLOWED: Record<string, { rule: string; reason: string }> = {};

const slotsOut = (s: string) => s.replace(/\{\w+\}/g, ' ');

/** Every rule a string breaks, as "<path>: <rule>". */
export function machineWritesFindings(items: readonly Leaf[], allowed: Record<string, { rule: string }> = ALLOWED): string[] {
  const out: string[] = [];
  for (const l of items) {
    const text = slotsOut(l.text);
    const skip = Object.hasOwn(allowed, l.path) ? allowed[l.path].rule : null;
    for (const [rule, re] of Object.entries(MACHINE_WRITES)) if (rule !== skip && re.test(text)) out.push(`${l.path}: ${rule}`);
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      let refusedUpTo = -1;
      for (const m of sentence.matchAll(DENY_AT)) {
        const word = m[1].toLowerCase() as (typeof DENY_WORDS)[number];
        const refused =
          !NEVER.has(word) && (NEGATION_BEFORE.test(sentence.slice(0, m.index)) || (refusedUpTo >= 0 && LIST_ON.test(sentence.slice(refusedUpTo, m.index))));
        refusedUpTo = refused ? m.index + m[0].length : -1;
        if (!refused && word !== skip) out.push(`${l.path}: ${word}`);
      }
    }
  }
  return [...new Set(out)];
}

describe('[FR-AIS-54] parent-facing strings never say the machine writes, shapes or judges words', () => {
  it('[FR-AIS-54] the scan fails on a planted machine-writes phrase or a deny-list word that is not refused', () => {
    const planted: Leaf[] = [
      { path: 'a', text: 'We polished your words for {child}.' },
      { path: 'b', text: 'Written for you, in seconds.' },
      { path: 'c', text: 'Your AI summary is ready.' },
      { path: 'd', text: 'We tidied it and cleaned up the ums.' },
      { path: 'e', text: 'Improved, corrected and edited.' },
      { path: 'f', text: 'We wrote a note for Asha.' },
      { path: 'g', text: 'We rewrite it so it reads well.' },
      { path: 'h', text: 'Suggestions for today. A mood for every letter.' },
      { path: 'i', text: 'We never translate your words.' },
      { path: 'j', text: 'It will not improve anything.' },
    ];
    expect(machineWritesFindings(planted)).toEqual([
      'a: polished',
      'a: polish',
      'b: written for you',
      'c: AI',
      'c: summary',
      'c: summar',
      'd: tidy',
      'd: cleaned up',
      'e: improved',
      'e: corrected',
      'e: edited',
      'e: improve',
      'f: we wrote',
      'g: rewrite',
      'h: suggest',
      'h: mood',
      'i: translate',
      'j: improve',
    ]);
  });

  it('[FR-AIS-54] a negation elsewhere in the sentence, or a "why not" offer, is no refusal: only one directly before the word counts', () => {
    const planted: Leaf[] = [
      { path: 'a', text: "If you're not sure, we suggest a first line." },
      { path: 'b', text: "Don't worry, we polish every letter for you." },
      { path: 'c', text: 'No time to type, so we rewrite it as you go.' },
      { path: 'd', text: "Not sure what to say, so we'll suggest a first line." },
      { path: 'e', text: "If it doesn't sound right, we adjust the tone." },
      { path: 'f', text: 'No rewrites here.' },
      { path: 'g', text: 'We never shorten your words, and we polish them.' },
      { path: 'h', text: 'We never rewrite your words, but we rewrite the title.' },
      { path: 'i', text: 'We do not ask, we summarize.' },
      { path: 'j', text: 'Why not polish it?' },
      { path: 'k', text: 'Why not suggest a first line?' },
      { path: 'l', text: "Stuck? Why don't we rewrite it together." },
    ];
    expect(machineWritesFindings(planted)).toEqual([
      'a: suggest',
      'b: polish',
      'c: rewrite',
      'd: suggest',
      'e: tone',
      'f: rewrite',
      'g: polish',
      'h: rewrite',
      'i: summar',
      'j: polish',
      'k: suggest',
      'l: rewrite',
    ]);
  });

  it('[FR-AIS-54] a refusal, a placeholder, the parent editing their own words and "said" pass', () => {
    const fine: Leaf[] = [
      { path: 'a', text: 'We never rewrite your words, shorten them or write for you.' },
      { path: 'b', text: 'Every word we change is marked. We do not summarize, polish or paraphrase.' },
      { path: 'c', text: '{changeSummary}' },
      { path: 'd', text: 'Edit words' },
      { path: 'e', text: 'Exactly as said' },
      { path: 'f', text: "J'ai dit bonjour, said Asha." },
      { path: 'g', text: 'A milestone? No, a stone.' },
      { path: 'h', text: 'The app never rewrites what a person says.' },
      { path: 'i', text: "We don't rewrite, and we won't ever polish." },
      { path: 'j', text: 'It does not summarize, paraphrase, nor rewrite.' },
    ];
    expect(machineWritesFindings(fine)).toEqual([]);
  });

  it('[FR-AIS-54] an exemption needs its key and covers only its own rule', () => {
    const items: Leaf[] = [{ path: 'x.y', text: 'Your summary, polished.' }];
    expect(machineWritesFindings(items, { 'x.y': { rule: 'summary' } })).toEqual(['x.y: polished', 'x.y: summar', 'x.y: polish']);
    expect(Object.keys(ALLOWED)).toEqual([]);
  });

  it('[FR-AIS-54] every string this package exports and every app copy file passes', () => {
    const paths = PACKAGE_STRINGS.map((l) => l.path);
    expect(paths).toContain('en.review.view.exact');
    expect(paths.some((p) => p.startsWith('storeListing.'))).toBe(true);
    expect(paths.some((p) => p.startsWith('authEmails.'))).toBe(true);
    expect(PACKAGE_STRINGS.length).toBeGreaterThan(2000);
    expect(APP_COPY.length).toBeGreaterThan(50);
    expect(machineWritesFindings([...PACKAGE_STRINGS, ...APP_COPY])).toEqual([]);
  });
});
