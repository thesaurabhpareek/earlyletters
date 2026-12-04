/**
 * [FR-AIS-54] (BL-1348) What a parent reads never says the machine writes, shapes or judges their words.
 *
 * Two lists, from docs/product/prd/functions/ai-and-speech.md FR-AIS-54 and README Appendix A:
 *  - the machine-writes phrase list (tidy; cleaned up; polished; improved; corrected; edited; written for you; we
 *    wrote; AI; summary), whole words: no parent-facing string may hold one;
 *  - the code deny-list (rewrite, polish, summar, paraphrase, translate, transliterat, tone, improve, suggest,
 *    classif, sentiment, mood), by word start: a parent-facing string may name one only in a sentence that refuses
 *    it ("We never rewrite your words"), and "translate" and "improve" never.
 * The module-name half of the row is packages/core/test/engine-guards.bl1348.test.ts.
 *
 * Parent-facing strings: every string this package exports (in-app words, emails, the store listing, the book,
 * prompts, stories, helplines, legal lines) and every string literal in the app's feature copy files
 * (`apps/mobile/src/**` files named `copy.ts`, `*-copy.ts` or `*.copy.ts`, as rules.test.ts reads them). A `{name}`
 * placeholder is a slot, not a word, so it is read as a gap. A key is exempt only through ALLOWED, with its reason.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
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
function copyFiles(dir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    const p = join(dir, n);
    if (n === 'node_modules' || n.startsWith('.')) return [];
    if (statSync(p).isDirectory()) return copyFiles(p);
    return COPY_FILE.test(n) ? [p] : [];
  });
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
const REFUSAL = /\b(?:never|not|don'?t|doesn'?t|won'?t|no)\b/i;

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
      for (const word of DENY_WORDS) {
        if (word === skip) continue;
        const m = new RegExp(`\\b${word}\\w*`, 'i').exec(sentence);
        if (!m) continue;
        if (NEVER.has(word) || !REFUSAL.test(sentence.slice(0, m.index))) out.push(`${l.path}: ${word}`);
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

  it('[FR-AIS-54] a refusal, a placeholder, the parent editing their own words and "said" pass', () => {
    const fine: Leaf[] = [
      { path: 'a', text: 'We never rewrite your words, shorten them or write for you.' },
      { path: 'b', text: 'Every word we change is marked. We do not summarize, polish or paraphrase.' },
      { path: 'c', text: '{changeSummary}' },
      { path: 'd', text: 'Edit words' },
      { path: 'e', text: 'Exactly as said' },
      { path: 'f', text: "J'ai dit bonjour, said Asha." },
      { path: 'g', text: 'A milestone? No, a stone.' },
    ];
    expect(machineWritesFindings(fine)).toEqual([]);
  });

  it('[FR-AIS-54] an exemption needs its key and covers only its own rule', () => {
    const items: Leaf[] = [{ path: 'x.y', text: 'Your summary, polished.' }];
    expect(machineWritesFindings(items, { 'x.y': { rule: 'summary' } })).toEqual(['x.y: polished', 'x.y: polish', 'x.y: summar']);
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
