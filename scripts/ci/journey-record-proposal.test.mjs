// BL-2286 (CR-236 item 4): the proposed journey-record workflow stays copy-ready and stays inside its trust limits
// until it is applied to .github/workflows/journey-record.yml.
// Run: node --test scripts/ci/journey-record-proposal.test.mjs
//
// The workflow is read as text, line by line (no YAML parser: none is a direct dependency, and nothing from the file
// is run). What it guards, each from docs/ops/proposed/journey-artifact-ci.md:
//   - triggers are workflow_dispatch and schedule only (never pull_request or pull_request_target);
//   - the top-level permissions are `contents: read` and nothing else, checkout does not persist credentials, and no
//     `secrets.` is read;
//   - every `uses:` is pinned to a 40-character sha with a version comment (scripts/ci/workflow-lint.mjs), and to a sha
//     the repo's own workflows already use, so a pin is never invented here;
//   - every `npm ci` has --ignore-scripts, and every npm script and repo path the steps name exists on this branch.
// The commit that copies the file into .github/workflows deletes it here, marks the doc applied
// (docs/ops/proposed/workflows-retired.md), and deletes this test with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintText } from './workflow-lint.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PROPOSAL = 'docs/ops/proposed/workflows/journey-record.yml';
const DOC = 'docs/ops/proposed/journey-artifact-ci.md';
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));

/** Every sha the repo's own workflows and actions pin today. */
function knownShas() {
  const files = fs.readdirSync(path.join(ROOT, '.github/workflows')).filter((n) => /\.ya?ml$/.test(n)).map((n) => `.github/workflows/${n}`);
  const actions = path.join(ROOT, '.github/actions');
  if (fs.existsSync(actions)) for (const d of fs.readdirSync(actions)) if (exists(`.github/actions/${d}/action.yml`)) files.push(`.github/actions/${d}/action.yml`);
  const out = new Set();
  for (const f of files) for (const m of read(f).matchAll(/uses:\s*([\w./-]+@[0-9a-f]{40})\b/g)) out.add(m[1]);
  return out;
}

