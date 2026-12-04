/**
 * [FR-AIS-39] (BL-1348) A recorded language gate goes stale on any change to what it measured: the model file, the
 * pack, the prompt rendering, the voice detector (its file and its settings), the chunk planner, the clean-up or
 * ENGINE_VERSION. Every affected language goes stale, and only those. `npm run gate -w @scribe/experiments -- --check`
 * runs `staleness` over docs/qa/evidence/F05-gate-<lang>.md and exits non-zero on a stale gate; the workflow that runs
 * it on a pull request is a proposal (docs/ops/proposed/bl-1348-engine-guards.md), since .github is not ours to edit.
 *
 * The recorded gates here are fingerprints taken from today's code; no recording, transcript or name is involved.
 * Where an input is a plain object (a model's hash, the voice detector settings, the planner defaults, a prompt seed),
 * the test changes the live object and puts it back, so the real fingerprint code sees the change. Where it is a
 * function or a constant (the prompt rendering, the voice detector windows, the chunk planner, the clean-up,
 * ENGINE_VERSION, the near-silence skip), the module is replaced with `vi.doMock` and gate-lib is loaded again, so the
 * change goes through the live fingerprint code, and a fingerprint that stopped calling that function fails here.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_VERSION } from '@scribe/core';
import { SPEECH_LANGUAGES, SPEECH_MODELS, VAD_MODEL_ID, asrModelFor, type SpeechLanguage, type SpeechModelId, type Tier } from '../apps/mobile/src/lib/models/catalog';
import { PLAN_DEFAULTS } from '../apps/mobile/src/lib/transcribe-plan';
import { DEFAULT_PROMPT_SEEDS } from '../apps/mobile/src/lib/transcribe-prompt';
import * as energy from '../apps/mobile/src/lib/transcribe-energy';
import * as plan from '../apps/mobile/src/lib/transcribe-plan';
import * as post from '../apps/mobile/src/lib/transcribe-post';
import * as prompt from '../apps/mobile/src/lib/transcribe-prompt';
import { VAD_OPTIONS } from '../apps/mobile/src/lib/transcribe-run';
import { fingerprintFor, loadPack, recordedFingerprints, staleness, type Fingerprint } from './gate-lib';

const REPO = join(__dirname, '..');
const TIERS: Tier[] = ['full', 'compact'];
const packText = (l: SpeechLanguage) => readFileSync(join(REPO, 'packs', 'text-rules', `${l}.json`), 'utf8');

/** One tier's section as gate.ts writes it: the markers and the fingerprint line are all `staleness` reads. */
const section = (f: Fingerprint) => [`<!-- gate:${f.tier}:start -->`, `<!-- gate-fingerprint ${JSON.stringify(f)} -->`, `<!-- gate:${f.tier}:end -->`].join('\n');

/** A gate recorded now for every language and tier, as evidence text per language. */
function recordAll(edit: (f: Fingerprint) => Fingerprint = (f) => f): Record<SpeechLanguage, string> {
  return Object.fromEntries(
    SPEECH_LANGUAGES.map((l) => [l, TIERS.map((t) => section(edit(fingerprintFor(l, t, loadPack(l, packText(l)))))).join('\n\n')]),
  ) as Record<SpeechLanguage, string>;
}

/** Every stale language and tier, as "<lang> <tier>: <what changed>". */
function staleAll(evidence: Record<SpeechLanguage, string>, packs: (l: SpeechLanguage) => string = packText): string[] {
  return SPEECH_LANGUAGES.flatMap((l) => staleness(l, evidence[l], packs(l)))
    .filter((s) => s.status === 'stale')
    .map((s) => `${s.language} ${s.tier}: ${s.changed.join(', ')}`);
}
const every = (what: string) => SPEECH_LANGUAGES.flatMap((l) => TIERS.map((t) => `${l} ${t}: ${what}`));

/** Puts back every live object a test changed, even when the test fails. */
const undo: Array<() => void> = [];
afterEach(() => {
  while (undo.length) undo.pop()!();
});
/** The live objects as they were when this file loaded: a change a test forgot to put back fails here. */
const atLoad = JSON.stringify([VAD_OPTIONS, PLAN_DEFAULTS, DEFAULT_PROMPT_SEEDS, SPEECH_MODELS]);
afterAll(() => {
  expect(JSON.stringify([VAD_OPTIONS, PLAN_DEFAULTS, DEFAULT_PROMPT_SEEDS, SPEECH_MODELS])).toBe(atLoad);
});

