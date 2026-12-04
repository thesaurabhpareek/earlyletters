/**
 * Engine guards, BL-1348 (FR-AIS-40, FR-AIS-45, FR-AIS-54 in docs/product/prd/functions/ai-and-speech.md). The
 * other rows of BL-1348 sit where their code is: FR-AIS-35 in packages/content/test/no-real-family-data.test.ts,
 * FR-AIS-39 in experiments/gate-stale.test.ts, the strings half of FR-AIS-54 in
 * packages/content/test/machine-writes.test.ts, FR-AIS-56 in apps/mobile/test/review-engine-changes.test.ts.
 *
 * Each scan is proved on planted files that sit beside the real tree in memory, then run over the real tree. One test
 * writes files to disk: the tracked-only test puts two under the git-ignored experiments/results/ and removes them,
 * and the folder too if it made it, before it ends, pass or fail. Fictional family only. Widening an allowance here is a constitution question for the
 * speech engineer and the founder code owner, never a test edit to make a change pass.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../src';
import { diffSnapshots } from './regression/drift-report';
import { snapshotNow, type SnapshotFile } from './regression/engine-run';

const REPO = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(REPO, p), 'utf8');

/**
 * Every tracked file under the folders, and every directory that holds one, as repository paths. Only `git ls-files`:
 * an ignored or untracked folder (experiments/whisper.cpp, a .venv, hf, recordings, models, results) is never read, so
 * it can neither turn a scan red on a set-up Mac nor hide anything a commit would carry.
 */
export function tracked(roots: readonly string[]): string[] {
  const files = execFileSync('git', ['ls-files', '-z', '--', ...roots], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((p) => p && existsSync(join(REPO, p)));
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const top = (p: string) => roots.some((r) => p === r || p.startsWith(`${r}/`));
  return [...[...dirs].filter((d) => top(d) && !roots.includes(d)), ...files].sort();
}
const isTest = (p: string) => /(^|\/)(test|tests|__tests__)\//.test(p) || /\.(test|spec)\.[a-z]+$/.test(p);
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|swift|kt|kts|java|m|mm|h|hh|hpp|hxx|c|cc|cpp|cxx|py)$/;
/** Native and build configuration, read only for the tinydiarize switch. */
const CONFIG = /\.(json|ya?ml|toml|plist|xml|gradle|properties|cmake|podspec|rb)$|(^|\/)CMakeLists\.txt$/;

/**
 * Code with its comments removed and every string kept, so `/*` or `//` inside a string literal is not read as a
 * comment and cannot hide the code after it. Newlines are kept.
 */
export function stripComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c && !(c !== '`' && src[j] === '\n')) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, '');
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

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
    // `guarded` keeps its text and gains a refusal only: a weakened or added guard shows in the report, not only new text.
    const from = snap(8, { keep: entry('Asha slept.'), moved: entry('Asha ran to Nani.'), guarded: entry('Asha hid.'), gone: entry('Asha waved.') });
    const to = snap(9, {
      keep: entry('Asha slept.'),
      moved: entry('Asha ran Nani.', ['punctuation:meaning']),
      guarded: entry('Asha hid.', ['punctuation:meaning']),
      fresh: entry('Asha sang.'),
    });
    const d = diffSnapshots(from, to);
    expect([d.changed, d.added, d.removed]).toEqual([['moved', 'guarded'], ['fresh'], ['gone']]);
    expect(d.report.split('\n')[0]).toBe('Drift report: engine 8 -> 9. 5 items: 2 changed, 1 new, 1 removed, 1 unchanged.');
    expect(d.report).toContain('CHANGED moved');
    expect(d.report).toContain('CHANGED guarded\n  rejected: (none) -> punctuation:meaning');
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

/**
 * Names that mean telling voices apart or keeping one, in either word order and with "voice" or "speaker"
 * (`speakerIdentification`, `identifySpeaker`, `speakerMatch`, `matchSpeakers`, `voiceCompare`), and the near synonyms
 * (`voiceFingerprint`, `speakerVector`, `clusterSpeakers`, an x-vector or ECAPA model). Matched in path names and code,
 * with identifiers split into words.
 */
