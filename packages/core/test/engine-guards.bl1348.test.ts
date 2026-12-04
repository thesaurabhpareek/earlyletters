/**
 * Engine guards, BL-1348 (FR-AIS-40, FR-AIS-45, FR-AIS-54 in docs/product/prd/functions/ai-and-speech.md). The
 * other rows of BL-1348 sit where their code is: FR-AIS-35 in packages/content/test/no-real-family-data.test.ts,
 * FR-AIS-39 in experiments/gate-stale.test.ts, the strings half of FR-AIS-54 in
 * packages/content/test/machine-writes.test.ts, FR-AIS-56 in apps/mobile/test/review-engine-changes.test.ts.
 *
 * Each scan is proved on planted files that sit beside the real tree in memory and are never written to disk, then
 * run over the real tree. Fictional family only. Widening an allowance here is a constitution question for the
 * speech engineer and the founder code owner, never a test edit to make a change pass.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../src';
import { diffSnapshots } from './regression/drift-report';
import { snapshotNow, type SnapshotFile } from './regression/engine-run';

const REPO = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(REPO, p), 'utf8');

/** Every file and directory under a folder, as repository paths (absent folders give none). Build output is skipped. */
function walk(dir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(join(REPO, dir));
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    if (['node_modules', 'dist', 'build', 'Pods', '.expo'].includes(n)) return [];
    const p = `${dir}/${n}`;
    return statSync(join(REPO, p)).isDirectory() ? [p, ...walk(p)] : [p];
  });
}
const isTest = (p: string) => /(^|\/)(test|tests|__tests__)\//.test(p) || /\.(test|spec)\.[a-z]+$/.test(p);
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs|swift|kt|java|m|mm|h)$/;
const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

/** A file or directory name as lowercase words: camelCase, kebab, snake and dots all split. */
export const nameWords = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
/** Text with identifiers split into words, so `speakerEmbedding`, `speaker_embedding` and `speaker-embedding` read alike. */
const asWords = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-./]+/g, ' ').toLowerCase();

// ---------------------------------------------------------------------------------------------------------------------
// FR-AIS-40: the drift report and the dated ENGINE_VERSION comment
// ---------------------------------------------------------------------------------------------------------------------

/** The versions `pipeline.ts` dates with a `// N (YYYY-MM-DD): why` line. */
export const datedVersions = (pipelineSrc: string): number[] => [...pipelineSrc.matchAll(/^\/\/ (\d+) \(\d{4}-\d{2}-\d{2}\):/gm)].map((m) => Number(m[1]));
/** The versions that need a dated line: the live ENGINE_VERSION and every version with a recorded snapshot. */
export function undatedVersions(pipelineSrc: string, recorded: string[]): number[] {
  const live = /export const ENGINE_VERSION = (\d+);/.exec(pipelineSrc);
  if (!live) throw new Error('pipeline.ts must export ENGINE_VERSION as one number');
  const need = new Set([Number(live[1]), ...recorded.map((f) => /^engine-v(\d+)\.json$/.exec(f)?.[1]).filter((v): v is string => !!v).map(Number)]);
  const dated = new Set(datedVersions(pipelineSrc));
  return [...need].filter((v) => !dated.has(v)).sort((a, b) => a - b);
}

const snap = (engineVersion: number, items: SnapshotFile['items']): SnapshotFile => ({ engineVersion, items });
const entry = (text: string, rejected: string[] = []) => ({ text, applied: [], rejected });