/**
 * gate-lib loaded again with modules replaced (`vi.doMock`, path as gate-lib imports it), so its live fingerprint code
 * reads the replaced value. The mocks and the module cache are cleared again before it returns.
 */
async function gateLibWith(mocks: Record<string, (orig: () => Promise<unknown>) => Promise<Record<string, unknown>>>): Promise<typeof import('./gate-lib')> {
  vi.resetModules();
  for (const [id, factory] of Object.entries(mocks)) vi.doMock(id, factory);
  try {
    return await import('./gate-lib');
  } finally {
    for (const id of Object.keys(mocks)) vi.doUnmock(id);
    vi.resetModules();
  }
}
/** Every stale language and tier by a replaced gate-lib's own staleness. */
const staleWith = (lib: typeof import('./gate-lib'), evidence: Record<SpeechLanguage, string>) =>
  SPEECH_LANGUAGES.flatMap((l) => lib.staleness(l, evidence[l], packText(l)))
    .filter((s) => s.status === 'stale')
    .map((s) => `${s.language} ${s.tier}: ${s.changed.join(', ')}`);

function change<T extends object, K extends keyof T>(obj: T, key: K, value: unknown): void {
  const was = obj[key];
  (obj as Record<K, unknown>)[key] = value;
  undo.push(() => {
    (obj as Record<K, unknown>)[key] = was;
  });
}

