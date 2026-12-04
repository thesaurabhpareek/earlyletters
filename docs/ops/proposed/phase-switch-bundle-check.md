# Proposal: prove every phase switch is off in the store bundle (BL-2272)

Status: proposal, 4 Dec 2026. The pull request adds `scripts/release/phase-switch-bundle-check.mjs`, its fast tests (`phase-switch-bundle-check.test.mjs`, in root `npm test`) and its real-bundle tests (`phase-switch-bundle-check.bundles.test.mjs`, opt in with `BL2272_BUNDLES=1`). Nothing under `.github/` changes (CR-22, D-124); the two workflow changes below are patches for someone who can push `.github/workflows/`. `scripts/ci/proposed-patch-applies.test.mjs` checks both patches on every `npm test`, and the fast tests paste the ci.yml one in memory, with size-gate's proposal, and check its order and properties.

## Why

PR #2124 added the seven NX-39 phase switches (`MEDIA_PHASE_SWITCHES` in `apps/mobile/src/lib/capabilities.ts`, P0 also in `lib/photos/flag.ts`) and source scans that keep them off in every store profile. A source scan cannot prove what the bundler emits; its reviews named four ways past it (a Babel transformer in metro.config.js, a config plugin that writes code at prebuild, a dotenv file loaded from outside the app root, a test file under `src/app` that Expo Router bundles with no import). Writing this check found a fifth: with `CI` set, `expo export:embed` ignores `--reset-cache` (`@expo/cli` `exportEmbedAsync`), and Metro's transform cache does not key on `EXPO_PUBLIC_*` values, so a warm cache inlines an earlier build's value. Measured here: an export with `EXPO_PUBLIC_VIDEO=on` after one with `off`, same cache, emitted `video: parseServerFeatures("off")`; the reverse ships a switch on in a profile that writes it off.

## What the check does

For each store profile (`preview`, `production`, `testflight`, read from `eas.json` as seam-guard reads them), four exports, each `expo export:embed --platform ios --dev false --minify false` (what `react-native-xcode.sh` runs for a Hermes Release build) with the profile's env except for the seven switches:

1. Canary: each switch gets its own canary value that both readers parse as off. It shows where each value lands.
2. Unset: the seven left out of the env. All-on: the seven set to `on`.
3. Target: the profile's own values, or the file given with `--bundle`.

Then:

- The target, the unset export and the all-on export must each equal the canary export with one literal at each canary site, byte for byte elsewhere. Metro folds constants in a Release transform (`constantFoldingPlugin`), so a read like `!!process.env.EXPO_PUBLIC_VIDEO` ships as `true` and leaves no canary to find (measured: route 4 below emits `var videoOn = true;`). It still shows, because its code changes when the value goes from written to unset.
- Census of the canary export: every switch value lands only in `capabilities.ts` (each of the seven once) and `lib/photos/flag.ts` (P0 once). The readers are found by their exports, run in a Node vm; the app itself never starts (the bundle's own `__r` calls are stubbed while it loads).
- In the target: every literal at a switch site is off, and the emitted readers, run in a vm, say off: each phase's own value in `capabilities.ts` (each row's `needs` cleared first, so P3 is not reported off only because P0 is) and `photosBuildEnabled()`.
- Positive control, every profile: the same readers run in the all-on export must say on for all eight reads.

Every export the check makes starts on a Metro cache it proves was empty, whatever `CI` says (BL-2393): a new, empty TMPDIR (and TMP, TEMP), where Expo's default config puts Metro's one cache store. The app's Metro config is checked inside the export process itself: the check passes `export:embed` a one-line config through `EXPO_OVERRIDE_METRO_CONFIG` (`scripts/release/phase-switch-metro-cache-guard.cjs`) that loads the config the export would have loaded (the app's, or the runner's own `EXPO_OVERRIDE_METRO_CONFIG` if one is set, so setting one cannot skip the check), after `export:embed` has set `NODE_ENV=production` and loaded the app's env files. That config must have exactly one cache store, which, asked for a key it does not hold, reads files only under the new TMPDIR's `metro-cache`; that folder must still be empty once the config has loaded; and after the export Metro's cache entries must be there, with no symlink in the TMPDIR. The check inside the export aborts it when the config fails, and a missing or malformed verdict from it fails the export. So a config that adds a store (a remote `HttpStore`, a store only for production builds, a store only when an env file sets a value) or moves it to a fixed path fails the check instead of passing on a cache it cannot see. Only the check of the stores catches a second store: Metro writes each result back into every store ahead of the one that hit (`metro-cache` `Cache.set`), so the new folder fills even when every read came from a second store placed after it. A config written to defeat the check on purpose (a store that reads the new folder for unknown keys and another place for real ones, a patched store class) is beyond it and needs a reviewed change to `metro.config.js` or a dependency. No export takes `__EXPO_EAGER_BUNDLE_OPTIONS`, with which `export:embed` copies an earlier bundle instead of building one. A bundle given with `--bundle` was built elsewhere; a stale value in it shows as an `on` at a switch site or as a difference from the fresh canary export (tested on a real warm-cache artifact). `--control` (optional) also exports one profile with only `EXPO_PUBLIC_VIDEO=on`, which exercises the `needs` probe on the real code.