/** Problems with a proposed workflow's text. Pure apart from the lookups it is given, so a mutant can prove each rule. */
export function problems(text, { shas, scripts, has }) {
  const out = [];
  const lines = text.split(/\r?\n/);
  const code = lines.map((l) => l.replace(/(^|\s)#.*$/, '')); // comments dropped, so a rule never matches prose
  const body = code.join('\n');

  // Triggers: the keys directly under the top-level `on:`.
  const on = code.findIndex((l) => /^on:\s*$/.test(l));
  if (on < 0) out.push('no top-level on: block');
  else {
    const keys = [];
    for (let i = on + 1; i < code.length && (code[i] === '' || /^\s/.test(code[i])); i++) {
      const m = /^ {2}([\w-]+):/.exec(code[i]);
      if (m) keys.push(m[1]);
    }
    for (const k of keys) if (!['schedule', 'workflow_dispatch'].includes(k)) out.push(`trigger ${k} (only schedule and workflow_dispatch)`);
    if (!keys.includes('workflow_dispatch')) out.push('no workflow_dispatch trigger');
  }
  if (/\bpull_request(_target)?\b/.test(body)) out.push('names pull_request or pull_request_target outside a comment');

  // Permissions: exactly `contents: read` at the top, and no job-level permissions block.
  const perm = code.findIndex((l) => /^permissions:/.test(l));
  const permLines = [];
  if (perm >= 0) for (let i = perm + 1; i < code.length && /^\s+\S/.test(code[i]); i++) permLines.push(code[i].trim());
  if (perm < 0 || code[perm].trim() !== 'permissions:' || permLines.join('|') !== 'contents: read') out.push('top-level permissions must be exactly contents: read');
  if (code.some((l, i) => i !== perm && /^\s+permissions:/.test(l))) out.push('a job or step sets its own permissions');
  if (/\bsecrets\./.test(body)) out.push('reads secrets.');
  if (!/persist-credentials:\s*false\b/.test(body)) out.push('checkout without persist-credentials: false');
  if (!/timeout-minutes:\s*\d+/.test(body)) out.push('no timeout-minutes');
  if (!/^concurrency:/m.test(body)) out.push('no concurrency group');
  if (!/^ {2}journey:\s*$/m.test(body)) out.push('no job named journey');

  // Pins.
  for (const f of lintText(PROPOSAL, text)) out.push(`${f.rule}: ${f.message}`);
  lines.forEach((l, i) => {
    const m = /^\s*(?:-\s+)?uses:\s*([\w./-]+@[0-9a-f]{40})\b(.*)$/.exec(l);
    if (!m) return;
    if (!shas.has(m[1])) out.push(`line ${i + 1}: ${m[1]} is not a sha the repo's workflows already use`);
    if (!/#\s*v\d/.test(m[2])) out.push(`line ${i + 1}: pinned use without a version comment`);
  });

  // Install and the names the steps run.
  for (const m of body.matchAll(/\bnpm ci\b[^\n]*/g)) if (!m[0].includes('--ignore-scripts')) out.push(`npm ci without --ignore-scripts: ${m[0].trim()}`);
  for (const m of body.matchAll(/\bnpm run ([\w:.-]+) -w @scribe\/mobile\b/g)) if (!scripts.has(m[1])) out.push(`npm script ${m[1]} is not in apps/mobile/package.json`);
  for (const m of body.matchAll(/\b((?:apps|docs|scripts|packages)\/[\w./*-]+)/g)) {
    const p = m[1].replace(/\/\*[^/]*$/, '').replace(/[.,]$/, ''); // a trailing glob names its folder
    if (/\.results\b|Early-Letters-iOS-Journey\.pdf$/.test(p)) continue; // generated output, gitignored
    if (!has(p)) out.push(`path ${p} does not exist`);
  }
  return out;
}

const ctx = () => ({
  shas: knownShas(),
  scripts: new Set(Object.keys(JSON.parse(read('apps/mobile/package.json')).scripts)),
  has: exists,
});

test('[BL-2286] the proposed journey-record workflow passes every rule', () => {
  assert.deepEqual(problems(read(PROPOSAL), ctx()), []);
});

test('[BL-2286] the proposal uses checkout, setup-node and upload-artifact, and nothing beyond actions/*', () => {
  const uses = [...read(PROPOSAL).matchAll(/^\s*(?:-\s+)?uses:\s*([\w.-]+\/[\w.-]+)@/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(uses)].sort(), ['actions/checkout', 'actions/setup-node', 'actions/upload-artifact']);
});

test('[BL-2286] the doc points at the proposal and at the place it is copied to', () => {
  const doc = read(DOC);
  assert.ok(doc.includes(PROPOSAL), 'the doc names the proposed file');
  assert.ok(doc.includes('.github/workflows/journey-record.yml'), 'the doc names where it is copied');
});

test('[BL-2286] mutants: each rule catches its own break', () => {
  const real = read(PROPOSAL);
  const c = ctx();
  const fails = (edited, re) => {
    assert.notEqual(edited, real, 'the mutant changed the text');
    assert.ok(problems(edited, c).some((p) => re.test(p)), `expected a problem matching ${re}`);
  };
  fails(real.replace('  workflow_dispatch:\n', '  workflow_dispatch:\n  pull_request:\n'), /trigger pull_request/);
  fails(real.replace('  workflow_dispatch:\n', '  workflow_dispatch:\n  pull_request_target:\n'), /pull_request_target/);
  fails(real.replace('  contents: read\n', '  contents: write\n'), /permissions must be exactly/);
  fails(real.replace('  contents: read\n', '  contents: read\n  actions: write\n'), /permissions must be exactly/);
  fails(real.replace('persist-credentials: false', 'persist-credentials: true'), /persist-credentials/);
  fails(real.replace('run: npm ci --ignore-scripts', 'run: npm ci'), /without --ignore-scripts/);
  fails(real.replace('npm run e2e:web:index', 'npm run e2e:web:no-such-script'), /no-such-script is not in/);
  fails(real.replace('support/build-pdf.sh\n', 'support/no-such-file.sh\n'), /no-such-file\.sh does not exist/);
  fails(real.replace(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v7'), /^pin: /);
  fails(real.replace(/actions\/checkout@[0-9a-f]{40}/, `actions/checkout@${'a'.repeat(40)}`), /not a sha the repo's workflows already use/);
  fails(real.replace(/(upload-artifact@[0-9a-f]{40}) # v7\.0\.2/, '$1'), /without a version comment/);
  fails(real.replace('    name: journey record', '    env:\n      T: ${{ secrets.TOKEN }}\n    name: journey record'), /reads secrets\./);
});

test('[BL-2286] positive control: a comment that names pull_request or secrets is prose, not a trigger', () => {
  const c = ctx();
  const real = read(PROPOSAL);
  assert.deepEqual(problems(`# never on pull_request, never reads secrets.X\n${real}`, c), []);
});