describe('[FR-AIS-39] a recorded gate goes stale on a change to what it measured', () => {
  it('[FR-AIS-39] a gate recorded on today\'s code is current for every language and tier', () => {
    const evidence = recordAll();
    for (const l of SPEECH_LANGUAGES) expect(Object.keys(recordedFingerprints(evidence[l])).sort(), l).toEqual(['compact', 'full']);
    expect(staleAll(evidence)).toEqual([]);
  });

  it('[FR-AIS-39] a model file change marks stale every language and tier that model serves, and no other', () => {
    const evidence = recordAll();
    const id: SpeechModelId = 'speech-model.whisper-small-q5_1';
    change(SPEECH_MODELS[id], 'sha256', '0'.repeat(64));
    const served = SPEECH_LANGUAGES.flatMap((l) => TIERS.filter((t) => asrModelFor(l, t).id === id).map((t) => `${l} ${t}: model`));
    expect(served.length).toBeGreaterThan(1);
    expect(staleAll(evidence)).toEqual(served);
  });

  it('[FR-AIS-39] a pack change marks that language stale, in both tiers, and no other', () => {
    const evidence = recordAll();
    const bumped = (l: SpeechLanguage) =>
      l === 'es' ? packText(l).replace(/"version": "(\d+)\.(\d+)\.(\d+)"/, (_m, a, b, c) => `"version": "${a}.${b}.${Number(c) + 1}"`) : packText(l);
    expect(bumped('es')).not.toBe(packText('es'));
    expect(staleAll(evidence, bumped)).toEqual(['es full: pack', 'es compact: pack']);
  });

  it('[FR-AIS-39] a prompt seed change marks that language stale and no other', () => {
    const evidence = recordAll();
    change(DEFAULT_PROMPT_SEEDS, 'fr', `${DEFAULT_PROMPT_SEEDS.fr} Asha.`);
    expect(staleAll(evidence)).toEqual(['fr full: prompt', 'fr compact: prompt']);
  });

  it('[FR-AIS-39] a prompt rendering change (chunkPrompt) marks that language stale and no other', async () => {
    const evidence = recordAll();
    // French only: the seed is rendered before the dictionary instead of after it; the seed and the cap are unchanged.
    const seedFirst = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-prompt': async (orig) => {
        const p = (await orig()) as typeof prompt;
        return {
          ...p,
          chunkPrompt: (d: Parameters<typeof p.chunkPrompt>[0], l: SpeechLanguage, seed?: string, cap?: number) =>
            l === 'fr' ? [p.chunkPrompt([], l, seed, cap), p.dictionaryPrompt(d)].filter(Boolean).join(' ') : p.chunkPrompt(d, l, seed, cap),
        };
      },
    });
    expect(staleWith(seedFirst, evidence)).toEqual(['fr full: prompt', 'fr compact: prompt']);
  });

  it('[FR-AIS-39] a voice detector change, its settings or its model file, marks every language stale', () => {
    const evidence = recordAll();
    change(VAD_OPTIONS, 'threshold', VAD_OPTIONS.threshold + 0.05);
    expect(staleAll(evidence)).toEqual(every('vadSettings'));
    undo.pop()!();
    change(SPEECH_MODELS[VAD_MODEL_ID], 'sha256', '0'.repeat(64));
    expect(staleAll(evidence)).toEqual(every('vad'));
  });

  it('[FR-AIS-39] a voice detector windowing change (vadWindows) marks every language stale', async () => {
    const evidence = recordAll();
    const shorter = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-plan': async (orig) => {
        const p = (await orig()) as typeof plan;
        return { ...p, vadWindows: (durationMs: number) => p.vadWindows(durationMs, 4 * 60_000) };
      },
    });
    expect(staleWith(shorter, evidence)).toEqual(every('vadSettings'));
  });

  it('[FR-AIS-39] a chunk planner defaults change marks every language stale', () => {
    const evidence = recordAll();
    change(PLAN_DEFAULTS, 'maxChunkMs', PLAN_DEFAULTS.maxChunkMs - 1_000);
    expect(staleAll(evidence)).toEqual(every('planner'));
  });

  it('[FR-AIS-39] a chunk planner change (planChunks) marks every language stale', async () => {
    const evidence = recordAll();
    // Cuts inside continuous speech share no audio; PLAN_DEFAULTS itself is unchanged.
    const noOverlap = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-plan': async (orig) => {
        const p = (await orig()) as typeof plan;
        return { ...p, planChunks: (spans: plan.SpeechSpan[], durationMs: number, o: Partial<plan.PlanOptions> = {}) => p.planChunks(spans, durationMs, { overlapMs: 0, ...o }) };
      },
    });
    expect(staleWith(noOverlap, evidence)).toEqual(every('planner'));
  });

  it('[FR-AIS-39] the module replacement reaches the live code: with nothing changed, a reloaded gate-lib finds the gate current', async () => {
    const lib = await gateLibWith({ '@scribe/core': async (orig) => ({ ...((await orig()) as object) }) });
    expect(staleWith(lib, recordAll())).toEqual([]);
  });

  it('[FR-AIS-39] a clean-up change since the gate ran marks every language stale', async () => {
    const evidence = recordAll();
    const tagsKept = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-post': async (orig) => ({ ...((await orig()) as typeof post), speechOnly: (s: string) => s }),
    });
    expect(staleWith(tagsKept, evidence)).toEqual(every('post'));
    const noLoopCheck = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-post': async (orig) => ({ ...((await orig()) as typeof post), looksLikeLoop: () => false }),
    });
    expect(staleWith(noLoopCheck, evidence)).toEqual(every('post'));
  });

  it('[FR-AIS-39] an ENGINE_VERSION change since the gate ran marks every language stale', async () => {
    const evidence = recordAll();
    const bumped = await gateLibWith({ '@scribe/core': async (orig) => ({ ...((await orig()) as object), ENGINE_VERSION: ENGINE_VERSION + 1 }) });
    expect(staleWith(bumped, evidence)).toEqual(every('engineVersion'));
  });

  it('[FR-AIS-39] a near-silence skip change (SILENCE_DBFS or isNearSilent, ahead of the voice detector) marks every language stale', async () => {
    const evidence = recordAll();
    const louder = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-energy': async (orig) => {
        const e = (await orig()) as typeof energy;
        return { ...e, SILENCE_DBFS: -30, isNearSilent: (pcm: Int16Array, t = -30) => e.isNearSilent(pcm, t) };
      },
    });
    expect(staleWith(louder, evidence)).toEqual(every('vadSettings'));
    const skipOnly = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-energy': async (orig) => {
        const e = (await orig()) as typeof energy;
        return { ...e, isNearSilent: (pcm: Int16Array) => e.isNearSilent(pcm, -50) };
      },
    });
    expect(staleWith(skipOnly, evidence)).toEqual(every('vadSettings'));
  });

  it('[FR-AIS-39] a near-silence skip that measures a window another way (a whole-window average, another frame size) marks every language stale', async () => {
    const evidence = recordAll();
    // One RMS over the whole window: a few seconds of quiet speech in a long window would read as silence.
    const average = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-energy': async (orig) => {
        const e = (await orig()) as typeof energy;
        return { ...e, isNearSilent: (pcm: Int16Array, t = e.SILENCE_DBFS) => pcm.length === 0 || e.frameDbfs(pcm, 0, pcm.length) < t };
      },
    });
    expect(staleWith(average, evidence)).toEqual(every('vadSettings'));
    // 300 ms frames in place of 30 ms.
    const wideFrames = await gateLibWith({
      '../apps/mobile/src/lib/transcribe-energy': async (orig) => {
        const e = (await orig()) as typeof energy;
        return { ...e, isNearSilent: (pcm: Int16Array, t = e.SILENCE_DBFS) => pcm.length === 0 || e.peakFrameDbfs(pcm, 4_800) < t };
      },
    });
    expect(staleWith(wideFrames, evidence)).toEqual(every('vadSettings'));
  });

  it('[FR-AIS-39] gate --check exits non-zero when any recorded gate is stale (gate.ts, read as source)', () => {
    const gate = readFileSync(join(__dirname, 'gate.ts'), 'utf8');
    const check = gate.slice(gate.indexOf('function check(): void {'), gate.indexOf('async function sha256File'));
    expect(check).toMatch(/staleness\(lang, readFileSync\(join\(dir, f\), 'utf8'\), packText\(lang\)\)/);
    expect(check).toMatch(/if \(stale\) \{[\s\S]{0,300}?process\.exit\(1\);/);
    expect(gate).toMatch(/if \(has\('check'\)\) return check\(\);/);
  });

  it('[FR-AIS-39] the proposed workflow runs gate --check on a change to any file gate-lib reaches, through every import', () => {
    const proposal = join(REPO, 'docs', 'ops', 'proposed', 'bl-1348-engine-guards.md');
    expect(existsSync(proposal)).toBe(true);
    const text = readFileSync(proposal, 'utf8');
    expect(text).toContain('npm run gate -w @scribe/experiments -- --check');
    // Every repository file gate-lib reaches, following imports transitively, so a new input cannot slip past.
    const { files, bare } = importClosure(join(__dirname, 'gate-lib.ts'));
    for (const p of ['apps/mobile/src/lib/transcribe-energy.ts', 'apps/mobile/src/lib/transcribe-run.ts', 'apps/mobile/src/lib/models/catalog.ts']) expect(files, p).toContain(p);
    expect(files.length).toBeGreaterThanOrEqual(9);
    // A package import other than @scribe/core (covered by packages/core/src/**) or a node built-in needs a path here.
    expect(bare.filter((b) => b !== '@scribe/core' && !b.startsWith('node:'))).toEqual([]);
    for (const p of [...files, 'packs/text-rules/**', 'packages/core/src/**']) expect(text, p).toContain(`'${p}'`);
  });

  it('[FR-AIS-39] the import walk follows imports transitively and through the app\'s @/ alias', () => {
    const { files } = importClosure(join(__dirname, 'gate-lib.ts'));
    // transcribe.ts is not imported by gate-lib itself, only through transcribe-run.ts.
    expect(readFileSync(join(__dirname, 'gate-lib.ts'), 'utf8')).not.toMatch(/from '[^']*\/transcribe'/);
    expect(readFileSync(join(REPO, 'apps/mobile/src/lib/transcribe-run.ts'), 'utf8')).toMatch(/from '\.\/transcribe'/);
    expect(files).toContain('apps/mobile/src/lib/transcribe.ts');
    expect(resolveImport(join(REPO, 'apps/mobile/src/lib/x.ts'), '@/lib/transcribe-run')).toBe(join(REPO, 'apps/mobile/src/lib/transcribe-run.ts'));
  });
});

/** A relative or `@/` import as a repository file (.ts, .tsx or an index), or null for a package import. */
function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('.') ? join(dirname(from), spec) : spec.startsWith('@/') ? join(REPO, 'apps', 'mobile', 'src', spec.slice(2)) : null;
  if (base === null) return null;
  const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((p) => /\.tsx?$/.test(p) && existsSync(p));
  if (!hit) throw new Error(`unresolved import ${spec} in ${relative(REPO, from)}`);
  return hit;
}

/** Every repository file a file reaches through its imports and re-exports (types too), and the package imports. */
function importClosure(start: string): { files: string[]; bare: string[] } {
  const seen = new Set<string>();
  const bare = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+'([^']+)'|^\s*import\s+'([^']+)'|\bimport\(\s*'([^']+)'\s*\)/gm)) {
      const spec = m[1] ?? m[2] ?? m[3];
      const hit = resolveImport(file, spec);
      if (hit) visit(hit);
      else bare.add(spec);
    }
  };
  visit(start);
  return { files: [...seen].map((f) => relative(REPO, f)).sort(), bare: [...bare].sort() };
}
