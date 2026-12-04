/**
 * [FR-AIS-39] (BL-1348) A recorded language gate goes stale on any change to what it measured: the model file, the
 * pack, the prompt rendering, the voice detector (its file and its settings), the chunk planner, the clean-up or
 * ENGINE_VERSION. Every affected language goes stale, and only those. `npm run gate -w @scribe/experiments -- --check`
 * runs `staleness` over docs/qa/evidence/F05-gate-<lang>.md and exits non-zero on a stale gate; the workflow that runs
 * it on a pull request is a proposal (docs/ops/proposed/bl-1348-engine-guards.md), since .github is not ours to edit.
 *
 * The recorded gates here are fingerprints taken from today's code; no recording, transcript or name is involved.
 * Where an input is a plain object (a model's hash, the voice detector settings, the planner defaults, a prompt seed),
 * the test changes the live object and puts it back, so the real fingerprint code sees the change. The clean-up and
 * ENGINE_VERSION cannot be changed from a test, so the recorded value is the one that differs.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '@scribe/core';
import { SPEECH_LANGUAGES, SPEECH_MODELS, VAD_MODEL_ID, asrModelFor, type SpeechLanguage, type SpeechModelId, type Tier } from '../apps/mobile/src/lib/models/catalog';
import { PLAN_DEFAULTS } from '../apps/mobile/src/lib/transcribe-plan';
import { DEFAULT_PROMPT_SEEDS } from '../apps/mobile/src/lib/transcribe-prompt';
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

  it('[FR-AIS-39] a prompt rendering change marks that language stale and no other', () => {
    const evidence = recordAll();
    change(DEFAULT_PROMPT_SEEDS, 'fr', `${DEFAULT_PROMPT_SEEDS.fr} Asha.`);
    expect(staleAll(evidence)).toEqual(['fr full: prompt', 'fr compact: prompt']);
  });

  it('[FR-AIS-39] a voice detector change, its settings or its model file, marks every language stale', () => {
    const evidence = recordAll();
    change(VAD_OPTIONS, 'threshold', VAD_OPTIONS.threshold + 0.05);
    expect(staleAll(evidence)).toEqual(every('vadSettings'));
    undo.pop()!();
    change(SPEECH_MODELS[VAD_MODEL_ID], 'sha256', '0'.repeat(64));
    expect(staleAll(evidence)).toEqual(every('vad'));
  });

  it('[FR-AIS-39] a chunk planner change marks every language stale', () => {
    const evidence = recordAll();
    change(PLAN_DEFAULTS, 'maxChunkMs', PLAN_DEFAULTS.maxChunkMs - 1_000);
    expect(staleAll(evidence)).toEqual(every('planner'));
  });

  it('[FR-AIS-39] a clean-up or ENGINE_VERSION change since the gate ran marks every language stale', () => {
    expect(staleAll(recordAll((f) => ({ ...f, post: `${f.post}x` })))).toEqual(every('post'));
    expect(staleAll(recordAll((f) => ({ ...f, engineVersion: ENGINE_VERSION - 1 })))).toEqual(every('engineVersion'));
  });

  it('[FR-AIS-39] gate --check exits non-zero when any recorded gate is stale (gate.ts, read as source)', () => {
    const gate = readFileSync(join(__dirname, 'gate.ts'), 'utf8');
    const check = gate.slice(gate.indexOf('function check(): void {'), gate.indexOf('async function sha256File'));
    expect(check).toMatch(/staleness\(lang, readFileSync\(join\(dir, f\), 'utf8'\), packText\(lang\)\)/);
    expect(check).toMatch(/if \(stale\) \{[\s\S]{0,300}?process\.exit\(1\);/);
    expect(gate).toMatch(/if \(has\('check'\)\) return check\(\);/);
  });

  it('[FR-AIS-39] the proposed workflow runs gate --check on a change to any file the fingerprint reads', () => {
    const proposal = join(REPO, 'docs', 'ops', 'proposed', 'bl-1348-engine-guards.md');
    expect(existsSync(proposal)).toBe(true);
    const text = readFileSync(proposal, 'utf8');
    expect(text).toContain('npm run gate -w @scribe/experiments -- --check');
    // The app files gate-lib reads for the fingerprint, read from its imports so a new input cannot slip past.
    const lib = readFileSync(join(__dirname, 'gate-lib.ts'), 'utf8');
    const appInputs = [...lib.matchAll(/from '\.\.\/(apps\/mobile\/src\/lib\/[^']+)'/g)].map((m) => `${m[1]}.ts`);
    expect(appInputs.length).toBeGreaterThanOrEqual(5);
    for (const p of [...appInputs, 'packs/text-rules/**', 'packages/core/src/**', 'experiments/gate-lib.ts']) expect(text, p).toContain(`'${p}'`);
  });
});