export const VOICE_DENY: Record<string, RegExp> = {
  voiceprint: /\bvoice ?prints?\b/,
  'speaker embedding': /\bspeaker ?embed|\bembed\w* ?speakers?\b/,
  'voice embedding': /\bvoice ?embed|\bembed\w* ?voices?\b/,
  diarization: /diari[sz]/,
  'voice matching': /\b(?:voice|speaker) ?(?:match|compar)|\b(?:match\w*|compar\w*) ?(?:voices?|speakers?)\b/,
  'voice likeness': /\b(?:voice|speaker) ?(?:fingerprint|template|similarit|vector)|\bsimilar\w* ?(?:voices?|speakers?)\b/,
  'speaker clustering': /\b(?:voice|speaker) ?cluster|\bcluster\w* ?(?:voices?|speakers?)\b/,
  'speaker model': /\b[xd] ?vectors?\b|\becapa/,
  'speaker identification': /\bspeaker ?(?:identif\w*|recogni[sz]\w*|verif\w*)\b|\b(?:identif\w*|recogni[sz]\w*|verif\w*) ?(?:speakers?|voices?)\b/,
  'voice signature': /\bvoice ?(?:signatures?|identif\w*)\b/,
  'same speaker or voice': /\bsame ?(?:speakers?|voices?)\b/,
  'speaker library': /\b(?:pyannote|resemblyzer|speechbrain|wespeaker)\b/,
};
/**
 * Read in file and directory names only: a module named `speaker-id` or `SpeakerID`. Not in code, where the gate kit
 * labels its recordings S01, S02 (`speakerIds`), which tells no voice apart.
 */
const NAME_ONLY_DENY: Record<string, RegExp> = { 'speaker id': /\bspeaker ?ids?\b/ };
/**
 * whisper.cpp's tinydiarize switch, as the app names it (`tdrzEnable`) or as whisper.cpp and its config do
 * (`tdrz_enable`): it may only ever be set to false.
 */