describe('[FR-AIS-40] a change to packages/core/src carries the drift report and a dated ENGINE_VERSION comment', () => {
  it('[FR-AIS-40] the drift report names every item that changed, came or went between two engine versions', () => {
    const from = snap(8, { keep: entry('Asha slept.'), moved: entry('Asha ran to Nani.'), gone: entry('Asha waved.') });
    const to = snap(9, { keep: entry('Asha slept.'), moved: entry('Asha ran Nani.', ['punctuation:meaning']), fresh: entry('Asha sang.') });
    const d = diffSnapshots(from, to);
    expect([d.changed, d.added, d.removed]).toEqual([['moved'], ['fresh'], ['gone']]);
    expect(d.report.split('\n')[0]).toBe('Drift report: engine 8 -> 9. 4 items: 1 changed, 1 new, 1 removed, 1 unchanged.');
    expect(d.report).toContain('CHANGED moved');
    expect(diffSnapshots(from, from).changed).toEqual([]);
  });

  it('[FR-AIS-40] the drift report from the recorded version to the live engine runs, and shows no change without a bump', async () => {
    const recorded = JSON.parse(read(`packages/core/test/regression/snapshots/engine-v${ENGINE_VERSION}.json`)) as SnapshotFile;
    const d = diffSnapshots(recorded, await snapshotNow());
    expect(d.report.split('\n')[0]).toMatch(new RegExp(`^Drift report: engine ${ENGINE_VERSION} -> ${ENGINE_VERSION}\\. \\d+ items: 0 changed, 0 new, 0 removed`));
  });

  it('[FR-AIS-40] pipeline.ts dates ENGINE_VERSION and every version with a recorded golden or regression snapshot', () => {
    const recorded = [...readdirSync(join(REPO, 'packages/core/test/golden')), ...readdirSync(join(REPO, 'packages/core/test/regression/snapshots'))];
    expect(recorded.filter((f) => /^engine-v\d+\.json$/.test(f)).length).toBeGreaterThanOrEqual(2);
    expect(undatedVersions(read('packages/core/src/pipeline.ts'), recorded), 'add "// N (YYYY-MM-DD): why" in pipeline.ts').toEqual([]);
  });

  it('[FR-AIS-40] a bump with no dated line, or a line with no date, fails; a dated line passes', () => {
    const head = (v: number) => `export const ENGINE_VERSION = ${v};\n// 8 (2026-10-24): refusals only.\n`;
    expect(undatedVersions(head(9), ['engine-v8.json'])).toEqual([9]);
    expect(undatedVersions(`${head(9)}// 9: no date.\n`, [])).toEqual([9]);
    expect(undatedVersions(`${head(9)}// 9 (2026-12-04): a planted bump.\n`, ['engine-v8.json', 'engine-v9.json'])).toEqual([]);
    expect(undatedVersions(head(8), ['engine-v7.json'])).toEqual([7]);
  });

  it('[FR-AIS-40] verify.ts, meaning.ts, types.ts and pipeline.ts have the founder code owner', () => {
    const owners = read('.github/CODEOWNERS');
    for (const f of ['verify.ts', 'meaning.ts', 'types.ts', 'pipeline.ts']) {
      expect(owners, f).toMatch(new RegExp(`^/packages/core/src/${f.replace('.', '\\.')}\\s+@thesaurabhpareek\\s*$`, 'm'));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// FR-AIS-45: no voiceprint, speaker embedding, diarization or voice matching
// ---------------------------------------------------------------------------------------------------------------------

/** Names that mean telling voices apart or keeping one. Matched in path names and code, with identifiers split. */
export const VOICE_DENY: Record<string, RegExp> = {
  voiceprint: /\bvoice ?prints?\b/,
  'speaker embedding': /\bspeaker ?embed/,
  diarization: /diari[sz]/,
  'voice matching': /\bvoice ?match/,
  // Not "speaker id": the gate kit labels its recordings S01, S02 (`speakerIds`), which tells no voice apart.
  'speaker identification': /\bspeaker ?(?:identif\w*|recogni[sz]\w*|verif\w*)\b/,
  'voice signature': /\bvoice ?(?:signatures?|identif\w*)\b/,
  'same speaker': /\bsame ?speaker\b/,
  'speaker library': /\b(?:pyannote|resemblyzer|speechbrain|wespeaker)\b/,
};
/** whisper.cpp's tinydiarize switch: it may only ever be set to false. */
const TDRZ_SET = /\btdrzEnable\b\s*[:=](?!=)(?!\s*false\b)/;

/** Where speech, the engine and the app live: the source, never a test that asserts the refusal. */
const VOICE_ROOTS = ['packages', 'apps/mobile/src', 'apps/mobile/modules', 'apps/web/src', 'supabase/functions', 'experiments'];

export function voiceFindings(files: readonly { path: string; text?: string }[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (isTest(f.path)) continue;
    const named = asWords(f.path.split('/').pop()!);
    for (const [what, re] of Object.entries(VOICE_DENY)) if (re.test(named)) out.push(`${f.path}: ${what} in the name`);
    if (f.text === undefined || !CODE.test(f.path)) continue;
    const code = stripComments(f.text);
    const words = asWords(code);
    for (const [what, re] of Object.entries(VOICE_DENY)) if (re.test(words)) out.push(`${f.path}: ${what} in the code`);
    if (TDRZ_SET.test(code)) out.push(`${f.path}: tdrzEnable set to something other than false`);
  }
  return out;
}

const voiceTree = () =>
  VOICE_ROOTS.flatMap(walk)
    .filter((p) => !/^packages\/[^/]+\/(test|node_modules)\b/.test(p))
    .map((path) => ({ path, text: CODE.test(path) && statSync(join(REPO, path)).isFile() ? read(path) : undefined }));

describe('[FR-AIS-45] the source has no voiceprint, speaker embedding, diarization or voice matching', () => {
  it('[FR-AIS-45] the deny-list scan fails on a planted module name, identifier or a tinydiarize switch turned on', () => {
    const planted = [
      { path: 'apps/mobile/src/lib/voiceprint.ts', text: 'export const x = 1;' },
      { path: 'packages/core/src/diarization', text: undefined },
      { path: 'apps/mobile/modules/scribe-audio/ios/SpeakerEmbedding.swift', text: 'import Foundation' },
      { path: 'apps/mobile/src/lib/voice-match.logic.ts', text: 'export const x = 1;' },
      { path: 'apps/mobile/src/lib/takes.ts', text: 'export function sameSpeaker(a: string, b: string) { return a === b; }' },
      { path: 'supabase/functions/x/index.ts', text: "import { Pipeline } from 'pyannote';" },
      { path: 'apps/mobile/src/lib/who.ts', text: 'export const speaker_identification = true;' },
      { path: 'apps/mobile/src/lib/run.ts', text: 'const opts = { ...DECODE_OPTIONS, tdrzEnable: true };' },
    ];
    expect(voiceFindings(planted)).toEqual([
      'apps/mobile/src/lib/voiceprint.ts: voiceprint in the name',
      'packages/core/src/diarization: diarization in the name',
      'apps/mobile/modules/scribe-audio/ios/SpeakerEmbedding.swift: speaker embedding in the name',
      'apps/mobile/src/lib/voice-match.logic.ts: voice matching in the name',
      'apps/mobile/src/lib/takes.ts: same speaker in the code',
      'supabase/functions/x/index.ts: speaker library in the code',
      'apps/mobile/src/lib/who.ts: speaker identification in the code',
      'apps/mobile/src/lib/run.ts: tdrzEnable set to something other than false',
    ]);
  });

  it('[FR-AIS-45] a comment, a refusal test, a speaker in a sentence and tdrzEnable: false pass', () => {
    const fine = [
      { path: 'apps/mobile/src/lib/transcribe-whisper.ts', text: '/** Never diarizes (tdrzEnable: false). */\nexport const a = 1; // no voiceprint' },
      { path: 'apps/mobile/test/transcribe-run.test.ts', text: "it('never diarizes', () => expect(DECODE_OPTIONS.tdrzEnable).toBe(false));" },
      { path: 'experiments/gate-audio.ts', text: "if (DECODE_OPTIONS.translate || DECODE_OPTIONS.tdrzEnable) throw new Error('decode_options_changed');" },
      { path: 'apps/mobile/src/lib/transcribe-run.ts', text: 'export const DECODE_OPTIONS = { translate: false, tdrzEnable: false } as const;' },
      { path: 'experiments/gate-lib.ts', text: 'const speaker = p.speaker; const speakerIds = new Map<string, string>();' },
    ];
    expect(voiceFindings(fine)).toEqual([]);
  });

  it('[FR-AIS-45] the real tree passes, and the scan sees the speech code it is meant to guard', () => {
    const tree = voiceTree();
    for (const p of ['apps/mobile/src/lib/transcribe-run.ts', 'packages/core/src/pipeline.ts', 'experiments/gate-audio.ts']) {
      expect(tree.some((f) => f.path === p), p).toBe(true);
    }
    expect(tree.some((f) => f.path.startsWith('apps/mobile/modules/') && f.path.endsWith('.swift'))).toBe(true);
    expect(voiceFindings(tree)).toEqual([]);
  });

  it('[FR-AIS-45] tdrzEnable stays false in the one place the decode options are set', () => {
    const run = read('apps/mobile/src/lib/transcribe-run.ts');
    expect(run).toMatch(/export const DECODE_OPTIONS = \{[^}]*\btdrzEnable: false\b[^}]*\} as const;/);
    const setters = voiceTree().filter((f) => f.text !== undefined && !isTest(f.path) && /\btdrzEnable\s*:/.test(stripComments(f.text!)));
    expect(setters.map((f) => f.path)).toEqual(['apps/mobile/src/lib/transcribe-run.ts']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// FR-AIS-54: no module named for writing, shaping or judging words
// ---------------------------------------------------------------------------------------------------------------------

/** The code deny-list (FR-AIS-54, widened from README Appendix A; E39 scope: file and directory names). */
export const MODULE_DENY = ['rewrite', 'polish', 'summar', 'paraphrase', 'translate', 'transliterat', 'tone', 'improve', 'suggest', 'classif', 'sentiment', 'mood'] as const;
const MODULE_ROOTS = ['packages/core/src', 'apps/mobile/src'];
/** The language rule tables may name what they refuse; so may a test that asserts the refusal. */
const MODULE_EXEMPT = (p: string) => p.startsWith('packages/core/src/lang/') || isTest(p);

/**
 * File and directory names under the roots whose words start with a deny-list entry. A name is split into words
 * (camelCase, kebab, snake, dots), so `ToneBadge.tsx`, `tone-badge.tsx` and `suggestions/` fail and `milestone.ts`
 * does not. Not matched, as E39 rules: an exported function name, a source value, a flag or an Apple symbol
 * (`JournalingSuggestionsPicker`). Known gap: a deny-list word glued to the end of another word (`autosuggest`).
 */
export function moduleNameFindings(paths: readonly string[]): string[] {
  const out: string[] = [];
  for (const p of paths) {
    const root = MODULE_ROOTS.find((r) => p.startsWith(`${r}/`));
    if (!root || MODULE_EXEMPT(p)) continue;
    const name = p.split('/').pop()!;
    const hits = MODULE_DENY.filter((d) => nameWords(name).some((w) => w.startsWith(d)));
    if (hits.length) out.push(`${p}: ${hits.join(', ')}`);
  }
  return out;
}

describe('[FR-AIS-54] no module under packages/core/src or apps/mobile/src is named for writing or judging words', () => {
  it('[FR-AIS-54] the deny-list scan fails on a planted file or directory name, by word, in any case', () => {
    const planted = [
      'packages/core/src/summarize.ts',
      'apps/mobile/src/components/ToneBadge.tsx',
      'apps/mobile/src/lib/suggestions',
      'apps/mobile/src/lib/suggestions/index.ts',
      'apps/mobile/src/lib/mood_tags.ts',
      'packages/core/src/rewrite-pass.ts',
      'packages/core/src/polish.logic.ts',
      'apps/mobile/src/lib/classifier.ts',
      'apps/mobile/src/lib/sentiment.ts',
      'packages/core/src/paraphrase.ts',
      'packages/core/src/translate.ts',
      'packages/core/src/transliteration.ts',
      'packages/core/src/improve-words.ts',
    ];
    expect(moduleNameFindings(planted)).toEqual([
      'packages/core/src/summarize.ts: summar',
      'apps/mobile/src/components/ToneBadge.tsx: tone',
      'apps/mobile/src/lib/suggestions: suggest',
      'apps/mobile/src/lib/mood_tags.ts: mood',
      'packages/core/src/rewrite-pass.ts: rewrite',
      'packages/core/src/polish.logic.ts: polish',
      'apps/mobile/src/lib/classifier.ts: classif',
      'apps/mobile/src/lib/sentiment.ts: sentiment',
      'packages/core/src/paraphrase.ts: paraphrase',
      'packages/core/src/translate.ts: translate',
      'packages/core/src/transliteration.ts: transliterat',
      'packages/core/src/improve-words.ts: improve',
    ]);
  });

  it('[FR-AIS-54] the language rule tables, refusal tests, other roots and words that only contain a listed word pass', () => {
    expect(
      moduleNameFindings([
        'packages/core/src/lang/translate-refusals.ts',
        'apps/mobile/src/lib/rewrite.test.ts',
        'apps/web/src/suggest.ts',
        'apps/mobile/src/lib/milestone.ts',
        'apps/mobile/src/lib/journal-picker/index.ts',
        'packages/core/src/stones.ts',
      ]),
    ).toEqual([]);
  });

  it('[FR-AIS-54] the real tree passes, and the scan sees both roots', () => {
    const tree = MODULE_ROOTS.flatMap(walk);
    expect(tree).toContain('packages/core/src/pipeline.ts');
    expect(tree).toContain('apps/mobile/src/app/review.tsx');
    expect(tree.length).toBeGreaterThan(300);
    expect(moduleNameFindings(tree)).toEqual([]);
  });
});