Builds this check does not make: `eas build --local`, and any self-hosted runner or machine that runs `export:embed` (or Xcode's bundle phase) with `CI` set, must clear the Metro cache (`$TMPDIR/metro-cache`) before every store build, or give each build its own empty TMPDIR, because `--reset-cache` is dropped there and a cache warmed by an earlier build can ship its `EXPO_PUBLIC_*` values. EAS cloud builds: whether EAS workers ever keep TMPDIR between builds is unverified (`eas.json` declares no `cache` paths today).

What it cannot see (also in the script's header): a switch read by a name built at run time (not inlined); app code that writes `process.env` or calls a tests-only setter at run time; native code or Info.plist values a config plugin writes; EAS environment variables on expo.dev (BL-2273), which reach an EAS build but not these exports; remote config. With `--bundle` it checks the file it is given, not proof of what was uploaded.

## The paste

### 1. ci.yml: a job beside the other export checks

`docs/ops/proposed/workflows/phase-switch-bundle-ci.patch` adds one job, `phase-switch-bundle`, immediately before `  seam-guard:`, so the export checks sit together: this job, `seam-guard` (B-8), and `size-gate` once its proposal (`size-gate.md`) is pasted before `  required:`. It cannot go between seam-guard and size-gate or after size-gate, because `scripts/size/lib.test.ts` (`[BL-2130]`) pins seam-guard, size-gate and required in a row.

The job is seam-guard's shape: `needs: install`, the `heavy` lane, checkout with `persist-credentials: false`, the check's fast tests on every pull request, then `--changed-since` (seam-guard's `BUNDLE_PATHS` plus this check's files) to decide whether to export, then `--store-profiles`: twelve exports, about 40 s each on 4 cores here, so about 8 minutes (not measured on a GitHub runner; `timeout-minutes: 30`). If that is too slow, the unset and all-on exports test the tree more than the profile and could run for one profile only; that is a later change, not this proposal. It is advisory: `required` does not need it until Karma adds it.

Apply: `git apply docs/ops/proposed/workflows/phase-switch-bundle-ci.patch`, then delete the patch and mark this section applied in the same commit (`workflows-retired.md`, "The rule from here").

### 2. ios-compile.yml: the JavaScript the Release app compiled

`docs/ops/proposed/workflows/phase-switch-bundle-ios-compile.patch` adds one step to the store-profile Release launch job, after "The app is the store-profile build, carries no seam and has its source map". The `.app` holds Hermes bytecode, which the check cannot read; the JavaScript `react-native-xcode.sh` handed to hermesc stays at `$CONFIGURATION_BUILD_DIR/main.jsbundle` (`DerivedData/Build/Products/Release-iphonesimulator/main.jsbundle`). The step runs `--profile testflight --set EXPO_PUBLIC_SERVER_FEATURES=off --bundle <that file>`, the env the job builds with. This is the only place the check reads a bundle a real prebuild and Xcode build made, so it is where a config plugin's prebuild code and a stale cache would show. Three extra exports (canary, unset, all on) on the macOS runner.

## How to verify

- `node --test scripts/release/phase-switch-bundle-check.test.mjs` (also in root `npm test`).
- `BL2272_BUNDLES=1 node --test --test-concurrency=1 scripts/release/phase-switch-bundle-check.bundles.test.mjs` (about 44 exports, 30 minutes on 4 cores): the store profiles and `--control` pass, each of the four routes fails the check on a real export of the real app (route 2 runs a real `expo prebuild`, which downloads Expo's template from npm), `--bundle` fails an artifact built on a warm cache, the check passes production when its own process runs on that warm cache with `CI` set (BL-2393), a runner's `EXPO_OVERRIDE_METRO_CONFIG` that adds a second cache store only for production builds fails the check before Metro writes to it (BL-2393), and two exports in a row inline their own values.
- `node scripts/release/phase-switch-bundle-check.mjs --store-profiles` from the repository root.

## Not verified

The ci.yml job and the ios-compile step have never run on GitHub. That `CONFIGURATION_BUILD_DIR/main.jsbundle` is left in DerivedData after a Release build, and that it equals a canary export from the same runner byte for byte apart from the switch sites, is read from `react-native-xcode.sh` in node_modules, not tried on macOS (no Xcode here). If the two differ for a benign reason (an env value the job sets that the check does not), the step fails closed and says at which byte. Export times on the ubuntu and macOS runners were not measured.

## The way back

Delete the job and the step. The script and its tests do nothing on their own; the fast tests stay in `npm test`.