const TDRZ_SET = /\btdrz_?enable\b["']?\s*[:=](?!=)(?!\s*(?:false|0|no)\b)/i;

/** Where speech, the engine and the app live: the source, never a test that asserts the refusal. */
const VOICE_ROOTS = ['packages', 'apps/mobile/src', 'apps/mobile/modules', 'apps/web/src', 'supabase/functions', 'experiments'];

export function voiceFindings(files: readonly { path: string; text?: string }[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (isTest(f.path)) continue;
    const named = asWords(f.path.split('/').pop()!);
    for (const [what, re] of Object.entries({ ...VOICE_DENY, ...NAME_ONLY_DENY })) if (re.test(named)) out.push(`${f.path}: ${what} in the name`);
    if (f.text === undefined) continue;
    const code = stripComments(f.text);
    if (CODE.test(f.path)) {
      const words = asWords(code);
      for (const [what, re] of Object.entries(VOICE_DENY)) if (re.test(words)) out.push(`${f.path}: ${what} in the code`);
    }
    if ((CODE.test(f.path) || CONFIG.test(f.path)) && TDRZ_SET.test(code)) out.push(`${f.path}: tinydiarize set to something other than false`);
  }
  return out;
}

const voiceTree = () =>
  tracked(VOICE_ROOTS)
    .filter((p) => !/^packages\/[^/]+\/(test|node_modules)\b/.test(p))
    .map((path) => ({ path, text: (CODE.test(path) || CONFIG.test(path)) && statSync(join(REPO, path)).isFile() ? read(path) : undefined }));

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
      'apps/mobile/src/lib/takes.ts: same speaker or voice in the code',
      'supabase/functions/x/index.ts: speaker library in the code',
      'apps/mobile/src/lib/who.ts: speaker identification in the code',
      'apps/mobile/src/lib/run.ts: tinydiarize set to something other than false',
    ]);
  });

  it('[FR-AIS-45] verb-first names (identifySpeaker, matchVoice, voiceEmbedding, isSameVoice) and a speaker-id module fail', () => {
    const planted = [
      { path: 'apps/mobile/src/lib/a.ts', text: 'export function identifySpeaker(pcm: Int16Array) { return pcm; }' },
      { path: 'apps/mobile/src/lib/b.ts', text: 'export const recognizeSpeaker = () => 1;' },
      { path: 'apps/mobile/src/lib/c.ts', text: 'export function matchVoice(a: number, b: number) { return a === b; }' },
      { path: 'apps/mobile/src/lib/d.ts', text: 'export const compareVoices = (a: number, b: number) => a - b;' },
      { path: 'apps/mobile/src/lib/e.ts', text: 'export const isSameVoice = (a: number, b: number) => a === b;' },
      { path: 'apps/mobile/src/lib/f.ts', text: 'export const voiceEmbedding = new Float32Array(192);' },
      { path: 'apps/mobile/src/lib/speaker-id.ts', text: 'export const x = 1;' },
      { path: 'apps/mobile/modules/scribe-audio/ios/SpeakerID.swift', text: 'import Foundation' },
      { path: 'apps/mobile/src/lib/speaker_ids', text: undefined },
    ];
    expect(voiceFindings(planted)).toEqual([
      'apps/mobile/src/lib/a.ts: speaker identification in the code',
      'apps/mobile/src/lib/b.ts: speaker identification in the code',
      'apps/mobile/src/lib/c.ts: voice matching in the code',
      'apps/mobile/src/lib/d.ts: voice matching in the code',
      'apps/mobile/src/lib/e.ts: same speaker or voice in the code',
      'apps/mobile/src/lib/f.ts: voice embedding in the code',
      'apps/mobile/src/lib/speaker-id.ts: speaker id in the name',
      'apps/mobile/modules/scribe-audio/ios/SpeakerID.swift: speaker id in the name',
      'apps/mobile/src/lib/speaker_ids: speaker id in the name',
    ]);
  });

  it('[FR-AIS-45] "speaker" as well as "voice" in either order (speakerMatch, matchSpeakers, compareSpeakers, voiceCompare) and the near synonyms fail', () => {
    const planted = [
      { path: 'apps/mobile/src/lib/speaker-match.ts', text: 'export function matchSpeakers(a: Float32Array, b: Float32Array) { return a.length === b.length; }' },
      { path: 'apps/mobile/src/lib/g.ts', text: 'export const speakerMatch = (a: number, b: number) => a === b;' },
      { path: 'apps/mobile/src/lib/h.ts', text: 'export const compareSpeakers = (a: number, b: number) => a - b;' },
      { path: 'apps/mobile/src/lib/i.ts', text: 'export const voiceCompare = (a: number, b: number) => a - b;' },
      { path: 'apps/mobile/src/lib/j.ts', text: 'export const voiceFingerprint = new Float32Array(192);' },
      { path: 'apps/mobile/src/lib/k.ts', text: 'export const voiceTemplate = new Float32Array(192);' },
      { path: 'apps/mobile/src/lib/l.ts', text: 'export const voiceSimilarity = (a: number, b: number) => a * b;' },
      { path: 'apps/mobile/src/lib/m.ts', text: 'export const speakerVector = new Float32Array(192);' },
      { path: 'apps/mobile/src/lib/n.ts', text: 'export const speakerSimilarity = (a: number, b: number) => a * b;' },
      { path: 'apps/mobile/src/lib/o.ts', text: 'export function clusterSpeakers(takes: number[]) { return takes; }' },
      { path: 'apps/mobile/src/lib/p.ts', text: 'export const xvector = new Float32Array(512);' },
      { path: 'apps/mobile/src/lib/q.ts', text: "export const MODEL = 'ECAPA-TDNN';" },
      { path: 'apps/mobile/src/lib/voice-similarity.ts', text: 'export const x = 1;' },
    ];
    expect(voiceFindings(planted)).toEqual([
      'apps/mobile/src/lib/speaker-match.ts: voice matching in the name',
      'apps/mobile/src/lib/speaker-match.ts: voice matching in the code',
      'apps/mobile/src/lib/g.ts: voice matching in the code',
      'apps/mobile/src/lib/h.ts: voice matching in the code',
      'apps/mobile/src/lib/i.ts: voice matching in the code',
      'apps/mobile/src/lib/j.ts: voice likeness in the code',
      'apps/mobile/src/lib/k.ts: voice likeness in the code',
      'apps/mobile/src/lib/l.ts: voice likeness in the code',
      'apps/mobile/src/lib/m.ts: voice likeness in the code',
      'apps/mobile/src/lib/n.ts: voice likeness in the code',
      'apps/mobile/src/lib/o.ts: speaker clustering in the code',
      'apps/mobile/src/lib/p.ts: speaker model in the code',
      'apps/mobile/src/lib/q.ts: speaker model in the code',
      'apps/mobile/src/lib/voice-similarity.ts: voice likeness in the name',
    ]);
  });

  it('[FR-AIS-45] native C, C++ and Objective-C files are read, and tdrz_enable turned on in native code or config fails', () => {
    const planted = [
      { path: 'apps/mobile/modules/scribe-audio/cpp/run.cpp', text: 'void go(whisper_full_params &params) { params.tdrz_enable = true; }' },
      { path: 'apps/mobile/modules/scribe-audio/cpp/run.c', text: 'struct whisper_full_params p = { .tdrz_enable = 1 };' },
      { path: 'apps/mobile/modules/scribe-audio/ios/Run.mm', text: 'params.tdrz_enable = YES;' },
      { path: 'apps/mobile/modules/scribe-audio/ios/Run.swift', text: 'params.tdrz_enable = true' },
      { path: 'apps/mobile/modules/scribe-audio/config/decode.json', text: '{ "tdrz_enable": true }' },
      { path: 'apps/mobile/modules/scribe-audio/cpp/who.hpp', text: 'float *speaker_embedding(const float *pcm);' },
      { path: 'apps/mobile/modules/scribe-audio/cpp/who.cc', text: 'bool same_voice(int a, int b) { return a == b; }' },
    ];
    expect(voiceFindings(planted)).toEqual([
      'apps/mobile/modules/scribe-audio/cpp/run.cpp: tinydiarize set to something other than false',
      'apps/mobile/modules/scribe-audio/cpp/run.c: tinydiarize set to something other than false',
      'apps/mobile/modules/scribe-audio/ios/Run.mm: tinydiarize set to something other than false',
      'apps/mobile/modules/scribe-audio/ios/Run.swift: tinydiarize set to something other than false',
      'apps/mobile/modules/scribe-audio/config/decode.json: tinydiarize set to something other than false',
      'apps/mobile/modules/scribe-audio/cpp/who.hpp: speaker embedding in the code',
      'apps/mobile/modules/scribe-audio/cpp/who.cc: same speaker or voice in the code',
    ]);
    const off = [
      { path: 'apps/mobile/modules/scribe-audio/cpp/run.cpp', text: 'params.tdrz_enable = false; if (params.tdrz_enable == true) abort();' },
      { path: 'apps/mobile/modules/scribe-audio/ios/Run.mm', text: 'params.tdrz_enable = NO;' },
      { path: 'apps/mobile/modules/scribe-audio/config/decode.json', text: '{ "tdrz_enable": false }' },
    ];
    expect(voiceFindings(off)).toEqual([]);
  });

  it('[FR-AIS-45] a "/*" inside a string does not hide the code after it from the scan', () => {
    const text = "const glob = 'recordings/*.wav';\nexport const speakerEmbedding = new Float32Array(192);\n/** A real comment. */\n";
    expect(stripComments(text)).toContain('export const speakerEmbedding');
    expect(stripComments('const url = "https://example.com"; // voiceprint\nconst b = `a /* b`; /* c */ const d = 1;')).toBe(
      'const url = "https://example.com"; \nconst b = `a /* b`;  const d = 1;',
    );
    expect(voiceFindings([{ path: 'apps/mobile/src/lib/takes.ts', text }])).toEqual(['apps/mobile/src/lib/takes.ts: speaker embedding in the code']);
  });

  it('[FR-AIS-45] a comment, a refusal test, a speaker in a sentence, the gate kit\'s speakerIds and tinydiarize off pass', () => {
    const fine = [
      { path: 'apps/mobile/src/lib/transcribe-whisper.ts', text: '/** Never diarizes (tdrzEnable: false). */\nexport const a = 1; // no voiceprint' },
      { path: 'apps/mobile/test/transcribe-run.test.ts', text: "it('never diarizes', () => expect(DECODE_OPTIONS.tdrzEnable).toBe(false));" },
      { path: 'experiments/gate-audio.ts', text: "if (DECODE_OPTIONS.translate || DECODE_OPTIONS.tdrzEnable) throw new Error('decode_options_changed');" },
      { path: 'apps/mobile/src/lib/transcribe-run.ts', text: 'export const DECODE_OPTIONS = { translate: false, tdrzEnable: false } as const;' },
      { path: 'experiments/gate-lib.ts', text: 'const speaker = p.speaker; const speakerIds = new Map<string, string>();' },
    ];
    expect(voiceFindings(fine)).toEqual([]);
  });

  it('[FR-AIS-45] the scans read tracked files only: an ignored folder on a set-up Mac is never read', () => {
    // experiments/results/ is ignored (root .gitignore), as whisper.cpp, the venvs, hf, recordings and models are.
    const results = join(REPO, 'experiments', 'results');
    const madeResults = !existsSync(results);
    const dir = join(results, `bl1348-probe-${process.pid}`);
    try {
      mkdirSync(join(dir, 'speechbrain'), { recursive: true });
      writeFileSync(join(dir, 'speechbrain', '__init__.py'), 'from speechbrain.inference.speaker import SpeakerRecognition\n');
      writeFileSync(join(dir, 'tone-polish.ts'), 'export const identifySpeaker = 1;\n');
      const ignored = execFileSync('git', ['check-ignore', join(dir, 'tone-polish.ts')], { cwd: REPO, encoding: 'utf8' });
      expect(ignored.trim()).not.toBe('');
      const tree = voiceTree();
      expect(tree.some((f) => f.path.includes('bl1348-probe'))).toBe(false);
      expect(tree.some((f) => f.path === 'experiments/gate-audio.ts')).toBe(true);
      expect(voiceFindings(tree)).toEqual([]);
      expect(tracked(['experiments']).some((p) => p.includes('bl1348-probe'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      // Leave the tree as found: the results folder goes too if this test made it and nothing else is in it.
      if (madeResults && existsSync(results) && readdirSync(results).length === 0) rmSync(results, { recursive: true });
    }
  });

  it('[FR-AIS-45] the real tree passes, and the scan sees the speech code it is meant to guard', () => {
    const tree = voiceTree();
    for (const p of ['apps/mobile/src/lib/transcribe-run.ts', 'packages/core/src/pipeline.ts', 'experiments/gate-audio.ts']) {
      expect(tree.some((f) => f.path === p), p).toBe(true);
    }
    expect(tree.some((f) => f.path.startsWith('apps/mobile/modules/') && f.path.endsWith('.swift'))).toBe(true);
    expect(voiceFindings(tree)).toEqual([]);
  });

  it('[FR-AIS-45] tinydiarize stays false in the one place the decode options are set', () => {
    const run = read('apps/mobile/src/lib/transcribe-run.ts');
    expect(run).toMatch(/export const DECODE_OPTIONS = \{[^}]*\btdrzEnable: false\b[^}]*\} as const;/);
    const setters = voiceTree().filter((f) => f.text !== undefined && !isTest(f.path) && /\btdrz_?enable\b["']?\s*[:=](?!=)/i.test(stripComments(f.text!)));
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
    const tree = tracked(MODULE_ROOTS);
    expect(tree).toContain('packages/core/src/pipeline.ts');
    expect(tree).toContain('apps/mobile/src/app/review.tsx');
    expect(tree.length).toBeGreaterThan(300);
    expect(moduleNameFindings(tree)).toEqual([]);
  });
});

