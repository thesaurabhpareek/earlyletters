# Proposal: the engine guards' pull request checks (BL-1348, FR-AIS-39, FR-AIS-40)

Status: proposal, text only. Nothing here edits `.github/**`; it is a CODEOWNERS path (CR-73), so Karma places it.
The tests that hold the logic are already in the repository and run in `npm test`:

- `experiments/gate-stale.test.ts` (`[FR-AIS-39]`): a recorded language gate goes stale on a change to the model file,
  the pack, the prompt rendering, the voice detector (file or settings), the near-silence skip in front of it
  (`transcribe-energy.ts`), the chunk planner, the clean-up or `ENGINE_VERSION`, for every affected language and no
  other; `gate --check` exits non-zero on a stale gate.
- `packages/core/test/engine-guards.bl1348.test.ts` (`[FR-AIS-40]`): the drift report names what changed between two
  snapshots, `pipeline.ts` carries a dated comment for every recorded `ENGINE_VERSION`, and the four constitution
  files have the founder as code owner.

What a test cannot see is the pull request itself: which files it changed and what its body says. The two steps
below close that.

## 1. Stale gate check (FR-AIS-39, F05-REQ-006)

`npm run gate -w @scribe/experiments -- --check` reads `docs/qa/evidence/F05-gate-<lang>.md`, recomputes each
recorded fingerprint from the code in the checkout, and exits 1 when any differs. It needs no audio, no Mac and no
model download. Today no gate is recorded yet, so it prints "No gate recorded yet" and passes; it starts to bite
when the first evidence file lands.

Proposed: a job in `.github/workflows/ci.yml`, on `pull_request` into `develop` and `main`, filtered to the files
the fingerprint reads (the list is pinned by `experiments/gate-stale.test.ts`, which follows gate-lib's imports
transitively, so a file reached only through another, such as `transcribe-energy.ts` through `transcribe-run.ts`,
is on it):

```yaml
  gate-stale:
    name: Recorded language gates are current (F05-REQ-006)
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: dorny/paths-filter@v3
        id: engine
        with:
          filters: |
            fingerprint:
              - 'apps/mobile/src/lib/models/catalog.ts'
              - 'apps/mobile/src/lib/transcription-queue/clean.ts'
              - 'apps/mobile/src/lib/transcribe.ts'
              - 'apps/mobile/src/lib/transcribe-energy.ts'
              - 'apps/mobile/src/lib/transcribe-plan.ts'
              - 'apps/mobile/src/lib/transcribe-post.ts'
              - 'apps/mobile/src/lib/transcribe-prompt.ts'
              - 'apps/mobile/src/lib/transcribe-run.ts'
              - 'packs/text-rules/**'
              - 'packages/core/src/**'
              - 'experiments/gate-lib.ts'
              - 'experiments/score.ts'
              - 'docs/qa/evidence/F05-gate-*.md'
      - if: steps.engine.outputs.fingerprint == 'true'
        uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - if: steps.engine.outputs.fingerprint == 'true'
        run: npm ci --ignore-scripts
      - if: steps.engine.outputs.fingerprint == 'true'
        name: A stale gate fails until a fresh report is recorded
        run: npm run gate -w @scribe/experiments -- --check
```

The pack manifest build must run the same command before it signs a manifest. `scripts/packs/release.ts` and
`publish.ts` do not call it today; the release workflow that runs them should run the step above first, so a pack
or model whose language gate is stale is never published. Pin every action to a full commit sha as the other jobs
do (`docs/ops/proposed/sha-pins.md`); the tags above are for reading.

## 2. Drift report and dated ENGINE_VERSION comment on a change to packages/core/src (FR-AIS-40)

`npx tsx packages/core/test/regression/drift-report.ts --from <old> --to current` prints a report whose first line
starts `Drift report: engine `. The regression test already fails when output changes without an
`ENGINE_VERSION` bump and its dated `// N (YYYY-MM-DD):` line in `pipeline.ts` (docs/qa/ENGINE_REGRESSION.md).

Proposed step, in the same workflow, on `pull_request` only:

```yaml
  engine-drift-report:
    name: A packages/core/src change carries the drift report (FR-AIS-40)
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v4
      - uses: dorny/paths-filter@v3
        id: core
        with:
          filters: |
            src:
              - 'packages/core/src/**'
      - if: steps.core.outputs.src == 'true'
        name: The body has the drift report's first line
        env:
          BODY: ${{ github.event.pull_request.body }}
        run: |
          printf '%s' "$BODY" | grep -q '^Drift report: engine ' || {
            echo "packages/core/src changed: paste the output of"
            echo "  npx tsx packages/core/test/regression/drift-report.ts --from <old> --to current"
            echo "into the PR body (docs/qa/ENGINE_REGRESSION.md, Changing the engine)."
            exit 1
          }
```

The body is passed through an environment variable, never interpolated into the script, so a body cannot run
code. The founder code-owner approval for `verify.ts`, `meaning.ts`, `types.ts` and `pipeline.ts` is CODEOWNERS
plus branch protection's "Require review from Code Owners", which the test above pins on the CODEOWNERS side only.

And one line for `.github/pull_request_template.md`, under "The constitution and our rules":

```
- [ ] If `packages/core/src` changed, the drift report (`drift-report.ts --from <old> --to current`) is pasted below, and new golden and regression snapshots are recorded under the new version (the old version's file is never overwritten)
```

## Not settled here

- Whether a refused "guard weakened" change (a reject reason removed, a list narrowed, a ceiling raised) can be
  caught by a check is open; FR-AIS-40 leaves it to the speech engineer's review.
- The counsel question in FR-AIS-45 (whether biometric laws reach a text-only pipeline) is a founder step and is
  not written here.
