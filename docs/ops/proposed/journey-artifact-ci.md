# Proposed: a CI job that builds the journey record and uploads it as a workflow artifact

Status: proposal, 15 Oct 2026; refreshed on 4 Dec 2026 against develop `b08af487` (BL-2286, CR-236 item 4). Nothing here has been run in GitHub Actions. The workflow is now one copy-ready file, `docs/ops/proposed/workflows/journey-record.yml`, guarded by `scripts/ci/journey-record-proposal.test.mjs`. This pull request changes nothing under `.github/`. Gate (CR-236 item 4): two counted reviews, one of them from the security lens.

To apply, in its own pull request into `develop`:

```bash
cp docs/ops/proposed/workflows/journey-record.yml .github/workflows/journey-record.yml
```

In the same commit, delete the proposal, its guard test (and its entry in the root `npm test` script), and add a row to `docs/ops/proposed/workflows-retired.md`. Once it is on `develop` (the default branch), start the first run by hand: Actions, "Journey record", "Run workflow" on `develop` (or `gh workflow run journey-record.yml --ref develop`).

## Why

`docs/release/journey` held 196 screenshots and a 9.4 MB PDF (44 MB in all) that every feature PR regenerated, so the repo grew by tens of megabytes per wave and PRs conflicted on binary files (PR #106 is one). From 15 Oct 2026 the screens and the PDF are gitignored; only `README.md`, `INDEX.md`, `steps/*.json` and `critiques/` are tracked. Reviewers still need the screens, and CR-236 item 4 rules that the record comes from this job (BL-495 point 3 waits on it). A workflow artifact does that without a commit: it is attached to the run, downloadable for a set number of days, and gone afterwards.

## What exists today (read on develop `b08af487`, 4 Dec 2026)

- `npm run e2e:web:journey -w @scribe/mobile` is `JOURNEY_SHOTS=1 playwright test -c e2e-web/playwright.config.ts` (`apps/mobile/package.json` line 85). Its global setup (`e2e-web/support/global-setup.ts`, `support/builds.ts`) now makes five web exports, not the two this page named in October: plain, seed (the fictional family Asha), server-on (against the mock server), store (the production app env, BL-1991) and seam (BL-410). Each is built only when missing. `playwright test --list` finds 118 tests in 29 files. With `JOURNEY_SHOTS=1` every recorded step writes `docs/release/journey/steps/<id>.json` with `shot`, and `screens/<id>.png` (plus `<id>-full.png` for long screens).
- `npm run e2e:web:index -w @scribe/mobile` is `node e2e-web/support/build-index.mjs` (line 93). It rebuilds `INDEX.md` from `steps/` and refuses (exit 1, writes nothing) when any step has no `shot`, so a run without screenshots cannot publish an index. `--text-only` writes the gitignored `INDEX.text-only.md` instead; `--dir <path>` reads and writes another folder.
- `apps/mobile/e2e-web/support/build-pdf.sh` builds `docs/release/journey/Early-Letters-iOS-Journey.pdf`. It needs ImageMagick (`convert`, to shrink each screen to a JPEG), python3 with `markdown` (`build-pdf.py`), and Chromium for `--print-to-pdf`. The PDF builder reads the browser from `CHROMIUM` (default `/opt/pw-browsers/chromium`), not from `PLAYWRIGHT_CHROMIUM_PATH`, so the workflow sets both.
- `npm run e2e:web:pack -w @scribe/mobile` is `bash e2e-web/support/pack-journey.sh` (line 94). It zips the folder into `apps/mobile/e2e-web/.results/journey-<short sha>.zip` (needs `zip`), leaving out dotfiles, `*.html` and `INDEX.text-only.md`, and exits 1 when there are no steps. The workflow does not call it: `upload-artifact` zips the folder itself and leaves out hidden files by default, so a second zip inside the artifact would only add a step. It stays the way to hand a local run to a reviewer.
- `apps/mobile/e2e-web/playwright.config.ts` launches Chromium from `PLAYWRIGHT_CHROMIUM_PATH`, defaulting to `/opt/pw-browsers/chromium` (the agent container). In Actions the workflow points it at the browser Playwright installs. It runs 2 workers when `CI` is set (3 otherwise), `retries: 0`, a 90 s test timeout, and writes the HTML report to `.results/report` and traces to `.results/artifacts`.
- What the record folder tracks: `README.md`, `INDEX.md`, `steps/*.json` (203 files) and `critiques/` (`design`, `product`, `quality`, each `.json` and `.md`). What it ignores (`.gitignore`): `docs/release/journey/screens/**` (line 100), `docs/release/journey/INDEX.text-only.md` (line 101) and every `*.pdf` (line 102, repo-wide). The exports and results under `apps/mobile/e2e-web/.web-dist/`, `.web-dist-seed/` and `.results/` are ignored too (lines 87 to 89).

## The job

`docs/ops/proposed/workflows/journey-record.yml`, one job, `journey`, not part of `required` in `ci.yml`.

| Step | What it does |
|---|---|
| Triggers | `workflow_dispatch` (any branch) and a nightly `schedule` at 12:17 UTC. Never `pull_request` or `pull_request_target`. |
| Trust | Top-level `permissions: contents: read`, nothing broader and no job-level override. `persist-credentials: false` on checkout. No secrets. `concurrency: journey-record-<ref>`, not cancelled in progress (a dispatch waits for a nightly rather than killing it halfway). `timeout-minutes: 45`. |
| Install | `actions/setup-node` (Node 22, npm download cache), then `npm ci --ignore-scripts --no-audit --no-fund`. |
| Browser | `npx --no-install playwright install --with-deps chromium` in `apps/mobile`, the same command as `web-journeys.yml`; the path from `chromium.executablePath()` must be executable and goes to `PLAYWRIGHT_CHROMIUM_PATH` and `CHROMIUM`. |
| PDF tools | `sudo apt-get install -y --no-install-recommends imagemagick python3-markdown`, then checks `convert` and `import markdown`. |
| Clean steps | `rm -f docs/release/journey/steps/*.json`: the recorder never deletes a step file, so a renumbered or removed step would survive (README, "The procedure"). The record is this run and nothing else. |
| Flows | `npm run e2e:web:journey -w @scribe/mobile`. A fresh runner has no exports, so all five are built; `E2E_WEB_REBUILD` is not needed. |
| Index | `npm run e2e:web:index -w @scribe/mobile` (refuses a partial run). |
| PDF | `bash apps/mobile/e2e-web/support/build-pdf.sh`, then the PDF must be non-empty. |
| Compare | Writes steps, screenshots, PDF size and whether `INDEX.md` and `steps/` differ from the committed record to the run summary. It never fails: a difference means the journey-record PR is due, not that the run is wrong. |
| Upload | `actions/upload-artifact`, name `journey-record-<sha>-<attempt>`, path `docs/release/journey` (README, INDEX, steps, critiques, screens, PDF), `if-no-files-found: error`, `retention-days: 30`. Runs only when every step before it passed. |
| On failure | The Playwright report and traces (`.results/report`, `.results/artifacts`), 14 days, as `web-journeys.yml` keeps them. |

Every action is pinned by a full 40-character commit sha with its tag in a comment (CI-06), copied from the workflows on develop, none invented: `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1` (`web-journeys.yml` and 12 other workflows), `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0` (`ci.yml`, `web-e2e.yml` and `.github/actions/setup/action.yml`, the setup `web-journeys.yml` runs), `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2` (`web-journeys.yml`, `ios-compile.yml`, `kill-harness.yml`). `web-e2e.yml` still uses an older upload-artifact pin (`ea165f8d`, v4.6.2); the newer one is used here because `web-journeys.yml` is the job this one is modelled on.

### What it shares with `web-journeys.yml`, and how it differs

Shares: `ubuntu-24.04`; the checkout pin with `persist-credentials: false`; `permissions: contents: read`; `CI=1` and `EXPO_NO_TELEMETRY=1`; Node 22 on the same setup-node pin its setup action uses; the Chromium install command, the `test -x` check and `PLAYWRIGHT_CHROMIUM_PATH` taken from Playwright itself; the failure upload (same pin, same two paths, 14 days); a nightly schedule plus `workflow_dispatch`; not in `required`.

Differs:

- No pull request trigger at all (`web-journeys.yml` runs on a labelled pull request).
- Runs `e2e:web:journey` (screenshots on) instead of `e2e:web`, clears `steps/` first, then builds `INDEX.md` and the PDF and uploads the record on success.
- Installs with `npm ci --ignore-scripts` directly instead of `./.github/actions/setup`, which restores a `node_modules` cache keyed on the lockfile and runs a plain `npm ci` on a miss. A restored `node_modules` is not checked against the lockfile's hashes and was written by a run that ran install scripts; a fresh install here takes about 30 s (measured below). The npm download cache stays: npm checks each tarball against the lockfile's integrity hash.
- No Chromium cache. `web-journeys.yml` restores and saves `~/.cache/ms-playwright`; this job downloads the browser for the locked version on every run and reads no browser another workflow wrote. On 3 Dec the web journeys' install step took 28 s with a cache hit; the download time without one is not measured.
- Installs ImageMagick and python3 `markdown` from apt for the PDF.
- `concurrency` never cancels in progress; `timeout-minutes` is 45, not 35 (a fresh install, screenshots and the PDF on top of the same flows); the schedule is 12:17 UTC, after its 10:41.

### Notes for the security review

- What runs: the dispatched branch's own workflow file and code, with a read-only `GITHUB_TOKEN` and no secrets. `workflow_dispatch` needs write access to the repository. The worst a bad branch can do is publish a misleading artifact under that run.
- Third-party code still runs: Metro, Babel and Expo during the five exports, and Playwright, exactly as in `web-journeys.yml`. What `--ignore-scripts` removes is install-time code. The lockfile has two packages with install scripts, `esbuild` (its postinstall only checks or copies the platform binary, which npm already installs as `@esbuild/linux-x64`) and `fsevents` (macOS only, optional). A web export built after `npm ci --ignore-scripts` succeeded locally (below).
- `actions/upload-artifact` authenticates with the runner's own artifact token, which `permissions:` does not govern; that is the same for every workflow that uploads.
- The repository is public (GitHub API, 4 Dec 2026), so the artifact can be downloaded by any signed-in GitHub user for 30 days. It holds the app's screens with the fictional family Asha (`?seed=asha`), the step text and the critiques, which are already in git, and the PDF built from them. No real family data: the flows only use Asha, and `packages/content/test/no-real-family-data.test.ts` guards the source. The same kind of screens were in public git history until 15 Oct 2026.
- `setup-node` with `cache: npm` saves the npm download cache after a run whose key missed; that cache holds tarballs only and is integrity-checked on every install.

## Verified for this refresh (4 Dec 2026, agent container, 4 cores, Node 22.23)

- The workflow parses as YAML with the `yaml` package from `node_modules` and with python3 `yaml` 6.0.3: triggers `schedule` and `workflow_dispatch`, `permissions` `{contents: read}`, one job `journey`, 12 steps.
- Every `uses:` is pinned to 40 hex characters with a version comment, and each sha already appears in `.github/workflows` or `.github/actions`. `node scripts/ci/workflow-lint.mjs docs/ops/proposed/workflows/journey-record.yml`: 0 findings.
- Outside comments there is no `pull_request` and no `secrets.`.
- `e2e:web:journey` and `e2e:web:index` exist in `apps/mobile/package.json`; `build-pdf.sh`, `build-pdf.py`, `build-index.mjs`, `playwright.config.ts` and `docs/release/journey/steps` exist.
- `npm ci --ignore-scripts --no-audit --no-fund`: 989 packages in 30 s, exit 0.
- `npx expo export --platform web --clear` (the plain build) after that install: exit 0 in 54 s.
- `playwright test --list`: 118 tests in 29 files; `@playwright/test` 1.63.0.
- `build-index.mjs --dir` on a copy of the tracked steps: exit 0, 22 journeys, 203 steps. `pack-journey.sh` to a temporary path: exit 0, 203 steps, 0 screenshots, no PDF, 216 KB.
- The compare step's script, run locally with `bash -e`: exit 0 and a summary.
- `scripts/ci/journey-record-proposal.test.mjs`: the file passes every rule, and each rule fails its own mutant (a `pull_request` or `pull_request_target` trigger, broader permissions, persisted credentials, `npm ci` without `--ignore-scripts`, a missing script or file, a tag pin, an unknown sha, a pin without a version comment, a `secrets.` read).

## Not verified

- No run in GitHub Actions; the first dispatch on `develop` is the first real run.
- The journey run itself: this container has no Chromium at `/opt/pw-browsers/chromium` and no other browser, and this refresh installs nothing but npm packages, so the flows, the screenshots and the PDF were not run here. The PDF tools were not checked either (python3 `markdown` is not installed in the container).
- The apt package names `imagemagick` and `python3-markdown` on `ubuntu-24.04`, and that its ImageMagick still provides `convert`.
- Time in Actions. The nearest measure is `web-journeys.yml` on its nightly schedule: 12 to 17 minutes per run on develop from 28 Nov to 3 Dec 2026 (runs 46176100777, 46297657324, 46538839185, 46839649825, 47109935811), of which the flows took 11 minutes on 3 Dec. This job adds a fresh install, the browser download, apt, screenshots and the PDF: expect roughly 15 to 25 minutes. If it nears the timeout, shard the flows rather than raise it.

## Found while refreshing (not changed here)

- The committed `INDEX.md` does not match the committed `steps/`. Rebuilt from the tracked steps it reads 203 steps (142 happy), while the tracked index says 204 (143 happy): it has a `J14-02` row with no step file, `J14-01` reads differently, and three headings end in `?.`. The first run's summary will report a difference; the next journey-record PR fixes it.
- `docs/release/journey/README.md` ("The procedure") still says the flows run against three exports; `builds.ts` has five.

## Retention and cost

- 30 days covers a review wave; the nightly run gives a fresh record every day. A release that wants the record for longer downloads the run's artifact and attaches it to the release.
- The five exports dominate. If the job grows too slow, cache the exports keyed on the mobile source tree and set `E2E_WEB_REBUILD=1` only on a miss; that is a cache another reviewer would have to read, so it is not in this proposal.
- The `*.pdf` gitignore rule is repo-wide. A workflow that ever needs to commit a PDF (none does) must `git add -f` it on purpose.

## Not proposed

- A bot that commits the screens back: that is what the 15 Oct change stopped.
- A gate that fails when the record differs from the committed one: feature PRs never commit the record, so it would be red after almost every merge. The run summary says when the journey-record PR is due.
- Git LFS for the screens: adds a tool, a quota and a second place to lose files, for output a job can rebuild in minutes.
- A history rewrite to drop the old screens from `develop` and `main`: 44 MB in history is a founder decision (every clone and open branch would need to be refreshed), not a hygiene change.
